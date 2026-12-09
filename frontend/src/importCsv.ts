// Pure CSV import helpers (no React / native imports) so they can be unit tested.

export type ImportKind = "income" | "expense" | "trips";

export interface ImportRow {
  date: string;                 // ISO yyyy-mm-dd
  amount?: number;
  platform?: string;
  merchant?: string;
  category?: string;
  note?: string;
  distance_km?: number;
  trip_type?: "business" | "personal" | "mixed";
  purpose?: string;
  from_label?: string;
  to_label?: string;
  odo_start?: number;
  odo_end?: number;
}

export interface ParsedImport {
  kind: ImportKind;
  rows: ImportRow[];
  skipped: { line: number; reason: string }[];
  missing: string[];            // required columns that could not be found
  columns: string[];            // headers found in the file
}

export function parseCsv(input: string): string[][] {
  let text = input.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  const counts: [string, number][] = [",", ";", "\t"].map((d) => [d, firstLine.split(d).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  const delim = counts[0][1] > 0 ? counts[0][0] : ",";
  const rows: string[][] = [];
  let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cur += c;
  }
  row.push(cur);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const ALIASES: Record<string, string[]> = {
  date: ["date", "day", "transaction date", "trip date", "paid on", "paid", "when"],
  amount: ["amount", "total", "earnings", "income", "net", "net earnings", "fare", "price", "cost", "value", "gross", "amount incl gst", "amount aud"],
  platform: ["platform", "app", "source", "company", "provider", "service"],
  merchant: ["merchant", "supplier", "vendor", "payee", "store", "shop", "description", "details"],
  category: ["category", "type", "expense type", "expense category"],
  note: ["note", "notes", "memo", "comment", "comments", "reference", "description"],
  km: ["distance km", "distance", "km", "kms", "kilometres", "kilometers", "business km"],
  miles: ["miles", "distance miles", "mi"],
  tripType: ["trip type", "type", "business or private", "use", "classification"],
  purpose: ["purpose", "reason"],
  from: ["from", "start", "start location", "origin", "pickup"],
  to: ["to", "end", "end location", "destination", "dropoff"],
  odoStart: ["odo start", "odometer start", "start odometer", "odometer before"],
  odoEnd: ["odo end", "odometer end", "end odometer", "odometer after"],
};

function findCol(headers: string[], key: string, taken: Set<number>): number {
  const h = headers.map(norm);
  for (const a of ALIASES[key]) {
    const i = h.findIndex((x, idx) => x === a && !taken.has(idx));
    if (i >= 0) return i;
  }
  return -1;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function parseDate(raw: string, us = false): string | null {
  const s = (raw || "").trim();
  if (!s) return null;
  let y: number, m: number, d: number;
  let r = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (r) { y = +r[1]; m = +r[2]; d = +r[3]; }
  else if ((r = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})/))) {
    const a = +r[1], b = +r[2];
    y = +r[3]; if (y < 100) y += 2000;
    if (a > 12) { d = a; m = b; } else if (b > 12) { m = a; d = b; } else if (us) { m = a; d = b; } else { d = a; m = b; }
  } else if ((r = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4}|\d{2})/))) {
    d = +r[1]; m = MONTHS.indexOf(r[2].slice(0, 3).toLowerCase()) + 1; y = +r[3]; if (y < 100) y += 2000;
  } else if ((r = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/))) {
    m = MONTHS.indexOf(r[1].slice(0, 3).toLowerCase()) + 1; d = +r[2]; y = +r[3];
  } else return null;
  if (!m || m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function parseAmount(raw: string): number | null {
  let s = (raw || "").trim();
  if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || s.startsWith("-");
  s = s.replace(/[^0-9.,]/g, "");
  if (!s) return null;
  if (/,\d{1,2}$/.test(s) && !/\.\d/.test(s)) s = s.replace(",", ".");   // 12,50
  s = s.replace(/,/g, "");
  const n = parseFloat(s);
  if (!isFinite(n)) return null;
  void neg;
  return Math.round(Math.abs(n) * 100) / 100;
}

export function mapCategory(raw: string): string {
  const s = norm(raw);
  if (/fuel|petrol|gas|diesel|bp|shell|caltex|ampol|7 eleven/.test(s)) return "fuel";
  if (/toll|linkt|e tag|etag|citylink|eastlink/.test(s)) return "tolls";
  if (/phone|mobile|telstra|optus|vodafone|data plan/.test(s)) return "phone";
  if (/vehicle|car|service|repair|rego|registration|insurance|tyre|tire|mechanic|wash|parking|maintenance/.test(s)) return "vehicle";
  return "other";
}

function tripType(raw: string): "business" | "personal" | "mixed" {
  const s = norm(raw);
  if (/priv|pers|home/.test(s)) return "personal";
  if (/mix/.test(s)) return "mixed";
  return "business";
}

export function parseImport(text: string, kind: ImportKind, opts: { us?: boolean } = {}): ParsedImport {
  const table = parseCsv(text);
  const out: ParsedImport = { kind, rows: [], skipped: [], missing: [], columns: [] };
  if (table.length < 2) { out.missing.push("data rows"); return out; }
  const headers = table[0];
  out.columns = headers;
  const taken = new Set<number>();
  const col = (k: string) => { const i = findCol(headers, k, taken); if (i >= 0) taken.add(i); return i; };

  const cDate = col("date");
  if (cDate < 0) out.missing.push("Date");
  let cAmount = -1, cPlatform = -1, cMerchant = -1, cCat = -1, cNote = -1;
  let cKm = -1, cMiles = -1, cType = -1, cPurpose = -1, cFrom = -1, cTo = -1, cOs = -1, cOe = -1;
  if (kind === "trips") {
    cKm = col("km"); cMiles = cKm < 0 ? col("miles") : -1;
    if (cKm < 0 && cMiles < 0) out.missing.push("Distance (km)");
    cType = col("tripType"); cPurpose = col("purpose"); cFrom = col("from"); cTo = col("to");
    cOs = col("odoStart"); cOe = col("odoEnd"); cNote = col("note");
    if (cKm < 0 && cMiles < 0 && cOs >= 0 && cOe >= 0) out.missing = out.missing.filter((m) => m !== "Distance (km)");
  } else {
    cAmount = col("amount");
    if (cAmount < 0) out.missing.push("Amount");
    if (kind === "income") { cPlatform = col("platform"); cNote = col("note"); }
    else { cMerchant = col("merchant"); cCat = col("category"); cNote = col("note"); }
  }
  if (out.missing.length) return out;

  for (let i = 1; i < table.length; i++) {
    const r = table[i], line = i + 1;
    const get = (c: number) => (c >= 0 && c < r.length ? r[c] : "");
    const date = parseDate(get(cDate), !!opts.us);
    if (!date) { out.skipped.push({ line, reason: "Unreadable date" }); continue; }
    if (kind === "trips") {
      let km = parseAmount(get(cKm));
      if (km == null && cMiles >= 0) { const mi = parseAmount(get(cMiles)); km = mi == null ? null : Math.round(mi * 1.609344 * 10) / 10; }
      const os = parseAmount(get(cOs)), oe = parseAmount(get(cOe));
      if ((km == null || km <= 0) && os != null && oe != null && oe > os) km = Math.round((oe - os) * 10) / 10;
      if (km == null || km <= 0) { out.skipped.push({ line, reason: "No distance" }); continue; }
      if (km > 2000) { out.skipped.push({ line, reason: "Distance over 2000 km" }); continue; }
      out.rows.push({
        date, distance_km: km, trip_type: cType >= 0 ? tripType(get(cType)) : "business",
        purpose: get(cPurpose) || undefined, from_label: get(cFrom) || undefined, to_label: get(cTo) || undefined,
        odo_start: os ?? undefined, odo_end: oe ?? undefined, note: get(cNote) || undefined,
      });
    } else {
      const amount = parseAmount(get(cAmount));
      if (amount == null || amount <= 0) { out.skipped.push({ line, reason: "No amount" }); continue; }
      if (kind === "income") out.rows.push({ date, amount, platform: get(cPlatform) || "Other", note: get(cNote) || undefined });
      else {
        const merchant = get(cMerchant);
        out.rows.push({ date, amount, merchant: merchant || undefined, category: mapCategory(get(cCat) || merchant), note: get(cNote) || undefined });
      }
    }
  }
  return out;
}

/** Key used to skip rows that already exist (same day, amount and name). */
export function rowKey(kind: ImportKind, r: { date: string; amount?: number | null; platform?: string | null; merchant?: string | null; distance_km?: number | null }): string {
  if (kind === "trips") return `${r.date}|${(r.distance_km ?? 0).toFixed(1)}`;
  const name = (kind === "income" ? r.platform : r.merchant) || "";
  return `${r.date}|${(r.amount ?? 0).toFixed(2)}|${name.toLowerCase().trim()}`;
}
