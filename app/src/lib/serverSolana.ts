/**
 * Server-only helpers for the sponsor wallet (used by /api/fund and /api/sponsor).
 * Never import this from a client component: it reads the sponsor's secret key.
 */

import { Connection, Keypair } from "@solana/web3.js";

/**
 * The sponsor wallet: SPONSOR_SECRET_KEY is its secret key as a JSON number array.
 * Devnet only: a wallet holding anything of real value must NEVER be used here.
 */
export function sponsor(): Keypair | null {
  const raw = process.env.SPONSOR_SECRET_KEY;
  if (!raw) return null;
  try {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  } catch {
    return null;
  }
}

/** RPC used by the server. SOLANA_RPC_URL can point somewhere else than the browser's RPC. */
export function rpcUrl(): string {
  return process.env.SOLANA_RPC_URL || process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";
}

export function serverConnection(): Connection {
  return new Connection(rpcUrl(), "confirmed");
}

/** Simple per-instance rate limit: at most `max` calls per key per hour. */
export function rateLimiter(max: number) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => now - t < 60 * 60 * 1000);
    if (recent.length >= max) return true;
    hits.set(key, [...recent, now]);
    return false;
  };
}

export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

/**
 * Looks a signature up for up to ~30 s; true once it is confirmed without an error.
 * On a congested network the normal confirmation can time out ("block height exceeded")
 * although the transaction landed, so this is checked before reporting a failure.
 */
export async function landed(connection: Connection, signature: string): Promise<boolean> {
  for (let i = 0; i < 10; i++) {
    try {
      const { value } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
      const s = value[0];
      if (s?.err) return false;
      if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return true;
    } catch {
      /* rate-limited: try again */
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}

/** Base58 (Bitcoin alphabet), as Solana writes transaction signatures. */
export function bs58encode(bytes: Uint8Array): string {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const B256 = BigInt(256);
  const B58 = BigInt(58);
  const ZERO = BigInt(0);
  let n = ZERO;
  for (const b of bytes) n = n * B256 + BigInt(b);
  let out = "";
  while (n > ZERO) {
    out = ALPHABET[Number(n % B58)] + out;
    n /= B58;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}
