import { describe, expect, it } from "vitest";
import { computeSeparatedLedgerSummary } from "./workspace-finance-summary";

describe("computeSeparatedLedgerSummary", () => {
  it("excludes client funds and uncleared cheques from legal-fee status", () => {
    const summary = computeSeparatedLedgerSummary(
      [{ fundClass: "legal_fee", amount: 20000 }],
      [
        {
          id: "1",
          entryKind: "receipt",
          fundClass: "client_funds",
          amount: 50000,
          method: "bank_transfer",
          verification: null,
        },
        {
          id: "2",
          entryKind: "receipt",
          fundClass: "legal_fee",
          amount: 20000,
          method: "cheque",
          verification: null,
        },
      ],
    );

    expect(summary.financialStatus).toBe("OUTSTANDING");
    expect(summary.legalOutstanding).toBe(20000);
    expect(summary.pendingChequeAmount).toBe(20000);
    expect(summary.clientFundsBalance).toBe(50000);
    expect(summary.trustReconciled).toBe(false);
  });

  it("clears REFUND PENDING when a refund entry is recorded", () => {
    const overpaid = computeSeparatedLedgerSummary(
      [{ fundClass: "legal_fee", amount: 10000 }],
      [
        {
          id: "1",
          entryKind: "receipt",
          fundClass: "legal_fee",
          amount: 12000,
          method: "mpesa",
          verification: null,
        },
      ],
    );
    expect(overpaid.financialStatus).toBe("REFUND PENDING");

    const refunded = computeSeparatedLedgerSummary(
      [{ fundClass: "legal_fee", amount: 10000 }],
      [
        {
          id: "1",
          entryKind: "receipt",
          fundClass: "legal_fee",
          amount: 12000,
          method: "mpesa",
          verification: null,
        },
        {
          id: "2",
          entryKind: "refund",
          fundClass: "legal_fee",
          amount: 2000,
          method: "bank_transfer",
          verification: null,
        },
      ],
    );
    expect(refunded.financialStatus).toBe("PAID IN FULL");
    expect(refunded.legalOutstanding).toBe(0);
  });

  it("nets reversed postings to zero while ignoring superseded agreements", () => {
    const summary = computeSeparatedLedgerSummary(
      [
        { fundClass: "legal_fee", amount: 15000, isSuperseded: true },
        { fundClass: "legal_fee", amount: 10000, isSuperseded: false },
      ],
      [
        {
          id: "orig-1",
          entryKind: "receipt",
          fundClass: "legal_fee",
          amount: 15000,
          method: "mpesa",
          verification: null,
        },
        {
          id: "rev-1",
          entryKind: "reversal",
          fundClass: "legal_fee",
          amount: 15000,
          method: "mpesa",
          verification: null,
          reversesPostingId: "orig-1",
        },
        {
          id: "rep-1",
          entryKind: "receipt",
          fundClass: "legal_fee",
          amount: 10000,
          method: "mpesa",
          verification: null,
        },
      ],
    );
    expect(summary.financialStatus).toBe("PAID IN FULL");
    expect(summary.legalNetReceived).toBe(10000);
  });
});
