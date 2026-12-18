import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Download,
  FilePenLine,
  FileUp,
  PauseCircle,
  Plus,
  Printer,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { logWorkspaceFileAccess } from "@/server/modules/auth-audit.functions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormDrawer } from "@/components/app/form-drawer";
import { selectClass } from "@/components/app/form-dialog";
import { ErrorState, LoadingState } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  CorrectionRequestDialog,
  type CorrectionEditableField,
} from "@/components/app/workspace/correction-request-dialog";
import { downloadGeneratedPdf } from "@/lib/pdf-client";
import { formatDate, formatDateTime, formatKsh, todayNairobi } from "@/lib/format";
import { generateWorkspaceReportPdf } from "@/server/modules/reports.functions";
import type { MatterDocumentRow } from "@/server/management-db.server";
import { listAttendanceFeeTasks } from "@/server/modules/court-diary.functions";
import {
  downloadMatterDocument,
  uploadMatterDocument,
} from "@/server/modules/file-register.functions";
import {
  listPaymentPurposeCategories,
  postFinancialTransactionV2,
  readFinancialStatement,
  recordFinancialAgreement,
  setFinancialPostingEnabled,
  verifyFinancialPosting,
} from "@/server/modules/finance.functions";

type EntryKind = "receipt" | "expense" | "refund";
type FundClass = "legal_fee" | "client_funds" | "third_party_disbursement";
type PaymentMethod = "mpesa" | "bank_transfer" | "cheque" | "other";
type PracticeGroup = "civil_litigation" | "criminal_litigation" | "conveyancing" | "general";

function resolvePracticeGroup(categoryCode: string | null | undefined): PracticeGroup {
  if (categoryCode === "civil_litigation") return "civil_litigation";
  if (categoryCode === "criminal_litigation") return "criminal_litigation";
  if (categoryCode === "conveyancing") return "conveyancing";
  return "general";
}

const FUND_CLASS_LABELS: Record<FundClass, string> = {
  legal_fee: "Legal Fees",
  client_funds: "Client Funds",
  third_party_disbursement: "Third-Party Disbursements",
};

const METHOD_LABELS: Record<PaymentMethod, string> = {
  mpesa: "M-Pesa",
  bank_transfer: "Bank Transfer",
  cheque: "Cheque",
  other: "Other",
};

