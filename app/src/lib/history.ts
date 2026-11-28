"use client";

/**
 * Completed transactions of the shared vault, read straight from the chain: every dues payment
 * into the vault and every approved payment out of it, with its date and amount.
 * Nothing here comes from the app's own records, so anyone can check it on a block explorer.
 *
 * Public test-network RPCs rate-limit hard (HTTP 429), so transactions are read one at a time,
 * a rate-limited read stops the round instead of waiting, and the next poll continues where this
 * one stopped. Parsed transactions never change, so they are also kept in this browser.
 */

import { Connection, type ParsedTransactionWithMeta, type PartiallyDecodedInstruction, type PublicKey } from "@solana/web3.js";
import { PROGRAM_ID, RPC_URL } from "./solana";

export type VaultTx = {
  signature: string;
  /** Unix seconds, when the network reports it. */
  time: number | null;
  /** Change of the vault balance in kuruş: positive = money in, negative = money out. */
  delta: number;
  /** Accounts passed to the Şeffaf Apartman program, to tell which flat or proposal it was. */
  accounts: string[];
};

// Fail fast on 429 instead of web3.js's built-in exponential back-off.
const rpc = new Connection(RPC_URL, { commitment: "confirmed", disableRetryOnRateLimit: true });

const STORE_KEY = "seffaf-apartman-vault-tx-v1";
/** signature -> parsed row, or null when the transaction did not change the vault balance. */
const cache = new Map<string, VaultTx | null>(loadStore());
let inFlight: Promise<VaultTx[]> | null = null;

function loadStore(): [string, VaultTx | null][] {
  try {
    return Object.entries(JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}"));
  } catch {
    return [];
  }
}

function saveStore() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(cache)));
  } catch {
    /* storage unavailable: the cache lives for this page only */
  }
}

function parse(signature: string, tx: ParsedTransactionWithMeta | null, vault: string): VaultTx | null {
  if (!tx?.meta || tx.meta.err) return null;
  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
  const idx = keys.indexOf(vault);
  if (idx < 0) return null;
  const amount = (list: typeof tx.meta.preTokenBalances) =>
    Number(list?.find((b) => b.accountIndex === idx)?.uiTokenAmount.amount ?? 0);
  const delta = amount(tx.meta.postTokenBalances) - amount(tx.meta.preTokenBalances);
  if (delta === 0) return null;
  const accounts = tx.transaction.message.instructions
    .filter((ix): ix is PartiallyDecodedInstruction => "accounts" in ix && ix.programId.toBase58() === PROGRAM_ID.toBase58())
    .flatMap((ix) => ix.accounts.map((a) => a.toBase58()));
  return { signature, time: tx.blockTime ?? null, delta, accounts };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function load(vault: PublicKey, onProgress?: (rows: VaultTx[]) => void): Promise<VaultTx[]> {
  const v = vault.toBase58();
  const sigs = (await rpc.getSignaturesForAddress(vault, { limit: 100 }, "confirmed")).filter((s) => !s.err);
  const rows = () => sigs.map((s) => cache.get(s.signature)).filter((t): t is VaultTx => !!t);
  const todo = sigs.map((s) => s.signature).filter((s) => !cache.has(s));
  // Show what is known right away, unless nothing is parsed yet (then "No transactions" would be wrong).
  if (rows().length > 0 || todo.length === 0) onProgress?.(rows());
  for (const s of todo) {
    let tx: ParsedTransactionWithMeta | null;
    try {
      tx = await rpc.getParsedTransaction(s, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    } catch {
      break; // rate-limited: continue on the next poll
    }
    if (!tx) continue; // not visible yet on this RPC node: try again next time
    cache.set(s, parse(s, tx, v));
    saveStore();
    if (rows().length > 0) onProgress?.(rows());
    await sleep(150);
  }
  const result = rows();
  // Nothing parsed yet because the network refused: report it instead of showing an empty list.
  if (result.length === 0 && todo.some((s) => !cache.has(s))) throw new Error("Rate-limited; will retry");
  return result;
}

/** Newest first. Only signatures not seen before are fetched; partial results arrive via `onProgress`. */
export function fetchVaultHistory(vault: PublicKey, onProgress?: (rows: VaultTx[]) => void): Promise<VaultTx[]> {
  if (!inFlight) inFlight = load(vault, onProgress).finally(() => (inFlight = null));
  return inFlight;
}
