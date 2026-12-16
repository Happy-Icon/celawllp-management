import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  buildCaseProgressPdf,
  buildClientAccountSummaryPdf,
  buildClosedFilesPdf,
  buildCourtAttendancePdf,
  buildCourtDiaryPdf,
  buildExpenseStatementPdf,
  buildFirmFinancialPdf,
  buildIndividualFileDossierPdf,
  buildLawyerPerformancePdf,
  buildPaymentStatementPdf,
} from "./report-generators";
import { formatNairobiTimestamp, sanitizePdfText } from "./pdf-layout";

const sampleLetterhead = {
  firm_name: "C & E Law LLP Advocates",
  firm_email: "info@celawllp.com",
  firm_address: "P.O. Box 5597-80401, Diani Beach, Kenya · Tel: +254 757 199 141",
  generated_at: "2026-12-16T11:30:00Z",
  generated_by: "Managing Partner",
};

async function assertValidPdf(bytes: Uint8Array, minBytes = 1000) {
  expect(bytes.length).toBeGreaterThan(minBytes);
  const header = Buffer.from(bytes.slice(0, 5)).toString("ascii");
  expect(header).toBe("%PDF-");
  const parsed = await PDFDocument.load(bytes);
  expect(parsed.getPageCount()).toBeGreaterThanOrEqual(1);
}

