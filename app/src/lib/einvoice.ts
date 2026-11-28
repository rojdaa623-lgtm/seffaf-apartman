"use client";

/**
 * e-Arşiv / e-Fatura QR code checks.
 *
 * Every Turkish e-invoice (e-Fatura, e-Arşiv Fatura) carries a QR code whose payload is a
 * JSON object defined by the Revenue Administration (GİB): seller and buyer tax ids, scenario,
 * invoice number, ETTN (the invoice's UUID), date, currency and totals.
 *
 * We decode that QR in the browser and run offline consistency checks. This catches made-up
 * or edited receipts and re-photographed duplicates (same ETTN), but it is NOT an official
 * confirmation: querying GİB requires an authorised integration, which is on the roadmap.
 */

import jsQR from "jsqr";

export type EInvoice = {
  sellerId: string; // vkntckn
  buyerId: string; // avkntckn
  scenario: string; // senaryo, e.g. EARSIVFATURA
  type: string; // tip, e.g. SATIS
  date: string; // tarih, YYYY-MM-DD
  number: string; // no, e.g. EAR2026000000123
  ettn: string; // invoice UUID
  currency: string; // parabirimi
  subtotal: number | null; // malhizmettoplam
  vat: number | null; // sum of hesaplanankdv(..)
  totalWithTax: number | null; // vergidahil
  payable: number | null; // odenecek
};

export type CheckStatus = "ok" | "warn" | "fail";
export type Check = {
  label: string;
  status: CheckStatus;
  detail: string;
  /** A failed blocking check stops the proposal from being opened or approved. */
  blocking?: boolean;
};

// ---------------------------------------------------------------------------
// Tax id checksums (public algorithms)
// ---------------------------------------------------------------------------

/** Turkish company tax number (VKN, 10 digits) checksum. */
export function isValidVkn(v: string): boolean {
  if (!/^\d{10}$/.test(v)) return false;
  return vknCheckDigit(v.slice(0, 9)) === Number(v[9]);
}

/** Computes the 10th digit of a VKN from its first 9 digits. */
export function vknCheckDigit(first9: string): number {
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const tmp = (Number(first9[i]) + (9 - i)) % 10;
    let v = (tmp * 2 ** (9 - i)) % 9;
    if (tmp !== 0 && v === 0) v = 9;
    sum += v;
  }
  return (10 - (sum % 10)) % 10;
}

/** Turkish personal id (TCKN, 11 digits) checksum; sole traders invoice with it. */
export function isValidTckn(t: string): boolean {
  if (!/^[1-9]\d{10}$/.test(t)) return false;
  const d = t.split("").map(Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  const d11 = d.slice(0, 10).reduce((s, x) => s + x, 0) % 10;
  return d[9] === d10 && d[10] === d11;
}

const isValidTaxId = (id: string) => isValidVkn(id) || isValidTckn(id);

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function num(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Parses the JSON payload of a GİB e-invoice QR code. Returns null if it isn't one. */
export function parseEInvoiceQr(text: string): EInvoice | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text.trim());
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) r[k.toLowerCase()] = v;
  if (!("vkntckn" in r) && !("ettn" in r)) return null;

  const vatKeys = Object.keys(r).filter((k) => k.startsWith("hesaplanankdv"));
  const vat = vatKeys.length ? vatKeys.reduce((s, k) => s + (num(r[k]) ?? 0), 0) : null;
  return {
    sellerId: String(r.vkntckn ?? ""),
    buyerId: String(r.avkntckn ?? ""),
    scenario: String(r.senaryo ?? ""),
    type: String(r.tip ?? ""),
    date: String(r.tarih ?? ""),
    number: String(r.no ?? ""),
    ettn: String(r.ettn ?? "").toLowerCase(),
    currency: String(r.parabirimi ?? ""),
    subtotal: num(r.malhizmettoplam),
    vat,
    totalWithTax: num(r.vergidahil),
    payable: num(r.odenecek),
  };
}

// ---------------------------------------------------------------------------
// QR decoding from a photo
// ---------------------------------------------------------------------------

async function imageDataAt(file: Blob, max: number): Promise<ImageData> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, c.width, c.height);
    return g.getImageData(0, 0, c.width, c.height);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Finds a QR code in the photo (tries a few sizes) and returns its text, or null. */
