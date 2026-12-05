import { categoryLabel } from "./charge-categories";

export type StatementCharge = {
  id: string;
  charge_date: string;
  description: string;
  amount: number | string;
  status: string;
  category: string | null;
  matter_id: string | null;
  vat_applicable?: boolean | null;
  vat_amount?: number | string | null;
};
export type StatementPayment = {
  id: string;
  paid_on: string;
  receipt_number: string | null;
  reference: string | null;
  amount: number | string;
  verification_status?: string | null;
};
export type StatementAllocation = { payment_id: string; charge_id: string; amount: number | string };
export type MatterInfo = { id: string; matter_number: string | null; title: string; matter_type: string };

export type StatementLine = { id: string; date: string; desc: string; debit: number; credit: number; balance: number };
export type StatementGroup = { key: string; matter: MatterInfo | null; lines: StatementLine[]; debit: number; credit: number; balance: number };

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Builds a client's statement grouped by matter.
 * - Cancelled charges are excluded.
 * - Rejected payments are excluded (never credit client statements).
 * - Every valid shilling is credited exactly once to the matter of the charge it settled;
 *   unallocated credit sits in the account-level group.
 */
export function buildStatement(
  charges: StatementCharge[],
  payments: StatementPayment[],
  allocations: StatementAllocation[],
  matters: MatterInfo[],
): StatementGroup[] {
  const groups = new Map<string, StatementGroup>();
  const groupFor = (matterId: string | null) => {
    const key = matterId ?? "account";
    let g = groups.get(key);
    if (!g) {
      g = { key, matter: matters.find((m) => m.id === matterId) ?? null, lines: [], debit: 0, credit: 0, balance: 0 };
      groups.set(key, g);
    }
    return g;
  };
  const push = (g: StatementGroup, line: Omit<StatementLine, "balance">) => {
    g.debit = r2(g.debit + line.debit);
    g.credit = r2(g.credit + line.credit);
    g.lines.push({ ...line, balance: 0 });
  };

  const chargeMatter = new Map(charges.map((c) => [c.id, c.matter_id]));
  for (const c of charges.filter((c) => c.status !== "cancelled")) {
    const vatSuffix = c.vat_applicable && Number(c.vat_amount ?? 0) > 0 ? " (incl. VAT)" : "";
    push(groupFor(c.matter_id), {
      id: `c-${c.id}`,
      date: c.charge_date,
      desc: `${categoryLabel(c.category)}: ${c.description}${vatSuffix}`,
      debit: Number(c.amount),
      credit: 0,
    });
  }

  const validPayments = payments.filter((p) => p.verification_status !== "rejected");
  const validPaymentIds = new Set(validPayments.map((p) => p.id));

  const allocsByPayment = new Map<string, StatementAllocation[]>();
  for (const a of allocations) {
    if (!validPaymentIds.has(a.payment_id)) continue;
    const list = allocsByPayment.get(a.payment_id) ?? [];
    list.push(a);
    allocsByPayment.set(a.payment_id, list);
  }

  for (const p of validPayments) {
    const label = `Payment ${p.receipt_number ?? ""}${p.reference ? ` (${p.reference})` : ""}`.trim();
    let allocated = 0;
    for (const a of allocsByPayment.get(p.id) ?? []) {
      const amt = Number(a.amount);
      allocated = r2(allocated + amt);
      push(groupFor(chargeMatter.get(a.charge_id) ?? null), {
        id: `p-${p.id}-${a.charge_id}`,
        date: p.paid_on,
        desc: label,
        debit: 0,
        credit: amt,
      });
    }
    const left = r2(Number(p.amount) - allocated);
    if (left > 0) {
      push(groupFor(null), {
        id: `p-${p.id}-unallocated`,
        date: p.paid_on,
        desc: `${label} — unallocated credit`,
        debit: 0,
        credit: left,
      });
    }
  }

  const out = [...groups.values()].filter((g) => g.lines.length > 0);
  for (const g of out) {
    g.lines.sort((a, b) => a.date.localeCompare(b.date));
    let bal = 0;
    for (const l of g.lines) l.balance = r2((bal = bal + l.debit - l.credit));
    g.balance = r2(g.debit - g.credit);
  }
  out.sort((a, b) => (a.matter?.matter_number ?? "~~~").localeCompare(b.matter?.matter_number ?? "~~~"));
  return out;
}
