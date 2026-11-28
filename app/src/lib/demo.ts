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

/** Flats in a demo building (4 approvals needed). */
export const FLAT_COUNT = 6;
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
  /**
   * residents[i] -> flat i+1. A demo key held in this browser, or null when the resident brought
   * their own wallet: the app then has no key for that flat, and only that wallet can sign for it.
   */
  residents: (Keypair | null)[];
  /** Flats registered at setup to the resident's own wallet (e.g. Phantom). */
  ownWallets: { flatNo: number; owner: PublicKey }[];
  suppliers: Supplier[];
  mint: PublicKey;
  apartment: PublicKey;
  vault: PublicKey;
};

type Stored = {
  manager: number[];
  residents: (number[] | null)[];
  ownWallets?: { flatNo: number; owner: string }[];
  /** Older demos: one optional extra flat owned by the visitor's wallet. */
  walletFlat?: { flatNo: number; owner: string };
  suppliers: { name: string; secret: number[]; tokenAccount: string }[];
  mint: string;
};

/** Number of flats in a demo building. */
export function flatCount(d: Demo): number {
  return d.residents.length;
}

const SUPPLIER_NAMES = Object.keys(SUPPLIER_CATEGORIES);

export function loadDemo(): Demo | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Stored;
    const manager = Keypair.fromSecretKey(Uint8Array.from(s.manager));
    const apartment = pda.apartment(manager.publicKey);
    const residents = s.residents.map((r) => (r ? Keypair.fromSecretKey(Uint8Array.from(r)) : null));
    const ownWallets = (s.ownWallets ?? []).map((w) => ({ flatNo: w.flatNo, owner: new PublicKey(w.owner) }));
    if (s.walletFlat) {
      // Older format: the wallet-owned flat came after the demo-key flats.
      residents[s.walletFlat.flatNo - 1] = null;
      ownWallets.push({ flatNo: s.walletFlat.flatNo, owner: new PublicKey(s.walletFlat.owner) });
    }
    return {
      manager,
      residents,
      ownWallets,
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
    residents: d.residents.map((r) => (r ? Array.from(r.secretKey) : null)),
    ownWallets: d.ownWallets.map((w) => ({ flatNo: w.flatNo, owner: w.owner.toBase58() })),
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
 * accounts -> test SOL for the manager -> tTRY token -> apartment + vault -> flats -> lock -> dues.
 *
 * `ownWallets[i]` is the wallet the resident of flat i+1 created themselves (e.g. Phantom), or
 * undefined for a demo key generated in this browser. Every flat is registered on-chain before
 * setup is locked; flats can never be added afterwards.
 */
export async function setupDemo(
  log: (msg: string, sig?: string) => void,
  ownWallets: (PublicKey | undefined)[] = [],
): Promise<Demo> {
  const totalFlats = FLAT_COUNT;
  const manager = Keypair.generate();
  const residents = Array.from({ length: totalFlats }, (_, i) => (ownWallets[i] ? null : Keypair.generate()));
  const owners = residents.map((r, i) => r?.publicKey ?? ownWallets[i]!);
  const supplierKps = SUPPLIER_NAMES.map(() => Keypair.generate());

  log("Preparing the demo accounts…");
  if (IS_LOCAL) {
    await airdrop(manager.publicKey, 20);
    for (const r of residents) if (r) await airdrop(r.publicKey, 2);
  } else {
    // Devnet: airdrops are rate-limited, so a server-side sponsor wallet sends the SOL.
    const res = await fetch("/api/fund", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Only the manager gets SOL (for rent). Residents get none: the sponsor pays the fee of
      // every later transaction.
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

  for (let i = 0; i < totalFlats; i++) {
    const flatNo = i + 1;
    sig = await busy(`flat ${flatNo}`, () =>
      mp.methods
        .registerFlat(flatNo, owners[i])
        .accountsPartial({ manager: manager.publicKey, apartment, flat: pda.flat(apartment, flatNo) })
        .rpc(),
    );
    log(residents[i] ? `Flat ${flatNo} registered.` : `Flat ${flatNo} registered to its resident's own wallet.`, sig);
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

  const demo: Demo = {
    manager,
    residents,
    ownWallets: residents.flatMap((r, i) => (r ? [] : [{ flatNo: i + 1, owner: owners[i] }])),
    suppliers,
    mint,
    apartment,
    vault,
  };
  saveDemo(demo);

  log("Residents are paying their dues…");
  for (let i = 0; i < totalFlats; i++) {
    const flatNo = i + 1;
    const r = residents[i];
    // A demo-key resident pays from their own token account. For a flat on the resident's own
    // wallet the manager pays on its behalf (anyone may), so that wallet never needs test tokens.
    const payer = r ?? manager;
    const ata = await busy("a token account", () =>
      getOrCreateAssociatedTokenAccount(connection, manager, mint, payer.publicKey),
    );
    await busy("test money", () => mintTo(connection, manager, mint, ata.address, manager, MONTHLY_DUES));
    // Residents hold no SOL: the manager's account pays the network fee of this setup step.
    sig = await busy(`flat ${flatNo}'s dues`, async () => {
      const ix = await mp.methods
        .payDues(new BN(MONTHLY_DUES))
        .accountsPartial({
          payer: payer.publicKey,
          apartment,
          flat: pda.flat(apartment, flatNo),
          mint,
          payerToken: ata.address,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .instruction();
      return sendAndConfirmTransaction(connection, new Transaction().add(ix), r ? [manager, r] : [manager]);
    });
    log(`Flat ${flatNo} paid its dues (1,000 tTRY).`, sig);
  }

  log("Demo ready!");
  return demo;
}
