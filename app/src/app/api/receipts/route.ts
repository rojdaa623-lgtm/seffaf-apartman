import { neon } from "@neondatabase/serverless";

/**
 * Receipt previews and AI summaries (off-chain).
 * Only the receipt's SHA-256 hash lives on-chain; the image and extracted data are stored
 * here, keyed by that hash, so every device sees the same receipt. Anyone can re-hash the
 * image and compare it with the on-chain value.
 *
 * Config: DATABASE_URL (Neon). Without it this returns { configured: false } and the
 * UI uses browser storage only.
 */

const HASH_RE = /^[0-9a-f]{64}$/;
const MAX_THUMB_BYTES = 300_000;

let tableReady: Promise<unknown> | null = null;

function db() {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  const sql = neon(url);
  tableReady ??= sql`
    CREATE TABLE IF NOT EXISTS receipts (
      hash TEXT PRIMARY KEY,
      thumb TEXT NOT NULL,
      info JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  return sql;
}

/** GET /api/receipts?h=<hash>,<hash>  ->  { configured, receipts: { [hash]: { thumb, info } } } */
export async function GET(request: Request) {
  const sql = db();
  if (!sql) return Response.json({ configured: false, receipts: {} });

  const hashes = (new URL(request.url).searchParams.get("h") ?? "")
    .split(",")
    .filter((h) => HASH_RE.test(h))
    .slice(0, 100);
  if (hashes.length === 0) return Response.json({ configured: true, receipts: {} });

  try {
    await tableReady;
    const rows = (await sql`SELECT hash, thumb, info FROM receipts WHERE hash = ANY(${hashes})`) as {
      hash: string;
      thumb: string;
      info: unknown;
    }[];
    const receipts = Object.fromEntries(rows.map((r) => [r.hash, { thumb: r.thumb, info: r.info ?? undefined }]));
    return Response.json({ configured: true, receipts });
  } catch {
    return Response.json({ configured: true, receipts: {}, error: "Database read failed" }, { status: 502 });
  }
}

/** POST /api/receipts  { hash, thumb, info? } */
export async function POST(request: Request) {
  const sql = db();
  if (!sql) return Response.json({ configured: false });

  const body = (await request.json()) as { hash?: string; thumb?: string; info?: unknown };
  if (!body.hash || !HASH_RE.test(body.hash)) {
    return Response.json({ error: "Invalid hash" }, { status: 400 });
  }
  if (!body.thumb?.startsWith("data:image/jpeg;base64,") || body.thumb.length > MAX_THUMB_BYTES) {
    return Response.json({ error: "Invalid preview" }, { status: 400 });
  }

  try {
    await tableReady;
    // A hash is never overwritten: the first stored receipt wins.
    await sql`
      INSERT INTO receipts (hash, thumb, info)
      VALUES (${body.hash}, ${body.thumb}, ${JSON.stringify(body.info ?? null)}::jsonb)
      ON CONFLICT (hash) DO NOTHING`;
    return Response.json({ configured: true });
  } catch {
    return Response.json({ error: "Database write failed" }, { status: 502 });
  }
}
