import { HASH_RE, db, sha256Hex } from "@/lib/db";

/**
 * Off-chain receipt files, keyed by the SHA-256 that is stored on-chain in each proposal.
 *
 * GET  /api/receipts?h=<hash>,<hash>  -> { configured, receipts: { [hash]: { info?, hasOriginal } } }
 *      `info` is the AI reading written by the server itself (see /api/receipt), never by clients.
 * GET  /api/receipts?original=<hash>  -> { configured, original: "data:image/jpeg;base64,..." | null }
 * POST /api/receipts { hash, original } stores the receipt file only if SHA-256(file) === hash.
 *
 * Without DATABASE_URL every call returns { configured: false } and the UI falls back to
 * browser storage.
 */

const DATA_URL_PREFIX = "data:image/jpeg;base64,";
/** Normalised receipts are ~2000px JPEGs (well under 1 MB); this also stays under Vercel's body limit. */
const MAX_ORIGINAL_CHARS = 3_500_000;

export async function GET(request: Request) {
  const store = db();
  if (!store) return Response.json({ configured: false, receipts: {} });
  const params = new URL(request.url).searchParams;

  try {
    await store.ready;
    const one = params.get("original");
    if (one !== null) {
      if (!HASH_RE.test(one)) return Response.json({ error: "Invalid hash" }, { status: 400 });
      const rows = (await store.sql`SELECT original FROM receipts WHERE hash = ${one}`) as { original: string | null }[];
      return Response.json({ configured: true, original: rows[0]?.original ?? null });
    }

    const hashes = (params.get("h") ?? "")
      .split(",")
      .filter((h) => HASH_RE.test(h))
      .slice(0, 100);
    if (hashes.length === 0) return Response.json({ configured: true, receipts: {} });
    const rows = (await store.sql`
      SELECT hash, ai_info, original IS NOT NULL AS has_original
      FROM receipts WHERE hash = ANY(${hashes})`) as { hash: string; ai_info: unknown; has_original: boolean }[];
    const receipts = Object.fromEntries(
      rows.map((r) => [r.hash, { info: r.ai_info ?? undefined, hasOriginal: r.has_original }]),
    );
    return Response.json({ configured: true, receipts });
  } catch {
    return Response.json({ configured: true, receipts: {}, error: "Database read failed" }, { status: 502 });
  }
}

export async function POST(request: Request) {
  const store = db();
  if (!store) return Response.json({ configured: false });

  let body: { hash?: string; original?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }
  if (!body.hash || !HASH_RE.test(body.hash)) {
    return Response.json({ error: "Invalid hash" }, { status: 400 });
  }
  if (
    typeof body.original !== "string" ||
    !body.original.startsWith(DATA_URL_PREFIX) ||
    body.original.length > MAX_ORIGINAL_CHARS
  ) {
    return Response.json({ error: "Invalid receipt file" }, { status: 400 });
  }
  // The file must be exactly the one whose fingerprint is (or will be) on-chain.
  const bytes = Buffer.from(body.original.slice(DATA_URL_PREFIX.length), "base64");
  if (sha256Hex(bytes) !== body.hash) {
    return Response.json({ error: "File does not match the hash" }, { status: 400 });
  }

  try {
    await store.ready;
    await store.sql`
      INSERT INTO receipts (hash, original)
      VALUES (${body.hash}, ${body.original})
      ON CONFLICT (hash) DO UPDATE SET original = COALESCE(receipts.original, EXCLUDED.original)`;
    return Response.json({ configured: true });
  } catch {
    return Response.json({ error: "Database write failed" }, { status: 502 });
  }
}
