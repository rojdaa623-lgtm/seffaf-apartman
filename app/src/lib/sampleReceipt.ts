"use client";

/**
 * Generates a realistic sample receipt image in the browser so visitors (and judges)
 * can try the full flow without having a receipt photo at hand.
 * Every call produces a new receipt number, so its SHA-256 hash is always unique.
 */

export type SampleReceipt = {
  file: File;
  /** What is printed on it, used to pre-fill the form when AI reading is not configured. */
  vendor: string;
  totalTry: number;
  description: string;
};

export async function makeSampleReceipt(): Promise<SampleReceipt> {
  const W = 600;
  const H = 860;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d")!;

  const no = String(Math.floor(100000 + Math.random() * 900000));
  const d = new Date();
  const date = `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
  const vendor = "ASANSÖR BAKIM LTD. ŞTİ.";
  const items: [string, number][] = [
    ["Aylık asansör periyodik bakımı", 1000],
    ["Halat ve ray yağlama", 200],
  ];
  const sub = items.reduce((s, [, v]) => s + v, 0);
  const vat = sub * 0.2;
  const total = sub + vat;
  const tl = (n: number) => n.toLocaleString("tr-TR", { minimumFractionDigits: 2 }) + " TL";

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
  const rule = (y: number) => {
    g.fillRect(40, y, W - 80, 2);
  };

  center(vendor, 40, "bold 28px monospace");
  center("Kadıköy / İSTANBUL", 80, "18px monospace");
  center("V.D. Kadıköy  V.No 1234567890", 106, "18px monospace");
  rule(146);
  center("e-ARŞİV FATURA", 164, "bold 22px monospace");
  row(`Tarih: ${date}`, `No: EA${no}`, 206, "18px monospace");
  row("Alıcı: Çınar Apartmanı Yönetimi", "", 234, "18px monospace");
  rule(272);

  let y = 292;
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

  // QR-like block (decorative, stands in for the e-Arşiv QR code)
  const qx = (W - 150) / 2;
  const qy = y + 170;
  g.fillStyle = "#111827";
  for (let i = 0; i < 15; i++)
    for (let j = 0; j < 15; j++)
      if ((i < 3 && j < 3) || (i < 3 && j > 11) || (i > 11 && j < 3) || Math.random() > 0.55)
        g.fillRect(qx + i * 10, qy + j * 10, 10, 10);
  g.fillStyle = "#1f2937";
  center("Bu belge e-Arşiv kapsamındadır", qy + 166, "16px monospace");

  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/png"));
  return {
    file: new File([blob], `sample-receipt-${no}.png`, { type: "image/png" }),
    vendor: "Asansör Bakım Ltd. Şti.",
    totalTry: total,
    description: "Monthly elevator maintenance and cable lubrication",
  };
}