export async function decodeQrFromImage(file: Blob): Promise<string | null> {
  for (const size of [1600, 1000, 2400]) {
    const data = await imageDataAt(file, size);
    const code = jsQR(data.data, data.width, data.height, { inversionAttempts: "attemptBoth" });
    if (code?.data) return code.data;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

const tl = (n: number) => `₺${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const close = (a: number, b: number) => Math.abs(a - b) < 0.011;

/**
 * Offline checks of the e-invoice data.
 * @param amountTry   the amount the manager wants to pay, in lira
 * @param usedIn      proposal id that already used this ETTN, if any
 */
export function checkEInvoice(
  e: EInvoice,
  opts: {
    amountTry: number;
    usedIn?: number;
    /** Registered VKN of the chosen payee; null if it has none; omit to skip (reimbursements). */
    payeeTaxId?: string | null;
    /** The building's VKN: the invoice must be addressed to it. */
    buyerTaxId?: string;
    payeeName?: string;
    today?: Date;
  },
): Check[] {
  const checks: Check[] = [];
  const today = opts.today ?? new Date();

  checks.push(
    /^(EARSIVFATURA|TEMELFATURA|TICARIFATURA|EARSIV|IHRACAT|KAMU)/i.test(e.scenario)
      ? { label: "e-Invoice type", status: "ok", detail: `${e.scenario}${e.type ? " / " + e.type : ""}` }
      : { label: "e-Invoice type", status: "warn", detail: e.scenario ? `Unknown scenario "${e.scenario}"` : "Missing" },
  );

  checks.push(
    isValidTaxId(e.sellerId)
      ? { label: "Seller tax id", status: "ok", detail: `${e.sellerId} passes the official checksum` }
      : { label: "Seller tax id", status: "fail", detail: e.sellerId ? `${e.sellerId} is not a valid VKN/TCKN` : "Missing" },
  );

  if (opts.buyerTaxId !== undefined) {
    checks.push(
      e.buyerId === opts.buyerTaxId
        ? { label: "Buyer = building", status: "ok", detail: `Invoice is addressed to the building (${e.buyerId})` }
        : {
            label: "Buyer = building",
            status: "fail",
            blocking: true,
            detail: `Invoice is addressed to ${e.buyerId || "nobody"}, not the building (${opts.buyerTaxId})`,
          },
    );
  }

  if (opts.payeeTaxId !== undefined) {
    const payee = opts.payeeName ?? "the payee";
    checks.push(
      opts.payeeTaxId === null
        ? {
            label: "Seller = payee",
            status: "fail",
            blocking: true,
            detail: `${payee} has no registered tax id, so it can't be the seller on this invoice`,
          }
        : opts.payeeTaxId === e.sellerId
          ? { label: "Seller = payee", status: "ok", detail: `Invoice seller ${e.sellerId} is ${payee}` }
          : {
              label: "Seller = payee",
              status: "fail",
              blocking: true,
              detail: `Invoice seller is ${e.sellerId || "unknown"}, but ${payee} is registered as ${opts.payeeTaxId}`,
            },
    );
  }

  const numOk = /^[A-Z0-9]{3}\d{4}\d{9}$/.test(e.number);
  const numYearOk = numOk && e.date.startsWith(e.number.slice(3, 7));
  checks.push(
    numOk && numYearOk
      ? { label: "Invoice number", status: "ok", detail: e.number }
      : {
          label: "Invoice number",
          status: "fail",
          detail: !e.number ? "Missing" : !numOk ? `${e.number} has the wrong format` : `Year in ${e.number} doesn't match the date`,
        },
  );

  const uuidOk = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(e.ettn);
  if (!uuidOk) {
    checks.push({ label: "ETTN (invoice UUID)", status: "fail", detail: e.ettn ? "Not a valid UUID" : "Missing" });
  } else if (opts.usedIn !== undefined) {
    checks.push({
      label: "ETTN (invoice UUID)",
      status: "fail",
      blocking: true,
      detail: `This invoice was already used in proposal #${opts.usedIn}, even if the photo is different`,
    });
  } else {
    checks.push({ label: "ETTN (invoice UUID)", status: "ok", detail: "Not used in any earlier proposal" });
  }

  const d = new Date(e.date + "T12:00:00");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date) || Number.isNaN(d.getTime())) {
    checks.push({ label: "Date", status: "fail", detail: e.date ? `"${e.date}" is not a date` : "Missing" });
  } else {
    const days = (today.getTime() - d.getTime()) / 86_400_000;
    checks.push(
      days < -1
        ? { label: "Date", status: "fail", detail: `${e.date} is in the future` }
        : days > 60
          ? { label: "Date", status: "warn", detail: `${e.date} is ${Math.floor(days)} days old` }
          : { label: "Date", status: "ok", detail: e.date },
    );
  }

  checks.push(
    !e.currency || e.currency.toUpperCase() === "TRY"
      ? { label: "Currency", status: "ok", detail: e.currency || "TRY" }
      : { label: "Currency", status: "warn", detail: `${e.currency}, not Turkish lira` },
  );

  if (e.subtotal !== null && e.vat !== null && e.totalWithTax !== null) {
    checks.push(
      close(e.subtotal + e.vat, e.totalWithTax)
        ? { label: "Totals add up", status: "ok", detail: `${tl(e.subtotal)} + ${tl(e.vat)} VAT = ${tl(e.totalWithTax)}` }
        : {
            label: "Totals add up",
            status: "fail",
            detail: `${tl(e.subtotal)} + ${tl(e.vat)} VAT ≠ ${tl(e.totalWithTax)}`,
          },
    );
  }

  const due = e.payable ?? e.totalWithTax;
  if (due === null) {
    checks.push({ label: "Amount matches", status: "warn", detail: "The QR has no payable amount" });
  } else if (!opts.amountTry) {
    checks.push({ label: "Amount matches", status: "warn", detail: `Invoice says ${tl(due)}; enter the amount` });
  } else if (close(due, opts.amountTry)) {
    checks.push({ label: "Amount matches", status: "ok", detail: `Requested ${tl(opts.amountTry)} = invoice ${tl(due)}` });
  } else if (opts.amountTry > due) {
    checks.push({
      label: "Amount matches",
      status: "fail",
      blocking: true,
      detail: `Requested ${tl(opts.amountTry)} is more than the invoice total ${tl(due)}`,
    });
  } else {
    checks.push({
      label: "Amount matches",
      status: "warn",
      detail: `Requested ${tl(opts.amountTry)} is less than the invoice total ${tl(due)} (partial payment)`,
    });
  }

  return checks;
}

export function blockingFailures(checks: Check[]): Check[] {
  return checks.filter((c) => c.blocking && c.status === "fail");
}

export function summarize(checks: Check[]): CheckStatus {
  if (checks.some((c) => c.status === "fail")) return "fail";
  if (checks.some((c) => c.status === "warn")) return "warn";
  return "ok";
}
