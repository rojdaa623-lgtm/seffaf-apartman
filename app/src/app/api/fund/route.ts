import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";

/**
 * "Sponsor" wallet for the devnet demo setup.
 * Devnet airdrops are heavily rate-limited, so demo wallets are funded by a sponsor wallet
 * whose secret key is kept on the server and which is topped up from a faucet.
 *
 * Config: SPONSOR_SECRET_KEY = the sponsor's secret key (JSON number array).
 * Devnet only: a wallet holding anything of real value must NEVER be used here.
 */

const MANAGER_SOL = 0.15; // rent for apartment, vault, mint, flat and proposal accounts
const RESIDENT_SOL = 0.02; // vote records and transaction fees
const MAX_RESIDENTS = 6; // 5 demo flats + an optional flat owned by the visitor's wallet

// Basic abuse protection (per server instance): 3 setups per IP per hour.
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= 3) return true;
  hits.set(ip, [...recent, now]);
  return false;
}

function sponsor(): Keypair | null {
  const raw = process.env.SPONSOR_SECRET_KEY;
  if (!raw) return null;
  try {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  } catch {
    return null;
  }
}

function rpcUrl(): string {
  return (
    process.env.SOLANA_RPC_URL ||
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ||
    "https://api.devnet.solana.com"
  );
}

export async function POST(request: Request) {
  const kp = sponsor();
  if (!kp) return Response.json({ configured: false });

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (rateLimited(ip)) {
    return Response.json({ error: "Too many demo setups from this network. Please try again later." }, { status: 429 });
  }

  let manager: PublicKey;
  let residents: PublicKey[];
  try {
    const body = (await request.json()) as { manager?: string; residents?: string[] };
    manager = new PublicKey(body.manager ?? "");
    residents = (body.residents ?? []).map((r) => new PublicKey(r));
  } catch {
    return Response.json({ error: "Invalid wallet address" }, { status: 400 });
  }
  if (residents.length > MAX_RESIDENTS) {
    return Response.json({ error: "Too many wallets" }, { status: 400 });
  }

  const connection = new Connection(rpcUrl(), "confirmed");
  const needed = (MANAGER_SOL + residents.length * RESIDENT_SOL + 0.001) * LAMPORTS_PER_SOL;
  const balance = await connection.getBalance(kp.publicKey);
  if (balance < needed) {
    return Response.json(
      { error: `The sponsor wallet is out of devnet SOL (${(balance / LAMPORTS_PER_SOL).toFixed(3)} SOL left).` },
      { status: 503 },
    );
  }

  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: kp.publicKey,
      toPubkey: manager,
      lamports: Math.round(MANAGER_SOL * LAMPORTS_PER_SOL),
    }),
    ...residents.map((r) =>
      SystemProgram.transfer({
        fromPubkey: kp.publicKey,
        toPubkey: r,
        lamports: Math.round(RESIDENT_SOL * LAMPORTS_PER_SOL),
      }),
    ),
  );

  try {
    const signature = await sendAndConfirmTransaction(connection, tx, [kp], { commitment: "confirmed" });
    return Response.json({ configured: true, signature });
  } catch (e) {
    return Response.json({ error: `Could not send SOL: ${(e as Error).message}` }, { status: 502 });
  }
}
