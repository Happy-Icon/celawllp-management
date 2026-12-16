import type {
  CaseProgressReport,
  ClientAccountSummaryReport,
  ClosedFilesReport,
  CourtAttendanceReport,
  CourtDiaryReport,
  ExpenseStatementReport,
  FirmFinancialReport,
  IndividualFileDossierReport,
  LawyerPerformanceReport,
  PaymentStatementReport,
} from "../management-db.server";
import {
  PdfReportBuilder,
  formatKes,
  formatNairobiDate,
  formatNairobiTimestamp,
} from "./pdf-layout";

function formatDateRangeLabel(fromDate?: string | null, toDate?: string | null): string {
  if (!fromDate && !toDate) return "All Dates";
  if (fromDate && toDate) return `From ${fromDate} to ${toDate}`;
  if (fromDate) return `From ${fromDate}`;
  return `Up to ${toDate}`;
}

export async function buildIndividualFileDossierPdf(
  data: IndividualFileDossierReport,
): Promise<Uint8Array> {
  const m = data.matter;
  const builder = await PdfReportBuilder.create({
    letterhead: data.letterhead,
    title: `Individual Legal File Dossier - ${m.matter_number}`,
    subtitle: `${m.title} (${m.matter_type})`,
  });

  builder.drawSectionHeading("File Overview & Status");
  builder.drawKeyValueGrid([
    { label: "File Reference", value: m.matter_number },
    { label: "External Case / Registry No.", value: m.external_case_number || "—" },
    { label: "Client", value: `${m.client_name} (${m.client_number})` },
    { label: "Client Contact", value: [m.client_phone, m.client_email].filter(Boolean).join(" | ") || "—" },
    { label: "Matter Category", value: m.matter_type },
    { label: "Responsible Lawyer", value: m.responsible_lawyer_name || "Unassigned" },
    { label: "Legal Status", value: m.legal_status.toUpperCase() },
    { label: "Financial Status", value: m.financial_status || "Restricted (Non-Financial View)" },
    { label: "Current Stage", value: m.current_stage || "Not recorded" },
    { label: "Opened / Closed", value: `${m.opened_on} / ${m.closed_on || "Active"}` },
    { label: "Opposing Party", value: m.opposing_party || "—" },
    { label: "Court / Registry", value: m.court_or_registry || "—" },
  ]);

  if (m.brief_description) {
    builder.drawSectionHeading("File Brief");
    builder.drawParagraph(m.brief_description);
  }

  builder.drawSectionHeading("Case Progress History");
  builder.drawTable(
    [
      { header: "Date (EAT)", width: 105 },
      { header: "Action", width: 85 },
      { header: "Transition", width: 125 },
      { header: "Notes", width: 125 },
      { header: "Recorded By", width: 70 },
    ],
    data.stages.map((s) => [
      formatNairobiTimestamp(s.occurred_at),
      s.action.toUpperCase(),
      s.previous_stage
        ? `${s.previous_stage} -> ${s.new_stage || ""}`
        : s.new_stage || "—",
      s.description || "—",
      s.actor_name || "System",
    ]),
    "No stage movements recorded yet.",
  );

  builder.drawSectionHeading("Court & Registry Attendances");
  builder.drawTable(
    [
      { header: "Date (EAT)", width: 95 },
      { header: "Court / Venue", width: 115 },
      { header: "Purpose", width: 100 },
      { header: "Status", width: 65 },
      { header: "Outcome & Directions", width: 135 },
    ],
    data.attendances.map((a) => [
      formatNairobiTimestamp(a.scheduled_at),
      [a.court, a.venue].filter(Boolean).join(" - ") || "—",
      a.purpose,
      a.status.toUpperCase(),
      [a.latest_outcome, a.directions, a.note].filter(Boolean).join(" | ") || "—",
    ]),
    "No court attendances recorded.",
  );

  if (data.financial_summary) {
    const fs = data.financial_summary;
    builder.drawSectionHeading("Financial Position Summary (Isolated Trust & Fees)");
    builder.drawKeyValueGrid(
      [
        { label: "Financial Status", value: fs.financial_status },
        { label: "Legal Fees Billed", value: formatKes(fs.legal_fees_billed) },
        { label: "Legal Fees Received", value: formatKes(fs.legal_fees_net_received) },
        { label: "Legal Fees Outstanding", value: formatKes(fs.legal_fees_outstanding) },
        { label: "Client Funds Balance", value: formatKes(fs.client_funds_balance) },
        { label: "Third-Party Balance", value: formatKes(fs.third_party_balance) },
        { label: "Expenses / Disbursements", value: formatKes(fs.expenses) },
        { label: "Pending Cheques", value: formatKes(fs.pending_cheque_amount) },
      ],
      4,
    );

    if (data.transactions) {
      builder.drawSectionHeading("Financial Ledger Entries");
      builder.drawTable(
        [
          { header: "Date", width: 65 },
          { header: "Type", width: 55 },
          { header: "Fund Class", width: 85 },
          { header: "Purpose", width: 100 },
          { header: "Method / Ref", width: 100 },
          { header: "Amount", width: 75, align: "right" },
          { header: "Status", width: 45 },
        ],
        data.transactions.map((t) => [
          t.transaction_date,
          t.entry_kind.toUpperCase(),
          t.fund_class.replace(/_/g, " "),
          t.purpose,
          `${t.method.toUpperCase()}${t.reference ? ` (${t.reference})` : ""}`,
          formatKes(t.amount),
          t.verification ? t.verification.toUpperCase() : "POSTED",
        ]),
        "No financial transactions posted.",
      );
    }
  }

  builder.drawSectionHeading("Uploaded Documents Index");
  builder.drawTable(
    [
      { header: "Document Name", width: 260 },
      { header: "Category", width: 130 },
      { header: "Uploaded (EAT)", width: 120 },
    ],
    data.documents.map((d) => [
      d.name,
      (d.category || "general").replace(/_/g, " "),
      formatNairobiTimestamp(d.created_at),
    ]),
    "No documents uploaded to this file.",
  );

  return builder.finalize();
}

