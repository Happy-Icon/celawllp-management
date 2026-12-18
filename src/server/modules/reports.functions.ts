import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireManagementStagingAuth } from "@/integrations/supabase/auth-middleware";
import {
  readCaseProgressReport,
  readClientAccountSummaryReport,
  readClosedFilesReport,
  readCourtAttendanceReport,
  readCourtDiaryReport,
  readExpenseStatementReport,
  readFirmFinancialReport,
  readIndividualFileDossierReport,
  readLawyerReport,
  readPaymentStatementReport,
} from "@/server/management-db.server";
import { verifiedActor } from "@/server/modules/workspace-actor";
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
} from "@/server/pdf/report-generators";

const optionalIsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .optional();

const reportRequestSchema = z.discriminatedUnion("reportType", [
  z.object({
    reportType: z.literal("individual_file_dossier"),
    matterId: z.string().uuid(),
  }),
  z.object({
    reportType: z.literal("case_progress"),
    matterId: z.string().uuid(),
  }),
  z.object({
    reportType: z.literal("court_attendance"),
    matterId: z.string().uuid(),
    fromDate: optionalIsoDate,
    toDate: optionalIsoDate,
  }),
  z.object({
    reportType: z.literal("payment_statement"),
    matterId: z.string().uuid(),
  }),
  z.object({
    reportType: z.literal("expense_statement"),
    matterId: z.string().uuid().nullable().optional(),
    fromDate: optionalIsoDate,
    toDate: optionalIsoDate,
  }),
  z.object({
    reportType: z.literal("client_account_summary"),
    clientId: z.string().uuid(),
  }),
  z.object({
    reportType: z.literal("court_diary"),
    fromDate: optionalIsoDate,
    toDate: optionalIsoDate,
    lawyerId: z.string().uuid().nullable().optional(),
  }),
  z.object({
    reportType: z.literal("lawyer_report"),
    lawyerId: z.string().uuid().nullable().optional(),
    fromDate: optionalIsoDate,
    toDate: optionalIsoDate,
  }),
  z.object({
    reportType: z.literal("firm_financial"),
    fromDate: optionalIsoDate,
    toDate: optionalIsoDate,
  }),
  z.object({
    reportType: z.literal("closed_files"),
    fromDate: optionalIsoDate,
    toDate: optionalIsoDate,
    lawyerId: z.string().uuid().nullable().optional(),
  }),
]);

export type WorkspaceReportRequest = z.infer<typeof reportRequestSchema>;

export interface GeneratedReportPdfResult {
  filename: string;
  mimeType: "application/pdf";
  base64Pdf: string;
  generatedAt: string;
  title: string;
}

function safeSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export const generateWorkspaceReportPdf = createServerFn({ method: "POST" })
  .middleware([requireManagementStagingAuth])
  .inputValidator((input: unknown) => reportRequestSchema.parse(input))
  .handler(async ({ data, context }): Promise<GeneratedReportPdfResult> => {
    const actor = verifiedActor(context);
    const stamp = new Date().toISOString().slice(0, 10);

    try {
      switch (data.reportType) {
        case "individual_file_dossier": {
          const report = await readIndividualFileDossierReport(actor, data.matterId);
          const bytes = await buildIndividualFileDossierPdf(report);
          return {
            filename: `file-dossier-${safeSlug(report.matter.matter_number)}-${stamp}.pdf`,
            mimeType: "application/pdf",
            base64Pdf: Buffer.from(bytes).toString("base64"),
            generatedAt: report.letterhead.generated_at,
            title: `File Dossier — ${report.matter.matter_number}`,
          };
        }
        case "case_progress": {
          const report = await readCaseProgressReport(actor, data.matterId);
          const bytes = await buildCaseProgressPdf(report);
          return {
            filename: `case-progress-${safeSlug(report.matter.matter_number)}-${stamp}.pdf`,
            mimeType: "application/pdf",
            base64Pdf: Buffer.from(bytes).toString("base64"),
            generatedAt: report.letterhead.generated_at,
            title: `Case Progress — ${report.matter.matter_number}`,
          };
        }
        case "court_attendance": {
          const report = await readCourtAttendanceReport(actor, {
            matterId: data.matterId,
            fromDate: data.fromDate ?? null,
            toDate: data.toDate ?? null,
          });
          const bytes = await buildCourtAttendancePdf(report, {
            fromDate: data.fromDate,
            toDate: data.toDate,
          });
          return {
            filename: `court-attendance-${safeSlug(report.matter.matter_number)}-${stamp}.pdf`,
            mimeType: "application/pdf",
            base64Pdf: Buffer.from(bytes).toString("base64"),
            generatedAt: report.letterhead.generated_at,
            title: `Court Attendance — ${report.matter.matter_number}`,
          };
        }
        case "payment_statement": {
          const report = await readPaymentStatementReport(actor, data.matterId);
          const bytes = await buildPaymentStatementPdf(report);
          return {
            filename: `payment-statement-${safeSlug(report.statement.matter_number)}-${stamp}.pdf`,
            mimeType: "application/pdf",
            base64Pdf: Buffer.from(bytes).toString("base64"),
            generatedAt: report.letterhead.generated_at,
            title: `Payment Statement — ${report.statement.matter_number}`,
          };
        }
        case "expense_statement": {
          const report = await readExpenseStatementReport(actor, {
            matterId: data.matterId ?? null,
            fromDate: data.fromDate ?? null,
            toDate: data.toDate ?? null,
          });
          const bytes = await buildExpenseStatementPdf(report, {
            fromDate: data.fromDate,
            toDate: data.toDate,
          });
          return {
            filename: `expense-statement-${stamp}.pdf`,
            mimeType: "application/pdf",
            base64Pdf: Buffer.from(bytes).toString("base64"),
            generatedAt: report.letterhead.generated_at,
            title: "Expense & Refund Statement",
          };
        }
        case "client_account_summary": {
          const report = await readClientAccountSummaryReport(actor, data.clientId);
          const bytes = await buildClientAccountSummaryPdf(report);
          return {
            filename: `client-account-${safeSlug(report.client.client_number)}-${stamp}.pdf`,
            mimeType: "application/pdf",
            base64Pdf: Buffer.from(bytes).toString("base64"),
            generatedAt: report.letterhead.generated_at,
            title: `Client Account — ${report.client.full_name}`,
          };
        }
        case "court_diary": {
          const report = await readCourtDiaryReport(actor, {
            fromDate: data.fromDate ?? null,
            toDate: data.toDate ?? null,
            lawyerId: data.lawyerId ?? null,
          });
          const bytes = await buildCourtDiaryPdf(report, {
            fromDate: data.fromDate,
            toDate: data.toDate,
          });
          return {
            filename: `court-diary-${stamp}.pdf`,
            mimeType: "application/pdf",
            base64Pdf: Buffer.from(bytes).toString("base64"),
            generatedAt: report.letterhead.generated_at,
            title: "Court Diary & Cause List",
          };
        }
        case "lawyer_report": {
          const report = await readLawyerReport(actor, {
            lawyerId: data.lawyerId ?? null,
            fromDate: data.fromDate ?? null,
            toDate: data.toDate ?? null,
          });
          const bytes = await buildLawyerPerformancePdf(report, {
            fromDate: data.fromDate,
            toDate: data.toDate,
          });
          return {
            filename: `lawyer-report-${safeSlug(report.lawyer_name)}-${stamp}.pdf`,
            mimeType: "application/pdf",
            base64Pdf: Buffer.from(bytes).toString("base64"),
            generatedAt: report.letterhead.generated_at,
            title: `Lawyer Report — ${report.lawyer_name}`,
          };
        }
        case "firm_financial": {
          const report = await readFirmFinancialReport(actor, {
            fromDate: data.fromDate ?? null,
            toDate: data.toDate ?? null,
          });
          const bytes = await buildFirmFinancialPdf(report, {
            fromDate: data.fromDate,
            toDate: data.toDate,
          });
          return {
            filename: `firm-financial-report-${stamp}.pdf`,
            mimeType: "application/pdf",
            base64Pdf: Buffer.from(bytes).toString("base64"),
            generatedAt: report.letterhead.generated_at,
            title: "Firm-Wide Financial Report",
          };
        }
        case "closed_files": {
          const report = await readClosedFilesReport(actor, {
            fromDate: data.fromDate ?? null,
            toDate: data.toDate ?? null,
            lawyerId: data.lawyerId ?? null,
          });
          const bytes = await buildClosedFilesPdf(report, {
            fromDate: data.fromDate,
            toDate: data.toDate,
          });
          return {
            filename: `closed-files-report-${stamp}.pdf`,
            mimeType: "application/pdf",
            base64Pdf: Buffer.from(bytes).toString("base64"),
            generatedAt: report.letterhead.generated_at,
            title: "Closed & Concluded Files Report",
          };
        }
      }
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      console.error(
        `[reports:${data.reportType}] generation failed:`,
        error instanceof Error ? error.message : "UnknownError",
      );
      if (code === "42501") {
        throw new Error("You are not authorized to generate this report.");
      }
      if (code === "22023") {
        throw new Error("Check the selected report filters and try again.");
      }
      throw new Error("The requested PDF report could not be generated.");
    }
  });
