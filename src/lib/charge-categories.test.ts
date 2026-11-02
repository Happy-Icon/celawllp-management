import { describe, expect, it } from "vitest";
import { matterTotals, validateOtherExpense } from "./charge-categories";

describe("litigation billing", () => {
  it("Other expense requires an explanation", () => {
    expect(validateOtherExpense("   ")).toMatch(/required/);
    expect(validateOtherExpense("Process server travel to Nakuru")).toBeNull();
  });
  it("three attendances are summed individually, alongside instruction fee, without duplication", () => {
    const t = matterTotals([
      { category: "instruction_fee", amount: 50000, amount_paid: 20000, status: "partially_paid" },
      { category: "attendance_fee", amount: 5000, amount_paid: 0, status: "pending" },
      { category: "attendance_fee", amount: 5000, amount_paid: 0, status: "pending" },
      { category: "attendance_fee", amount: 7500, amount_paid: 0, status: "pending" },
      { category: "filing_fee", amount: 1500, amount_paid: 0, status: "pending" },
      { category: "other", amount: 999, amount_paid: 0, status: "cancelled" },
    ]);
    expect(t.byCategory.attendance_fee).toBe(17500);
    expect(t.byCategory.instruction_fee).toBe(50000);
    expect(t.charged).toBe(69000);
    expect(t.outstanding).toBe(49000);
  });
});
