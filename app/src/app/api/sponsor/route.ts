import {
  ComputeBudgetProgram,
  PublicKey,
  SystemInstruction,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";

import idl from "@/lib/idl.json";
import { bs58encode, clientIp, landed, rateLimiter, serverConnection, sponsor } from "@/lib/serverSolana";

/**
 * Gasless transactions: the sponsor wallet pays the network fee of residents' and the manager's
 * transactions, so nobody pays anything from their own wallet.
 *
 * The browser builds the transaction with the sponsor as fee payer, the user signs it in their
 * wallet, and this route adds the sponsor's signature and sends it. To keep the sponsor from being
 * drained, a transaction is only co-signed when:
 *  - it calls the Şeffaf Apartman program (pay dues, propose, vote, execute, withdraw);
 *  - every other instruction belongs to the token, associated-token or compute-budget programs
 *    (or Phantom's Lighthouse guard instructions);
 *  - the sponsor's address appears in no instruction at all, except one System transfer that
 *    refunds exactly a vote record's rent to the voter, immediately followed by that voter's vote
 *    (the program makes the voter pay that rent; the refund makes the vote free for them).
 */

const PROGRAM_ID = new PublicKey(idl.address);
const LIGHTHOUSE_ID = new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
const VOTE_RECORD_SPACE = 8 + 32 + 2 + 32 + 1 + 8 + 1; // see VoteRecord in anchor/.../state.rs

const disc = (name: string) => Buffer.from(idl.instructions.find((i) => i.name === name)!.discriminator);
const SPONSORED = ["pay_dues", "create_proposal", "cast_vote", "execute_proposal", "cancel_proposal"].map(disc);
const CAST_VOTE = disc("cast_vote");

const limited = rateLimiter(120);
let voteRent: number | null = null;

export async function GET() {
  const kp = sponsor();
  return Response.json(kp ? { configured: true, publicKey: kp.publicKey.toBase58() } : { configured: false });
}

function startsWith(data: Buffer, prefix: Buffer) {
  return data.length >= 8 && data.subarray(0, 8).equals(prefix);
}

/** Returns a reason when the transaction must not be sponsored, or null when it is fine. */
function reject(tx: Transaction, payer: PublicKey, rent: number): string | null {
  if (!tx.feePayer?.equals(payer)) return "The fee payer must be the sponsor.";
  const ixs: TransactionInstruction[] = tx.instructions;
  if (ixs.length === 0 || ixs.length > 8) return "Unexpected number of instructions.";
  if (!ixs.some((ix) => ix.programId.equals(PROGRAM_ID) && SPONSORED.some((d) => startsWith(ix.data, d)))) {
    return "Only Şeffaf Apartman actions are sponsored.";
  }
  let refunds = 0;
  for (let i = 0; i < ixs.length; i++) {
    const ix = ixs[i];
    if (ix.programId.equals(SystemProgram.programId)) {
      // The only allowed System instruction: sponsor -> voter, exactly the vote record's rent,
      // followed by that voter's cast_vote.
      let ok = false;
      try {
        if (SystemInstruction.decodeInstructionType(ix) === "Transfer") {
          const t = SystemInstruction.decodeTransfer(ix);
          const next = ixs[i + 1];
          ok =
            t.fromPubkey.equals(payer) &&
            Number(t.lamports) === rent &&
            !!next &&
            next.programId.equals(PROGRAM_ID) &&
            startsWith(next.data, CAST_VOTE) &&
            next.keys[0]?.pubkey.equals(t.toPubkey) &&
            next.keys[0]?.isSigner;
        }
      } catch {
        ok = false;
      }
      if (!ok || ++refunds > 1) return "Unexpected System instruction.";
      continue;
    }
    const allowed =
      ix.programId.equals(PROGRAM_ID) ||
      ix.programId.equals(TOKEN_PROGRAM_ID) ||
      ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID) ||
      ix.programId.equals(ComputeBudgetProgram.programId) ||
      ix.programId.equals(LIGHTHOUSE_ID);
    if (!allowed) return `Program ${ix.programId.toBase58()} is not sponsored.`;
    if (ix.programId.equals(PROGRAM_ID) && !SPONSORED.some((d) => startsWith(ix.data, d))) {
      return "This program action is not sponsored.";
    }
    if (ix.keys.some((k) => k.pubkey.equals(payer))) return "The sponsor cannot be used inside an instruction.";
  }
  return null;
}

export async function POST(request: Request) {
  const kp = sponsor();
  if (!kp) return Response.json({ error: "The sponsor wallet is not configured (SPONSOR_SECRET_KEY)." }, { status: 503 });
  if (limited(clientIp(request))) {
    return Response.json({ error: "Too many transactions from this network. Please try again later." }, { status: 429 });
  }

  let tx: Transaction;
  try {
    const body = (await request.json()) as { tx?: string };
    tx = Transaction.from(Buffer.from(body.tx ?? "", "base64"));
  } catch {
    return Response.json({ error: "Invalid transaction." }, { status: 400 });
  }

  const connection = serverConnection();
  if (voteRent === null) voteRent = await connection.getMinimumBalanceForRentExemption(VOTE_RECORD_SPACE);
  const why = reject(tx, kp.publicKey, voteRent);
  if (why) return Response.json({ error: `Not sponsored: ${why}` }, { status: 400 });

  tx.partialSign(kp);
  if (!tx.verifySignatures()) return Response.json({ error: "The transaction is missing a signature." }, { status: 400 });

  const signature = bs58encode(tx.signature!);
  try {
    await connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
  } catch (e) {
    // Preflight failed: the program rejected it. Pass the logs on so the app can explain why.
    const err = e as { message?: string; logs?: string[]; transactionLogs?: string[] };
    return Response.json(
      { error: err.message ?? String(e), logs: err.logs ?? err.transactionLogs ?? [] },
      { status: 422 },
    );
  }
  if (await landed(connection, signature)) return Response.json({ signature });
  return Response.json({ error: "The network did not confirm the transaction in time. Please try again." }, { status: 504 });
}