export async function buildCaseProgressPdf(
  data: CaseProgressReport,
): Promise<Uint8Array> {
  const m = data.matter;
  const builder = await PdfReportBuilder.create({
    letterhead: data.letterhead,
    title: `Case Progress History Report - ${m.matter_number}`,
    subtitle: `${m.title} | Client: ${m.client_name}`,
  });

  builder.drawSectionHeading("Matter Summary");
  builder.drawKeyValueGrid([
    { label: "File Reference", value: m.matter_number },
    { label: "External Case No.", value: m.external_case_number || "—" },
    { label: "Client", value: m.client_name },
    { label: "Matter Type", value: m.matter_type },
    { label: "Responsible Lawyer", value: m.responsible_lawyer_name || "—" },
    { label: "Legal Status", value: m.legal_status.toUpperCase() },
    { label: "Current Stage", value: m.current_stage || "Not recorded" },
  ]);

  builder.drawSectionHeading("Chronological Stage Movements");
  builder.drawTable(
    [
      { header: "Timestamp (EAT)", width: 105 },
      { header: "Action", width: 85 },
      { header: "From Stage", width: 95 },
      { header: "To Stage", width: 95 },
      { header: "Description", width: 120 },
      { header: "Actor", width: 70 },
    ],
    data.stages.map((s) => [
      formatNairobiTimestamp(s.occurred_at),
      s.action.toUpperCase(),
      s.previous_stage || "—",
      s.new_stage || "—",
      s.description || "—",
      s.actor_name || "System",
    ]),
    "No stage history entries recorded.",
  );

  return builder.finalize();
}