describe("Phase 6B PDF Report Generators", () => {
  it("sanitizes unsupported Unicode safely and formats Nairobi EAT timestamps", () => {
    expect(sanitizePdfText("Client — Note • ₹500")).toBe("Client -- Note * ?500");
    expect(formatNairobiTimestamp("2026-12-16T11:30:00Z")).toContain("EAT");
  });

  it("1. builds Individual File Dossier PDF (full and secretary non-financial variants)", async () => {
    const fullBytes = await buildIndividualFileDossierPdf({
      letterhead: sampleLetterhead,
      matter: {
        id: "m1",
        matter_number: "LF-2026-001",
        external_case_number: "ELRC/E014/2026",
        title: "Amina Mwangi v Coastal Logistics Ltd",
        matter_type: "Civil Litigation",
        legal_status: "active",
        financial_status: "PARTIALLY PAID",
        opened_on: "2026-02-01",
        closed_on: null,
        responsible_lawyer_name: "Adv. Asha Omar",
        client_number: "CL-2026-001",
        client_name: "Amina Mwangi",
        client_phone: "+254712345678",
        client_email: "amina@example.com",
        opposing_party: "Coastal Logistics Ltd",
        court_or_registry: "Mombasa ELRC",
        brief_description: "Unfair termination claim with terminal dues computation.",
        current_stage: "Hearing",
      },
      stages: [
        {
          action: "opened",
          previous_stage: null,
          new_stage: "Instruction",
          description: "Opened file upon instructions.",
          actor_name: "Adv. Asha Omar",
          occurred_at: "2026-02-01T08:00:00Z",
        },
      ],
      attendances: [
        {
          scheduled_at: "2026-12-20T06:00:00Z",
          court: "Mombasa ELRC",
          venue: "Court 3",
          purpose: "Hearing",
          status: "scheduled",
          latest_outcome: null,
          directions: "Parties to exchange witness bundles.",
          note: null,
        },
      ],
      documents: [
        {
          name: "Memorandum of Claim.pdf",
          category: "pleadings",
          created_at: "2026-02-03T10:00:00Z",
        },
      ],
      financial_summary: {
        legal_fees_billed: 250000,
        legal_fees_net_received: 150000,
        legal_fees_outstanding: 100000,
        client_funds_balance: 0,
        third_party_balance: 15000,
        pending_cheque_amount: 0,
        expenses: 5000,
        financial_status: "PARTIALLY PAID",
        trust_reconciled: true,
      },
      transactions: [
        {
          transaction_date: "2026-02-10",
          entry_kind: "receipt",
          purpose: "Deposit",
          fund_class: "legal_fee",
          method: "mpesa",
          reference: "TKE12345XY",
          amount: 150000,
          verification: null,
        },
      ],
    });
    await assertValidPdf(fullBytes);

    const secretaryBytes = await buildIndividualFileDossierPdf({
      letterhead: sampleLetterhead,
      matter: {
        id: "m1",
        matter_number: "LF-2026-001",
        external_case_number: null,
        title: "Amina Mwangi v Coastal Logistics Ltd",
        matter_type: "Civil Litigation",
        legal_status: "active",
        financial_status: null,
        opened_on: "2026-02-01",
        closed_on: null,
        responsible_lawyer_name: "Adv. Asha Omar",
        client_number: "CL-2026-001",
        client_name: "Amina Mwangi",
        client_phone: null,
        client_email: null,
        opposing_party: null,
        court_or_registry: null,
        brief_description: null,
        current_stage: "Hearing",
      },
      stages: [],
      attendances: [],
      documents: [],
      financial_summary: null,
      transactions: null,
    });
    await assertValidPdf(secretaryBytes);
  });

  it("2. builds Case Progress History PDF", async () => {
    const bytes = await buildCaseProgressPdf({
      letterhead: sampleLetterhead,
      matter: {
        matter_number: "LF-2026-001",
        external_case_number: "ELRC/E014/2026",
        title: "Amina Mwangi v Coastal Logistics Ltd",
        matter_type: "Civil Litigation",
        legal_status: "active",
        client_name: "Amina Mwangi",
        responsible_lawyer_name: "Adv. Asha Omar",
        current_stage: "Pre-Trial",
      },
      stages: [
        {
          action: "stage_moved",
          previous_stage: "Filing",
          new_stage: "Pre-Trial",
          description: "Checklist verified and served.",
          actor_name: "Adv. Asha Omar",
          occurred_at: "2026-03-01T09:15:00Z",
        },
      ],
    });
    await assertValidPdf(bytes);
  });

  it("3. builds Court Attendance History PDF", async () => {
    const bytes = await buildCourtAttendancePdf({
      letterhead: sampleLetterhead,
      matter: {
        matter_number: "LF-2026-001",
        external_case_number: "CMCC/102/2026",
        title: "Amina Mwangi v Coastal Logistics Ltd",
        matter_type: "Civil Litigation",
        legal_status: "active",
        client_name: "Amina Mwangi",
        responsible_lawyer_name: "Adv. Asha Omar",
      },
      attendances: [
        {
          scheduled_at: "2026-11-10T06:00:00Z",
          court: "Kwale Law Courts",
          venue: "Court 2",
          purpose: "Mention",
          status: "attended",
          outcome: "Directions Issued",
          directions: "Hearing fixed for 14 Jan.",
          next_action: "Serve hearing notice",
          next_scheduled_at: "2027-01-14T06:00:00Z",
          note: "Opposing counsel present.",
          recorded_by: "Adv. Asha Omar",
          occurred_at: "2026-11-10T08:00:00Z",
        },
      ],
    });
    await assertValidPdf(bytes);
  });

  it("4. builds Payment Statement PDF", async () => {
    const bytes = await buildPaymentStatementPdf({
      letterhead: sampleLetterhead,
      statement: {
        firm_name: "C & E Law LLP Advocates",
        generated_at: "2026-12-16T11:30:00Z",
        matter_id: "m1",
        matter_number: "LF-2026-001",
        external_case_number: null,
        matter_title: "Conveyance of Plot 44",
        matter_type: "Conveyancing",
        legal_status: "active",
        financial_status: "PARTIALLY PAID",
        trust_reconciled: true,
        client_name: "Diani Developers Ltd",
        responsible_lawyer_name: "Adv. Asha Omar",
        posting_enabled: true,
        agreements: [
          {
            id: "ag1",
            category_label: "Professional Conveyancing Fees",
            description: "Per Advocates Remuneration Order",
            fund_class: "legal_fee",
            amount: 400000,
            attendance_id: null,
            recorded_at: "2026-05-01T08:00:00Z",
          },
        ],
        transactions: [
          {
            id: "tx1",
            entry_kind: "receipt",
            purpose: "Deposit",
            fund_class: "legal_fee",
            amount: 200000,
            method: "bank_transfer",
            method_details: { bank_name: "KCB", payer_name: "Diani Developers Ltd" },
            reference: "KCB88192",
            transaction_date: "2026-05-02",
            recorded_at: "2026-05-02T09:00:00Z",
            actor_id: "u1",
            actor_name: "Managing Partner",
            evidence_document_id: null,
            verification: null,
          },
        ],
        method_breakdown: [],
        purpose_breakdown: [],
        agreement_totals: {
          total_billed: 400000,
          total_received: 200000,
          outstanding_balance: 200000,
          legal_fees_billed: 400000,
          client_funds_billed: 0,
          third_party_billed: 0,
        },
        totals: {
          legal_fees_received: 200000,
          client_funds_received: 0,
          third_party_received: 0,
          legal_fee_expenses: 0,
          client_funds_expenses: 0,
          third_party_expenses: 0,
          expenses: 0,
          pending_cheque_amount: 0,
        },
        legacy_items_unreconciled: false,
      },
    });
    await assertValidPdf(bytes);
  });

  it("5. builds Expense & Refund Statement PDF", async () => {
    const bytes = await buildExpenseStatementPdf({
      letterhead: sampleLetterhead,
      matter_id: null,
      total_expenses: 18500,
      items: [
        {
          matter_number: "LF-2026-002",
          matter_title: "Succession Cause 88",
          client_name: "John Bakari",
          transaction_date: "2026-10-05",
          entry_kind: "expense",
          purpose: "Court Filing Fees",
          fund_class: "third_party_disbursement",
          method: "mpesa",
          reference: "UKJ99021",
          amount: 18500,
          actor_name: "Adv. Asha Omar",
        },
      ],
    });
    await assertValidPdf(bytes);
  });

  it("6. builds Client Account Summary PDF", async () => {
    const bytes = await buildClientAccountSummaryPdf({
      letterhead: sampleLetterhead,
      client: {
        id: "c1",
        client_number: "CL-2026-004",
        full_name: "Diani Beach Holdings Ltd",
        client_type: "corporate",
        phone: "+254700000001",
        email: "legal@dianibeach.co.ke",
      },
      totals: {
        legal_fees_billed: 500000,
        legal_fees_received: 350000,
        legal_fees_outstanding: 150000,
        client_funds_balance: 2000000,
      },
      matters: [
        {
          matter_number: "LF-2026-005",
          title: "Lease Perfection Block B",
          matter_type: "Conveyancing",
          legal_status: "active",
          financial_status: "PARTIALLY PAID",
          responsible_lawyer_name: "Adv. Asha Omar",
          legal_fees_billed: 500000,
          legal_fees_net_received: 350000,
          legal_fees_outstanding: 150000,
          client_funds_balance: 2000000,
          third_party_balance: 0,
        },
      ],
    });
    await assertValidPdf(bytes);
  });

  it("7. builds Court Diary / Cause List PDF", async () => {
    const bytes = await buildCourtDiaryPdf({
      letterhead: sampleLetterhead,
      events: [
        {
          matter_number: "LF-2026-001",
          external_case_number: "ELRC/E014/2026",
          client_name: "Amina Mwangi",
          lawyer_name: "Adv. Asha Omar",
          assigned_secretaries: "Grace Wanjiku",
          court: "Mombasa ELRC",
          venue: "Court 3",
          purpose: "Hearing",
          scheduled_at: "2026-12-20T06:00:00Z",
          expected_stage: "Hearing",
          expected_action: "Adopt witness statements",
          status: "scheduled",
          outcome: null,
        },
      ],
    });
    await assertValidPdf(bytes);
  });

  it("8. builds Lawyer Workload & Financial PDF", async () => {
    const bytes = await buildLawyerPerformancePdf({
      letterhead: sampleLetterhead,
      lawyer_name: "Adv. Asha Omar",
      totals: {
        legal_fees_billed: 650000,
        legal_fees_received: 500000,
        legal_fees_outstanding: 150000,
      },
      matters: [
        {
          matter_number: "LF-2026-001",
          external_case_number: "ELRC/E014/2026",
          client_name: "Amina Mwangi",
          title: "Employment Claim",
          matter_type: "Litigation",
          current_stage: "Hearing",
          legal_status: "active",
          financial_status: "PARTIALLY PAID",
          legal_fees_billed: 650000,
          legal_fees_received: 500000,
          legal_fees_outstanding: 150000,
        },
      ],
    });
    await assertValidPdf(bytes);
  });

  it("9. builds Firm-Wide Financial Performance PDF", async () => {
    const bytes = await buildFirmFinancialPdf({
      letterhead: sampleLetterhead,
      totals: {
        legal_fees_billed: 1200000,
        legal_fees_received: 900000,
        legal_fees_outstanding: 300000,
        client_funds_balance: 2000000,
        third_party_balance: 50000,
        expenses: 75000,
        pending_cheque_amount: 100000,
      },
      by_lawyer: [
        {
          lawyer_name: "Adv. Asha Omar",
          files_count: 4,
          legal_fees_billed: 1200000,
          legal_fees_received: 900000,
          legal_fees_outstanding: 300000,
          client_funds_balance: 2000000,
        },
      ],
      method_breakdown: [
        { method: "mpesa", received: 400000, expenses: 25000 },
        { method: "bank_transfer", received: 500000, expenses: 50000 },
      ],
    });
    await assertValidPdf(bytes);
  });

  it("10. builds Closed & Concluded Files Reconciliation PDF", async () => {
    const bytes = await buildClosedFilesPdf({
      letterhead: sampleLetterhead,
      files: [
        {
          matter_number: "LF-2025-099",
          external_case_number: "CMCC/012/2025",
          client_name: "Hassan Ali",
          title: "Debt Recovery Claim",
          matter_type: "Civil Litigation",
          responsible_lawyer_name: "Adv. Asha Omar",
          legal_status: "concluded",
          financial_status: "OUTSTANDING",
          legal_fees_outstanding: 45000,
          opened_on: "2025-03-01",
          closed_on: "2026-11-30",
        },
      ],
    });
    await assertValidPdf(bytes);
  });
});
