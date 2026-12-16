export type WorkspaceFinancialStatus =
  | "NOT BILLED"
  | "PARTIALLY PAID"
  | "PAID IN FULL"
  | "OUTSTANDING"
  | "REFUND PENDING";

export type FundClass = "legal_fee" | "client_funds" | "third_party_disbursement";

export interface LedgerAgreementLine {
  fundClass: FundClass;
  amount: number;
  isSuperseded?: boolean;
}

export interface LedgerPostingLine {
  id: string;
  entryKind: "receipt" | "expense" | "refund" | "reversal";
  fundClass: FundClass;
  amount: number;
  method: "mpesa" | "bank_transfer" | "cheque" | "other";
  verification: "cleared" | "rejected" | null;
  reversesPostingId?: string | null;
}

export function computeSeparatedLedgerSummary(
  agreements: LedgerAgreementLine[],
  postings: LedgerPostingLine[],
) {
  const reversedIds = new Set(
    postings.map((p) => p.reversesPostingId).filter((id): id is string => Boolean(id)),
  );
  const activePostings = postings.filter(
    (p) => p.entryKind !== "reversal" && !reversedIds.has(p.id),
  );

  const activeAgreements = agreements.filter((a) => !a.isSuperseded);
  const legalBilled = activeAgreements
    .filter((a) => a.fundClass === "legal_fee")
    .reduce((sum, a) => sum + a.amount, 0);

  const isClearedReceipt = (p: LedgerPostingLine) =>
    p.entryKind === "receipt" && (p.method !== "cheque" || p.verification === "cleared");

  const legalReceived = activePostings
    .filter((p) => p.fundClass === "legal_fee" && isClearedReceipt(p))
    .reduce((sum, p) => sum + p.amount, 0);
  const legalRefunds = activePostings
    .filter(
      (p) =>
        p.fundClass === "legal_fee" && p.entryKind === "refund" && p.verification !== "rejected",
    )
    .reduce((sum, p) => sum + p.amount, 0);
  const legalNetReceived = legalReceived - legalRefunds;

  const clientFundsBalance = activePostings
    .filter((p) => p.fundClass === "client_funds")
    .reduce((sum, p) => {
      if (isClearedReceipt(p)) return sum + p.amount;
      if ((p.entryKind === "expense" || p.entryKind === "refund") && p.verification !== "rejected") {
        return sum - p.amount;
      }
      return sum;
    }, 0);

  const thirdPartyBalance = activePostings
    .filter((p) => p.fundClass === "third_party_disbursement")
    .reduce((sum, p) => {
      if (isClearedReceipt(p)) return sum + p.amount;
      if ((p.entryKind === "expense" || p.entryKind === "refund") && p.verification !== "rejected") {
        return sum - p.amount;
      }
      return sum;
    }, 0);

  const pendingChequeAmount = activePostings
    .filter((p) => p.method === "cheque" && p.verification === null)
    .reduce((sum, p) => sum + p.amount, 0);

  let financialStatus: WorkspaceFinancialStatus = "OUTSTANDING";
  if (legalBilled === 0 && legalNetReceived === 0) {
    financialStatus = "NOT BILLED";
  } else if (legalNetReceived > legalBilled) {
    financialStatus = "REFUND PENDING";
  } else if (legalBilled > 0 && legalNetReceived === legalBilled) {
    financialStatus = "PAID IN FULL";
  } else if (legalNetReceived > 0) {
    financialStatus = "PARTIALLY PAID";
  }

  return {
    financialStatus,
    legalBilled,
    legalNetReceived,
    legalOutstanding: Math.max(legalBilled - legalNetReceived, 0),
    clientFundsBalance,
    thirdPartyBalance,
    pendingChequeAmount,
    trustReconciled:
      clientFundsBalance === 0 && thirdPartyBalance === 0 && pendingChequeAmount === 0,
  };
}