export async function buildCourtAttendancePdf(
  data: CourtAttendanceReport,
  dateFilter?: { fromDate?: string | null; toDate?: string | null },
): Promise<Uint8Array> {
  const m = data.matter;
  const builder = await PdfReportBuilder.create({
    orientation: "landscape",
    letterhead: data.letterhead,
    title: `Court Attendance History Report - ${m.matter_number}`,
    subtitle: `${m.title} | ${formatDateRangeLabel(dateFilter?.fromDate, dateFilter?.toDate)}`,
  });

  builder.drawSectionHeading("Matter Details");
  builder.drawKeyValueGrid(
    [
      { label: "File Reference", value: m.matter_number },
      { label: "External Case No.", value: m.external_case_number || "—" },
      { label: "Client", value: m.client_name },
      { label: "Responsible Lawyer", value: m.responsible_lawyer_name || "—" },
    ],
    4,
  );

  builder.drawSectionHeading("Court Appearance & Outcome Log");
  builder.drawTable(
    [
      { header: "Appearance (EAT)", width: 100 },
      { header: "Court & Venue", width: 120 },
      { header: "Purpose", width: 90 },
      { header: "Status", width: 65 },
      { header: "Outcome", width: 95 },
      { header: "Court Directions", width: 130 },
      { header: "Next Date / Action", width: 100 },
      { header: "Logged By", width: 60 },
    ],
    data.attendances.map((a) => [
      formatNairobiTimestamp(a.scheduled_at),
      [a.court, a.venue].filter(Boolean).join(" - ") || "—",
      a.purpose,
      a.status.toUpperCase(),
      a.outcome || "Pending",
      [a.directions, a.note].filter(Boolean).join(" | ") || "—",
      a.next_scheduled_at
        ? `${formatNairobiDate(a.next_scheduled_at)} (${a.next_action || ""})`
        : a.next_action || "—",
      a.recorded_by || "—",
    ]),
    "No court attendances recorded for this filter.",
  );

  return builder.finalize();
}

export async function buildPaymentStatementPdf(
  data: PaymentStatementReport,
): Promise<Uint8Array> {
  const st = data.statement;
  const builder = await PdfReportBuilder.create({
    letterhead: data.letterhead,
    title: `Client Financial & Payment Statement - ${st.matter_number}`,
    subtitle: `${st.matter_title} | Client: ${st.client_name}`,
  });

  builder.drawSectionHeading("Account Overview & Dual Status");
  builder.drawKeyValueGrid([
    { label: "Client Name", value: st.client_name },
    { label: "File Reference", value: `${st.matter_number}${st.external_case_number ? ` (${st.external_case_number})` : ""}` },
    { label: "Matter Type", value: st.matter_type },
    { label: "Responsible Lawyer", value: st.responsible_lawyer_name || "—" },
    { label: "Legal Status", value: st.legal_status.toUpperCase() },
    { label: "Financial Status", value: st.financial_status },
  ]);

  const lfc = st.fund_class_summaries?.legal_fee;
  const cfc = st.fund_class_summaries?.client_funds;
  const tpc = st.fund_class_summaries?.third_party_disbursement;

  builder.drawSectionHeading("Segregated Fund Balances");
  builder.drawKeyValueGrid(
    [
      {
        label: "Legal Fees Billed",
        value: formatKes(lfc ? lfc.billed : st.agreement_totals.legal_fees_billed),
      },
      {
        label: "Legal Fees Net Received",
        value: formatKes(lfc ? lfc.net_received : st.totals.legal_fees_received),
      },
      {
        label: "Legal Fees Outstanding",
        value: formatKes(lfc ? lfc.outstanding : st.agreement_totals.outstanding_balance),
      },
      {
        label: "Client Funds (Trust) Balance",
        value: formatKes(cfc ? cfc.balance : st.totals.client_funds_received),
      },
      {
        label: "Third-Party Disbursements Bal.",
        value: formatKes(tpc ? tpc.balance : st.totals.third_party_received),
      },
      {
        label: "Total Recorded Expenses",
        value: formatKes(st.totals.expenses),
      },
      {
        label: "Pending / Uncleared Cheques",
        value: formatKes(st.totals.pending_cheque_amount),
      },
      {
        label: "Total Refunds Issued",
        value: formatKes(st.refund_totals?.total_refunds ?? 0),
      },
    ],
    4,
  );

  if (st.agreements.length > 0) {
    builder.drawSectionHeading("Fee Agreements & Billing Schedule");
    builder.drawTable(
      [
        { header: "Fee Bucket", width: 110 },
        { header: "Label / Description", width: 200 },
        { header: "Agreed Amount", width: 95, align: "right" },
        { header: "Effective / Recorded", width: 105 },
      ],
      st.agreements.map((ag) => [
        ag.fund_class.replace(/_/g, " ").toUpperCase(),
        ag.category_label + (ag.description ? ` - ${ag.description}` : ""),
        formatKes(ag.amount),
        formatNairobiDate(ag.recorded_at),
      ]),
    );
  }

  builder.drawSectionHeading("Transaction Ledger");
  builder.drawTable(
    [
      { header: "Date", width: 65 },
      { header: "Kind", width: 55 },
      { header: "Fund Class", width: 85 },
      { header: "Purpose", width: 95 },
      { header: "Method & Reference", width: 110 },
      { header: "Amount", width: 70, align: "right" },
      { header: "Check", width: 45 },
    ],
    st.transactions.map((t) => [
      t.transaction_date,
      t.entry_kind.toUpperCase(),
      t.fund_class.replace(/_/g, " "),
      t.purpose,
      `${t.method.toUpperCase()}${t.reference ? ` | ${t.reference}` : ""}`,
      formatKes(t.amount),
      t.is_reversed
        ? "REVERSED"
        : t.verification
          ? t.verification.toUpperCase()
          : t.method === "cheque"
            ? "PENDING"
            : "POSTED",
    ]),
    "No financial transactions posted for this matter.",
  );

  return builder.finalize();
}

