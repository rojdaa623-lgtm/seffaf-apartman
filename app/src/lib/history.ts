"use client";

/**
 * Completed transactions of the shared vault, read straight from the chain: every dues payment
 * into the vault and every approved payment out of it, with its date and amount.
 * Nothing here comes from the app's own records, so anyone can check it on a block explorer.
 */

import type { ParsedTransactionWithMeta, PartiallyDecodedInstruction, PublicKey } from "@solana/web3.js";
import { PROGRAM_ID, connection } from "./solana";

export type VaultTx = {
  signature: string;
  /** Unix seconds, when the network reports it. */
  time: number | null;
  /** Change of the vault balance in kuruş: positive = money in, negative = money out. */
  delta: number;
  /** Accounts passed to the Şeffaf Apartman program, to tell which flat or proposal it was. */
  accounts: string[];
};

/** Parsed transactions never change, so each signature is looked up only once. */
const cache = new Map<string, VaultTx | null>();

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

/** Newest first. Only signatures not seen before are fetched. */
export async function fetchVaultHistory(vault: PublicKey): Promise<VaultTx[]> {
  const v = vault.toBase58();
  const sigs = (await connection.getSignaturesForAddress(vault, { limit: 100 }, "confirmed")).filter((s) => !s.err);
  const todo = sigs.map((s) => s.signature).filter((s) => !cache.has(s));
  // Small batches: public test-network RPCs rate-limit bursts.
  for (let i = 0; i < todo.length; i += 4) {
    const batch = todo.slice(i, i + 4);
    const txs = await Promise.all(
      batch.map((s) =>
        connection.getParsedTransaction(s, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => undefined),
      ),
    );
    batch.forEach((s, j) => {
      if (txs[j] !== undefined) cache.set(s, parse(s, txs[j], v)); // undefined = failed, retry later
    });
  }
  return sigs.map((s) => cache.get(s.signature)).filter((t): t is VaultTx => !!t);
}