export function MatterFinancePanel({
  matterId,
  categoryCode,
  documents,
  isAdmin,
  currentUserId,
}: {
  matterId: string;
  categoryCode?: string | null;
  documents: MatterDocumentRow[];
  isAdmin: boolean;
  currentUserId: string;
}) {
  const queryClient = useQueryClient();
  const practiceGroup = resolvePracticeGroup(categoryCode);

  const [entryKind, setEntryKind] = useState<EntryKind>("receipt");
  const [fundClass, setFundClass] = useState<FundClass>("legal_fee");
  const [purposeChoice, setPurposeChoice] = useState("");
  const [customPurpose, setCustomPurpose] = useState("");
  const [amount, setAmount] = useState("");
  const [transactionDate, setTransactionDate] = useState(() => todayNairobi());
  const [method, setMethod] = useState<PaymentMethod>("mpesa");
  const [transactionCode, setTransactionCode] = useState("");
  const [payerName, setPayerName] = useState("");
  const [bankName, setBankName] = useState("");
  const [chequeNumber, setChequeNumber] = useState("");
  const [otherDescription, setOtherDescription] = useState("");
  const [reference, setReference] = useState("");
  const [evidenceDocumentId, setEvidenceDocumentId] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const evidenceInputRef = useRef<HTMLInputElement | null>(null);
  const [financeTab, setFinanceTab] = useState("statement");
  const [postDrawerOpen, setPostDrawerOpen] = useState(false);
  const [feeDrawerOpen, setFeeDrawerOpen] = useState(false);
  const [pauseConfirmOpen, setPauseConfirmOpen] = useState(false);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  const [billCategory, setBillCategory] = useState("Legal fees");
  const [billDescription, setBillDescription] = useState("");
  const [billFundClass, setBillFundClass] = useState<FundClass>("legal_fee");
  const [billAmount, setBillAmount] = useState("");
  const [billAttendanceId, setBillAttendanceId] = useState("");
  const [billRequestId, setBillRequestId] = useState(() => crypto.randomUUID());

  const [verifyTargetId, setVerifyTargetId] = useState<string | null>(null);
  const [verifyReason, setVerifyReason] = useState("");
  const [verifyRequestId, setVerifyRequestId] = useState(() => crypto.randomUUID());
  const [postingToggleReason, setPostingToggleReason] = useState("");
  const [correctionTarget, setCorrectionTarget] = useState<{
    entityType: "financial_posting" | "financial_agreement";
    entityId: string;
    title: string;
    fields: CorrectionEditableField[];
  } | null>(null);

  const statementQuery = useQuery({
    queryKey: ["workspace-financial-statement", matterId],
    queryFn: () => readFinancialStatement({ data: { matterId } }),
  });

  const purposeCategoriesQuery = useQuery({
    queryKey: ["workspace-payment-purposes", practiceGroup],
    queryFn: () => listPaymentPurposeCategories({ data: { practiceGroup } }),
  });

  const feeTasksQuery = useQuery({
    queryKey: ["workspace-attendance-fee-tasks"],
    queryFn: () => listAttendanceFeeTasks(),
  });

  useEffect(() => {
    void logWorkspaceFileAccess({
      data: { matterId, accessType: "statement_viewed" },
    }).catch(() => undefined);
  }, [matterId]);

  const matterFeeTasks = useMemo(
    () => (feeTasksQuery.data ?? []).filter((task) => task.matter_id === matterId),
    [feeTasksQuery.data, matterId],
  );

  const purposeCategoryRows = purposeCategoriesQuery.data;
  const purposeOptions = useMemo(() => {
    const seen = new Set<string>();
    const deduped: NonNullable<typeof purposeCategoryRows> = [];
    for (const item of purposeCategoryRows ?? []) {
      if (!item.is_enabled) continue;
      const key = item.label.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(item);
    }
    return deduped;
  }, [purposeCategoryRows]);

  const agreementMutation = useMutation({
    mutationFn: recordFinancialAgreement,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-financial-statement", matterId] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-matters"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-attendance-fee-tasks"] }),
      ]);
      setBillDescription("");
      setBillAmount("");
      setBillAttendanceId("");
      setBillRequestId(crypto.randomUUID());
      setFeeDrawerOpen(false);
      toast.success("Agreed / billed fee item recorded.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not record fee item.");
    },
  });

  const postMutation = useMutation({
    mutationFn: postFinancialTransactionV2,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-financial-statement", matterId] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-matters"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
      ]);
      setPurposeChoice("");
      setCustomPurpose("");
      setAmount("");
      setTransactionCode("");
      setPayerName("");
      setBankName("");
      setChequeNumber("");
      setOtherDescription("");
      setReference("");
      setEvidenceDocumentId("");
      setRequestId(crypto.randomUUID());
      setPostDrawerOpen(false);
      toast.success("Financial entry recorded.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Financial posting is unavailable.");
    },
  });

  const verifyMutation = useMutation({
    mutationFn: verifyFinancialPosting,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-financial-statement", matterId] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-matters"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
      ]);
      setVerifyTargetId(null);
      setVerifyReason("");
      setVerifyRequestId(crypto.randomUUID());
      toast.success("Cheque clearance recorded.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Verification failed.");
    },
  });

  const togglePostingMutation = useMutation({
    mutationFn: setFinancialPostingEnabled,
    onSuccess: async (enabled) => {
      await queryClient.invalidateQueries({
        queryKey: ["workspace-financial-statement", matterId],
      });
      setPostingToggleReason("");
      setPauseConfirmOpen(false);
      toast.success(enabled ? "Financial posting enabled." : "Financial posting disabled.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not update posting policy.");
    },
  });

  const exportPdfMutation = useMutation({
    mutationFn: async (reportType: "payment_statement" | "expense_statement") =>
      generateWorkspaceReportPdf({
        data:
          reportType === "payment_statement"
            ? { reportType: "payment_statement", matterId }
            : { reportType: "expense_statement", matterId },
      }),
    onSuccess: (res) => {
      downloadGeneratedPdf(res);
      toast.success(`Downloaded ${res.filename}`);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "PDF generation failed.");
    },
  });

  const evidenceDownloadMutation = useMutation({
    mutationFn: downloadMatterDocument,
    onSuccess: (file) => {
      const link = document.createElement("a");
      link.href = file.signedUrl;
      link.download = file.fileName;
      link.rel = "noopener noreferrer";
      document.body.appendChild(link);
      link.click();
      link.remove();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not download evidence document.");
    },
  });

  function submitAgreement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    agreementMutation.mutate({
      data: {
        matterId,
        categoryLabel: billCategory,
        description: billDescription,
        fundClass: billFundClass,
        amount: billAmount,
        attendanceId: billAttendanceId || null,
        requestId: billRequestId,
      },
    });
  }

  function submitPosting() {
    const resolvedPurpose =
      purposeChoice === "__custom__" ? customPurpose.trim() : purposeChoice.trim();
    if (!resolvedPurpose) {
      toast.error("Select or specify a payment purpose.");
      return;
    }

    const methodDetails =
      method === "mpesa"
        ? { method: "mpesa" as const, transactionCode, payerName }
        : method === "bank_transfer"
          ? { method: "bank_transfer" as const, bankName, payerName }
          : method === "cheque"
            ? { method: "cheque" as const, chequeNumber, bankName }
            : { method: "other" as const, description: otherDescription };

    postMutation.mutate({
      data: {
        matterId,
        entryKind,
        purpose: resolvedPurpose,
        fundClass,
        amount,
        methodDetails,
        reference:
          method === "mpesa"
            ? transactionCode.trim() || null
            : method === "cheque"
              ? chequeNumber.trim() || null
              : reference.trim() || null,
        evidenceDocumentId: evidenceDocumentId || null,
        transactionDate: transactionDate || null,
        requestId,
      },
    });
  }

  const uploadEvidenceMutation = useMutation({
    mutationFn: async () => {
      if (!evidenceFile) throw new Error("Choose a payment receipt or confirmation file first.");
      const formData = new FormData();
      formData.set("matterId", matterId);
      formData.set("category", "financial_evidence");
      formData.set("file", evidenceFile);
      return uploadMatterDocument({ data: formData });
    },
    onSuccess: async (uploaded) => {
      await queryClient.invalidateQueries({
        queryKey: ["workspace-matter-documents", matterId],
      });
      setEvidenceDocumentId(uploaded.id);
      setEvidenceFile(null);
      if (evidenceInputRef.current) {
        evidenceInputRef.current.value = "";
      }
      toast.success("Payment evidence uploaded and attached.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Evidence upload failed.");
    },
  });

  function submitVerification(postingId: string, outcome: "cleared" | "rejected") {
    verifyMutation.mutate({
      data: {
        postingId,
        outcome,
        reason: verifyReason,
        requestId: verifyRequestId,
      },
    });
  }

  if (statementQuery.isLoading) {
    return <LoadingState label="Loading file financial ledger…" />;
  }

  if (statementQuery.isError || !statementQuery.data) {
    return (
      <ErrorState
        error={statementQuery.error ?? new Error("Financial ledger could not be verified for this file.")}
        onRetry={() => void statementQuery.refetch()}
      />
    );
  }

  const statement = statementQuery.data;
  const totals = statement.totals;
  const agreementTotals = statement.agreement_totals;
  const pendingCheques = statement.transactions.filter(
    (tx) => tx.method === "cheque" && tx.verification === null,
  );

  const handlePrintStatement = () => {
    setFinanceTab("statement");
    window.setTimeout(() => window.print(), 80);
  };

  const renderClearance = (tx: (typeof statement.transactions)[number]) => {
    const canVerifyCheque =
      isAdmin &&
      tx.method === "cheque" &&
      tx.verification === null &&
      tx.actor_id !== currentUserId;
    if (tx.method !== "cheque") return <span className="text-muted-foreground">Posted</span>;
    return (
      <div className="space-y-1.5">
        <StatusBadge status={tx.verification ?? "pending_verification"} />
        {canVerifyCheque && (
          <div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setVerifyTargetId(verifyTargetId === tx.id ? null : tx.id);
                setVerifyReason("");
                setVerifyRequestId(crypto.randomUUID());
              }}
            >
              Verify Cheque
            </Button>
          </div>
        )}
        {verifyTargetId === tx.id && (
          <div className="mt-2 space-y-2 rounded-md border bg-muted/20 p-3">
            <Label htmlFor={`verify-reason-${tx.id}`}>Clearance / rejection reason</Label>
            <Input
              id={`verify-reason-${tx.id}`}
              value={verifyReason}
              onChange={(e) => setVerifyReason(e.target.value)}
              placeholder="Enter bank slip / clearance note"
            />
            <div className="flex gap-1.5">
              <Button
                type="button"
                size="sm"
                disabled={verifyMutation.isPending || !verifyReason.trim()}
                onClick={() => submitVerification(tx.id, "cleared")}
              >
                Clear Cheque
              </Button>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={verifyMutation.isPending || !verifyReason.trim()}
                onClick={() => submitVerification(tx.id, "rejected")}
              >
                Reject
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="space-y-4 rounded-lg border bg-card p-5 shadow-card">
      <div className="no-print flex flex-wrap items-start justify-between gap-3 border-b pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold">File Financial Ledger &amp; Statement</h3>
            <StatusBadge status={statement.financial_status} />
            {!statement.posting_enabled && (
              <StatusBadge status="paused" />
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {statement.client_name} · <span className="tabular-nums">{statement.matter_number}</span> ·
            Legal fees, client funds, and disbursements tracked independently of legal status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setFeeDrawerOpen(true)}
          >
            <Plus className="h-4 w-4" /> Add Agreed Fee
          </Button>
          {statement.posting_enabled && (
            <Button type="button" size="sm" onClick={() => setPostDrawerOpen(true)}>
              <Plus className="h-4 w-4" /> Record Entry
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={exportPdfMutation.isPending}
            onClick={() => exportPdfMutation.mutate("payment_statement")}
          >
            <Download className="h-4 w-4" /> Statement PDF
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={exportPdfMutation.isPending}
            onClick={() => exportPdfMutation.mutate("expense_statement")}
          >
            <Download className="h-4 w-4" /> Expense PDF
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={handlePrintStatement}>
            <Printer className="h-4 w-4" /> Print
          </Button>
        </div>
      </div>

      {statement.legacy_items_unreconciled && (
        <div className="no-print rounded-md border border-warning/40 bg-warning/15 p-3 text-xs text-warning-foreground">
          Historical billing records prior to the separated ledger remain preserved in an
          unreconciled legacy view until approved reconciliation.
        </div>
      )}

      {!statement.posting_enabled && (
        <div className="no-print space-y-3 rounded-md border border-warning/40 bg-warning/15 p-4 text-xs text-warning-foreground">
          <p>
            Financial posting is currently paused pending firm/accountant policy verification.
          </p>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                maxLength={300}
                className="max-w-sm bg-background text-foreground"
                value={postingToggleReason}
                onChange={(e) => setPostingToggleReason(e.target.value)}
                placeholder="Accountant / Firm signoff reason (min 3 chars)"
              />
              <Button
                type="button"
                size="sm"
                loading={togglePostingMutation.isPending}
                disabled={postingToggleReason.trim().length < 3}
                onClick={() =>
                  togglePostingMutation.mutate({
                    data: { enabled: true, reason: postingToggleReason.trim() },
                  })
                }
              >
                <ShieldCheck className="h-4 w-4" /> Enable Financial Posting
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="no-print space-y-2.5">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-md border bg-muted/20 p-3.5 text-sm">
            <p className="text-xs text-muted-foreground">Total Billed / Agreed</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">
              {formatKsh(agreementTotals.total_billed)}
            </p>
          </div>
          <div className="rounded-md border bg-muted/20 p-3.5 text-sm">
            <p className="text-xs text-muted-foreground">Payments Received</p>
            <p className="mt-1 text-lg font-semibold text-success tabular-nums">
              {formatKsh(agreementTotals.total_received)}
            </p>
          </div>
          <div className="rounded-md border bg-muted/20 p-3.5 text-sm">
            <p className="text-xs text-muted-foreground">Outstanding Balance</p>
            <p className="mt-1 text-lg font-semibold text-accent-foreground tabular-nums">
              {formatKsh(agreementTotals.outstanding_balance)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 rounded-md border bg-card px-3.5 py-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            Client Funds Held:{" "}
            <strong className="text-foreground">{formatKsh(totals.client_funds_received)}</strong>
          </span>
          <span className="tabular-nums">
            Disbursements / Expenses:{" "}
            <strong className="text-foreground">{formatKsh(totals.expenses)}</strong>
          </span>
          <span className="tabular-nums">
            Pending Cheques:{" "}
            <strong className="text-foreground">{formatKsh(totals.pending_cheque_amount)}</strong>
          </span>
          {isAdmin && statement.posting_enabled && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="ml-auto h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
              onClick={() => setPauseConfirmOpen(true)}
            >
              <PauseCircle className="h-3.5 w-3.5" /> Pause Posting
            </Button>
          )}
        </div>
      </div>

      <Tabs value={financeTab} onValueChange={setFinanceTab} className="space-y-3">
        <TabsList className="no-print">
          <TabsTrigger value="statement">Statement &amp; Ledger</TabsTrigger>
          <TabsTrigger value="verifications">
            Cheque Verifications
            {pendingCheques.length > 0 && (
              <span className="ml-1.5 rounded-full bg-warning/25 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-warning-foreground tabular-nums">
                {pendingCheques.length}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="statement" forceMount className="print:block">
          <div className="rounded-lg border p-4 print:border-0 print:p-0">
            <div className="flex flex-wrap justify-between gap-4 border-b pb-3">
              <div>
                <h4 className="text-lg font-semibold">{statement.firm_name}</h4>
                <p className="text-xs text-muted-foreground tabular-nums">
                  Per-File Financial Statement · {statement.matter_number}
                  {statement.external_case_number
                    ? ` · Court ${statement.external_case_number}`
                    : ""}
                </p>
              </div>
              <div className="text-xs sm:text-right">
                <p className="font-medium">{statement.client_name}</p>
                <p className="text-muted-foreground">
                  Lawyer: {statement.responsible_lawyer_name ?? "Assigned"} · Legal Status:{" "}
                  <span className="uppercase">{statement.legal_status.replace(/_/g, " ")}</span> ·
                  Payment Status:{" "}
                  <span className="font-semibold">{statement.financial_status}</span>
                </p>
                <p className="text-muted-foreground tabular-nums">
                  Generated {formatDateTime(statement.generated_at)}
                </p>
              </div>
            </div>

            <div className="mt-4 hidden gap-3 print:grid sm:grid-cols-4">
              <div className="rounded-md border p-3 text-xs">
                <p className="text-muted-foreground">Total Billed / Agreed</p>
                <p className="mt-1 text-base font-semibold tabular-nums">
                  {formatKsh(agreementTotals.total_billed)}
                </p>
              </div>
              <div className="rounded-md border p-3 text-xs">
                <p className="text-muted-foreground">Total Payments Received</p>
                <p className="mt-1 text-base font-semibold tabular-nums">
                  {formatKsh(agreementTotals.total_received)}
                </p>
              </div>
              <div className="rounded-md border p-3 text-xs">
                <p className="text-muted-foreground">Total Expenses &amp; Disbursements</p>
                <p className="mt-1 text-base font-semibold tabular-nums">{formatKsh(totals.expenses)}</p>
              </div>
              <div className="rounded-md border p-3 text-xs">
                <p className="text-muted-foreground">Outstanding Balance</p>
                <p className="mt-1 text-base font-semibold tabular-nums">
                  {formatKsh(agreementTotals.outstanding_balance)}
                </p>
              </div>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-md border p-3 text-xs">
                <p className="text-muted-foreground">Legal Fees</p>
                <p className="mt-1 font-semibold tabular-nums">
                  Billed: {formatKsh(agreementTotals.legal_fees_billed)}
                </p>
                <p className="text-muted-foreground tabular-nums">
                  Received: {formatKsh(totals.legal_fees_received)} · Expenses:{" "}
                  {formatKsh(totals.legal_fee_expenses)}
                </p>
              </div>
              <div className="rounded-md border p-3 text-xs">
                <p className="text-muted-foreground">Client Funds</p>
                <p className="mt-1 font-semibold tabular-nums">
                  Billed: {formatKsh(agreementTotals.client_funds_billed)}
                </p>
                <p className="text-muted-foreground tabular-nums">
                  Received: {formatKsh(totals.client_funds_received)} · Expenses:{" "}
                  {formatKsh(totals.client_funds_expenses)}
                </p>
              </div>
              <div className="rounded-md border p-3 text-xs">
                <p className="text-muted-foreground">Third-Party Disbursements</p>
                <p className="mt-1 font-semibold tabular-nums">
                  Billed: {formatKsh(agreementTotals.third_party_billed)}
                </p>
                <p className="text-muted-foreground tabular-nums">
                  Received: {formatKsh(totals.third_party_received)} · Expenses:{" "}
                  {formatKsh(totals.third_party_expenses)}
                </p>
              </div>
              <div className="rounded-md border p-3 text-xs">
                <p className="text-muted-foreground">Pending Cheque Clearance</p>
                <p className="mt-1 font-semibold tabular-nums">
                  {formatKsh(totals.pending_cheque_amount)}
                </p>
                <p className="text-muted-foreground">Status: {statement.financial_status}</p>
              </div>
            </div>

            {(statement.method_breakdown.length > 0 || statement.purpose_breakdown.length > 0) && (
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div className="rounded-md border p-3 text-xs">
                  <p className="font-semibold">Payment Method Breakdown</p>
                  <div className="mt-1.5 space-y-1">
                    {statement.method_breakdown.map((row) => (
                      <div key={row.method} className="flex justify-between gap-2 tabular-nums">
                        <span>{METHOD_LABELS[row.method as PaymentMethod] ?? row.method}</span>
                        <span>
                          In: {formatKsh(row.received)} · Out: {formatKsh(row.expenses)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-md border p-3 text-xs">
                  <p className="font-semibold">Payment Purpose Breakdown</p>
                  <div className="mt-1.5 space-y-1">
                    {statement.purpose_breakdown.map((row) => (
                      <div key={row.purpose} className="flex justify-between gap-2 tabular-nums">
                        <span>{row.purpose}</span>
                        <span>
                          In: {formatKsh(row.received)} · Out: {formatKsh(row.expenses)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {statement.agreements.length > 0 && (
              <div className="mt-4 overflow-x-auto rounded-md border">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="p-2.5 font-medium">Date</th>
                      <th className="p-2.5 font-medium">Agreed / Billed Item</th>
                      <th className="p-2.5 font-medium">Description</th>
                      <th className="p-2.5 font-medium">Bucket</th>
                      <th className="p-2.5 font-medium">Amount</th>
                      <th className="no-print p-2.5 font-medium">Correction</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statement.agreements.map((item) => (
                      <tr key={item.id} className="border-t">
                        <td className="p-2.5 whitespace-nowrap tabular-nums">
                          {formatDateTime(item.recorded_at)}
                        </td>
                        <td className="p-2.5 font-medium">{item.category_label}</td>
                        <td className="p-2.5">{item.description}</td>
                        <td className="p-2.5">{FUND_CLASS_LABELS[item.fund_class]}</td>
                        <td className="p-2.5 font-medium whitespace-nowrap tabular-nums">
                          {formatKsh(item.amount)}
                        </td>
                        <td className="no-print p-2.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-[11px]"
                            onClick={() =>
                              setCorrectionTarget({
                                entityType: "financial_agreement",
                                entityId: item.id,
                                title: `Fee Item (${item.category_label})`,
                                fields: [
                                  {
                                    key: "category_label",
                                    label: "Fee Category",
                                    initialValue: item.category_label,
                                  },
                                  {
                                    key: "description",
                                    label: "Description",
                                    initialValue: item.description,
                                  },
                                  {
                                    key: "amount",
                                    label: "Amount (KSh)",
                                    initialValue: String(item.amount),
                                    inputType: "number",
                                  },
                                ],
                              })
                            }
                          >
                            <FilePenLine className="h-3 w-3" /> Request Correction
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-4 overflow-x-auto rounded-md border">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="p-2.5 font-medium">Date</th>
                    <th className="p-2.5 font-medium">Type</th>
                    <th className="p-2.5 font-medium">Purpose</th>
                    <th className="p-2.5 font-medium">Bucket</th>
                    <th className="p-2.5 font-medium">Method &amp; Reference</th>
                    <th className="p-2.5 font-medium">Amount</th>
                    <th className="p-2.5 font-medium">Recorded By</th>
                    <th className="no-print p-2.5 font-medium">Clearance</th>
                  </tr>
                </thead>
                <tbody>
                  {statement.transactions.map((tx) => {
                    return (
                      <tr key={tx.id} className="border-t align-top">
                        <td className="p-2.5 whitespace-nowrap tabular-nums">
                          {tx.transaction_date
                            ? formatDate(tx.transaction_date)
                            : formatDateTime(tx.recorded_at)}
                        </td>
                        <td className="p-2.5 capitalize">
                          <span>{tx.entry_kind}</span>
                          {tx.is_reversed && (
                            <Badge variant="outline" className="ml-1.5 text-[10px] uppercase">
                              Reversed
                            </Badge>
                          )}
                          {tx.supersedes_posting_id && (
                            <Badge variant="secondary" className="ml-1.5 text-[10px] uppercase">
                              Corrected
                            </Badge>
                          )}
                        </td>
                        <td className={`p-2.5 font-medium ${tx.is_reversed ? "line-through opacity-60" : ""}`}>
                          {tx.purpose}
                        </td>
                        <td className="p-2.5">{FUND_CLASS_LABELS[tx.fund_class]}</td>
                        <td className="p-2.5">
                          <div>{METHOD_LABELS[tx.method]}</div>
                          <div className="text-muted-foreground">
                            {tx.reference ? `Ref: ${tx.reference}` : "No reference"}
                            {tx.method_details.bank_name ? ` · ${tx.method_details.bank_name}` : ""}
                            {tx.method_details.payer_name
                              ? ` · ${tx.method_details.payer_name}`
                              : ""}
                            {tx.method_details.description
                              ? ` · ${tx.method_details.description}`
                              : ""}
                          </div>
                          {tx.evidence_document_id && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="no-print mt-1 h-6 px-2 text-[11px]"
                              disabled={evidenceDownloadMutation.isPending}
                              onClick={() =>
                                evidenceDownloadMutation.mutate({
                                  data: { documentId: tx.evidence_document_id! },
                                })
                              }
                            >
                              <Download className="h-3 w-3" /> Evidence
                            </Button>
                          )}
                        </td>
                        <td className="p-2.5 font-medium whitespace-nowrap tabular-nums">
                          {formatKsh(tx.amount)}
                        </td>
                        <td className="p-2.5">{tx.actor_name ?? "Firm member"}</td>
                        <td className="no-print p-2.5">
                          <div className="space-y-1">
                            {tx.method !== "cheque" ? (
                              <span className="text-muted-foreground">Posted</span>
                            ) : tx.verification ? (
                              <StatusBadge status={tx.verification} />
                            ) : (
                              <div className="space-y-1">
                                <StatusBadge status="pending_verification" />
                                {isAdmin && tx.actor_id !== currentUserId && (
                                  <div>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      className="h-6 px-2 text-[11px]"
                                      onClick={() => setFinanceTab("verifications")}
                                    >
                                      Verify in Tab
                                    </Button>
                                  </div>
                                )}
                              </div>
                            )}
                            {tx.entry_kind !== "reversal" && !tx.is_reversed && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-6 px-2 text-[11px]"
                                onClick={() =>
                                  setCorrectionTarget({
                                    entityType: "financial_posting",
                                    entityId: tx.id,
                                    title: `Transaction (${tx.purpose})`,
                                    fields: [
                                      {
                                        key: "purpose",
                                        label: "Payment / Expense Purpose",
                                        initialValue: tx.purpose,
                                      },
                                      {
                                        key: "amount",
                                        label: "Amount (KSh)",
                                        initialValue: String(tx.amount),
                                        inputType: "number",
                                      },
                                      {
                                        key: "reference",
                                        label: "Payment Reference",
                                        initialValue: tx.reference ?? "",
                                      },
                                      {
                                        key: "transaction_date",
                                        label: "Transaction Date",
                                        initialValue: tx.transaction_date ?? "",
                                        inputType: "date",
                                      },
                                    ],
                                  })
                                }
                              >
                                <FilePenLine className="h-3 w-3" /> Request Correction
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {statement.transactions.length === 0 && (
                    <tr>
                      <td colSpan={8} className="p-4 text-center text-muted-foreground">
                        No transactions recorded in the separated file ledger yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="verifications" className="no-print space-y-3">
          {pendingCheques.length === 0 ? (
            <div className="rounded-md border border-dashed bg-muted/20 p-6 text-center text-sm text-muted-foreground">
              No cheques are awaiting clearance. Cheques recorded on this file will appear here
              until an administrator clears or rejects them.
            </div>
          ) : (
            pendingCheques.map((tx) => (
              <div key={tx.id} className="rounded-md border p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium">{tx.purpose}</p>
                    <StatusBadge status="pending_verification" />
                  </div>
                  <p className="text-sm font-semibold tabular-nums">{formatKsh(tx.amount)}</p>
                </div>
                <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                  {tx.transaction_date
                    ? formatDate(tx.transaction_date)
                    : formatDateTime(tx.recorded_at)}
                  {" · Recorded by "}
                  {tx.actor_name ?? "Firm member"}
                  {tx.reference ? ` · Ref: ${tx.reference}` : ""}
                  {tx.method_details.bank_name ? ` · ${tx.method_details.bank_name}` : ""}
                </p>
                <div className="mt-3">{renderClearance(tx)}</div>
              </div>
            ))
          )}
        </TabsContent>
      </Tabs>

      <FormDrawer
        open={feeDrawerOpen}
        onOpenChange={setFeeDrawerOpen}
        title="Record Agreed Fee / Billed Item"
        description={`${statement.matter_number} · ${statement.client_name}`}
        submitLabel="Save Agreed Fee"
        busy={agreementMutation.isPending}
        onSubmit={() => {
          agreementMutation.mutate({
            data: {
              matterId,
              categoryLabel: billCategory,
              description: billDescription,
              fundClass: billFundClass,
              amount: billAmount,
              attendanceId: billAttendanceId || null,
              requestId: billRequestId,
            },
          });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="fee-category">Fee purpose category</Label>
          <select
            id="fee-category"
            className={selectClass}
            value={billCategory}
            onChange={(e) => setBillCategory(e.target.value)}
          >
            {(purposeOptions.length > 0
              ? purposeOptions
              : [{ id: "default", label: "Legal fees" }]
            ).map((item) => (
              <option key={item.id} value={item.label}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="fee-fund-class">Billing fund classification</Label>
          <select
            id="fee-fund-class"
            className={selectClass}
            value={billFundClass}
            onChange={(e) => setBillFundClass(e.target.value as FundClass)}
          >
            {(Object.entries(FUND_CLASS_LABELS) as Array<[FundClass, string]>).map(
              ([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ),
            )}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="fee-description">Description</Label>
          <Input
            id="fee-description"
            required
            maxLength={300}
            value={billDescription}
            onChange={(e) => setBillDescription(e.target.value)}
            placeholder="e.g., Agreed instruction fee"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="fee-amount">Agreed amount (KSh)</Label>
          <Input
            id="fee-amount"
            required
            inputMode="decimal"
            value={billAmount}
            onChange={(e) => setBillAmount(e.target.value)}
            placeholder="e.g. 50000.00"
          />
        </div>
        {matterFeeTasks.length > 0 && (
          <div className="space-y-1.5">
            <Label htmlFor="fee-attendance-task">Link court attendance task (optional)</Label>
            <select
              id="fee-attendance-task"
              className={selectClass}
              value={billAttendanceId}
              onChange={(e) => setBillAttendanceId(e.target.value)}
            >
              <option value="">None</option>
              {matterFeeTasks.map((task) => (
                <option key={task.attendance_id} value={task.attendance_id}>
                  {task.purpose} · {formatDateTime(task.scheduled_at)}
                </option>
              ))}
            </select>
          </div>
        )}
      </FormDrawer>

      <FormDrawer
        open={postDrawerOpen}
        onOpenChange={setPostDrawerOpen}
        title="Record Payment, Expense, or Refund"
        description={`${statement.matter_number} · ${statement.client_name}`}
        submitLabel="Record Entry"
        busy={postMutation.isPending}
        onSubmit={submitPosting}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="fin-entry-kind">Entry kind</Label>
            <select
              id="fin-entry-kind"
              className={selectClass}
              value={entryKind}
              onChange={(e) => setEntryKind(e.target.value as EntryKind)}
            >
              <option value="receipt">Receipt (Payment received)</option>
              <option value="expense">Expense / Disbursement paid</option>
              <option value="refund">Refund (Client / Overpayment payout)</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fin-fund-class">Fund source</Label>
            <select
              id="fin-fund-class"
              className={selectClass}
              value={fundClass}
              onChange={(e) => setFundClass(e.target.value as FundClass)}
            >
              {(Object.entries(FUND_CLASS_LABELS) as Array<[FundClass, string]>).map(
                ([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ),
              )}
            </select>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="fin-purpose">Payment / expense purpose</Label>
          <select
            id="fin-purpose"
            required
            className={selectClass}
            value={purposeChoice}
            onChange={(e) => setPurposeChoice(e.target.value)}
          >
            <option value="">Select purpose *</option>
            {purposeOptions.map((item) => (
              <option key={item.id} value={item.label}>
                {item.label}
              </option>
            ))}
            <option value="__custom__">Other specified purpose (enter below)</option>
          </select>
        </div>
        {purposeChoice === "__custom__" && (
          <div className="space-y-1.5">
            <Label htmlFor="fin-custom-purpose">Custom purpose</Label>
            <Input
              id="fin-custom-purpose"
              required
              maxLength={200}
              value={customPurpose}
              onChange={(e) => setCustomPurpose(e.target.value)}
              placeholder="Specify payment / expense purpose"
            />
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="fin-amount">Amount (KSh)</Label>
            <Input
              id="fin-amount"
              required
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="e.g. 10000.00"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fin-date">Transaction date</Label>
            <Input
              id="fin-date"
              type="date"
              value={transactionDate}
              onChange={(e) => setTransactionDate(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="fin-method">Payment method</Label>
          <select
            id="fin-method"
            className={selectClass}
            value={method}
            onChange={(e) => setMethod(e.target.value as PaymentMethod)}
          >
            {(Object.entries(METHOD_LABELS) as Array<[PaymentMethod, string]>).map(
              ([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ),
            )}
          </select>
        </div>

        {method === "mpesa" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fin-mpesa-code">M-Pesa transaction code</Label>
              <Input
                id="fin-mpesa-code"
                required
                maxLength={80}
                value={transactionCode}
                onChange={(e) => setTransactionCode(e.target.value)}
                placeholder="e.g. QAB12345"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fin-mpesa-payer">Payer full name</Label>
              <Input
                id="fin-mpesa-payer"
                required
                maxLength={200}
                value={payerName}
                onChange={(e) => setPayerName(e.target.value)}
                placeholder="Person who paid"
              />
            </div>
          </div>
        )}

        {method === "bank_transfer" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fin-bank-name">Bank name</Label>
              <Input
                id="fin-bank-name"
                required
                maxLength={120}
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="Bank name"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fin-bank-ref">Transaction reference</Label>
              <Input
                id="fin-bank-ref"
                required
                maxLength={120}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="RTGS / EFT ref"
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="fin-bank-payer">Account / payer details</Label>
              <Input
                id="fin-bank-payer"
                required
                maxLength={200}
                value={payerName}
                onChange={(e) => setPayerName(e.target.value)}
                placeholder="Account or payer name"
              />
            </div>
          </div>
        )}

        {method === "cheque" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fin-cheque-no">Cheque number</Label>
              <Input
                id="fin-cheque-no"
                required
                maxLength={80}
                value={chequeNumber}
                onChange={(e) => setChequeNumber(e.target.value)}
                placeholder="Cheque number"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fin-cheque-bank">Issuing bank</Label>
              <Input
                id="fin-cheque-bank"
                required
                maxLength={120}
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="Issuing bank name"
              />
            </div>
          </div>
        )}

        {method === "other" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="fin-other-desc">Method description</Label>
              <Input
                id="fin-other-desc"
                required
                maxLength={200}
                value={otherDescription}
                onChange={(e) => setOtherDescription(e.target.value)}
                placeholder="Describe payment method"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fin-other-ref">Reference (optional)</Label>
              <Input
                id="fin-other-ref"
                maxLength={120}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Reference number"
              />
            </div>
          </div>
        )}

        <div className="space-y-2 rounded-md border bg-muted/20 p-3">
          <Label htmlFor="fin-evidence-doc">
            Payment Receipt / Bank Slip / M-Pesa Confirmation {method === "mpesa" ? "*" : "(optional)"}
          </Label>
          <select
            id="fin-evidence-doc"
            className={selectClass}
            required={method === "mpesa"}
            value={evidenceDocumentId}
            onChange={(e) => setEvidenceDocumentId(e.target.value)}
          >
            <option value="">
              {method === "mpesa"
                ? "Select attached evidence document *"
                : "Select supporting document (optional)"}
            </option>
            {documents.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.name} ({doc.category})
              </option>
            ))}
          </select>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Input
              ref={evidenceInputRef}
              type="file"
              aria-label="Upload payment evidence"
              accept={method === "mpesa" ? ".png,.jpg,.jpeg,.webp" : ".pdf,.png,.jpg,.jpeg,.webp"}
              className="max-w-xs bg-background"
              onChange={(e) => setEvidenceFile(e.target.files?.[0] ?? null)}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={uploadEvidenceMutation.isPending}
              disabled={!evidenceFile}
              onClick={() => uploadEvidenceMutation.mutate()}
            >
              <FileUp className="h-3.5 w-3.5" />
              {uploadEvidenceMutation.isPending ? "Uploading…" : "Upload & Select"}
            </Button>
          </div>
        </div>
      </FormDrawer>

      <AlertDialog open={pauseConfirmOpen} onOpenChange={setPauseConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Pause financial posting on this portal?</AlertDialogTitle>
            <AlertDialogDescription>
              Pausing financial posting stops lawyers and administrators from recording new receipts,
              expenses, or refunds until re-enabled by an administrator.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                togglePostingMutation.mutate({
                  data: {
                    enabled: false,
                    reason: "Paused by administrator for ledger review",
                  },
                })
              }
            >
              Pause Posting
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {correctionTarget && (
        <CorrectionRequestDialog
          open={Boolean(correctionTarget)}
          onOpenChange={(open) => {
            if (!open) setCorrectionTarget(null);
          }}
          matterId={matterId}
          entityType={correctionTarget.entityType}
          entityId={correctionTarget.entityId}
          title={correctionTarget.title}
          fields={correctionTarget.fields}
          isAdmin={isAdmin}
        />
      )}
    </section>
  );
}
