"use client";

/** Fiş görseli işlemleri: hash, küçültme ve zincir dışı (tarayıcıda) saklama. */

export type ReceiptInfo = {
  firma: string;
  tarih: string;
  toplam_tutar: number;
  kdv: number;
  kategori: string;
  kalemler: { ad: string; tutar: number }[];
  aciklama: string;
  e_arsiv_karekod_var: boolean;
  suphe_uyarilari: string[];
  okunabilir: boolean;
};

export type StoredReceipt = {
  thumb: string; // küçük önizleme (data URL)
  info?: ReceiptInfo; // AI'ın okuduğu bilgiler (varsa)
};

const STORE_KEY = "seffaf-apartman-receipts-v1";

/** Fiş dosyasının SHA-256 hash'i. Zincire bu yazılır. */
export async function sha256(file: Blob): Promise<Uint8Array> {
  const buf = await file.arrayBuffer();
  return new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
}

export function toHex(bytes: Uint8Array | number[]): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Görseli en uzun kenarı `max` piksel olacak şekilde JPEG'e küçültür. */
export async function downscale(file: Blob, max: number, quality = 0.85): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function loadReceipts(): Record<string, StoredReceipt> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
  } catch {
    return {};
  }
}

export function saveReceipt(hashHex: string, r: StoredReceipt) {
  try {
    const all = loadReceipts();
    all[hashHex] = r;
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  } catch {
    /* depolama doluysa önizleme kaydedilmez; zincirdeki hash yine geçerli */
  }
  // Sunucuya da kaydet (Neon). Ayarlı değilse sessizce atlanır.
  fetch("/api/receipts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hash: hashHex, thumb: r.thumb, info: r.info }),
  }).catch(() => {});
}

/** Sunucudaki (Neon) fiş önizlemelerini getirir ve tarayıcı belleğiyle birleştirir. */
export async function fetchReceipts(hashes: string[]): Promise<Record<string, StoredReceipt>> {
  const local = loadReceipts();
  const missing = hashes.filter((h) => !local[h] && /^[0-9a-f]{64}$/.test(h) && !/^0+$/.test(h));
  if (missing.length === 0) return local;
  try {
    const res = await fetch(`/api/receipts?h=${missing.join(",")}`);
    const data = (await res.json()) as { receipts?: Record<string, StoredReceipt> };
    return { ...local, ...(data.receipts ?? {}) };
  } catch {
    return local;
  }
}

export function clearReceipts() {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    /* yok say */
  }
}

export const CATEGORY_LABELS: Record<string, string> = {
  asansor: "Asansör",
  temizlik: "Temizlik",
  elektrik: "Elektrik",
  su: "Su",
  dogalgaz: "Doğalgaz",
  bakim_onarim: "Bakım / Onarım",
  guvenlik: "Güvenlik",
  bahce: "Bahçe",
  diger: "Diğer",
};
