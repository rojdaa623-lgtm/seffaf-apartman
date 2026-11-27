"use client";

/**
 * Demo modu: yönetici, 5 daire sakini ve bir tedarikçi için yerel anahtar çiftleri.
 * Anahtarlar yalnızca bu tarayıcıda (localStorage) tutulur. Yalnızca test ağı içindir.
 */

import {
  IS_LOCAL,
  Keypair,
  PublicKey,
  airdrop,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  pda,
  programFor,
  BN,
  DECIMALS,
  KURUS,
  connection,
  TOKEN_PROGRAM_ID,
} from "./solana";

const STORAGE_KEY = "seffaf-apartman-demo-v1";

export const FLAT_COUNT = 5;
export const MONTHLY_DUES = 1000 * KURUS;
/** Demo için oylama süresi: 3 gün. */
export const VOTING_PERIOD = 3 * 24 * 60 * 60;

export type Supplier = { name: string; keypair: Keypair; tokenAccount: PublicKey };

export type Demo = {
  manager: Keypair;
  residents: Keypair[]; // residents[i] -> daire i+1
  suppliers: Supplier[];
  mint: PublicKey;
  apartment: PublicKey;
  vault: PublicKey;
};

type Stored = {
  manager: number[];
  residents: number[][];
  suppliers: { name: string; secret: number[]; tokenAccount: string }[];
  mint: string;
};

const SUPPLIER_NAMES = ["Asansör Bakım Ltd.", "Temizlik Hizmetleri", "Elektrik Tesisat"];

export function loadDemo(): Demo | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Stored;
    const manager = Keypair.fromSecretKey(Uint8Array.from(s.manager));
    const apartment = pda.apartment(manager.publicKey);
    return {
      manager,
      residents: s.residents.map((r) => Keypair.fromSecretKey(Uint8Array.from(r))),
      suppliers: s.suppliers.map((x) => ({
        name: x.name,
        keypair: Keypair.fromSecretKey(Uint8Array.from(x.secret)),
        tokenAccount: new PublicKey(x.tokenAccount),
      })),
      mint: new PublicKey(s.mint),
      apartment,
      vault: pda.vault(apartment),
    };
  } catch {
    return null;
  }
}

function saveDemo(d: Demo) {
  const s: Stored = {
    manager: Array.from(d.manager.secretKey),
    residents: d.residents.map((r) => Array.from(r.secretKey)),
    suppliers: d.suppliers.map((x) => ({
      name: x.name,
      secret: Array.from(x.keypair.secretKey),
      tokenAccount: x.tokenAccount.toBase58(),
    })),
    mint: d.mint.toBase58(),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* depolama kapalıysa demo yalnızca bu oturumda yaşar */
  }
}

export function clearDemo() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* yok say */
  }
}

/**
 * Demo apartmanını baştan sona kurar:
 * cüzdanlar -> test SOL -> tTRY token -> apartman + kasa -> 5 daire -> kilit -> aidatlar.
 */
export async function setupDemo(log: (msg: string, sig?: string) => void): Promise<Demo> {
  const manager = Keypair.generate();
  const residents = Array.from({ length: FLAT_COUNT }, () => Keypair.generate());
  const supplierKps = SUPPLIER_NAMES.map(() => Keypair.generate());

  log("Cüzdanlara test SOL'u gönderiliyor…");
  if (IS_LOCAL) {
    await airdrop(manager.publicKey, 20);
    for (const r of residents) await airdrop(r.publicKey, 2);
  } else {
    // Devnet: airdrop sınırlı olduğu için SOL'u sunucudaki sponsor cüzdan gönderir.
    const res = await fetch("/api/fund", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        manager: manager.publicKey.toBase58(),
        residents: residents.map((r) => r.publicKey.toBase58()),
      }),
    });
    const data = await res.json();
    if (data.configured === false) throw new Error("Sponsor cüzdan ayarlanmamış (SPONSOR_SECRET_KEY).");
    if (data.error) throw new Error(data.error);
    log("Test SOL'u gönderildi.", data.signature);
  }

  log("tTRY token'ı oluşturuluyor (2 ondalık)…");
  const mint = await createMint(connection, manager, manager.publicKey, null, DECIMALS);

  const apartment = pda.apartment(manager.publicKey);
  const vault = pda.vault(apartment);
  const mp = programFor(manager);

  log("Apartman ve ortak kasa kuruluyor…");
  let sig = await mp.methods
    .initApartment("Çınar Apartmanı", FLAT_COUNT, new BN(MONTHLY_DUES), new BN(VOTING_PERIOD))
    .accountsPartial({
      creator: manager.publicKey,
      apartment,
      mint,
      vault,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc();
  log("Apartman kuruldu. Kasanın sahibi program, kimsenin anahtarı yok.", sig);

  for (let i = 0; i < FLAT_COUNT; i++) {
    const flatNo = i + 1;
    sig = await mp.methods
      .registerFlat(flatNo, residents[i].publicKey)
      .accountsPartial({
        manager: manager.publicKey,
        apartment,
        flat: pda.flat(apartment, flatNo),
      })
      .rpc();
    log(`Daire ${flatNo} kaydedildi.`, sig);
  }

  sig = await mp.methods
    .finalizeSetup()
    .accountsPartial({ manager: manager.publicKey, apartment })
    .rpc();
  log("Kurulum kilitlendi. Artık her değişiklik oylamayla.", sig);

  log("Tedarikçi hesapları hazırlanıyor…");
  const suppliers: Supplier[] = [];
  for (let i = 0; i < SUPPLIER_NAMES.length; i++) {
    const ata = await getOrCreateAssociatedTokenAccount(
      connection,
      manager,
      mint,
      supplierKps[i].publicKey,
    );
    suppliers.push({ name: SUPPLIER_NAMES[i], keypair: supplierKps[i], tokenAccount: ata.address });
  }

  const demo: Demo = { manager, residents, suppliers, mint, apartment, vault };
  saveDemo(demo);

  log("Sakinler aidatlarını ödüyor…");
  for (let i = 0; i < FLAT_COUNT; i++) {
    const r = residents[i];
    const ata = await getOrCreateAssociatedTokenAccount(connection, manager, mint, r.publicKey);
    await mintTo(connection, manager, mint, ata.address, manager, MONTHLY_DUES);
    sig = await programFor(r)
      .methods.payDues(new BN(MONTHLY_DUES))
      .accountsPartial({
        payer: r.publicKey,
        apartment,
        flat: pda.flat(apartment, i + 1),
        mint,
        payerToken: ata.address,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();
    log(`Daire ${i + 1} aidatını ödedi (1.000 tTRY).`, sig);
  }

  log("Demo hazır!");
  return demo;
}
