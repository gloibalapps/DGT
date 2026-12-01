// GigTax static configuration. Milestone 1 = Australia live; others scaffolded.

export interface CountryCfg {
  code: string;
  name: string;
  currency: string;
  symbol: string;
  distanceUnit: "km" | "mi";
  active: boolean;
}

export const COUNTRIES: CountryCfg[] = [
  { code: "AU", name: "Australia", currency: "AUD", symbol: "$", distanceUnit: "km", active: true },
  { code: "US", name: "United States", currency: "USD", symbol: "$", distanceUnit: "mi", active: true },
  { code: "UK", name: "United Kingdom", currency: "GBP", symbol: "£", distanceUnit: "mi", active: false },
  { code: "CA", name: "Canada", currency: "CAD", symbol: "$", distanceUnit: "km", active: false },
];

// Flag emoji per app country code (the app uses "UK"; ISO flag code is GB).
const FLAGS: Record<string, string> = { AU: "🇦🇺", US: "🇺🇸", UK: "🇬🇧", CA: "🇨🇦" };
export function countryFlag(code?: string | null): string {
  return (code && FLAGS[code]) || "🏳️";
}

export const AU_STATES = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"];

// US states + DC (state income-tax guidance can be layered in later).
export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID",
  "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO",
  "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA",
  "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
];
// States with no personal income tax (for future guidance)
export const US_NO_INCOME_TAX_STATES = ["AK", "FL", "NV", "NH", "SD", "TN", "TX", "WA", "WY"];

export const WORK_TYPES = [
  {
    key: "passengers",
    label: "Taxi / rideshare",
    hint: "Rideshare (Uber, DiDi, Ola). Requires GST registration from your first dollar.",
    icon: "car-outline",
  },
  {
    key: "delivery",
    label: "Courier / delivery",
    hint: "Delivery (DoorDash, Uber Eats, Menulog, Amazon Flex). GST only above $75k.",
    icon: "fast-food-outline",
  },
  {
    key: "both",
    label: "Both",
    hint: "Any passenger work pulls all your gig income onto one GST registration.",
    icon: "swap-horizontal-outline",
  },
] as const;

export const PLATFORMS: { name: string; type: "passengers" | "delivery" | "both" }[] = [
  { name: "Uber", type: "passengers" },
  { name: "DiDi", type: "passengers" },
  { name: "Ola", type: "passengers" },
  { name: "Lyft", type: "passengers" },
  { name: "Uber Eats", type: "delivery" },
  { name: "DoorDash", type: "delivery" },
  { name: "Menulog", type: "delivery" },
  { name: "Amazon Flex", type: "delivery" },
  { name: "HungryPanda", type: "delivery" },
  { name: "Taxi (own fares)", type: "passengers" },
  { name: "Courier (own clients)", type: "delivery" },
  { name: "Other", type: "both" },
];

// Platforms relevant to the selected work type ("both" shows everything).
// "Other" is always available.
export function platformsForWorkType(workType: string) {
  if (workType === "both" || !workType) return PLATFORMS;
  return PLATFORMS.filter((p) => p.type === workType || p.type === "both");
}

export const OWNERSHIP = [
  {
    key: "own",
    label: "Own outright",
    note: "Depreciation / decline in value may be claimable — the app flags it so you work it out separately.",
  },
  {
    key: "loan",
    label: "Loan finance",
    note: "Same as owned, plus loan interest is deductible — never the principal repayments.",
  },
  {
    key: "lease",
    label: "Lease",
    note: "No depreciation (you're not the owner). The lease payment itself is the deductible cost.",
  },
  {
    key: "rental",
    label: "Rental",
    note: "All-inclusive rideshare rental? Log ONLY the fixed weekly payment and fuel. Do NOT log insurance or servicing separately — they're already inside the fee and would double-count.",
  },
  {
    key: "rent_to_buy",
    label: "Rent-to-buy",
    note: "Contract-dependent: hire-purchase is treated like ownership, lease-with-option like a lease. Check your contract — the app can't tell which from a dropdown.",
  },
] as const;

export const CATEGORIES = [
  { key: "fuel", label: "Fuel", icon: "flame-outline", apportioned: true },
  { key: "tolls", label: "Tolls", icon: "cash-outline", apportioned: false },
  { key: "vehicle", label: "Vehicle", icon: "construct-outline", apportioned: true },
  { key: "phone", label: "Phone", icon: "phone-portrait-outline", apportioned: false },
  { key: "other", label: "Other", icon: "ellipsis-horizontal-outline", apportioned: false },
] as const;

export const TAX_TREATMENTS = [
  { key: "inclusive", label: "GST incl.", desc: "Carries GST at 10% (fuel, tolls, servicing, fares)" },
  { key: "free", label: "GST-free", desc: "Zero-rated — bank fees, most insurance" },
  { key: "exempt", label: "Exempt", desc: "Input-taxed, no credit claimable" },
  { key: "out_of_scope", label: "No GST", desc: "Overseas subscriptions, out of scope" },
] as const;

export const FREQUENCIES = [
  { key: "weekly", label: "Weekly" },
  { key: "fortnightly", label: "Fortnightly" },
  { key: "monthly", label: "Monthly" },
] as const;

// Trip purpose taxonomy — journey recorded first, classified second.
export const TRIP_TYPES = [
  { key: "business", label: "Business", color: "profit" },
  { key: "mixed", label: "Mixed", color: "warm" },
  { key: "personal", label: "Private", color: "dim" },
] as const;

export const BUSINESS_PURPOSES = [
  { key: "collect", label: "Collecting an order" },
  { key: "deliver", label: "Delivering an order" },
  { key: "between_jobs", label: "Between delivery jobs" },
  { key: "other_business", label: "Other business travel" },
] as const;

export const PRIVATE_PURPOSES = [
  { key: "home", label: "Going home" },
  { key: "shopping", label: "Shopping" },
  { key: "appointment", label: "Personal appointment" },
  { key: "personal_other", label: "Personal travel" },
] as const;

export const FUEL_TYPES = [
  { key: "petrol", label: "Petrol" },
  { key: "diesel", label: "Diesel" },
  { key: "hybrid", label: "Hybrid" },
  { key: "electric", label: "Electric" },
  { key: "lpg", label: "LPG" },
] as const;

export const WEEK_DAYS = [
  { key: 0, label: "Mon" }, { key: 1, label: "Tue" }, { key: 2, label: "Wed" },
  { key: 3, label: "Thu" }, { key: 4, label: "Fri" }, { key: 5, label: "Sat" }, { key: 6, label: "Sun" },
] as const;

export const PERIODS = [
  { key: "day", label: "Daily" },
  { key: "week", label: "Weekly" },
  { key: "quarter", label: "Quarterly" },
  { key: "year", label: "Financial Year" },
] as const;

export const ATO_LINK = "https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/income-and-deductions-for-business/in-detail/gig-economy-and-the-sharing-economy";

// Country flags (ISO 3166 alpha-2 as used by flagcdn; UK -> gb). 3:2 aspect.
const FLAG_CC: Record<string, string> = { AU: "au", US: "us", UK: "gb", CA: "ca" };
export function flagUrl(code: string, w: 40 | 80 | 160 = 80): string {
  const cc = FLAG_CC[code] || "au";
  return `https://flagcdn.com/w${w}/${cc}.png`;
}
