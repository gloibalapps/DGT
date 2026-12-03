/** Legal minimum-pay schemes for gig drivers, by country / region / work type. Info text is a guide only. */
export type PayScope = "delivery" | "passengers" | "both";
export interface PayRule {
  id: string;
  name: string;        // scheme name
  scope: PayScope;     // work it covers
  calc: boolean;       // the app can run the engaged-time check
  summary: string;
  lines: string[];
  verify?: boolean;    // figures reported but not confirmed in-app
}

export const PAY_FEATURE = "Track your minimum guarantee";

const AU_DELIVERY: PayRule = {
  id: "au-fwc", name: "Fair Work Commission delivery minimum", scope: "delivery", calc: true,
  summary: "Food and grocery delivery drivers (Uber Eats, DoorDash, Menulog and similar) must be paid at least the minimum rate for engaged time, averaged over a 21-day period.",
  lines: [
    "Engaged time runs from accepting a job to completing it.",
    "Rates to 31 Dec 2026: A$31.30 bicycle or e-bike, A$31.50 motorbike, A$32.00 car.",
    "Expenses such as fuel and the vehicle are yours, not covered by the rate.",
    "Rideshare and passenger transport is not covered by this order.",
  ],
};
const AU_PASSENGER_NONE: PayRule = {
  id: "au-none", name: "No minimum-pay rule for rideshare", scope: "passengers", calc: false,
  summary: "Australia’s minimum-pay order covers food and grocery delivery only. Rideshare and taxi drivers are not covered.",
  lines: ["Track your income and expenses as normal; there is no top-up to check."],
};
const CA_BC: PayRule = {
  id: "ca-bc", name: "BC app-based worker minimum", scope: "both", calc: false,
  summary: "BC: minimum of C$21.89 per engaged hour from 1 Jun 2026, plus per-km amounts (about C$0.35 delivery, C$0.45 ride-hail).",
  lines: ["Applies to rideshare and delivery. Engaged time runs from accepting a trip to completing it."], verify: true,
};
const CA_ON: PayRule = {
  id: "ca-on", name: "Ontario Digital Platform Workers’ Rights Act", scope: "both", calc: false,
  summary: "Ontario: engaged time must be paid at least the provincial minimum wage (C$17.95 from 1 Oct 2026). Expenses are not covered.",
  lines: ["Covers rideshare, delivery and courier work. Taxi and limousine are excluded."], verify: true,
};
const US_CA: PayRule = {
  id: "us-ca", name: "California Prop 22 earnings guarantee", scope: "both", calc: false,
  summary: "California: 120% of the local minimum wage per engaged hour, plus a per-mile allowance, for rideshare and delivery.",
  lines: ["Applies to engaged time only (accept to drop-off). Check your platform’s weekly statement."], verify: true,
};
const US_NYC: PayRule = {
  id: "us-nyc", name: "NYC delivery minimum pay", scope: "delivery", calc: false,
  summary: "New York City: delivery workers on the big apps get at least US$22.13 per hour before tips (from 1 Apr 2026). Rideshare has its own per-mile and per-minute rate.",
  lines: [], verify: true,
};
const US_OTHER: PayRule = {
  id: "us-none", name: "No federal minimum-pay guarantee", scope: "both", calc: false,
  summary: "There is no US federal guarantee for gig drivers. Some states and cities set pay floors (California, New York City, Seattle and Washington State, Minnesota).",
  lines: [],
};
const UK_RIDE: PayRule = {
  id: "uk-uber", name: "Uber private-hire minimum", scope: "passengers", calc: false,
  summary: "UK: Uber guarantees private-hire drivers the National Living Wage for engaged time, topped up weekly, plus holiday pay and a pension.",
  lines: ["Applies to Uber rideshare drivers, not Uber Eats couriers."], verify: true,
};
const UK_NONE: PayRule = {
  id: "uk-none", name: "No general minimum-pay rule for couriers", scope: "delivery", calc: false,
  summary: "UK delivery couriers are generally self-employed with no legal pay floor.", lines: [],
};

const wt = (p: any): "delivery" | "passengers" | "both" => (p?.work_type === "delivery" || p?.work_type === "passengers" ? p.work_type : "both");

/** The rule(s) relevant to this driver's country, region and work. Empty means nothing applies. */
export function payRulesFor(p: any): PayRule[] {
  const w = wt(p);
  const c = p?.country || "AU";
  const r = String(p?.region || "").toUpperCase();
  const d = w !== "passengers", pax = w !== "delivery";
  const out: PayRule[] = [];
  if (c === "AU") { if (d) out.push(AU_DELIVERY); if (!d) out.push(AU_PASSENGER_NONE); }
  else if (c === "CA") { if (r !== "BC") out.push(CA_ON); if (r !== "ON") out.push(CA_BC); }
  else if (c === "US") {
    if (r === "CA") out.push(US_CA);
    else if (r === "NY" && d) out.push(US_NYC);
    else out.push(US_OTHER);
  } else if (c === "UK") { if (pax) out.push(UK_RIDE); if (d) out.push(UK_NONE); }
  return out;
}

/** True when the app can run the engaged-time check for this driver (Australian food delivery). */
export const payCheckSupported = (p: any): boolean => payRulesFor(p).some((x) => x.calc);
/** True when the driver is covered by some scheme worth showing. */
export const payRuleApplies = (p: any): boolean => payRulesFor(p).some((x) => x.id !== "au-none" && !x.id.endsWith("none"));