export async function buildExpenseStatementPdf(
  data: ExpenseStatementReport,
  dateFilter?: { fromDate?: string | null; toDate?: string | null },
): Promise<Uint8Array> {
  const builder = await PdfReportBuilder.create({
    orientation: "landscape",
    letterhead: data.letterhead,
    title: "Expense & Refund Statement Report",
    subtitle: `${data.matter_id ? "Filtered to Selected Matter" : "Authorized Portfolio Scope"} | ${formatDateRangeLabel(dateFilter?.fromDate, dateFilter?.toDate)}`,
  });

  builder.drawSectionHeading("Summary");
  builder.drawKeyValueGrid([
    { label: "Total Expenses & Refunds", value: formatKes(data.total_expenses) },
    { label: "Line Items Count", value: String(data.items.length) },
  ]);

  builder.drawSectionHeading("Itemized Disbursements & Refunds");
  builder.drawTable(
    [
      { header: "Date", width: 70 },
      { header: "File Ref", width: 85 },
      { header: "Client", width: 110 },
      { header: "Kind", width: 60 },
      { header: "Fund Class", width: 90 },
      { header: "Purpose", width: 110 },
      { header: "Method / Ref", width: 105 },
      { header: "Amount", width: 75, align: "right" },
      { header: "Recorded By", width: 75 },
    ],
    data.items.map((item) => [
      item.transaction_date,
      item.matter_number,
      item.client_name,
      item.entry_kind.toUpperCase(),
      item.fund_class.replace(/_/g, " "),
      item.purpose,
      `${item.method.toUpperCase()}${item.reference ? ` (${item.reference})` : ""}`,
      formatKes(item.amount),
      item.actor_name || "—",
    ]),
    "No expenses or refunds match the selected filter.",
  );

  return builder.finalize();
}

export async function buildClientAccountSummaryPdf(
  data: ClientAccountSummaryReport,
): Promise<Uint8Array> {
  const c = data.client;
  const builder = await PdfReportBuilder.create({
    orientation: "landscape",
    letterhead: data.letterhead,
    title: `Client Account Summary - ${c.full_name}`,
    subtitle: `Client No: ${c.client_number} | Type: ${c.client_type.toUpperCase()}`,
  });

  builder.drawSectionHeading("Client Particulars & Consolidated Totals");
  builder.drawKeyValueGrid(
    [
      { label: "Client Number", value: c.client_number },
      { label: "Full Name", value: c.full_name },
      { label: "Contact", value: [c.phone, c.email].filter(Boolean).join(" | ") || "—" },
      { label: "Files Count", value: String(data.matters.length) },
      { label: "Total Fees Billed", value: formatKes(data.totals.legal_fees_billed) },
      { label: "Total Fees Received", value: formatKes(data.totals.legal_fees_received) },
      { label: "Total Outstanding Fees", value: formatKes(data.totals.legal_fees_outstanding) },
      { label: "Total Client Funds Bal.", value: formatKes(data.totals.client_funds_balance) },
    ],
    4,
  );

  builder.drawSectionHeading("Per-File Financial Breakdown");
  builder.drawTable(
    [
      { header: "File Ref", width: 85 },
      { header: "Matter Title", width: 145 },
      { header: "Lawyer", width: 90 },
      { header: "Legal Status", width: 70 },
      { header: "Fin. Status", width: 80 },
      { header: "Billed", width: 75, align: "right" },
      { header: "Received", width: 75, align: "right" },
      { header: "Outstanding", width: 75, align: "right" },
      { header: "Client Funds", width: 75, align: "right" },
    ],
    data.matters.map((m) => [
      m.matter_number,
      m.title,
      m.responsible_lawyer_name || "—",
      m.legal_status.toUpperCase(),
      m.financial_status,
      formatKes(m.legal_fees_billed),
      formatKes(m.legal_fees_net_received),
      formatKes(m.legal_fees_outstanding),
      formatKes(m.client_funds_balance),
    ]),
    "No authorized files found for this client.",
  );

  return builder.finalize();
}

