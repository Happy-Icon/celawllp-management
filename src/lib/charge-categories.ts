export const CHARGE_CATEGORIES = {
  general: "General",
  instruction_fee: "Instruction fee",
  attendance_fee: "Court attendance fee",
  filing_fee: "Court filing fee",
  other: "Other expense",
} as const;
export type ChargeCategory = keyof typeof CHARGE_CATEGORIES;

export function categoryLabel(c: string | null | undefined) {
  return CHARGE_CATEGORIES[(c ?? "general") as ChargeCategory] ?? "General";
}

/** "Other" requires a written explanation, which becomes the charge description. */
export function validateOtherExpense(explanation: string): string | null {
  const t = explanation.trim();
  if (!t) return "Explain Other Expense is required.";
  if (t.length > 500) return "Explanation is too long (max 500 characters).";
  return null;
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
