"use client";

/**
 * Gasless transactions from the browser: the sponsor wallet (server side, /api/sponsor) is the
 * fee payer, so the user's wallet pays nothing. The user still signs every action in their
 * wallet: the sponsor's signature only pays the fee, it cannot act for anyone.
 */

import { Buffer } from "buffer";
import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
} from "@solana/web3.js";
import { IS_LOCAL, connection } from "./solana";

export type TxSigner = {
  publicKey: PublicKey;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
};

const VOTE_RECORD_SPACE = 8 + 32 + 2 + 32 + 1 + 8 + 1; // see VoteRecord in anchor/.../state.rs

let sponsorKey: Promise<PublicKey | null> | null = null;

/** The sponsor's public key, or null when no sponsor is configured (e.g. a local validator). */
export function sponsorPublicKey(): Promise<PublicKey | null> {
  if (!sponsorKey) {
    sponsorKey = fetch("/api/sponsor")
      .then((r) => r.json())
      .then((d: { configured?: boolean; publicKey?: string }) => (d.configured && d.publicKey ? new PublicKey(d.publicKey) : null))
      .catch(() => {
        sponsorKey = null; // try again next time
        return null;
      });
  }
  return sponsorKey;
}

/**
 * The program makes a voter pay the rent of their vote record. When sponsored, this instruction
 * (placed right before the vote) refunds exactly that rent, so voting costs the voter nothing.
 */
export async function voteRentRefund(voter: PublicKey): Promise<TransactionInstruction[]> {
  const payer = await sponsorPublicKey();
  if (!payer) return [];
  const lamports = await connection.getMinimumBalanceForRentExemption(VOTE_RECORD_SPACE);
  return [SystemProgram.transfer({ fromPubkey: payer, toPubkey: voter, lamports })];
}

const PROPOSAL_SPACE = 387; // 8 + Proposal::INIT_SPACE

/**
 * A flat owner proposing a wallet change pays the proposal account's rent (program rule). When
 * sponsored, this instruction (placed right before create_proposal) refunds exactly that rent.
 */
export async function proposalRentRefund(proposer: PublicKey): Promise<TransactionInstruction[]> {
  const payer = await sponsorPublicKey();
  if (!payer) return [];
  const lamports = await connection.getMinimumBalanceForRentExemption(PROPOSAL_SPACE);
  return [SystemProgram.transfer({ fromPubkey: payer, toPubkey: proposer, lamports })];
}

/**
 * Builds a transaction from `ixs`, has `signer` (the user's wallet) and any `extra` keypairs sign
 * it, and sends it with the sponsor paying the fee. Returns the signature.
 */
export async function sendSponsored(ixs: TransactionInstruction[], signer: TxSigner, extra: Keypair[] = []): Promise<string> {
  const payer = await sponsorPublicKey();
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer ?? signer.publicKey, blockhash, lastValidBlockHeight }).add(...ixs);

  const signed = await signer.signTransaction(tx);
  for (const kp of extra) signed.partialSign(kp);

  if (!payer) {
    if (!IS_LOCAL) throw new Error("The sponsor wallet is not configured, so fees cannot be paid for you.");
    const sig = await connection.sendRawTransaction(signed.serialize());
    await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    return sig;
  }

  const res = await fetch("/api/sponsor", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tx: Buffer.from(signed.serialize({ requireAllSignatures: false, verifySignatures: false })).toString("base64"),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { signature?: string; error?: string; logs?: string[] };
  if (!res.ok || !data.signature) {
    // Keep the program logs, so explainError() can turn an error code into readable text.
    throw Object.assign(new Error(data.error ?? `Request failed (${res.status})`), { logs: data.logs ?? [] });
  }
  return data.signature;
}