export async function buildCourtDiaryPdf(
  data: CourtDiaryReport,
  dateFilter?: { fromDate?: string | null; toDate?: string | null },
): Promise<Uint8Array> {
  const builder = await PdfReportBuilder.create({
    orientation: "landscape",
    letterhead: data.letterhead,
    title: "Court Diary & Cause List Report",
    subtitle: formatDateRangeLabel(dateFilter?.fromDate, dateFilter?.toDate),
  });

  builder.drawSectionHeading(`Scheduled Court & Registry Matters (${data.events.length})`);
  builder.drawTable(
    [
      { header: "Date & Time (EAT)", width: 100 },
      { header: "File / Case No.", width: 95 },
      { header: "Client", width: 100 },
      { header: "Court & Venue", width: 115 },
      { header: "Purpose", width: 85 },
      { header: "Lawyer", width: 80 },
      { header: "Expected Action", width: 100 },
      { header: "Status / Outcome", width: 95 },
    ],
    data.events.map((e) => [
      formatNairobiTimestamp(e.scheduled_at),
      e.external_case_number
        ? `${e.matter_number} (${e.external_case_number})`
        : e.matter_number,
      e.client_name,
      [e.court, e.venue].filter(Boolean).join(" - ") || "—",
      e.purpose,
      e.lawyer_name || "—",
      e.expected_action || e.expected_stage || "—",
      e.outcome ? `${e.status.toUpperCase()}: ${e.outcome}` : e.status.toUpperCase(),
    ]),
    "No court diary entries match the selected date range.",
  );

  return builder.finalize();
}

export async function buildLawyerPerformancePdf(
  data: LawyerPerformanceReport,
  dateFilter?: { fromDate?: string | null; toDate?: string | null },
): Promise<Uint8Array> {
  const builder = await PdfReportBuilder.create({
    orientation: "landscape",
    letterhead: data.letterhead,
    title: `Lawyer Workload & Financial Report - ${data.lawyer_name}`,
    subtitle: formatDateRangeLabel(dateFilter?.fromDate, dateFilter?.toDate),
  });

  builder.drawSectionHeading("Portfolio Summary");
  builder.drawKeyValueGrid(
    [
      { label: "Advocate", value: data.lawyer_name },
      { label: "Total Files", value: String(data.matters.length) },
      { label: "Legal Fees Billed", value: formatKes(data.totals.legal_fees_billed) },
      { label: "Legal Fees Received", value: formatKes(data.totals.legal_fees_received) },
      { label: "Outstanding Legal Fees", value: formatKes(data.totals.legal_fees_outstanding) },
    ],
    5,
  );

  builder.drawSectionHeading("Assigned Files Breakdown");
  builder.drawTable(
    [
      { header: "File Ref", width: 85 },
      { header: "Client", width: 110 },
      { header: "Title", width: 130 },
      { header: "Current Stage", width: 85 },
      { header: "Legal Status", width: 70 },
      { header: "Fin. Status", width: 80 },
      { header: "Billed", width: 70, align: "right" },
      { header: "Received", width: 70, align: "right" },
      { header: "Outstanding", width: 70, align: "right" },
    ],
    data.matters.map((m) => [
      m.external_case_number ? `${m.matter_number} (${m.external_case_number})` : m.matter_number,
      m.client_name,
      m.title,
      m.current_stage || "—",
      m.legal_status.toUpperCase(),
      m.financial_status,
      formatKes(m.legal_fees_billed),
      formatKes(m.legal_fees_received),
      formatKes(m.legal_fees_outstanding),
    ]),
    "No files assigned within this period.",
  );

  return builder.finalize();
}

