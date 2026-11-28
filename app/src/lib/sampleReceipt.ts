"use client";

/**
 * Generates realistic sample receipts in the browser so visitors (and judges) can try the
 * full flow without a receipt photo at hand.
 *
 * - "genuine": an e-Arşiv invoice whose QR code carries a consistent GİB payload
 *   (valid seller VKN checksum, fresh ETTN, totals matching the printed total).
 * - "fake": looks the same on paper, but its QR data was tampered with (invalid tax id,
 *   lower amount than printed), so the e-invoice checks fail.
 *
 * Every call produces a new invoice number and ETTN, so hashes and ETTNs are unique.
 */

import qrcode from "qrcode-generator";
import { vknCheckDigit } from "./einvoice";

export type SampleReceipt = {
  file: File;
  /** What is printed on it, used to pre-fill the form when AI reading is not configured. */
  vendor: string;
  totalTry: number;
  description: string;
};

function randomDigits(n: number): string {
  return Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join("");
}

function validVkn(): string {
  const first9 = "4" + randomDigits(8);
  return first9 + vknCheckDigit(first9);
}

export async function makeSampleReceipt(
  kind: "genuine" | "fake" = "genuine",
  /** Registered VKN of the elevator company, printed as the seller on the genuine invoice. */
  sellerTaxId?: string,
  /** The building's VKN, printed as the buyer on the genuine invoice. */
  buyerTaxId?: string,
): Promise<SampleReceipt> {
  const W = 600;
  const H = 900;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d")!;

  const d = new Date();
  const iso = d.toISOString().slice(0, 10);
  const date = `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
  const invoiceNo = `EAR${iso.slice(0, 4)}${randomDigits(9)}`;
  const ettn = crypto.randomUUID();
  const sellerVkn = sellerTaxId ?? validVkn();
  const vendor = "ASANSÖR BAKIM LTD. ŞTİ.";
  const items: [string, number][] = [
    ["Aylık asansör periyodik bakımı", 1000],
    ["Halat ve ray yağlama", 200],
  ];
  const sub = items.reduce((s, [, v]) => s + v, 0);
  const vat = sub * 0.2;
  const total = sub + vat;
  const tl = (n: number) => n.toLocaleString("tr-TR", { minimumFractionDigits: 2 }) + " TL";

  // GİB e-invoice QR payload. The fake one is tampered: broken tax id, smaller amount.
  const payload =
    kind === "genuine"
      ? {
          vkntckn: sellerVkn,
          avkntckn: buyerTaxId ?? "11111111111",
          senaryo: "EARSIVFATURA",
          tip: "SATIS",
          tarih: iso,
          no: invoiceNo,
          ettn,
          parabirimi: "TRY",
          malhizmettoplam: sub.toFixed(2),
          "kdvmatrah(20)": sub.toFixed(2),
          "hesaplanankdv(20)": vat.toFixed(2),
          vergidahil: total.toFixed(2),
          odenecek: total.toFixed(2),
        }
      : {
          vkntckn: "1234567891",
          avkntckn: "11111111111",
          senaryo: "EARSIVFATURA",
          tip: "SATIS",
          tarih: iso,
          no: invoiceNo,
          ettn,
          parabirimi: "TRY",
          malhizmettoplam: "1000.00",
          "kdvmatrah(20)": "1000.00",
          "hesaplanankdv(20)": "200.00",
          vergidahil: "1200.00",
          odenecek: "1200.00",
        };

  // Paper
  g.fillStyle = "#fbfaf6";
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#1f2937";
  g.textBaseline = "top";

  const center = (t: string, y: number, font: string) => {
    g.font = font;
    g.fillText(t, (W - g.measureText(t).width) / 2, y);
  };
  const row = (l: string, r: string, y: number, font = "20px monospace") => {
    g.font = font;
    g.fillText(l, 40, y);
    g.fillText(r, W - 40 - g.measureText(r).width, y);
  };
  const rule = (y: number) => g.fillRect(40, y, W - 80, 2);

  center(vendor, 36, "bold 28px monospace");
  center("Kadıköy / İSTANBUL", 76, "18px monospace");
  center(`V.D. Kadıköy  VKN ${kind === "genuine" ? sellerVkn : "1234567891"}`, 102, "18px monospace");
  rule(140);
  center("e-ARŞİV FATURA", 156, "bold 22px monospace");
  row(`Tarih: ${date}`, `No: ${invoiceNo}`, 196, "17px monospace");
  row("Alıcı: Çınar Apartmanı Yönetimi", `VKN ${kind === "genuine" ? (buyerTaxId ?? "11111111111") : "11111111111"}`, 222, "17px monospace");
  center(`ETTN: ${ettn}`, 248, "13px monospace");
  rule(276);

  let y = 294;
  for (const [name, amount] of items) {
    row(name, tl(amount), y);
    y += 36;
  }
  rule(y + 6);
  y += 26;
  row("Ara toplam", tl(sub), y);
  row("KDV %20", tl(vat), y + 34);
  rule(y + 78);
  row("TOPLAM", tl(total), y + 96, "bold 28px monospace");

  // Real QR code with the GİB payload
  const qr = qrcode(0, "M");
  qr.addData(JSON.stringify(payload));
  qr.make();
  const n = qr.getModuleCount();
  const cell = Math.floor(220 / n);
  const size = cell * n;
  const qx = Math.round((W - size) / 2);
  const qy = y + 160;
  g.fillStyle = "#ffffff";
  g.fillRect(qx - 16, qy - 16, size + 32, size + 32);
  g.fillStyle = "#111827";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect(qx + c * cell, qy + r * cell, cell, cell);
  g.fillStyle = "#1f2937";
  center("Bu belge e-Arşiv kapsamındadır", qy + size + 24, "16px monospace");

  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/png"));
  return {
    file: new File([blob], `sample-${kind}-receipt-${invoiceNo}.png`, { type: "image/png" }),
    vendor: "Asansör Bakım Ltd. Şti.",
    totalTry: total,
    description: "Monthly elevator maintenance and cable lubrication",
  };
}
