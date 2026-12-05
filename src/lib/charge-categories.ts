export const MATTER_TYPES = {
  land: "Conveyancing / Land",
  litigation: "Litigation",
  family: "Family Law",
  immigration: "Immigration",
  compliance: "Regulatory Compliance",
  advisory: "Legal Advisory",
} as const;
export type MatterType = keyof typeof MATTER_TYPES;

export const MATTER_TYPE_LIST = Object.keys(MATTER_TYPES) as MatterType[];

export function matterTypeLabel(type: string | null | undefined): string {
  return MATTER_TYPES[(type ?? "advisory") as MatterType] ?? type ?? "Matter";
}

export const CHARGE_CATEGORIES = {
  general: "General",
  instruction_fee: "Instruction fee",
  attendance_fee: "Court attendance fee",
  filing_fee: "Court filing fee",
  disbursement: "Disbursement",
  consultation_fee: "Consultation fee",
  land_sale: "Sale agreement",
  land_purchase: "Purchase agreement",
  land_transfer: "Transfer",
  land_charge: "Charge / mortgage",
  land_discharge: "Discharge of charge",
  land_lease: "Lease",
  land_subdivision: "Subdivision",
  land_succession: "Succession",
  family_legal_fee: "Family law legal fee",
  immigration_legal_fee: "Immigration legal fee",
  compliance_legal_fee: "Regulatory compliance fee",
  advisory_legal_fee: "Advisory / retainer fee",
  other: "Other expense",
} as const;
export type ChargeCategory = keyof typeof CHARGE_CATEGORIES;

export const LITIGATION_CATEGORIES = ["instruction_fee", "attendance_fee", "filing_fee", "other"] as const;
export const LAND_CATEGORIES = [
  "land_sale",
  "land_purchase",
  "land_transfer",
  "land_charge",
  "land_discharge",
  "land_lease",
  "land_subdivision",
  "land_succession",
  "general",
  "other",
] as const;
export const FAMILY_CATEGORIES = ["family_legal_fee", "consultation_fee", "disbursement", "general", "other"] as const;
export const IMMIGRATION_CATEGORIES = ["immigration_legal_fee", "consultation_fee", "disbursement", "general", "other"] as const;
export const COMPLIANCE_CATEGORIES = ["compliance_legal_fee", "consultation_fee", "disbursement", "general", "other"] as const;
export const ADVISORY_CATEGORIES = ["advisory_legal_fee", "consultation_fee", "disbursement", "general", "other"] as const;

/** Charge categories offered for a matter type. Litigation fees never appear on land matters and vice versa. */
export function categoriesForMatter(type: MatterType): readonly ChargeCategory[] {
  switch (type) {
    case "litigation":
      return LITIGATION_CATEGORIES;
    case "land":
      return LAND_CATEGORIES;
    case "family":
      return FAMILY_CATEGORIES;
    case "immigration":
      return IMMIGRATION_CATEGORIES;
    case "compliance":
      return COMPLIANCE_CATEGORIES;
    case "advisory":
      return ADVISORY_CATEGORIES;
  }
}

export function categoryLabel(c: string | null | undefined) {
  return CHARGE_CATEGORIES[(c ?? "general") as ChargeCategory] ?? "General";
}

/** "Other" requires a written explanation, which becomes the charge description. */
export function validateOtherExpense(explanation: string): string | null {
  const t = explanation.trim();
  if (!t) return "Explain Other Service/Expense is required.";
  if (t.length > 500) return "Explanation is too long (max 500 characters).";
  return null;
}

export const KENYA_VAT_RATE = 16;

export function computeVat(subtotal: number, vatApplicable: boolean, vatRate = KENYA_VAT_RATE) {
  const cleanSub = Math.round(Math.max(0, subtotal) * 100) / 100;
  const rate = vatApplicable ? vatRate : 0;
  const vatAmount = vatApplicable ? Math.round(((cleanSub * rate) / 100) * 100) / 100 : 0;
  const total = Math.round((cleanSub + vatAmount) * 100) / 100;
  return { subtotal: cleanSub, vatRate: rate, vatAmount, total };
}

type Line = { category: string; amount: number | string; amount_paid: number | string; status: string };
/** Sums each charge exactly once; cancelled charges are excluded. */
export function matterTotals(lines: Line[]) {
  const live = lines.filter((l) => l.status !== "cancelled");
  const r = (n: number) => Math.round(n * 100) / 100;
  const charged = r(live.reduce((a, l) => a + Number(l.amount), 0));
  const paid = r(live.reduce((a, l) => a + Number(l.amount_paid), 0));
  const byCategory: Record<string, number> = {};
  for (const l of live) byCategory[l.category] = r((byCategory[l.category] ?? 0) + Number(l.amount));
  return { charged, paid, outstanding: r(charged - paid), byCategory };
}