export async function buildFirmFinancialPdf(
  data: FirmFinancialReport,
  dateFilter?: { fromDate?: string | null; toDate?: string | null },
): Promise<Uint8Array> {
  const t = data.totals;
  const builder = await PdfReportBuilder.create({
    orientation: "landscape",
    letterhead: data.letterhead,
    title: "Firm-Wide Financial Performance & Trust Report",
    subtitle: `Confidential Administrator Report | ${formatDateRangeLabel(dateFilter?.fromDate, dateFilter?.toDate)}`,
  });

  builder.drawSectionHeading("Firm-Wide Aggregates");
  builder.drawKeyValueGrid(
    [
      { label: "Total Legal Fees Billed", value: formatKes(t.legal_fees_billed) },
      { label: "Legal Fees Received", value: formatKes(t.legal_fees_received) },
      { label: "Outstanding Legal Fees", value: formatKes(t.legal_fees_outstanding) },
      { label: "Client Funds Balance", value: formatKes(t.client_funds_balance) },
      { label: "Third-Party Balance", value: formatKes(t.third_party_balance) },
      { label: "Disbursements / Expenses", value: formatKes(t.expenses) },
      { label: "Pending Cheques", value: formatKes(t.pending_cheque_amount) },
    ],
    4,
  );

  builder.drawSectionHeading("Performance by Advocate");
  builder.drawTable(
    [
      { header: "Advocate", width: 170 },
      { header: "Files", width: 55, align: "right" },
      { header: "Fees Billed", width: 130, align: "right" },
      { header: "Fees Received", width: 130, align: "right" },
      { header: "Outstanding", width: 130, align: "right" },
      { header: "Client Funds Bal.", width: 130, align: "right" },
    ],
    data.by_lawyer.map((l) => [
      l.lawyer_name,
      String(l.files_count),
      formatKes(l.legal_fees_billed),
      formatKes(l.legal_fees_received),
      formatKes(l.legal_fees_outstanding),
      formatKes(l.client_funds_balance),
    ]),
    "No active advocates found.",
  );

  builder.drawSectionHeading("Totals by Payment Method (Period Filter Applied)");
  builder.drawTable(
    [
      { header: "Payment Method", width: 240 },
      { header: "Cleared Receipts", width: 240, align: "right" },
      { header: "Expenses & Refunds", width: 240, align: "right" },
    ],
    data.method_breakdown.map((mb) => [
      mb.method.replace(/_/g, " ").toUpperCase(),
      formatKes(mb.received),
      formatKes(mb.expenses),
    ]),
    "No financial postings recorded in the selected range.",
  );

  return builder.finalize();
}

export async function buildClosedFilesPdf(
  data: ClosedFilesReport,
  dateFilter?: { fromDate?: string | null; toDate?: string | null },
): Promise<Uint8Array> {
  const builder = await PdfReportBuilder.create({
    orientation: "landscape",
    letterhead: data.letterhead,
    title: "Closed & Concluded Files Reconciliation Report",
    subtitle: `Legal Status vs Independent Financial Status | ${formatDateRangeLabel(dateFilter?.fromDate, dateFilter?.toDate)}`,
  });

  builder.drawSectionHeading(`Concluded / Closed Files (${data.files.length})`);
  builder.drawTable(
    [
      { header: "File Ref", width: 85 },
      { header: "Client", width: 115 },
      { header: "Title", width: 140 },
      { header: "Lawyer", width: 95 },
      { header: "Legal Status", width: 75 },
      { header: "Financial Status", width: 95 },
      { header: "Outstanding Fees", width: 85, align: "right" },
      { header: "Closed Date", width: 70 },
    ],
    data.files.map((f) => [
      f.external_case_number ? `${f.matter_number} (${f.external_case_number})` : f.matter_number,
      f.client_name,
      f.title,
      f.responsible_lawyer_name || "—",
      f.legal_status.toUpperCase(),
      f.financial_status,
      formatKes(f.legal_fees_outstanding),
      f.closed_on || "—",
    ]),
    "No concluded, closed, or archived files match the selected filter.",
  );

  return builder.finalize();
}
