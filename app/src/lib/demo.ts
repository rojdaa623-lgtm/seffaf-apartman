"use client";

/**
 * Demo mode: local keypairs for the manager, 5 residents and a few suppliers.
 * Keys live only in this browser (localStorage). For test networks only.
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
  Transaction,
  sendAndConfirmTransaction,
} from "./solana";

const STORAGE_KEY = "seffaf-apartman-demo-v1";

export const FLAT_COUNT = 5;
export const MONTHLY_DUES = 1000 * KURUS;
/** Voting period used by the demo: 3 days. */
export const VOTING_PERIOD = 3 * 24 * 60 * 60;

export type Supplier = { name: string; keypair: Keypair; tokenAccount: PublicKey };

/** Receipt category the AI returns -> which demo supplier it most likely belongs to. */
export const SUPPLIER_CATEGORIES: Record<string, string[]> = {
  "Elevator Maintenance Ltd.": ["elevator"],
  "Cleaning Services": ["cleaning", "garden"],
  "Electrical Works": ["electricity"],
};

/**
 * Registered tax ids (VKN) of the demo suppliers. A payment can only go to a supplier whose
 * registered VKN matches the seller VKN in the invoice's e-Arşiv QR code.
 * In the demo this registry lives in the app; in production it would be an on-chain list
 * of approved suppliers that the flats vote on.
 */
/**
 * Tax id (VKN) of the demo building's management. Every invoice paid from the vault must be
 * addressed to it (the buyer in the e-Arşiv QR). In production this would be stored on-chain
 * in the Apartment account.
 */
export const APARTMENT_TAX_ID = "8512047364";

/** Expense reimbursements to the manager are capped per calendar month. */
export const MONTHLY_REIMBURSEMENT_LIMIT = 5000 * KURUS;

export const SUPPLIER_TAX_IDS: Record<string, string> = {
  "Elevator Maintenance Ltd.": "4812036575",
  "Cleaning Services": "6135079247",
  "Electrical Works": "7291483067",
};

export type Demo = {
  manager: Keypair;
  residents: Keypair[]; // residents[i] -> flat i+1
  suppliers: Supplier[];
  mint: PublicKey;
  apartment: PublicKey;
  vault: PublicKey;
  /**
   * Optional extra flat owned by the visitor's own wallet (e.g. Phantom). The app has no key
   * for it: every vote for this flat must be signed in that wallet.
   */
  walletFlat?: { flatNo: number; owner: PublicKey };
};

type Stored = {
  manager: number[];
  residents: number[][];
  suppliers: { name: string; secret: number[]; tokenAccount: string }[];
  mint: string;
  walletFlat?: { flatNo: number; owner: string };
};

/** Number of flats in a demo building (5, or 6 with a wallet-owned flat). */
export function flatCount(d: Demo): number {
  return d.residents.length + (d.walletFlat ? 1 : 0);
}

const SUPPLIER_NAMES = Object.keys(SUPPLIER_CATEGORIES);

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
      walletFlat: s.walletFlat
        ? { flatNo: s.walletFlat.flatNo, owner: new PublicKey(s.walletFlat.owner) }
        : undefined,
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
    walletFlat: d.walletFlat ? { flatNo: d.walletFlat.flatNo, owner: d.walletFlat.owner.toBase58() } : undefined,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* storage disabled: the demo only lives for this session */
  }
}

export function clearDemo() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs one setup step, retrying with growing pauses (2, 4, 8, 16, 32 s) when the public test
 * network is rate-limiting or slow. If a retried step reports "already in use", the earlier
 * attempt actually landed, so it counts as done.
 */
async function retryWhenBusy<T>(what: string, step: () => Promise<T>, log: (msg: string) => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await step();
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (attempt > 0 && msg.includes("already in use")) return undefined as T;
      const busy = /429|rate limit|Too Many Requests|fetch failed|timed out|Blockhash not found|block height exceeded/i.test(msg);
      if (!busy || attempt >= 5) throw e;
      const wait = 2 ** (attempt + 1);
      log(`The test network is busy; retrying ${what} in ${wait} s…`);
      await sleep(wait * 1000);
    }
  }
}

/**
 * Sets up the demo building end to end:
 * wallets -> test SOL -> tTRY token -> apartment + vault -> flats -> lock -> dues.
 *
 * With `walletOwner`, a 6th flat is registered to that address (the visitor's own wallet).
 * It is part of the building from the start; flats can never be added after setup is locked.
 */
