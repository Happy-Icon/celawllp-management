import { describe, expect, it } from "vitest";
import { buildStatement } from "./statement";
import { categoriesForMatter, validateOtherExpense } from "./charge-categories";

describe("matter-aware charge categories", () => {
  it("land matters offer land services plus Other, never litigation fees", () => {
    const cats = categoriesForMatter("land");
    expect(cats).toContain("land_sale");
    expect(cats).toContain("land_transfer");
    expect(cats).toContain("other");
    expect(cats).not.toContain("instruction_fee");
    expect(cats).not.toContain("attendance_fee");
    expect(cats).not.toContain("filing_fee");
  });
  it("litigation matters offer instruction, attendance, filing and Other, never land services", () => {
    const cats = categoriesForMatter("litigation");
    expect(cats).toEqual(["instruction_fee", "attendance_fee", "filing_fee", "other"]);
  });
  it("Other requires an explanation", () => {
    expect(validateOtherExpense("  ")).toMatch(/required/);
    expect(validateOtherExpense("Title search at Ardhi House")).toBeNull();
  });
});

describe("client statement grouping", () => {
  const matters = [
    { id: "m-land", matter_number: "MTR-0001", title: "Sale of LR 123", matter_type: "land" },
    { id: "m-lit", matter_number: "MTR-0002", title: "ELOC 45 of 2026", matter_type: "litigation" },
  ];
  const charges = [
    { id: "c1", charge_date: "2026-01-10", description: "Sale agreement", amount: 50000, status: "partially_paid", category: "land_sale", matter_id: "m-land" },
    { id: "c2", charge_date: "2026-01-12", description: "Title search", amount: 2000, status: "pending", category: "other", matter_id: "m-land" },
    { id: "c3", charge_date: "2026-01-15", description: "Instruction fee", amount: 80000, status: "pending", category: "instruction_fee", matter_id: "m-lit" },
    { id: "cX", charge_date: "2026-01-16", description: "Cancelled", amount: 999, status: "cancelled", category: "other", matter_id: "m-lit" },
  ];
  const payments = [
    { id: "p1", paid_on: "2026-02-01", receipt_number: "RCP-0001", reference: null, amount: 30000 },
    { id: "p2", paid_on: "2026-02-05", receipt_number: "RCP-0002", reference: "QbX123", amount: 10000 },
  ];
  const allocations = [
    { payment_id: "p1", charge_id: "c1", amount: 20000 },
    { payment_id: "p1", charge_id: "c3", amount: 10000 },
    { payment_id: "p2", charge_id: "c1", amount: 6000 },
  ];

  it("keeps each matter's identity and counts every charge and shilling exactly once", () => {
    const groups = buildStatement(charges, payments, allocations, matters);
    const land = groupByKey(groups, "m-land");
    const lit = groupByKey(groups, "m-lit");
    const account = groupByKey(groups, "account");

    expect(land.debit).toBe(52000);
    expect(land.credit).toBe(26000);
    expect(land.balance).toBe(26000);

    expect(lit.debit).toBe(80000); // cancelled charge excluded
    expect(lit.credit).toBe(10000);
    expect(lit.balance).toBe(70000);

    expect(account.debit).toBe(0);
    expect(account.credit).toBe(4000); // unallocated remainder of p2
    expect(account.balance).toBe(-4000);

    const totalDebit = groups.reduce((a, g) => a + g.debit, 0);
    const totalCredit = groups.reduce((a, g) => a + g.credit, 0);
    expect(totalDebit).toBe(132000);
    expect(totalCredit).toBe(40000); // 30000 + 10000, never more than the payments
  });

  it("attributes a payment with no allocations entirely to account level", () => {
    const groups = buildStatement(charges, [{ id: "p9", paid_on: "2026-03-01", receipt_number: "RCP-0009", reference: null, amount: 5000 }], [], matters);
    const account = groupByKey(groups, "account");
    expect(account.credit).toBe(5000);
    expect(account.lines[0]?.desc).toMatch(/unallocated credit/);
  });

  it("excludes rejected payments from client statements completely", () => {
    const groups = buildStatement(
      charges,
      [
        { id: "p-ok", paid_on: "2026-02-01", receipt_number: "RC-0001", reference: null, amount: 20000, verification_status: "verified" },
        { id: "p-bad", paid_on: "2026-02-02", receipt_number: "RC-0002", reference: "FAKE", amount: 50000, verification_status: "rejected" },
      ],
      [
        { payment_id: "p-ok", charge_id: "c1", amount: 20000 },
        { payment_id: "p-bad", charge_id: "c1", amount: 30000 },
      ],
      matters,
    );
    const totalCredit = groups.reduce((a, g) => a + g.credit, 0);
    expect(totalCredit).toBe(20000);
    expect(groups.some((g) => g.lines.some((l) => l.desc.includes("RC-0002")))).toBe(false);
  });
});

function groupByKey(groups: ReturnType<typeof buildStatement>, key: string) {
  const group = groups.find((g) => g.key === key);
  if (!group) throw new Error(`Missing statement group: ${key}`);
  return group;
}
