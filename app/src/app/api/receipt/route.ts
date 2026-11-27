import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import * as z from "zod/v4";

/**
 * Fiş okuma: yüklenen fiş fotoğrafını Claude'a gönderir ve yapılandırılmış bilgi döndürür.
 * API anahtarı proje kökündeki .env dosyasından okunur (ANTHROPIC_API_KEY).
 * Anahtar yoksa { configured: false } döner; arayüz elle girişe geçer.
 */

const ReceiptSchema = z.object({
  okunabilir: z.boolean().describe("Görsel gerçekten okunabilir bir fiş/fatura mı"),
  firma: z.string().describe("Satıcı firma adı"),
  tarih: z.string().describe("Fiş tarihi, YYYY-MM-DD biçiminde; okunamıyorsa boş"),
  toplam_tutar: z.number().describe("KDV dahil toplam tutar, TL"),
  kdv: z.number().describe("KDV tutarı, TL; yoksa 0"),
  kategori: z.enum([
    "asansor",
    "temizlik",
    "elektrik",
    "su",
    "dogalgaz",
    "bakim_onarim",
    "guvenlik",
    "bahce",
    "diger",
  ]),
  kalemler: z.array(z.object({ ad: z.string(), tutar: z.number() })),
  aciklama: z.string().describe("Sakinlerin göreceği tek cümlelik harcama açıklaması"),
  e_arsiv_karekod_var: z.boolean().describe("Fişte e-Arşiv/e-Fatura karekodu görünüyor mu"),
  suphe_uyarilari: z
    .array(z.string())
    .describe("Sakinlerin dikkat etmesi gereken tutarsızlıklar; yoksa boş liste"),
});

export type ReceiptData = z.infer<typeof ReceiptSchema>;

const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
type MediaType = (typeof MEDIA_TYPES)[number];

export async function POST(request: Request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return Response.json({ configured: false });
  }

  const body = (await request.json()) as { imageBase64?: string; mediaType?: string };
  if (!body.imageBase64 || !MEDIA_TYPES.includes(body.mediaType as MediaType)) {
    return Response.json({ error: "Geçersiz görsel" }, { status: 400 });
  }

  const today = new Date().toISOString().slice(0, 10);
  const client = new Anthropic({ apiKey });

  try {
    const message = await client.beta.messages.parse({
      model: process.env.AI_MODEL || "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system:
        "Bir apartman yönetim uygulamasında fiş ve fatura okuyorsun. " +
        "Yönetici bir gider fişinin fotoğrafını yükler; senin çıkardığın bilgiler, " +
        "harcamayı onaylayacak olan daire sakinlerine gösterilir. Bu yüzden yalnızca " +
        "fişte gerçekten yazanı aktar, tahmin ettiğin bir değeri kesinmiş gibi yazma. " +
        "Okuyamadığın alanı boş bırak veya 0 yaz ve bunu şüphe uyarılarında belirt. " +
        "Şüphe uyarıları: kalemlerin toplamı genel toplamla tutmuyorsa, fiş tarihi " +
        "bugünden 60 günden eskiyse veya gelecekteyse, fiş el yazısıysa ya da " +
        "silinti/düzeltme içeriyorsa, apartman gideriyle ilgisiz kalemler varsa, " +
        "görsel bir fiş değilse. Uyarıları kısa ve Türkçe yaz.",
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
            { type: "text", text: `Bugünün tarihi: ${today}. Bu fişi oku.` },
          ],
        },
      ],
      output_config: { format: zodOutputFormat(ReceiptSchema) },
    });

    if (message.stop_reason === "refusal") {
      return Response.json({ configured: true, error: "Fiş okunamadı (model reddetti)." });
    }
    if (!message.parsed_output) {
      return Response.json({ configured: true, error: "Fiş okunamadı." });
    }
    return Response.json({ configured: true, receipt: message.parsed_output });
  } catch (error) {
    let msg = "Fiş okuma servisine ulaşılamadı.";
    if (error instanceof Anthropic.AuthenticationError) msg = "API anahtarı geçersiz.";
    else if (error instanceof Anthropic.RateLimitError) msg = "Çok fazla istek, biraz sonra tekrar deneyin.";
    else if (error instanceof Anthropic.BadRequestError) msg = `İstek hatalı: ${error.message}`;
    else if (error instanceof Anthropic.APIError) msg = `API hatası (${error.status}).`;
    return Response.json({ configured: true, error: msg }, { status: 502 });
  }
}