export async function setupDemo(
  log: (msg: string, sig?: string) => void,
  walletOwner?: PublicKey,
): Promise<Demo> {
  const manager = Keypair.generate();
  const residents = Array.from({ length: FLAT_COUNT }, () => Keypair.generate());
  const supplierKps = SUPPLIER_NAMES.map(() => Keypair.generate());
  const walletFlat = walletOwner ? { flatNo: FLAT_COUNT + 1, owner: walletOwner } : undefined;
  const totalFlats = FLAT_COUNT + (walletFlat ? 1 : 0);

  log("Preparing the demo accounts…");
  if (IS_LOCAL) {
    await airdrop(manager.publicKey, 20);
    for (const r of residents) await airdrop(r.publicKey, 2);
  } else {
    // Devnet: airdrops are rate-limited, so a server-side sponsor wallet sends the SOL.
    const res = await fetch("/api/fund", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Only the manager gets SOL (for rent). Residents, including a wallet-owned flat, get none:
      // the sponsor pays the fee of every later transaction.
      body: JSON.stringify({ manager: manager.publicKey.toBase58() }),
    });
    const data = await res.json();
    if (data.configured === false) throw new Error("Sponsor wallet is not configured (SPONSOR_SECRET_KEY).");
    if (data.error) throw new Error(data.error);
    log("Demo accounts ready.", data.signature);
  }

  // Public devnet RPCs rate-limit bursts (HTTP 429). Each step is retried with growing pauses.
  const busy = <T,>(what: string, step: () => Promise<T>) => retryWhenBusy(what, step, log);

  log("Creating the tTRY test token (2 decimals)…");
  const mint = await busy("the test token", () =>
    createMint(connection, manager, manager.publicKey, null, DECIMALS),
  );

  const apartment = pda.apartment(manager.publicKey);
  const vault = pda.vault(apartment);
  const mp = programFor(manager);

  log("Creating the apartment and its shared vault…");
  let sig = await busy("the apartment", () =>
    mp.methods
      .initApartment("Cinar Apartments", totalFlats, new BN(MONTHLY_DUES), new BN(VOTING_PERIOD))
      .accountsPartial({ creator: manager.publicKey, apartment, mint, vault, tokenProgram: TOKEN_PROGRAM_ID })
      .rpc(),
  );
  log("Apartment created. The vault is owned by the program; nobody holds its key.", sig);

  const owners: { flatNo: number; owner: PublicKey; mine: boolean }[] = [
    ...residents.map((r, i) => ({ flatNo: i + 1, owner: r.publicKey, mine: false })),
    ...(walletFlat ? [{ flatNo: walletFlat.flatNo, owner: walletFlat.owner, mine: true }] : []),
  ];
  for (const f of owners) {
    sig = await busy(`flat ${f.flatNo}`, () =>
      mp.methods
        .registerFlat(f.flatNo, f.owner)
        .accountsPartial({ manager: manager.publicKey, apartment, flat: pda.flat(apartment, f.flatNo) })
        .rpc(),
    );
    log(f.mine ? `Flat ${f.flatNo} registered to your wallet.` : `Flat ${f.flatNo} registered.`, sig);
  }

  sig = await busy("the setup lock", () =>
    mp.methods.finalizeSetup().accountsPartial({ manager: manager.publicKey, apartment }).rpc(),
  );
  log("Setup locked. From now on every change needs a vote.", sig);

  log("Preparing supplier accounts…");
  const suppliers: Supplier[] = [];
  for (let i = 0; i < SUPPLIER_NAMES.length; i++) {
    const ata = await busy("a supplier account", () =>
      getOrCreateAssociatedTokenAccount(connection, manager, mint, supplierKps[i].publicKey),
    );
    suppliers.push({ name: SUPPLIER_NAMES[i], keypair: supplierKps[i], tokenAccount: ata.address });
  }

  const demo: Demo = { manager, residents, suppliers, mint, apartment, vault, walletFlat };
  saveDemo(demo);

  log("Residents are paying their dues…");
  for (let i = 0; i < FLAT_COUNT; i++) {
    const r = residents[i];
    const ata = await busy("a token account", () =>
      getOrCreateAssociatedTokenAccount(connection, manager, mint, r.publicKey),
    );
    await busy("test money", () => mintTo(connection, manager, mint, ata.address, manager, MONTHLY_DUES));
    // Residents hold no SOL: the manager's account pays the network fee of this setup step.
    sig = await busy(`flat ${i + 1}'s dues`, async () => {
      const ix = await programFor(r)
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
        .instruction();
      return sendAndConfirmTransaction(connection, new Transaction().add(ix), [manager, r]);
    });
    log(`Flat ${i + 1} paid its dues (1,000 tTRY).`, sig);
  }
  if (walletFlat) {
    // Anyone may pay dues on behalf of a flat; here the manager pays for the wallet-owned flat,
    // so the visitor's wallet never needs test tokens.
    const ata = await busy("a token account", () =>
      getOrCreateAssociatedTokenAccount(connection, manager, mint, manager.publicKey),
    );
    await busy("test money", () => mintTo(connection, manager, mint, ata.address, manager, MONTHLY_DUES));
    sig = await busy(`flat ${walletFlat.flatNo}'s dues`, () =>
      mp.methods
        .payDues(new BN(MONTHLY_DUES))
        .accountsPartial({
          payer: manager.publicKey,
          apartment,
          flat: pda.flat(apartment, walletFlat.flatNo),
          mint,
          payerToken: ata.address,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .rpc(),
    );
    log(`Dues paid for flat ${walletFlat.flatNo} (1,000 tTRY).`, sig);
  }

  log("Demo ready!");
  return demo;
}
