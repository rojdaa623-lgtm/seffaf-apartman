"use client";

import { Buffer } from "buffer";
if (typeof globalThis.Buffer === "undefined") {
  (globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
}

import { AnchorProvider, BN, Program } from "@anchor-lang/core";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";

import idlJson from "./idl.json";
import type { SeffafApartman } from "./idl-types";

export const RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "http://localhost:8899";
export const IS_LOCAL = RPC_URL.includes("localhost") || RPC_URL.includes("127.0.0.1");
export const PROGRAM_ID = new PublicKey(idlJson.address);

/** tTRY 2 ondalıklı: 1 tTRY = 100 kuruş. */
export const DECIMALS = 2;
export const KURUS = 100;

export const connection = new Connection(RPC_URL, "confirmed");

// ---------------------------------------------------------------------------
// Cüzdan: demo modunda her rol bir yerel anahtar çiftidir.
// ---------------------------------------------------------------------------

function keypairWallet(kp: Keypair) {
  return {
    publicKey: kp.publicKey,
    payer: kp,
    async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
      if (tx instanceof VersionedTransaction) tx.sign([kp]);
      else tx.partialSign(kp);
      return tx;
    },
    async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> {
      for (const tx of txs) {
        if (tx instanceof VersionedTransaction) tx.sign([kp]);
        else tx.partialSign(kp);
      }
      return txs;
    },
  };
}

export function programFor(kp: Keypair): Program<SeffafApartman> {
  const provider = new AnchorProvider(connection, keypairWallet(kp), {
    commitment: "confirmed",
  });
  return new Program<SeffafApartman>(idlJson as SeffafApartman, provider);
}

// ---------------------------------------------------------------------------
// PDA'lar (kontrattaki tohumlarla birebir aynı)
// ---------------------------------------------------------------------------

const u16le = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const u64le = (n: number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

export const pda = {
  apartment: (creator: PublicKey) =>
    PublicKey.findProgramAddressSync([Buffer.from("apartment"), creator.toBuffer()], PROGRAM_ID)[0],
  vault: (apartment: PublicKey) =>
    PublicKey.findProgramAddressSync([Buffer.from("vault"), apartment.toBuffer()], PROGRAM_ID)[0],
  flat: (apartment: PublicKey, flatNo: number) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("flat"), apartment.toBuffer(), u16le(flatNo)],
      PROGRAM_ID,
    )[0],
  proposal: (apartment: PublicKey, id: number) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("proposal"), apartment.toBuffer(), u64le(id)],
      PROGRAM_ID,
    )[0],
  vote: (proposal: PublicKey, flatNo: number) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("vote"), proposal.toBuffer(), u16le(flatNo)],
      PROGRAM_ID,
    )[0],
};

// ---------------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------------

export function explorerTx(sig: string): string {
  const cluster = IS_LOCAL
    ? `cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`
    : "cluster=devnet";
  return `https://explorer.solana.com/tx/${sig}?${cluster}`;
}

export function explorerAddress(addr: string): string {
  const cluster = IS_LOCAL
    ? `cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`
    : "cluster=devnet";
  return `https://explorer.solana.com/address/${addr}?${cluster}`;
}

export function short(pk: PublicKey | string): string {
  const s = typeof pk === "string" ? pk : pk.toBase58();
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

export function formatTry(kurus: number | bigint | BN): string {
  const n = BN.isBN(kurus) ? Number(kurus.toString()) : Number(kurus);
  return (
    (n / KURUS).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
    " tTRY"
  );
}

export async function airdrop(to: PublicKey, sol: number) {
  const sig = await connection.requestAirdrop(to, sol * LAMPORTS_PER_SOL);
  const bh = await connection.getLatestBlockhash();
  await connection.confirmTransaction({ signature: sig, ...bh }, "confirmed");
}

export async function tokenBalance(account: PublicKey): Promise<number> {
  try {
    const res = await connection.getTokenAccountBalance(account);
    return Number(res.value.amount);
  } catch {
    return 0;
  }
}

/** Anchor/Solana hata mesajını okunabilir hâle getirir. */
export function explainError(e: unknown): string {
  const err = e as { error?: { errorMessage?: string; errorCode?: { code?: string } }; logs?: string[]; message?: string };
  if (err?.error?.errorMessage) return `${err.error.errorCode?.code}: ${err.error.errorMessage}`;
  const logs: string[] = err?.logs ?? [];
  const anchorLine = logs.find((l) => l.includes("Error Message:"));
  if (anchorLine) return anchorLine.split("Error Message:")[1].trim();
  const msg = err?.message ?? String(e);
  if (msg.includes("already in use")) return "Bu kayit zaten var (ornegin ayni daire ikinci kez oy veremez).";
  if (msg.includes("owner does not match")) return "Reddedildi: kasanin sahibi bu cuzdan degil.";
  return msg;
}

export {
  BN,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  TOKEN_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  sendAndConfirmTransaction,
};
