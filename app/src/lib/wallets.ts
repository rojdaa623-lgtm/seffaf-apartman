"use client";

/**
 * Browser wallet discovery and connection, without extra packages.
 *
 * Solana wallets (Phantom, Solflare, Backpack, …) announce themselves through the Wallet
 * Standard: the app dispatches `wallet-standard:app-ready` with a `register` callback, and each
 * wallet registers itself (now, or later via `wallet-standard:register-wallet`). Wallets that only
 * inject a legacy `window.*` provider are picked up as a fallback.
 *
 * The app never sees a private key: every transaction is approved and signed inside the wallet.
 */

import { Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";

const CHAIN = "solana:devnet";
const REMEMBER_KEY = "seffaf-apartman-wallet";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type StdAccount = { address: string; publicKey: Uint8Array; chains: readonly string[] };
type StdWallet = {
  name: string;
  icon: string;
  chains: readonly string[];
  accounts: readonly StdAccount[];
  features: Record<string, unknown>;
};
type StdConnect = { connect(input?: { silent?: boolean }): Promise<{ accounts: readonly StdAccount[] }> };
type StdDisconnect = { disconnect(): Promise<void> };
type StdEvents = { on(event: "change", cb: (props: { accounts?: readonly StdAccount[] }) => void): () => void };
type StdSignTx = {
  signTransaction(
    ...inputs: { account: StdAccount; transaction: Uint8Array; chain?: string }[]
  ): Promise<readonly { signedTransaction: Uint8Array }[]>;
};

type LegacyProvider = {
  isPhantom?: boolean;
  publicKey?: { toBase58(): string } | null;
  connect(opts?: { onlyIfTrusted?: boolean }): Promise<{ publicKey: { toBase58(): string } }>;
  disconnect?(): Promise<void>;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
  signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]>;
  on?(event: string, cb: (arg: unknown) => void): void;
  removeListener?(event: string, cb: (arg: unknown) => void): void;
};

export type ConnectedWallet = {
  name: string;
  icon: string;
  publicKey: PublicKey;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
  signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]>;
  disconnect(): Promise<void>;
  /** Called with the new account, or null when the wallet disconnects. Returns an unsubscribe. */
  onChange(cb: (publicKey: PublicKey | null) => void): () => void;
  /** True for the demo accounts whose keys this browser holds (test network only). */
  demo?: boolean;
};

/**
 * A demo account (manager or flat 1–5) used like a wallet: its key was created for the demo and
 * lives only in this browser, so it signs without a pop-up.
 */
export function demoWallet(kp: Keypair, name: string): ConnectedWallet {
  const sign = <T extends Transaction | VersionedTransaction>(tx: T): T => {
    if (tx instanceof VersionedTransaction) tx.sign([kp]);
    else tx.partialSign(kp);
    return tx;
  };
  return {
    name,
    icon: "",
    publicKey: kp.publicKey,
    signTransaction: async (tx) => sign(tx),
    signAllTransactions: async (txs) => txs.map(sign),
    disconnect: async () => {},
    onChange: () => () => {},
    demo: true,
  };
}

export type WalletOption = {
  name: string;
  icon: string;
  /** `silent` reconnects only if the user approved this site before; resolves null otherwise. */
  connect(silent?: boolean): Promise<ConnectedWallet | null>;
};

// ---------------------------------------------------------------------------
// Wallet Standard registry
// ---------------------------------------------------------------------------

const registered = new Set<StdWallet>();
const listeners = new Set<() => void>();
let started = false;

function emit() {
  listeners.forEach((l) => l());
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  const api = {
    register(...wallets: StdWallet[]) {
      wallets.forEach((w) => registered.add(w));
      emit();
      return () => {
        wallets.forEach((w) => registered.delete(w));
        emit();
      };
    },
  };
  window.addEventListener("wallet-standard:register-wallet", (event) => {
    try {
      (event as CustomEvent<(a: typeof api) => void>).detail(api);
    } catch {
      /* a misbehaving wallet must not break the page */
    }
  });
  try {
    window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
  } catch {
    /* ignore */
  }
}

