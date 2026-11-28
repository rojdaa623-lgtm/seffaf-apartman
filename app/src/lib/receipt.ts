"use client";

/**
 * Receipt files: normalising, hashing and off-chain storage.
 *
 * Trust model: the exact receipt file whose SHA-256 is on-chain is stored off-chain (Neon, or
 * this browser when no database is configured). Voters download it and re-hash it themselves;
 * everything they see about a receipt (image, e-invoice QR checks) is derived from that verified
 * file. The only other off-chain data is the AI reading, which the server stores itself.
 */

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
  receipt_number: string;
  date: string;
  total: number;
  vat: number;
  category: ReceiptCategory | string;
  items: { name: string; amount: number }[];
  description: string;
  e_invoice_qr: boolean;
  warnings: string[];
};

/** Local cache of what we know about a receipt, keyed by its on-chain hash. */
export type StoredReceipt = {
  /** The receipt file itself (JPEG data URL) whose SHA-256 is on-chain; only cached if it fits. */
  original?: string;
  /** AI reading, as returned by the server (which also stores it under the same hash). */
  info?: ReceiptInfo;
  /** Whether the server holds the original file. */
  hasOriginal?: boolean;
};

// v2: earlier versions cached client-supplied previews and checks, which voters must not trust.
const STORE_KEY = "seffaf-apartman-receipts-v2";
const MAX_LOCAL_ORIGINAL = 1_500_000;

/**
 * Turns any receipt photo into the canonical file that gets hashed and stored: a JPEG whose
 * longest side is at most 2000 px. Keeps uploads small and lets voters download the exact file.
 */
export async function normalizeReceiptImage(file: Blob): Promise<File> {
  const dataUrl = await downscale(file, 2000, 0.85);
  const blob = await (await fetch(dataUrl)).blob();
  return new File([blob], "receipt.jpg", { type: "image/jpeg" });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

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
    receipt_number: String(r.receipt_number ?? ""),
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
    Object.entries(all).map(([h, r]) => [h, { original: r.original, info: normalizeInfo(r.info), hasOriginal: r.hasOriginal }]),
  );
}

export function loadReceipts(): Record<string, StoredReceipt> {
  try {
    return normalizeAll(JSON.parse(localStorage.getItem(STORE_KEY) || "{}"));
  } catch {
    return {};
  }
}

function cacheLocally(hashHex: string, r: StoredReceipt) {
  try {
    const all = loadReceipts();
    const prev = all[hashHex] ?? {};
    all[hashHex] = {
      ...prev,
      ...r,
      original: r.original && r.original.length <= MAX_LOCAL_ORIGINAL ? r.original : prev.original,
    };
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  } catch {
    /* storage full: the server copy (if any) still works */
  }
}

/**
 * Stores the receipt file before its hash goes on-chain. The server accepts it only if
 * SHA-256(file) equals the hash. Resolves when the upload finished (or failed).
 */
export async function saveReceipt(hashHex: string, r: { original: string; info?: ReceiptInfo }) {
  cacheLocally(hashHex, { original: r.original, info: r.info });
  try {
    await fetch("/api/receipts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hash: hashHex, original: r.original }),
    });
  } catch {
    /* offline or no database: the browser copy is used */
  }
}

/** Merges server-side metadata (attested AI reading, whether the file exists) into the cache. */
export async function fetchReceipts(hashes: string[]): Promise<Record<string, StoredReceipt>> {
  const wanted = hashes.filter((h) => /^[0-9a-f]{64}$/.test(h) && !/^0+$/.test(h));
  if (wanted.length === 0) return loadReceipts();
  try {
    const res = await fetch(`/api/receipts?h=${wanted.join(",")}`);
    const data = (await res.json()) as { receipts?: Record<string, { info?: unknown; hasOriginal?: boolean }> };
    for (const [h, r] of Object.entries(data.receipts ?? {})) {
      cacheLocally(h, { info: normalizeInfo(r.info), hasOriginal: r.hasOriginal });
    }
  } catch {
    /* keep what we have */
  }
  return loadReceipts();
}

/** Gets the receipt file for a hash, from this browser or the server. Not yet verified. */
export async function fetchOriginal(hashHex: string): Promise<string | null> {
  const local = loadReceipts()[hashHex]?.original;
  if (local) return local;
  try {
    const res = await fetch(`/api/receipts?original=${hashHex}`);
    const data = (await res.json()) as { original?: string | null };
    if (data.original) {
      cacheLocally(hashHex, { original: data.original, hasOriginal: true });
      return data.original;
    }
  } catch {
    /* unavailable */
  }
  return null;
}

export function clearReceipts() {
  try {
    localStorage.removeItem(STORE_KEY);
    localStorage.removeItem("seffaf-apartman-receipts-v1");
  } catch {
    /* ignore */
  }
}

/**
 * Identifies a receipt by what is printed on it (receipt number, date, total), so the same paper
 * receipt is recognised even when it is photographed again and its file hash differs. The vendor
 * name is left out on purpose: the same shop is often printed or read slightly differently.
 * Needs AI-read data; returns null without a receipt number.
 */
export function receiptContentKey(info?: ReceiptInfo): string | null {
  if (!info || !info.receipt_number.trim() || !info.total) return null;
  const number = info.receipt_number.replace(/\D/g, "").replace(/^0+/, "") || info.receipt_number.trim().toUpperCase();
  return `${number}|${info.date}|${Number(info.total).toFixed(2)}`;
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
