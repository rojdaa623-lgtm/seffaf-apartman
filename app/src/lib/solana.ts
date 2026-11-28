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

/** tTRY has 2 decimals: 1 tTRY = 100 kuruş (cents). */
export const DECIMALS = 2;
export const KURUS = 100;

export const connection = new Connection(RPC_URL, "confirmed");

// ---------------------------------------------------------------------------
// Wallet: in demo mode every role is a local keypair.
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

/** A browser wallet such as Phantom or Solflare, as injected into the page. */
type InjectedWallet = {
  connect: () => Promise<{ publicKey: { toBase58(): string } }>;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
  signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]>;
};

function injectedWallet(): InjectedWallet | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    phantom?: { solana?: InjectedWallet };
    solflare?: InjectedWallet;
    solana?: InjectedWallet;
  };
  return w.phantom?.solana ?? w.solflare ?? w.solana ?? null;
}

/**
 * Connects the visitor's own wallet and returns a program client that asks THAT wallet to sign.
 * The app never sees the wallet's private key: every transaction is approved in the wallet.
 */
export async function connectBrowserWallet(): Promise<{ publicKey: PublicKey; program: Program<SeffafApartman> }> {
  const w = injectedWallet();
  if (!w) throw new Error("No Solana wallet found in this browser. Install Phantom and set it to Devnet.");
  const { publicKey: raw } = await w.connect();
  const publicKey = new PublicKey(raw.toBase58());
  const wallet = {
    publicKey,
    signTransaction: <T extends Transaction | VersionedTransaction>(tx: T) => w.signTransaction(tx),
    signAllTransactions: <T extends Transaction | VersionedTransaction>(txs: T[]) => w.signAllTransactions(txs),
  };
  const provider = new AnchorProvider(connection, wallet, { commitment: "confirmed" });
  return { publicKey, program: new Program<SeffafApartman>(idlJson as SeffafApartman, provider) };
}

export function programFor(kp: Keypair): Program<SeffafApartman> {
  const provider = new AnchorProvider(connection, keypairWallet(kp), {
    commitment: "confirmed",
  });
  return new Program<SeffafApartman>(idlJson as SeffafApartman, provider);
}

// ---------------------------------------------------------------------------
// PDAs (same seeds as the on-chain program)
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
// Helpers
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
    (n / KURUS).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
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

/** Human-readable text for the program's error codes (see anchor/.../error.rs). */
const PROGRAM_ERRORS: Record<string, string> = {
  NotManager: "Only the manager can do this",
  NotAuthorized: "Only the manager or a flat owner can do this",
  SetupLocked: "Setup is locked: no new flats can be registered; changes need a vote",
  SetupNotLocked: "Setup has not been locked yet",
  InvalidFlatNumber: "Invalid flat number",
  FlatsNotAllRegistered: "All flats must be registered before setup can be locked",
  InvalidTotalFlats: "Invalid total number of flats",
  InvalidVotingPeriod: "Invalid voting period",
  NameTooLong: "Apartment name is too long",
  DescriptionTooLong: "Description is too long",
  InvalidAmount: "Amount must be greater than zero",
  InsufficientVaultBalance: "Not enough money in the vault",
  InvalidOwner: "Invalid wallet address",
  ReceiptRequired: "A payment proposal requires a receipt hash",
  NotFlatOwner: "You are not the owner of this flat",
  ProposalNotActive: "The proposal is not active",
  VotingClosed: "Voting period has ended",
  ThresholdNotReached: "Not enough approvals: more than half of the flats must approve",
  MissingAccount: "A required account is missing",
  AccountMismatch: "Account does not belong to this apartment or is not the expected one",
  RecipientMismatch: "Recipient account does not match the proposal's recipient",
  CannotCancel: "You cannot close this proposal (not yours, or voting has not ended)",
  MathOverflow: "Arithmetic overflow",
};

/** Turns an Anchor/Solana error into a readable English message. */
export function explainError(e: unknown): string {
  const err = e as { error?: { errorMessage?: string; errorCode?: { code?: string } }; logs?: string[]; message?: string };
  const code = err?.error?.errorCode?.code;
  if (code) return `${code}: ${PROGRAM_ERRORS[code] ?? err.error?.errorMessage ?? ""}`;
  const logs: string[] = err?.logs ?? [];
  const codeLine = logs.find((l) => l.includes("Error Code:"));
  if (codeLine) {
    const c = codeLine.split("Error Code:")[1].trim().split(".")[0];
    if (PROGRAM_ERRORS[c]) return `${c}: ${PROGRAM_ERRORS[c]}`;
  }
  const msg = err?.message ?? String(e);
  if (msg.includes("already in use")) return "This record already exists (e.g. a flat cannot vote twice).";
  if (msg.includes("owner does not match")) return "Rejected: this wallet is not the vault's owner.";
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
