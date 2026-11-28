import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";

import { bs58encode, clientIp, landed, rateLimiter, serverConnection, sponsor } from "@/lib/serverSolana";

/**
 * Funds the demo manager account at setup.
 * Devnet airdrops are heavily rate-limited, so a server-side "sponsor" wallet sends the SOL the
 * manager needs for rent (apartment, vault, mint, flats, token accounts, proposals).
 * Residents get nothing: every later transaction fee is paid by the sponsor (see /api/sponsor).
 */

const MANAGER_SOL = 0.15;

// Basic abuse protection (per server instance): 3 setups per IP per hour.
const limited = rateLimiter(3);

export async function POST(request: Request) {
  const kp = sponsor();
  if (!kp) return Response.json({ configured: false });

  if (limited(clientIp(request))) {
    return Response.json({ error: "Too many demo setups from this network. Please try again later." }, { status: 429 });
  }

  let manager: PublicKey;
  try {
    const body = (await request.json()) as { manager?: string };
    manager = new PublicKey(body.manager ?? "");
  } catch {
    return Response.json({ error: "Invalid wallet address" }, { status: 400 });
  }

  const connection = serverConnection();
  const lamports = Math.round(MANAGER_SOL * LAMPORTS_PER_SOL);
  const balance = await connection.getBalance(kp.publicKey);
  if (balance < lamports + 0.05 * LAMPORTS_PER_SOL) {
    return Response.json(
      { error: `The sponsor wallet is out of devnet SOL (${(balance / LAMPORTS_PER_SOL).toFixed(3)} SOL left).` },
      { status: 503 },
    );
  }

  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: manager, lamports }));
  try {
    const signature = await sendAndConfirmTransaction(connection, tx, [kp], { commitment: "confirmed" });
    return Response.json({ configured: true, signature });
  } catch (e) {
    // The transfer may have landed although the confirmation timed out: check before failing,
    // so SOL already sent is not wasted by a retry with fresh wallets.
    const signature = tx.signature ? bs58encode(tx.signature) : null;
    if (signature && (await landed(connection, signature))) {
      return Response.json({ configured: true, signature });
    }
    return Response.json({ error: `Could not send SOL: ${(e as Error).message}` }, { status: 502 });
  }
}
