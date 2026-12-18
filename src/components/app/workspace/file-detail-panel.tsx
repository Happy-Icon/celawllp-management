import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Download,
  FilePenLine,
  FileUp,
  MoreHorizontal,
  Plus,
  Shield,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { logWorkspaceFileAccess } from "@/server/modules/auth-audit.functions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { FormDrawer } from "@/components/app/form-drawer";
import { selectClass } from "@/components/app/form-dialog";
import { LoadingState } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  CorrectionRequestDialog,
  type CorrectionEditableField,
} from "@/components/app/workspace/correction-request-dialog";
import { MatterFinancePanel } from "@/components/app/workspace/matter-finance-panel";
import { downloadGeneratedPdf } from "@/lib/pdf-client";
import { formatDate, formatDateTime, formatKsh } from "@/lib/format";
import { generateWorkspaceReportPdf } from "@/server/modules/reports.functions";
import type { MatterFileInput, MatterRegisterRow } from "@/server/management-db.server";
import {
  advanceMatterStage,
  downloadMatterDocument,
  evaluateMatterClosureChecklist,
  listCategoryStages,
  listMatterDocuments,
  listMatterStageHistory,
  listMatterStages,
  requestMatterClosure,
  updateMatterLegalStatus,
  uploadMatterDocument,
} from "@/server/modules/file-register.functions";
import {
  decideSecretaryAccessRevocation,
  decideSecretaryFileInvite,
  inviteSecretaryToFile,
  listActiveSecretaries,
  listFileSecretaryAccess,
  requestSecretaryAccessRevocation,
} from "@/server/modules/court-diary.functions";

const GENERAL_CATEGORIES = [
  ["pleading", "Pleading"],
  ["correspondence", "Correspondence"],
  ["evidence", "Evidence"],
  ["contract", "Contract"],
  ["general", "General"],
] as const;

