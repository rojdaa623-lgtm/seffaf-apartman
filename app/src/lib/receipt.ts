"use client";

/** Receipt image helpers: hashing, downscaling and off-chain (browser + Neon) storage. */

export type ReceiptCategory =
  | "elevator"
  | "cleaning"
  | "electricity"
  | "water"
  | "natural_gas"
  | "maintenance"
  | "security"
  | "garden"
  | "other";

export type ReceiptInfo = {
  readable: boolean;
  vendor: string;
  date: string;
  total: number;
  vat: number;
  category: ReceiptCategory | string;
  items: { name: string; amount: number }[];
  description: string;
  e_invoice_qr: boolean;
  warnings: string[];
};

export type StoredReceipt = {
  thumb: string; // small preview (data URL)
  info?: ReceiptInfo; // what the AI read (if available)
};

const STORE_KEY = "seffaf-apartman-receipts-v1";

/** SHA-256 of the receipt file. This is what goes on-chain. */
export async function sha256(file: Blob): Promise<Uint8Array> {
  const buf = await file.arrayBuffer();
  return new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
}

export function toHex(bytes: Uint8Array | number[]): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Downscales an image to JPEG so that its longest side is `max` pixels. */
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

/**
 * Accepts receipt info in the current (English) shape or the legacy shape stored by
 * earlier versions (Turkish field names), so older demos keep rendering.
 */
export function normalizeInfo(raw: unknown): ReceiptInfo | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const legacyCategory: Record<string, ReceiptCategory> = {
    asansor: "elevator",
    temizlik: "cleaning",
    elektrik: "electricity",
    su: "water",
    dogalgaz: "natural_gas",
    bakim_onarim: "maintenance",
    guvenlik: "security",
    bahce: "garden",
    diger: "other",
  };
  const items = (r.items ?? r.kalemler ?? []) as { name?: string; ad?: string; amount?: number; tutar?: number }[];
  const category = String(r.category ?? r.kategori ?? "other");
  return {
    readable: Boolean(r.readable ?? r.okunabilir ?? true),
    vendor: String(r.vendor ?? r.firma ?? ""),
    date: String(r.date ?? r.tarih ?? ""),
    total: Number(r.total ?? r.toplam_tutar ?? 0),
    vat: Number(r.vat ?? r.kdv ?? 0),
    category: legacyCategory[category] ?? category,
    items: Array.isArray(items)
      ? items.map((i) => ({ name: String(i.name ?? i.ad ?? ""), amount: Number(i.amount ?? i.tutar ?? 0) }))
      : [],
    description: String(r.description ?? r.aciklama ?? ""),
    e_invoice_qr: Boolean(r.e_invoice_qr ?? r.e_arsiv_karekod_var ?? false),
    warnings: (Array.isArray(r.warnings) ? r.warnings : Array.isArray(r.suphe_uyarilari) ? r.suphe_uyarilari : []).map(String),
  };
}

function normalizeAll(all: Record<string, StoredReceipt>): Record<string, StoredReceipt> {
  return Object.fromEntries(
    Object.entries(all).map(([h, r]) => [h, { thumb: r.thumb, info: normalizeInfo(r.info) }]),
  );
}

export function loadReceipts(): Record<string, StoredReceipt> {
  try {
    return normalizeAll(JSON.parse(localStorage.getItem(STORE_KEY) || "{}"));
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
    /* storage full: the preview is not cached, the on-chain hash is still valid */
  }
  // Also store on the server (Neon). Silently skipped if not configured.
  fetch("/api/receipts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hash: hashHex, thumb: r.thumb, info: r.info }),
  }).catch(() => {});
}

/** Fetches receipt previews from the server (Neon) and merges them with browser storage. */
export async function fetchReceipts(hashes: string[]): Promise<Record<string, StoredReceipt>> {
  const local = loadReceipts();
  const missing = hashes.filter((h) => !local[h] && /^[0-9a-f]{64}$/.test(h) && !/^0+$/.test(h));
  if (missing.length === 0) return local;
  try {
    const res = await fetch(`/api/receipts?h=${missing.join(",")}`);
    const data = (await res.json()) as { receipts?: Record<string, StoredReceipt> };
    return { ...local, ...normalizeAll(data.receipts ?? {}) };
  } catch {
    return local;
  }
}

export function clearReceipts() {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    /* ignore */
  }
}

export const CATEGORY_LABELS: Record<string, string> = {
  elevator: "Elevator",
  cleaning: "Cleaning",
  electricity: "Electricity",
  water: "Water",
  natural_gas: "Natural gas",
  maintenance: "Maintenance / repair",
  security: "Security",
  garden: "Garden",
  other: "Other",
};