/** Subscribes to changes in the list of available wallets. */
export function subscribeWallets(cb: () => void): () => void {
  start();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function isSolanaWallet(w: StdWallet): boolean {
  return (
    w.chains.some((c) => c.startsWith("solana:")) &&
    "standard:connect" in w.features &&
    "solana:signTransaction" in w.features
  );
}

// ---------------------------------------------------------------------------
// Connected wallet adapters
// ---------------------------------------------------------------------------

function serialize(tx: Transaction | VersionedTransaction): Uint8Array {
  return tx instanceof VersionedTransaction
    ? tx.serialize()
    : tx.serialize({ requireAllSignatures: false, verifySignatures: false });
}

function deserializeLike<T extends Transaction | VersionedTransaction>(original: T, bytes: Uint8Array): T {
  return (original instanceof VersionedTransaction ? VersionedTransaction.deserialize(bytes) : Transaction.from(bytes)) as T;
}

function fromStandard(w: StdWallet, account: StdAccount): ConnectedWallet {
  const sign = w.features["solana:signTransaction"] as StdSignTx;
  const signAll = async <T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> => {
    const outputs = await sign.signTransaction(
      ...txs.map((tx) => ({ account, transaction: serialize(tx), chain: CHAIN })),
    );
    return outputs.map((o, i) => deserializeLike(txs[i], o.signedTransaction));
  };
  return {
    name: w.name,
    icon: w.icon,
    publicKey: new PublicKey(account.publicKey),
    signTransaction: async (tx) => (await signAll([tx]))[0],
    signAllTransactions: signAll,
    disconnect: async () => {
      await (w.features["standard:disconnect"] as StdDisconnect | undefined)?.disconnect();
    },
    onChange(cb) {
      const events = w.features["standard:events"] as StdEvents | undefined;
      if (!events) return () => {};
      return events.on("change", ({ accounts }) => {
        if (!accounts) return;
        cb(accounts[0] ? new PublicKey(accounts[0].publicKey) : null);
      });
    },
  };
}

function fromLegacy(name: string, icon: string, p: LegacyProvider, raw: { toBase58(): string }): ConnectedWallet {
  return {
    name,
    icon,
    publicKey: new PublicKey(raw.toBase58()),
    signTransaction: (tx) => p.signTransaction(tx),
    signAllTransactions: (txs) => p.signAllTransactions(txs),
    disconnect: async () => {
      await p.disconnect?.();
    },
    onChange(cb) {
      const onAccount = (pk: unknown) =>
        cb(pk && typeof (pk as { toBase58?: unknown }).toBase58 === "function" ? new PublicKey((pk as { toBase58(): string }).toBase58()) : null);
      const onDisconnect = () => cb(null);
      p.on?.("accountChanged", onAccount);
      p.on?.("disconnect", onDisconnect);
      return () => {
        p.removeListener?.("accountChanged", onAccount);
        p.removeListener?.("disconnect", onDisconnect);
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

function legacyProviders(): { name: string; provider: LegacyProvider }[] {
  if (typeof window === "undefined") return [];
  const w = window as unknown as {
    phantom?: { solana?: LegacyProvider };
    solflare?: LegacyProvider;
    backpack?: LegacyProvider;
  };
  const found: { name: string; provider: LegacyProvider }[] = [];
  if (w.phantom?.solana?.isPhantom) found.push({ name: "Phantom", provider: w.phantom.solana });
  if (w.solflare) found.push({ name: "Solflare", provider: w.solflare });
  if (w.backpack) found.push({ name: "Backpack", provider: w.backpack });
  return found;
}

/** All Solana wallets available in this browser, Wallet Standard ones first. */
export function listWallets(): WalletOption[] {
  start();
  const options: WalletOption[] = [];
  for (const w of registered) {
    if (!isSolanaWallet(w)) continue;
    options.push({
      name: w.name,
      icon: w.icon,
      async connect(silent) {
        const { accounts } = await (w.features["standard:connect"] as StdConnect).connect(silent ? { silent: true } : undefined);
        const account = accounts[0] ?? w.accounts[0];
        return account ? fromStandard(w, account) : null;
      },
    });
  }
  for (const { name, provider } of legacyProviders()) {
    if (options.some((o) => o.name.toLowerCase() === name.toLowerCase())) continue;
    options.push({
      name,
      icon: "",
      async connect(silent) {
        try {
          const { publicKey } = await provider.connect(silent ? { onlyIfTrusted: true } : undefined);
          return fromLegacy(name, "", provider, publicKey);
        } catch (e) {
          if (silent) return null;
          throw e;
        }
      },
    });
  }
  return options;
}

// ---------------------------------------------------------------------------
// Remembering the last wallet (per-viewer convenience only)
// ---------------------------------------------------------------------------

export function rememberWallet(name: string | null) {
  try {
    if (name) localStorage.setItem(REMEMBER_KEY, name);
    else localStorage.removeItem(REMEMBER_KEY);
  } catch {
    /* storage unavailable: no auto-reconnect */
  }
}

export function rememberedWallet(): string | null {
  try {
    return localStorage.getItem(REMEMBER_KEY);
  } catch {
    return null;
  }
}

export function shortAddress(pk: PublicKey): string {
  const s = pk.toBase58();
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}
