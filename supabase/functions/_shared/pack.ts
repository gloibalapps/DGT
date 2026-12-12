/** Accountant pack: one printable HTML document (the app turns it into a PDF). */
import * as tax from "./tax.ts";

type Rec = Record<string, any>;

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const money = (n: unknown, sym = "$") => {
  const v = Number(n ?? 0);
  const s = Math.abs(v).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${v < 0 ? "-" : ""}${sym}${s}`;
};
const auDate = (iso: unknown) => {
  const s = String(iso ?? "").slice(0, 10);
  const [y, m, d] = s.split("-");
  return y && m && d ? `${d}/${m}/${y}` : s;
};
const usDate = (iso: unknown) => {
  const s = String(iso ?? "").slice(0, 10);
  const [y, m, d] = s.split("-");
  return y && m && d ? `${m}/${d}/${y}` : s;
};
const CAT: Record<string, string> = { fuel: "Fuel", tolls: "Tolls", vehicle: "Vehicle", phone: "Phone", other: "Other" };

function table(head: string[], rows: unknown[][], numericCols: number[] = []): string {
  if (!rows.length) return `<p class="muted">None recorded.</p>`;
  const th = head.map((h, i) => `<th${numericCols.includes(i) ? ' class="r"' : ""}>${esc(h)}</th>`).join("");
  const tr = rows.map((r) => `<tr>${r.map((c, i) => `<td${numericCols.includes(i) ? ' class="r"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("");
  return `<table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>`;
}
function kv(rows: [string, unknown, boolean?][]): string {
  return `<table class="kv">${rows.map(([k, v, strong]) => `<tr${strong ? ' class="strong"' : ""}><td>${esc(k)}</td><td class="r">${esc(v)}</td></tr>`).join("")}</table>`;
}

export function accountantPackHtml(profile: Rec, trips: Rec[], income: Rec[], expenses: Rec[], vehicles: Rec[], period: string, ref: Date): string {
  const us = profile.country === "US";
  const fmtD = us ? usDate : auDate;
  const rep = tax.computeReport(profile, trips, income, expenses, period, ref, vehicles);
  const jar = tax.taxJar(profile, rep, ref);
  const tm = tax.taxMileage(profile, trips, income, expenses, ref, vehicles, null);
  const sym = rep.symbol ?? "$";
  const unit = us ? "mi" : "km";
  const start = tax.parseDate(String(rep.period_start));
  const end = tax.parseDate(String(rep.period_end));
  const inP = (r: Rec) => { const d = tax.parseDate(String(r.date)); return d >= start && d < end; };
  const byDate = (a: Rec, b: Rec) => String(a.date).localeCompare(String(b.date));
  const pInc = income.filter(inP).sort(byDate);
  const pExp = expenses.filter(inP).sort(byDate);
  const pTrips = trips.filter(inP).sort(byDate);

  const byPlatform = new Map<string, number>();
  for (const i of pInc) byPlatform.set(i.platform || "Other", (byPlatform.get(i.platform || "Other") ?? 0) + Number(i.amount || 0));
  const byCat = new Map<string, number>();
  for (const e of pExp) byCat.set(e.category || "other", (byCat.get(e.category || "other") ?? 0) + Number(e.amount || 0));

  const name = profile.legal_name || profile.name || profile.driver_name || "";
  const vName = (id: unknown) => { const v = vehicles.find((x) => x.id === id); return v ? (v.registration || v.name || v.make_model || "") : ""; };
  const mc = (tm.method_comparison ?? {}) as Rec;
  const lb = (tm.logbook ?? {}) as Rec;
  const fy = (tm.financial_year ?? {}) as Rec;

  const summary: [string, unknown, boolean?][] = [
    ["Total income", money(rep.total_income, sym)],
    ["Vehicle deduction (business-use share)", money(rep.vehicle_deduction?.total, sym)],
    ["Other work expenses (tolls, phone, other)", money(rep.full_claim?.total, sym)],
    ["Total deductions", money(rep.total_deductions, sym)],
    ["Net profit", money(rep.net_profit, sym), true],
    [`Business use of vehicle`, `${rep.business_use_pct}%${rep.business_use_is_fallback ? " (no trips logged)" : ""}`],
    [`Business ${unit} / total ${unit}`, `${Number(rep.business_km ?? 0).toFixed(1)} / ${Number(rep.total_km ?? 0).toFixed(1)}`],
  ];
  if (us && rep.schedule_c) {
    summary.splice(1, 3,
      ["Car and truck expenses (" + rep.schedule_c.car_method_label + ")", money(rep.schedule_c.car_and_truck, sym)],
      ["Other expenses", money(rep.schedule_c.other_expenses, sym)],
      ["Total expenses", money(rep.schedule_c.total_expenses, sym)]);
  }

  const taxRows: [string, unknown, boolean?][] = (jar.components as Rec[]).map((c) => [c.label, money(c.amount, sym)] as [string, unknown]);
  taxRows.push([`Suggested set-aside (${jar.tax_year_label})`, money(jar.set_aside, sym), true]);

  const bas = rep.show_bas ? `
    <h2>BAS / GST</h2>
    ${kv([["G1 Total sales (incl. GST)", money(rep.bas.G1, sym)], ["1A GST on sales", money(rep.bas["1A"], sym)], ["1B GST on purchases", money(rep.bas["1B"], sym)], ["Net GST payable (1A − 1B)", money(rep.bas.net_gst, sym), true]])}` : "";

  const vehicle = `
    <h2>Motor vehicle (${esc(fy.label ?? "")})</h2>
    ${kv([
      ["Vehicle", [tm.vehicle?.make_model, tm.vehicle?.registration].filter(Boolean).join(" · ") || "—"],
      [`Business ${unit} (year)`, Number(fy.business_km ?? 0).toFixed(1)],
      [`Private ${unit} (year)`, Number(fy.private_km ?? 0).toFixed(1)],
      ["Business-use % (year)", `${fy.business_pct ?? 0}%`],
      ...(lb.available ? [["Logbook period", lb.period_label], ["Logbook business %", `${lb.business_pct}%`], ["Logbook journeys", lb.journey_count]] as [string, unknown][] : [["Logbook", "Fewer than 12 continuous weeks recorded"]] as [string, unknown][]),
      ...(mc.recommend_label ? [["Recommended method", `${mc.recommend_label} (${money(mc.recommended_deduction ?? 0, sym)})`, true]] as [string, unknown, boolean][] : []),
    ])}`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Accountant pack — ${esc(rep.period_label)}</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  body { font-family: -apple-system, Roboto, "Segoe UI", Helvetica, Arial, sans-serif; color: #111; font-size: 11pt; line-height: 1.4; margin: 0; }
  header { border-bottom: 3px solid #16a34a; padding-bottom: 10px; margin-bottom: 14px; }
  h1 { font-size: 20pt; margin: 0 0 2px; }
  h2 { font-size: 13pt; margin: 20px 0 6px; color: #15803d; page-break-after: avoid; }
  .muted { color: #666; }
  .meta { font-size: 10pt; color: #444; }
  table { width: 100%; border-collapse: collapse; font-size: 10pt; page-break-inside: auto; }
  tr { page-break-inside: avoid; }
  th { text-align: left; border-bottom: 1.5px solid #333; padding: 4px 6px; font-weight: 600; }
  td { border-bottom: 1px solid #e5e5e5; padding: 4px 6px; vertical-align: top; }
  .r { text-align: right; white-space: nowrap; }
  .kv td:first-child { width: 65%; }
  .kv tr.strong td { font-weight: 700; border-top: 1.5px solid #333; }
  .note { font-size: 9pt; color: #555; margin-top: 18px; border-top: 1px solid #ddd; padding-top: 8px; }
  .pb { page-break-before: always; }
</style></head><body>
<header>
  <h1>Accountant pack</h1>
  <div class="meta"><b>${esc(name || "Driver")}</b>${profile.abn ? ` · ABN ${esc(profile.abn)}` : ""}${!us && profile.registration_status === "registered" ? " · GST registered" : ""}</div>
  <div class="meta">Period: <b>${esc(rep.period_label)}</b> · Prepared ${fmtD(tax.iso(tax.taxToday()))} with Drivers Gig Tax</div>
</header>

<h2>Summary</h2>
${kv(summary)}

<h2>Income by platform</h2>
${table(["Platform", "Entries", "Amount"], [...byPlatform.entries()].sort((a, b) => b[1] - a[1]).map(([p, v]) => [p, pInc.filter((i) => (i.platform || "Other") === p).length, money(v, sym)]), [1, 2])}

<h2>Expenses by category</h2>
${table(["Category", "Entries", "Amount paid", "Claimable"], [...byCat.entries()].sort((a, b) => b[1] - a[1]).map(([c, v]) => {
    const share = ["fuel", "vehicle"].includes(c) ? Number(rep.business_use_pct ?? 0) / 100 : 1;
    return [CAT[c] ?? c, pExp.filter((e) => (e.category || "other") === c).length, money(v, sym), `${money(v * share, sym)}${share < 1 ? ` (${rep.business_use_pct}%)` : ""}`];
  }), [1, 2, 3])}
${Number(rep.vehicle_deduction?.recurring_payment ?? 0) ? `<p class="muted">Also included: recurring vehicle payments ${money(rep.vehicle_deduction.recurring_payment_gross, sym)} (claimable ${money(rep.vehicle_deduction.recurring_payment, sym)}).</p>` : ""}
${bas}

<h2>Estimated tax</h2>
${kv(taxRows)}
<p class="muted">${esc(jar.note)}</p>
${vehicle}

<h2 class="pb">Income detail (${pInc.length})</h2>
${table(["Date", "Platform", "Note", "Amount"], pInc.map((i) => [fmtD(i.date), i.platform || "", i.note || "", money(i.amount, sym)]), [3])}

<h2>Expense detail (${pExp.length})</h2>
${table(["Date", "Merchant", "Category", "Vehicle", "Receipt", "Amount"], pExp.map((e) => [fmtD(e.date), e.merchant || "", CAT[e.category] ?? e.category ?? "", vName(e.vehicle_id), e.has_receipt || e.receipt_image ? "Yes" : "", money(e.amount, sym)]), [5])}

<h2>Trips (${pTrips.length})</h2>
${table(["Date", "From → To", "Type", "Purpose", `Distance (${unit})`], pTrips.map((t) => [fmtD(t.date), [t.from_label, t.to_label].filter(Boolean).join(" → "), t.type === "personal" ? "Private" : t.type === "mixed" ? `Mixed ${t.business_pct ?? 50}%` : "Business", t.purpose || "", Number(t.distance_km ?? 0).toFixed(1)]), [4])}

<p class="note">Figures are estimates prepared from records the driver entered in Drivers Gig Tax. They are not tax advice. Check against source records (receipts, platform statements) before lodging. ${us ? "Estimated tax uses current IRS rates for a single filer." : "Estimated tax uses current ATO resident rates including the Medicare levy."}</p>
</body></html>`;
}
