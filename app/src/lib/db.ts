import { createHash } from "node:crypto";
import { type NeonQueryFunction, neon } from "@neondatabase/serverless";

/**
 * Off-chain receipt store (Neon Postgres), server side only.
 *
 * Trust rules:
 * - `original` is the exact receipt file whose SHA-256 is on-chain. It is accepted only if its
 *   hash matches the key, so nobody can store a different image under a proposal's hash.
 * - `ai_info` is written only by the server, right after Claude read the file with that hash,
 *   so a manager can't edit what the AI said.
 * - Everything else voters see (thumbnail, e-invoice checks) is derived in their own browser
 *   from the verified original.
 */

type Sql = NeonQueryFunction<false, false>;
let ready: Promise<void> | null = null;

export function db(): { sql: Sql; ready: Promise<void> } | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  const sql = neon(url);
  ready ??= (async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS receipts (
        hash TEXT PRIMARY KEY,
        thumb TEXT,
        info JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await sql`ALTER TABLE receipts ALTER COLUMN thumb DROP NOT NULL`;
    await sql`ALTER TABLE receipts ADD COLUMN IF NOT EXISTS original TEXT`;
    await sql`ALTER TABLE receipts ADD COLUMN IF NOT EXISTS ai_info JSONB`;
  })().catch((e) => {
    ready = null; // retry on the next request
    throw e;
  });
  return { sql, ready };
}

export const HASH_RE = /^[0-9a-f]{64}$/;

export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}
