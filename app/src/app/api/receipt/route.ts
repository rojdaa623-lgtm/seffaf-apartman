import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import * as z from "zod/v4";
import { db, sha256Hex } from "@/lib/db";

/**
 * Receipt reading: sends the uploaded receipt photo to Claude and returns structured data.
 * The API key is read from the environment (ANTHROPIC_API_KEY).
 * Without a key it returns { configured: false } and the UI falls back to manual entry.
 *
 * The result is stored server-side under the SHA-256 of the exact bytes Claude read (the same
 * file whose hash goes on-chain), so voters see what the AI said, not what a manager claims.
 */

const ReceiptSchema = z.object({
  readable: z.boolean().describe("Whether the image really is a readable receipt or invoice"),
  vendor: z.string().describe("Seller / company name as printed"),
  receipt_number: z
    .string()
    .describe("Receipt or invoice number as printed (e.g. FİŞ NO, Fatura No); empty if none"),
  date: z.string().describe("Receipt date as YYYY-MM-DD; empty if unreadable"),
  total: z.number().describe("Grand total including VAT, in Turkish lira"),
  vat: z.number().describe("VAT (KDV) amount in Turkish lira; 0 if none"),
  category: z.enum([
    "elevator",
    "cleaning",
    "electricity",
    "water",
    "natural_gas",
    "maintenance",
    "security",
    "garden",
    "other",
  ]),
  items: z.array(z.object({ name: z.string(), amount: z.number() })),
  description: z.string().describe("One-sentence English description of the expense for residents"),
  e_invoice_qr: z.boolean().describe("Whether an e-Arşiv / e-Fatura QR code is visible"),
  warnings: z
    .array(z.string())
    .describe("Inconsistencies residents should look at before voting; empty list if none"),
});

export type ReceiptData = z.infer<typeof ReceiptSchema>;

const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
type MediaType = (typeof MEDIA_TYPES)[number];

/** ~1600px JPEG is well under this; anything bigger is not a downscaled receipt photo. */
const MAX_BASE64_CHARS = 3_000_000;

// Basic abuse protection (per server instance): 10 receipt reads per IP per hour,
// so a public demo cannot drain the API credit.
const READS_PER_HOUR = 10;
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= READS_PER_HOUR) return true;
  hits.set(ip, [...recent, now]);
  return false;
}

export async function POST(request: Request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return Response.json({ configured: false });
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (rateLimited(ip)) {
    return Response.json(
      { configured: true, error: "Too many receipt reads from this network. Please try again later." },
      { status: 429 },
    );
  }

  let body: { imageBase64?: string; mediaType?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }
  if (
    !body.imageBase64 ||
    body.imageBase64.length > MAX_BASE64_CHARS ||
    !MEDIA_TYPES.includes(body.mediaType as MediaType)
  ) {
    return Response.json({ error: "Invalid image" }, { status: 400 });
  }

  const fileHash = sha256Hex(Buffer.from(body.imageBase64, "base64"));
  const today = new Date().toISOString().slice(0, 10);
  const client = new Anthropic({ apiKey });

  try {
    const message = await client.beta.messages.parse({
      model: process.env.AI_MODEL || "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system:
        "You read receipts and invoices for an apartment-building management app in Turkey. " +
        "The building manager uploads a photo of an expense receipt; what you extract is shown " +
        "to the residents who must approve the payment. So only report what is actually printed " +
        "on the receipt and never present a guess as fact. Leave unreadable fields empty (or 0) " +
        "and mention it in the warnings. Raise a warning when: line items do not add up to the " +
        "total, the receipt date is more than 60 days before today or in the future, the receipt " +
        "is handwritten or shows erasures/corrections, it contains items unrelated to building " +
        "expenses, or the image is not a receipt. Receipts are usually in Turkish; write the " +
        "description and warnings in short, plain English.",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: {
                type: "base64",
                media_type: body.mediaType as MediaType,
                data: body.imageBase64,
              },
            },
            { type: "text", text: `Today's date: ${today}. Read this receipt.` },
          ],
        },
      ],
      output_config: { format: zodOutputFormat(ReceiptSchema) },
    });

    if (message.stop_reason === "refusal") {
      return Response.json({ configured: true, error: "Could not read the receipt (the model declined)." });
    }
    if (!message.parsed_output) {
      return Response.json({ configured: true, error: "Could not read the receipt." });
    }
    const store = db();
    if (store) {
      try {
        await store.ready;
        await store.sql`
          INSERT INTO receipts (hash, ai_info)
          VALUES (${fileHash}, ${JSON.stringify(message.parsed_output)}::jsonb)
          ON CONFLICT (hash) DO UPDATE SET ai_info = COALESCE(receipts.ai_info, EXCLUDED.ai_info)`;
      } catch {
        /* the reading is still returned; voters just won't see an attested AI summary */
      }
    }
    return Response.json({ configured: true, receipt: message.parsed_output, hash: fileHash });
  } catch (error) {
    let msg = "The receipt-reading service is unreachable.";
    if (error instanceof Anthropic.AuthenticationError) msg = "The API key is invalid.";
    else if (error instanceof Anthropic.RateLimitError) msg = "Too many requests, please try again shortly.";
    else if (error instanceof Anthropic.BadRequestError) msg = `Bad request: ${error.message}`;
    else if (error instanceof Anthropic.APIError) msg = `API error (${error.status}).`;
    return Response.json({ configured: true, error: msg }, { status: 502 });
  }
}