export function FileDetailPanel({
  matter,
  initialTab = "overview",
  isAdmin,
  isLawyer,
  isSecretary,
  currentUserId,
  onClose,
  onMatterUpdated,
}: {
  matter: MatterRegisterRow;
  initialTab?: "overview" | "documents" | "stages" | "finance" | "access";
  isAdmin: boolean;
  isLawyer: boolean;
  isSecretary: boolean;
  currentUserId: string;
  onClose: () => void;
  onMatterUpdated: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const canAccessFinance = isAdmin || isLawyer;
  const canManageStages = isAdmin || isLawyer;
  const canInviteSecretary = isAdmin || (isLawyer && matter.responsible_advocate === currentUserId);

  const [detailTab, setDetailTab] = useState<string>(
    isSecretary && initialTab === "access" ? "overview" : initialTab,
  );
  const [newStage, setNewStage] = useState("");
  const [stageDescription, setStageDescription] = useState("");
  const [stageDocumentId, setStageDocumentId] = useState("");
  const [stageRequestId, setStageRequestId] = useState(() => crypto.randomUUID());
  const [stageDrawerOpen, setStageDrawerOpen] = useState(false);

  const [uploadCategory, setUploadCategory] = useState("general");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadDrawerOpen, setUploadDrawerOpen] = useState(false);
  const [docCategoryFilter, setDocCategoryFilter] = useState("all");
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [closureDrawerOpen, setClosureDrawerOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"concluded" | "archived" | null>(null);

  const [selectedSecretaryId, setSelectedSecretaryId] = useState("");
  const [revocationTargetId, setRevocationTargetId] = useState<string | null>(null);
  const [revocationReason, setRevocationReason] = useState("");
  const [closureNotes, setClosureNotes] = useState("");
  const [closureOverrideReason, setClosureOverrideReason] = useState("");
  const [correctionTarget, setCorrectionTarget] = useState<{
    entityType: "matter_record" | "stage_entry";
    entityId: string;
    title: string;
    fields: CorrectionEditableField[];
  } | null>(null);

  const stagesQuery = useQuery({
    queryKey: ["workspace-matter-stages", matter.category_code ?? matter.matter_type],
    queryFn: async () => {
      if (matter.category_code) {
        return listCategoryStages({ data: { categoryCode: matter.category_code } });
      }
      return listMatterStages({
        data: { matterType: matter.matter_type as MatterFileInput["matterType"] },
      });
    },
  });

  const stageHistoryQuery = useQuery({
    queryKey: ["workspace-stage-history", matter.id],
    queryFn: () => listMatterStageHistory({ data: { matterId: matter.id } }),
  });

  const documentsQuery = useQuery({
    queryKey: ["workspace-matter-documents", matter.id],
    queryFn: () => listMatterDocuments({ data: { matterId: matter.id } }),
  });

  const secretaryAccessQuery = useQuery({
    queryKey: ["workspace-file-secretary-access", matter.id],
    queryFn: () => listFileSecretaryAccess({ data: { matterId: matter.id } }),
  });

  const activeSecretariesQuery = useQuery({
    queryKey: ["workspace-active-secretaries"],
    queryFn: () => listActiveSecretaries(),
    enabled: canInviteSecretary,
  });

  const closureChecklistQuery = useQuery({
    queryKey: ["workspace-closure-checklist", matter.id],
    queryFn: () => evaluateMatterClosureChecklist({ data: { matterId: matter.id } }),
    enabled: canManageStages,
  });

  useEffect(() => {
    void logWorkspaceFileAccess({
      data: { matterId: matter.id, accessType: "matter_viewed" },
    }).catch(() => undefined);
  }, [matter.id]);

  const legalStatusMutation = useMutation({
    mutationFn: updateMatterLegalStatus,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-closure-checklist", matter.id] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
        onMatterUpdated(),
      ]);
      toast.success("Legal file status updated.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not update legal status.");
    },
  });

  const closureMutation = useMutation({
    mutationFn: requestMatterClosure,
    onSuccess: async (res) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-closure-checklist", matter.id] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-closure-requests"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
        onMatterUpdated(),
      ]);
      setClosureNotes("");
      setClosureOverrideReason("");
      setClosureDrawerOpen(false);
      toast.success(
        res.outcome === "closed"
          ? "File marked CLOSED cleanly."
          : "Closure request submitted for Administrator review.",
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not process closure request.");
    },
  });

  const advanceMutation = useMutation({
    mutationFn: advanceMatterStage,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-stage-history", matter.id] }),
        onMatterUpdated(),
      ]);
      setNewStage("");
      setStageDescription("");
      setStageDocumentId("");
      setStageRequestId(crypto.randomUUID());
      setStageDrawerOpen(false);
      toast.success("Case stage updated.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not advance stage.");
    },
  });

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!uploadFile) throw new Error("Choose a file to upload.");
      const formData = new FormData();
      formData.set("matterId", matter.id);
      formData.set("category", uploadCategory);
      formData.set("file", uploadFile);
      return uploadMatterDocument({ data: formData });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["workspace-matter-documents", matter.id] });
      setUploadFile(null);
      if (uploadInputRef.current) {
        uploadInputRef.current.value = "";
      }
      setUploadDrawerOpen(false);
      toast.success("Document uploaded.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Upload failed.");
    },
  });

  const downloadMutation = useMutation({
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
      toast.error(err instanceof Error ? err.message : "Download unavailable.");
    },
  });

  const exportPdfMutation = useMutation({
    mutationFn: async (reportType: "individual_file_dossier" | "case_progress") =>
      generateWorkspaceReportPdf({
        data: { reportType, matterId: matter.id },
      }),
    onSuccess: (res) => {
      downloadGeneratedPdf(res);
      toast.success(`Downloaded ${res.filename}`);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "PDF generation failed.");
    },
  });

  const inviteMutation = useMutation({
    mutationFn: inviteSecretaryToFile,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["workspace-file-secretary-access", matter.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ["workspace-pending-secretary-access"],
        }),
      ]);
      setSelectedSecretaryId("");
      toast.success("Secretary file invitation recorded.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Invitation failed.");
    },
  });

  const decideInviteMutation = useMutation({
    mutationFn: decideSecretaryFileInvite,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-file-secretary-access", matter.id] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-pending-secretary-access"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-matters"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-court-diary"] }),
      ]);
      toast.success("Invitation decision recorded.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not record decision.");
    },
  });

  const requestRevokeMutation = useMutation({
    mutationFn: requestSecretaryAccessRevocation,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["workspace-file-secretary-access", matter.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ["workspace-pending-secretary-access"],
        }),
      ]);
      setRevocationTargetId(null);
      setRevocationReason("");
      toast.success("Revocation request submitted for administrator approval.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Revocation request failed.");
    },
  });

  const decideRevokeMutation = useMutation({
    mutationFn: decideSecretaryAccessRevocation,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-file-secretary-access", matter.id] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-pending-secretary-access"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-matters"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-court-diary"] }),
      ]);
      toast.success("Revocation decision recorded.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not decide revocation.");
    },
  });

  const stages = stagesQuery.data ?? [];
  const documents = useMemo(() => documentsQuery.data ?? [], [documentsQuery.data]);
  const filteredDocuments = useMemo(
    () =>
      docCategoryFilter === "all"
        ? documents
        : documents.filter((doc) => doc.category === docCategoryFilter),
    [documents, docCategoryFilter],
  );
  const categories = canAccessFinance
    ? [
        ...GENERAL_CATEGORIES,
        ["financial_evidence", "Financial Evidence (Receipt / M-Pesa)"] as const,
      ]
    : GENERAL_CATEGORIES;

  function submitStageAdvance() {
    advanceMutation.mutate({
      data: {
        matterId: matter.id,
        expectedStage: matter.current_stage,
        newStage,
        description: stageDescription,
        documentId: stageDocumentId || null,
        requestId: stageRequestId,
      },
    });
  }

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-wrap items-start justify-between gap-4 border-b pb-4">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 -ml-2 px-2 text-muted-foreground hover:text-foreground"
              onClick={onClose}
            >
              <ArrowLeft className="h-4 w-4" /> Legal Files
            </Button>
            <span className="text-muted-foreground/50">|</span>
            <Badge variant="outline">{matter.category_label ?? matter.matter_type}</Badge>
            <StatusBadge status={matter.legal_status ?? matter.status} />
            {!isSecretary && matter.financial_status && (
              <StatusBadge status={matter.financial_status} />
            )}
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">
            {matter.matter_number} — {matter.title}
          </h1>
          <p className="text-sm text-muted-foreground">
            Client: <span className="text-foreground">{matter.client_name}</span> · Court Case:{" "}
            {matter.external_case_number ?? "Not entered"} · Responsible Lawyer:{" "}
            {matter.responsible_lawyer_name ?? "Assigned"} · Opened{" "}
            <span className="tabular-nums">{formatDate(matter.opened_on)}</span>
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={exportPdfMutation.isPending}
              >
                <Download className="h-4 w-4" /> Export PDF
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => exportPdfMutation.mutate("individual_file_dossier")}>
                <Download className="h-4 w-4" />
                Individual File Dossier PDF
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => exportPdfMutation.mutate("case_progress")}>
                <Download className="h-4 w-4" />
                Case Progress Report PDF
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {canManageStages && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" aria-label="File actions">
                  <MoreHorizontal className="h-4 w-4" /> Actions
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setClosureDrawerOpen(true)}>
                  Closure &amp; Archiving Checklist
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    setCorrectionTarget({
                      entityType: "matter_record",
                      entityId: matter.id,
                      title: `${matter.matter_number} Metadata`,
                      fields: [
                        { key: "title", label: "Matter Title", initialValue: matter.title },
                        {
                          key: "external_case_number",
                          label: "Court Case Number",
                          initialValue: matter.external_case_number ?? "",
                        },
                        {
                          key: "opposing_party",
                          label: "Opposing Party",
                          initialValue: matter.opposing_party ?? "",
                        },
                        {
                          key: "court_or_registry",
                          label: "Court / Registry",
                          initialValue: matter.court_or_registry ?? "",
                        },
                        {
                          key: "brief_description",
                          label: "Brief Description",
                          initialValue: matter.brief_description ?? "",
                          multiline: true,
                        },
                      ],
                    })
                  }
                >
                  <FilePenLine className="h-4 w-4" />
                  Request Metadata Correction
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {matter.legal_status === "active" && (
                  <DropdownMenuItem
                    disabled={legalStatusMutation.isPending}
                    onClick={() =>
                      legalStatusMutation.mutate({
                        data: {
                          matterId: matter.id,
                          newStatus: "awaiting_court_action",
                          notes: closureNotes || null,
                        },
                      })
                    }
                  >
                    Mark Awaiting Court Action
                  </DropdownMenuItem>
                )}
                {matter.legal_status === "awaiting_court_action" && (
                  <DropdownMenuItem
                    disabled={legalStatusMutation.isPending}
                    onClick={() =>
                      legalStatusMutation.mutate({
                        data: {
                          matterId: matter.id,
                          newStatus: "active",
                          notes: closureNotes || null,
                        },
                      })
                    }
                  >
                    Resume Active
                  </DropdownMenuItem>
                )}
                {matter.legal_status !== "concluded" &&
                  matter.legal_status !== "closed" &&
                  matter.legal_status !== "archived" && (
                    <DropdownMenuItem onClick={() => setConfirmAction("concluded")}>
                      Mark Legally Concluded
                    </DropdownMenuItem>
                  )}
                {matter.legal_status === "concluded" && (
                  <DropdownMenuItem
                    disabled={legalStatusMutation.isPending}
                    onClick={() =>
                      legalStatusMutation.mutate({
                        data: {
                          matterId: matter.id,
                          newStatus: "active",
                          notes: closureNotes || null,
                        },
                      })
                    }
                  >
                    Reopen File
                  </DropdownMenuItem>
                )}
                {isAdmin &&
                  (matter.legal_status === "closed" || matter.legal_status === "concluded") && (
                    <DropdownMenuItem onClick={() => setConfirmAction("archived")}>
                      <Archive className="h-4 w-4" />
                      Archive File
                    </DropdownMenuItem>
                  )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <Tabs value={detailTab} onValueChange={setDetailTab} className="space-y-4">
        <TabsList className="no-print">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="documents">
            Documents
            {documents.length > 0 && (
              <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">
                {documents.length}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="stages">Stages</TabsTrigger>
          {canAccessFinance && <TabsTrigger value="finance">Finance</TabsTrigger>}
          {!isSecretary && <TabsTrigger value="access">Access</TabsTrigger>}
        </TabsList>

        <TabsContent value="overview">
          <div className="space-y-4 rounded-lg border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold">Matter Overview</h3>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setCorrectionTarget({
                    entityType: "matter_record",
                    entityId: matter.id,
                    title: `${matter.matter_number} Metadata`,
                    fields: [
                      { key: "title", label: "Matter Title", initialValue: matter.title },
                      {
                        key: "external_case_number",
                        label: "Court Case Number",
                        initialValue: matter.external_case_number ?? "",
                      },
                      {
                        key: "opposing_party",
                        label: "Opposing Party",
                        initialValue: matter.opposing_party ?? "",
                      },
                      {
                        key: "court_or_registry",
                        label: "Court / Registry",
                        initialValue: matter.court_or_registry ?? "",
                      },
                      {
                        key: "brief_description",
                        label: "Brief Description",
                        initialValue: matter.brief_description ?? "",
                        multiline: true,
                      },
                    ],
                  })
                }
              >
                <FilePenLine className="h-3.5 w-3.5" /> Request Correction
              </Button>
            </div>
            <dl className="grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Client</dt>
                <dd className="mt-0.5 font-medium">{matter.client_name}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Court Case Number</dt>
                <dd className="mt-0.5 font-medium">
                  {matter.external_case_number ?? "Not entered"}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Responsible Lawyer</dt>
                <dd className="mt-0.5 font-medium">
                  {matter.responsible_lawyer_name ?? "Assigned"}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Opened On</dt>
                <dd className="mt-0.5 font-medium">{formatDate(matter.opened_on)}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Current Stage</dt>
                <dd className="mt-0.5 font-medium">
                  {matter.current_stage ?? "Workflow not configured"}
                </dd>
              </div>
              {!isSecretary && (
                <div>
                  <dt className="text-xs font-medium text-muted-foreground">Financial Status</dt>
                  <dd className="mt-0.5 font-medium">{matter.financial_status ?? "—"}</dd>
                </div>
              )}
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Opposing Party</dt>
                <dd className="mt-0.5 font-medium">{matter.opposing_party ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Court / Registry</dt>
                <dd className="mt-0.5 font-medium">{matter.court_or_registry ?? "—"}</dd>
              </div>
            </dl>
            {matter.brief_description && (
              <div>
                <p className="text-xs font-medium text-muted-foreground">Brief Description</p>
                <p className="mt-0.5 text-sm">{matter.brief_description}</p>
              </div>
            )}

            {canManageStages && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <div>
                  <h4 className="text-sm font-semibold">File Lifecycle &amp; Closure</h4>
                  <p className="text-xs text-muted-foreground">
                    {closureChecklistQuery.isLoading
                      ? "Checking closure readiness…"
                      : closureChecklistQuery.data
                        ? closureChecklistQuery.data.can_mark_closed_directly
                          ? "All 5 closure checks passed — eligible to close cleanly."
                          : `${
                              [
                                !closureChecklistQuery.data.is_legally_concluded,
                                closureChecklistQuery.data.has_outstanding_legal_fees,
                                !closureChecklistQuery.data.client_funds_and_disbursements_reconciled,
                                !closureChecklistQuery.data.has_required_documents,
                                closureChecklistQuery.data.has_outstanding_financial_obligations,
                              ].filter(Boolean).length
                            } checklist item(s) open. Legal closure and financial settlement are tracked separately.`
                        : "Manage legal status transitions, reopening, archiving, and the 5-point closure checklist."}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setClosureDrawerOpen(true)}
                >
                  Manage Closure &amp; Status
                </Button>
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="stages">
          <section className="no-print space-y-4 rounded-lg border bg-card p-5 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">Case Stage &amp; Append-Only History</h3>
                <p className="text-xs text-muted-foreground">
                  Current stage:{" "}
                  <span className="font-medium text-foreground">
                    {matter.current_stage ?? "Workflow not configured"}
                  </span>
                </p>
              </div>
              {canManageStages &&
                (stages.length === 0 ? (
                  <Badge variant="outline" className="text-xs">
                    Workflow not configured for this category
                  </Badge>
                ) : (
                  <Button type="button" size="sm" onClick={() => setStageDrawerOpen(true)}>
                    <Plus className="h-4 w-4" /> Advance Stage
                  </Button>
                ))}
            </div>

            {canManageStages && stages.length === 0 && (
              <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                Stage advancement stays unavailable until the firm approves the workflow for this
                category.
              </p>
            )}

            <div className="space-y-2.5">
              {(stageHistoryQuery.data ?? []).map((item) => (
                <div key={item.id} className="rounded-md border p-3.5 text-xs">
                  <div className="flex flex-wrap justify-between gap-2 font-medium">
                    <span className="text-foreground">
                      {item.action === "file_opened"
                        ? "File Opened"
                        : `${item.previous_stage ?? "Initial"} → ${item.new_stage ?? ""}`}
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      {formatDateTime(item.occurred_at)}
                    </span>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm text-foreground/90">
                    {item.description}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                    <span>
                      By {item.actor_name ?? "Firm member"}
                      {item.document_name ? ` · Document: ${item.document_name}` : ""}
                    </span>
                    {item.action === "stage_advanced" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          setCorrectionTarget({
                            entityType: "stage_entry",
                            entityId: item.id,
                            title: `Stage Entry (${item.new_stage ?? ""})`,
                            fields: [
                              {
                                key: "new_stage",
                                label: "Stage Code",
                                initialValue: item.new_stage ?? "",
                              },
                              {
                                key: "description",
                                label: "Description",
                                initialValue: item.description,
                                multiline: true,
                              },
                            ],
                          })
                        }
                      >
                        <FilePenLine className="h-3 w-3" /> Request Correction
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </TabsContent>

        <TabsContent value="documents">
          <section className="no-print space-y-4 rounded-lg border bg-card p-5 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">Private File Documents</h3>
                <p className="text-xs text-muted-foreground">
                  Authorized documents are verified and streamed through server access controls.
                </p>
              </div>
              <Button type="button" size="sm" onClick={() => setUploadDrawerOpen(true)}>
                <FileUp className="h-4 w-4" /> Upload Document
              </Button>
            </div>

            {documents.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={docCategoryFilter === "all" ? "default" : "outline"}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setDocCategoryFilter("all")}
                >
                  All ({documents.length})
                </Button>
                {categories.map(([value, label]) => {
                  const count = documents.filter((d) => d.category === value).length;
                  if (count === 0) return null;
                  return (
                    <Button
                      key={value}
                      type="button"
                      size="sm"
                      variant={docCategoryFilter === value ? "default" : "outline"}
                      className="h-7 px-2.5 text-xs"
                      onClick={() => setDocCategoryFilter(value)}
                    >
                      {label.replace(" (Receipt / M-Pesa)", "")} ({count})
                    </Button>
                  );
                })}
              </div>
            )}

            <div className="space-y-2">
              {documentsQuery.isLoading && <LoadingState label="Loading file documents…" compact />}
              {filteredDocuments.map((doc) => (
                <div
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-xs"
                >
                  <div>
                    <p className="font-medium text-foreground">{doc.name}</p>
                    <p className="text-muted-foreground tabular-nums">
                      {doc.category} ·{" "}
                      {doc.size_bytes != null
                        ? `${Math.max(1, Math.round(doc.size_bytes / 1024))} KB`
                        : "—"}{" "}
                      · Uploaded by {doc.uploader_name ?? "Firm member"} on{" "}
                      {formatDateTime(doc.created_at)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={downloadMutation.isPending}
                    onClick={() => downloadMutation.mutate({ data: { documentId: doc.id } })}
                  >
                    <Download className="h-3.5 w-3.5" /> Download
                  </Button>
                </div>
              ))}
              {!documentsQuery.isLoading && filteredDocuments.length === 0 && (
                <p className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
                  {documents.length === 0
                    ? "No documents attached to this file yet."
                    : "No documents match the selected category."}
                </p>
              )}
            </div>
          </section>
        </TabsContent>

        {!isSecretary && (
          <TabsContent value="access">
            <section className="no-print space-y-4 rounded-lg border bg-card p-5 shadow-card">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-primary" />
                <h3 className="text-base font-semibold">Secretary File Access Control</h3>
              </div>

              {canInviteSecretary && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!selectedSecretaryId) return;
                    inviteMutation.mutate({
                      data: {
                        matterId: matter.id,
                        secretaryId: selectedSecretaryId,
                        requestId: crypto.randomUUID(),
                      },
                    });
                  }}
                  className="flex flex-wrap items-end gap-3"
                >
                  <div className="min-w-60 space-y-1.5">
                    <Label htmlFor="invite-secretary-select">Assign secretary to this file</Label>
                    <select
                      id="invite-secretary-select"
                      aria-label="Secretary to invite"
                      className={selectClass}
                      value={selectedSecretaryId}
                      onChange={(e) => setSelectedSecretaryId(e.target.value)}
                    >
                      <option value="">Select active secretary</option>
                      {(activeSecretariesQuery.data ?? []).map((sec) => (
                        <option key={sec.user_id} value={sec.user_id}>
                          {sec.full_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!selectedSecretaryId || inviteMutation.isPending}
                  >
                    Invite Secretary to File
                  </Button>
                </form>
              )}

              <div className="space-y-2">
                {secretaryAccessQuery.isLoading && (
                  <LoadingState label="Loading secretary assignments…" compact />
                )}
                {(secretaryAccessQuery.data ?? []).map((access) => (
                  <div key={access.access_id} className="rounded-md border p-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-foreground">
                            {access.secretary_name ?? "Assigned secretary"}
                          </span>
                          <StatusBadge status={access.status} />
                        </div>
                        <p className="text-muted-foreground tabular-nums">
                          Invited {formatDateTime(access.invited_at)}
                          {access.activated_at
                            ? ` · Activated ${formatDateTime(access.activated_at)}`
                            : ""}
                          {access.revoked_at ? ` · Revoked ${formatDateTime(access.revoked_at)}` : ""}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {isAdmin && access.status === "pending" && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              disabled={decideInviteMutation.isPending}
                              onClick={() =>
                                decideInviteMutation.mutate({
                                  data: {
                                    accessId: access.access_id,
                                    approve: true,
                                    requestId: crypto.randomUUID(),
                                  },
                                })
                              }
                            >
                              Approve Access
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={decideInviteMutation.isPending}
                              onClick={() =>
                                decideInviteMutation.mutate({
                                  data: {
                                    accessId: access.access_id,
                                    approve: false,
                                    requestId: crypto.randomUUID(),
                                  },
                                })
                              }
                            >
                              Reject
                            </Button>
                          </>
                        )}
                        {access.status === "active" && !access.pending_revocation_request_id && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setRevocationTargetId(
                                revocationTargetId === access.access_id ? null : access.access_id,
                              );
                              setRevocationReason("");
                            }}
                          >
                            Request Revocation
                          </Button>
                        )}
                      </div>
                    </div>

                    {revocationTargetId === access.access_id && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Input
                          className="max-w-md"
                          value={revocationReason}
                          onChange={(e) => setRevocationReason(e.target.value)}
                          placeholder="Reason for revoking secretary access"
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={!revocationReason.trim() || requestRevokeMutation.isPending}
                          onClick={() =>
                            requestRevokeMutation.mutate({
                              data: {
                                accessId: access.access_id,
                                reason: revocationReason,
                                requestId: crypto.randomUUID(),
                              },
                            })
                          }
                        >
                          Submit Request
                        </Button>
                      </div>
                    )}

                    {access.pending_revocation_request_id && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded bg-muted/50 p-2.5">
                        <span>Pending revocation: {access.pending_revocation_reason}</span>
                        {isAdmin && (
                          <div className="flex gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              disabled={decideRevokeMutation.isPending}
                              onClick={() =>
                                decideRevokeMutation.mutate({
                                  data: {
                                    accessRequestId: access.pending_revocation_request_id!,
                                    approve: true,
                                    requestId: crypto.randomUUID(),
                                  },
                                })
                              }
                            >
                              Approve Revocation
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={decideRevokeMutation.isPending}
                              onClick={() =>
                                decideRevokeMutation.mutate({
                                  data: {
                                    accessRequestId: access.pending_revocation_request_id!,
                                    approve: false,
                                    requestId: crypto.randomUUID(),
                                  },
                                })
                              }
                            >
                              Deny
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {!secretaryAccessQuery.isLoading &&
                  (secretaryAccessQuery.data?.length ?? 0) === 0 && (
                    <p className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
                      No secretary has been invited to this file.
                    </p>
                  )}
              </div>
            </section>
          </TabsContent>
        )}

        {canAccessFinance && (
          <TabsContent value="finance" className="print:block">
            <MatterFinancePanel
              matterId={matter.id}
              categoryCode={matter.category_code}
              documents={documents}
              isAdmin={isAdmin}
              currentUserId={currentUserId}
            />
          </TabsContent>
        )}
      </Tabs>

      <FormDrawer
        open={stageDrawerOpen}
        onOpenChange={setStageDrawerOpen}
        title="Advance Case Stage"
        description={`Current stage: ${matter.current_stage ?? "Initial"}`}
        submitLabel="Save Stage Update"
        busy={advanceMutation.isPending}
        onSubmit={submitStageAdvance}
      >
        <div className="space-y-1.5">
          <Label htmlFor="stage-next-select">Next case stage</Label>
          <select
            id="stage-next-select"
            required
            className={selectClass}
            value={newStage}
            onChange={(e) => setNewStage(e.target.value)}
          >
            <option value="">Select next stage</option>
            {stages
              .filter((s) => !("is_enabled" in s) || s.is_enabled !== false)
              .map((stage) => (
                <option key={stage.stage_code} value={stage.stage_code}>
                  {stage.display_order}. {stage.label}
                </option>
              ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="stage-document-select">Supporting document (optional)</Label>
          <select
            id="stage-document-select"
            className={selectClass}
            value={stageDocumentId}
            onChange={(e) => setStageDocumentId(e.target.value)}
          >
            <option value="">None</option>
            {documents.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="stage-description-input">Stage update notes</Label>
          <Textarea
            id="stage-description-input"
            required
            maxLength={2000}
            rows={4}
            value={stageDescription}
            onChange={(e) => setStageDescription(e.target.value)}
            placeholder="Record the legal step taken, court directions, or filing outcome…"
          />
        </div>
      </FormDrawer>

      <FormDrawer
        open={uploadDrawerOpen}
        onOpenChange={setUploadDrawerOpen}
        title="Upload Private File Document"
        description={`Attach a document to ${matter.matter_number} — ${matter.title}.`}
        submitLabel="Upload Document"
        busy={uploadMutation.isPending}
        onSubmit={() => {
          if (!uploadFile) {
            toast.error("Choose a file to upload.");
            return;
          }
          uploadMutation.mutate();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="upload-doc-category">Document category</Label>
          <select
            id="upload-doc-category"
            className={selectClass}
            value={uploadCategory}
            onChange={(e) => setUploadCategory(e.target.value)}
          >
            {categories.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="upload-doc-file">File (.pdf, .png, .jpg, .webp, .docx)</Label>
          <Input
            ref={uploadInputRef}
            id="upload-doc-file"
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,.webp,.docx"
            onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
          />
        </div>
      </FormDrawer>

      {canManageStages && (
        <Sheet open={closureDrawerOpen} onOpenChange={setClosureDrawerOpen}>
          <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
            <SheetHeader className="border-b px-6 py-4">
              <SheetTitle>Case Closure &amp; Archiving</SheetTitle>
              <SheetDescription>
                Legal closure and financial settlement are tracked independently. Unpaid matters
                may be marked Concluded while Financial Status remains Outstanding.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm">
              <div className="space-y-2 rounded-md border bg-muted/20 p-4 text-xs">
                <p className="font-semibold text-foreground">Status Transitions</p>
                <div className="flex flex-wrap gap-2">
                  {matter.legal_status === "active" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={legalStatusMutation.isPending}
                      onClick={() =>
                        legalStatusMutation.mutate({
                          data: {
                            matterId: matter.id,
                            newStatus: "awaiting_court_action",
                            notes: closureNotes || null,
                          },
                        })
                      }
                    >
                      Awaiting Court Action
                    </Button>
                  )}
                  {matter.legal_status === "awaiting_court_action" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={legalStatusMutation.isPending}
                      onClick={() =>
                        legalStatusMutation.mutate({
                          data: {
                            matterId: matter.id,
                            newStatus: "active",
                            notes: closureNotes || null,
                          },
                        })
                      }
                    >
                      Resume Active
                    </Button>
                  )}
                  {matter.legal_status !== "concluded" &&
                    matter.legal_status !== "closed" &&
                    matter.legal_status !== "archived" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={legalStatusMutation.isPending}
                        onClick={() => setConfirmAction("concluded")}
                      >
                        Mark Legally Concluded
                      </Button>
                    )}
                  {matter.legal_status === "concluded" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={legalStatusMutation.isPending}
                      onClick={() =>
                        legalStatusMutation.mutate({
                          data: {
                            matterId: matter.id,
                            newStatus: "active",
                            notes: closureNotes || null,
                          },
                        })
                      }
                    >
                      Reopen File
                    </Button>
                  )}
                  {isAdmin &&
                    (matter.legal_status === "closed" || matter.legal_status === "concluded") && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={legalStatusMutation.isPending}
                        onClick={() => setConfirmAction("archived")}
                      >
                        <Archive className="h-3.5 w-3.5" /> Archive File
                      </Button>
                    )}
                </div>
              </div>

              {closureChecklistQuery.isLoading ? (
                <LoadingState label="Evaluating 5-point closure checklist…" compact />
              ) : (
                closureChecklistQuery.data && (
                  <div className="space-y-4">
                    <div className="space-y-2 rounded-md border p-4 text-xs">
                      <p className="font-semibold text-foreground">
                        5-Point Matter Closure Checklist
                      </p>
                      <ChecklistRow
                        ok={closureChecklistQuery.data.is_legally_concluded}
                        label="1. Matter marked as legally concluded"
                      />
                      <ChecklistRow
                        ok={!closureChecklistQuery.data.has_outstanding_legal_fees}
                        label={`2. No outstanding legal fees (${formatKsh(closureChecklistQuery.data.legal_fees_outstanding)} due)`}
                      />
                      <ChecklistRow
                        ok={closureChecklistQuery.data.client_funds_and_disbursements_reconciled}
                        label="3. Client funds & disbursements reconciled"
                      />
                      <ChecklistRow
                        ok={closureChecklistQuery.data.has_required_documents}
                        label={`4. Required documents uploaded (${closureChecklistQuery.data.document_count} attached)`}
                      />
                      <ChecklistRow
                        ok={!closureChecklistQuery.data.has_outstanding_financial_obligations}
                        label={`5. No outstanding obligations (${closureChecklistQuery.data.open_attendance_fee_tasks} open fee tasks)`}
                      />
                    </div>

                    {isAdmin &&
                      (matter.legal_status === "closed" || matter.legal_status === "archived") && (
                        <div className="space-y-2 rounded-md border p-4">
                          <Label htmlFor="closure-reopen-notes">
                            Reason for reopening file (min 5 characters)
                          </Label>
                          <Textarea
                            id="closure-reopen-notes"
                            rows={2}
                            maxLength={1000}
                            value={closureNotes}
                            onChange={(e) => setClosureNotes(e.target.value)}
                            placeholder="Explain why this closed/archived file is being reopened…"
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            loading={legalStatusMutation.isPending}
                            disabled={legalStatusMutation.isPending || closureNotes.trim().length < 5}
                            onClick={() =>
                              legalStatusMutation.mutate({
                                data: {
                                  matterId: matter.id,
                                  newStatus: "active",
                                  notes: closureNotes.trim(),
                                },
                              })
                            }
                          >
                            Reopen File
                          </Button>
                        </div>
                      )}

                    {matter.legal_status !== "closed" && matter.legal_status !== "archived" && (
                      <div className="space-y-3">
                        <div className="space-y-1.5">
                          <Label htmlFor="closure-notes-input">
                            Closure notes / remarks (optional)
                          </Label>
                          <Textarea
                            id="closure-notes-input"
                            rows={3}
                            maxLength={1000}
                            value={closureNotes}
                            onChange={(e) => setClosureNotes(e.target.value)}
                            placeholder="Enter final remarks or closing summary…"
                          />
                        </div>
                        {isAdmin && closureChecklistQuery.data.requires_admin_override && (
                          <div className="space-y-1.5">
                            <Label htmlFor="closure-override-input">
                              Admin override reason (required to close with open items)
                            </Label>
                            <Textarea
                              id="closure-override-input"
                              rows={2}
                              maxLength={1000}
                              value={closureOverrideReason}
                              onChange={(e) => setClosureOverrideReason(e.target.value)}
                              placeholder="Document why checklist exceptions are approved…"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              )}
            </div>
            <SheetFooter className="border-t bg-muted/20 px-6 py-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setClosureDrawerOpen(false)}
              >
                Close
              </Button>
              {matter.legal_status !== "closed" &&
                matter.legal_status !== "archived" &&
                closureChecklistQuery.data && (
                  <Button
                    type="button"
                    loading={closureMutation.isPending}
                    disabled={closureMutation.isPending}
                    onClick={() =>
                      closureMutation.mutate({
                        data: {
                          matterId: matter.id,
                          notes: closureNotes || null,
                          overrideReason: closureOverrideReason || null,
                        },
                      })
                    }
                  >
                    {closureChecklistQuery.data.can_mark_closed_directly
                      ? "Close Legal File"
                      : isAdmin && closureOverrideReason.trim()
                        ? "Close File with Admin Override"
                        : "Submit Closure Request"}
                  </Button>
                )}
            </SheetFooter>
          </SheetContent>
        </Sheet>
      )}

      <AlertDialog open={Boolean(confirmAction)} onOpenChange={(open) => !open && setConfirmAction(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmAction === "archived"
                ? "Archive this legal file?"
                : "Mark this legal file as concluded?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmAction === "archived"
                ? "Archived files are placed into read-only long-term retention while preserving ledger and stage audit trails."
                : "Concluding a matter records legal completion while keeping outstanding fee settlement tracked separately."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!confirmAction) return;
                legalStatusMutation.mutate({
                  data: {
                    matterId: matter.id,
                    newStatus: confirmAction,
                    notes: closureNotes || null,
                  },
                });
                setConfirmAction(null);
              }}
            >
              Confirm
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
          matterId={matter.id}
          entityType={correctionTarget.entityType}
          entityId={correctionTarget.entityId}
          title={correctionTarget.title}
          fields={correctionTarget.fields}
          isAdmin={isAdmin}
          onSubmitted={async () => {
            await queryClient.invalidateQueries({
              queryKey: ["workspace-stage-history", matter.id],
            });
            await onMatterUpdated();
          }}
        />
      )}
    </div>
  );
}

function ChecklistRow({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div className="flex items-center gap-2">
      {ok ? (
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
      ) : (
        <XCircle className="h-4 w-4 shrink-0 text-amber-600" />
      )}
      <span>{label}</span>
    </div>
  );
}
