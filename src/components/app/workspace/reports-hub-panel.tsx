import { useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Download, Eye } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { selectClass } from "@/components/app/form-dialog";
import { PageHeader } from "@/components/app/states";
import { downloadGeneratedPdf, openGeneratedPdfPreviewTab } from "@/lib/pdf-client";
import {
  generateWorkspaceReportPdf,
  type WorkspaceReportRequest,
} from "@/server/modules/reports.functions";

interface MatterOption {
  id: string;
  matter_number: string;
  title: string;
  client_name: string;
}

interface ClientOption {
  id: string;
  client_number: string;
  full_name: string;
}

interface LawyerOption {
  user_id: string;
  full_name: string;
}

interface ReportsHubPanelProps {
  role: "admin" | "advocate" | "secretary";
  matters: MatterOption[];
  clients: ClientOption[];
  lawyers: LawyerOption[];
  defaultLawyerId?: string;
}

interface ReportDefinition {
  id: WorkspaceReportRequest["reportType"];
  group: "firm" | "dossier" | "finance";
  title: string;
  description: string;
  scopeNote: string;
  allowedRoles: Array<"admin" | "advocate" | "secretary">;
  needsMatter?: "required" | "optional";
  needsClient?: boolean;
  supportsDates?: boolean;
  supportsLawyerFilter?: boolean;
}

const REPORT_CATALOG: ReportDefinition[] = [
  {
    id: "individual_file_dossier",
    group: "dossier",
    title: "Individual Legal File Dossier",
    description:
      "Full file particulars, stage timeline, court appearances, document index, and financial summary.",
    scopeNote: "Secretaries receive non-financial legal & operational dossier only.",
    allowedRoles: ["admin", "advocate", "secretary"],
    needsMatter: "required",
  },
  {
    id: "case_progress",
    group: "dossier",
    title: "Case Progress History Report",
    description:
      "Chronological stage transitions, milestone timestamps (EAT), and responsible actors for a matter.",
    scopeNote: "Scoped to authorized matter.",
    allowedRoles: ["admin", "advocate", "secretary"],
    needsMatter: "required",
  },
  {
    id: "court_attendance",
    group: "dossier",
    title: "Court Attendance History Report",
    description:
      "Detailed appearance log with court stations, outcomes, judicial directions, and next court dates.",
    scopeNote: "Supports date-range filtering.",
    allowedRoles: ["admin", "advocate", "secretary"],
    needsMatter: "required",
    supportsDates: true,
  },
  {
    id: "court_diary",
    group: "firm",
    title: "Court Diary & Cause List Report",
    description:
      "Consolidated hearing & mention cause list with courts, counsel, secretaries, and expected actions.",
    scopeNote: "All roles (scoped to assigned files).",
    allowedRoles: ["admin", "advocate", "secretary"],
    supportsDates: true,
    supportsLawyerFilter: true,
  },
  {
    id: "payment_statement",
    group: "finance",
    title: "Client Payment Statement",
    description:
      "Segregated legal fees, client funds, and third-party balances, fee agreements, and transaction ledger.",
    scopeNote: "Lawyer & Admin only.",
    allowedRoles: ["admin", "advocate"],
    needsMatter: "required",
  },
  {
    id: "expense_statement",
    group: "finance",
    title: "Expense & Refund Statement",
    description:
      "Itemized disbursements and refunds across an individual file or your authorized practice portfolio.",
    scopeNote: "Lawyer & Admin only.",
    allowedRoles: ["admin", "advocate"],
    needsMatter: "optional",
    supportsDates: true,
  },
  {
    id: "client_account_summary",
    group: "finance",
    title: "Client Account Summary",
    description:
      "Consolidated multi-matter fee billing, collections, outstanding balances, and trust holdings for one client.",
    scopeNote: "Lawyer & Admin only.",
    allowedRoles: ["admin", "advocate"],
    needsClient: true,
  },
  {
    id: "lawyer_report",
    group: "firm",
    title: "Lawyer Workload & Financial Report",
    description:
      "Matter portfolio breakdown, current stages, dual statuses, and aggregate fee metrics per advocate.",
    scopeNote: "Lawyers see own portfolio; Admins may choose any advocate.",
    allowedRoles: ["admin", "advocate"],
    supportsDates: true,
    supportsLawyerFilter: true,
  },
  {
    id: "closed_files",
    group: "firm",
    title: "Closed & Concluded Files Reconciliation",
    description:
      "Audits concluded, closed, and archived files showing independent legal status alongside financial settlement status.",
    scopeNote: "Lawyer & Admin only.",
    allowedRoles: ["admin", "advocate"],
    supportsDates: true,
    supportsLawyerFilter: true,
  },
  {
    id: "firm_financial",
    group: "finance",
    title: "Firm-Wide Financial Performance Report",
    description:
      "Executive firm aggregates across all advocates, trust balances, pending cheques, and payment method totals.",
    scopeNote: "Administrator only.",
    allowedRoles: ["admin"],
    supportsDates: true,
  },
];

export function ReportsHubPanel({
  role,
  matters,
  clients,
  lawyers,
  defaultLawyerId = "",
}: ReportsHubPanelProps) {
  const [selectedMatterId, setSelectedMatterId] = useState(matters[0]?.id ?? "");
  const [selectedClientId, setSelectedClientId] = useState(clients[0]?.id ?? "");
  const [selectedLawyerId, setSelectedLawyerId] = useState(defaultLawyerId);

  useEffect(() => {
    setSelectedLawyerId(defaultLawyerId);
  }, [defaultLawyerId]);

  useEffect(() => {
    if (selectedMatterId && !matters.some((m) => m.id === selectedMatterId)) {
      setSelectedMatterId(matters[0]?.id ?? "");
    }
  }, [matters, selectedMatterId]);

  useEffect(() => {
    if (selectedClientId && !clients.some((c) => c.id === selectedClientId)) {
      setSelectedClientId(clients[0]?.id ?? "");
    }
  }, [clients, selectedClientId]);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const visibleReports = useMemo(
    () => REPORT_CATALOG.filter((item) => item.allowedRoles.includes(role)),
    [role],
  );

  const generateMutation = useMutation({
    mutationFn: async (vars: {
      request: WorkspaceReportRequest;
      mode: "download" | "preview";
      key: string;
    }) => {
      setActiveKey(vars.key);
      const res = await generateWorkspaceReportPdf({ data: vars.request });
      return { res, mode: vars.mode };
    },
    onSuccess: ({ res, mode }) => {
      if (mode === "preview") {
        openGeneratedPdfPreviewTab(res);
      } else {
        downloadGeneratedPdf(res);
      }
      toast.success(`Generated ${res.filename}`);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not generate PDF report.");
    },
    onSettled: () => {
      setActiveKey(null);
    },
  });

  function buildPayload(def: ReportDefinition): WorkspaceReportRequest | null {
    const matterId = selectedMatterId;
    const clientId = selectedClientId;
    const lawyerId = role === "admin" && selectedLawyerId ? selectedLawyerId : null;
    const from = fromDate || null;
    const to = toDate || null;

    switch (def.id) {
      case "individual_file_dossier":
      case "case_progress":
      case "payment_statement":
        if (!matterId) {
          toast.error("Select a specific legal file in the filter bar first.");
          return null;
        }
        return { reportType: def.id, matterId };
      case "court_attendance":
        if (!matterId) {
          toast.error("Select a specific legal file in the filter bar first.");
          return null;
        }
        return { reportType: "court_attendance", matterId, fromDate: from, toDate: to };
      case "expense_statement":
        return {
          reportType: "expense_statement",
          matterId: matterId || null,
          fromDate: from,
          toDate: to,
        };
      case "client_account_summary":
        if (!clientId) {
          toast.error("Select a specific client in the filter bar first.");
          return null;
        }
        return { reportType: "client_account_summary", clientId };
      case "court_diary":
        return { reportType: "court_diary", fromDate: from, toDate: to, lawyerId };
      case "lawyer_report":
        return { reportType: "lawyer_report", lawyerId, fromDate: from, toDate: to };
      case "closed_files":
        return { reportType: "closed_files", fromDate: from, toDate: to, lawyerId };
      case "firm_financial":
        return { reportType: "firm_financial", fromDate: from, toDate: to };
    }
  }

  function runReport(def: ReportDefinition, mode: "download" | "preview") {
    const payload = buildPayload(def);
    if (!payload) return;
    generateMutation.mutate({
      request: payload,
      mode,
      key: `${def.id}-${mode}`,
    });
  }

  const reportSections = [
    {
      key: "dossier",
      title: "Matter & Client Dossiers",
      reports: visibleReports.filter((r) => r.group === "dossier"),
    },
    {
      key: "firm",
      title: "Firm & Operational Reports",
      reports: visibleReports.filter((r) => r.group === "firm"),
    },
    {
      key: "finance",
      title: "Financial & Client Statements",
      reports: visibleReports.filter((r) => r.group === "finance"),
    },
  ].filter((sec) => sec.reports.length > 0);

  return (
    <section className="no-print space-y-6">
      <PageHeader
        title="Official PDF Reports & Statements"
        description="Server-generated A4 PDF documents on C & E Law LLP letterhead (Nairobi EAT timestamps). Every export is RBAC-enforced and audit logged."
        actions={
          <Badge variant="outline" className="tabular-nums">
            {visibleReports.length} Authorized Reports
          </Badge>
        }
      />

      <div className="grid gap-3 rounded-lg border bg-card p-4 shadow-card md:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <Label htmlFor="report-matter">Legal File (file-scoped reports)</Label>
          <select
            id="report-matter"
            className={selectClass}
            value={selectedMatterId}
            onChange={(e) => setSelectedMatterId(e.target.value)}
          >
            <option value="">All Authorized Files (where optional)</option>
            {matters.map((m) => (
              <option key={m.id} value={m.id}>
                {m.matter_number} — {m.title}
              </option>
            ))}
          </select>
        </div>

        {role !== "secretary" && (
          <div className="space-y-1.5">
            <Label htmlFor="report-client">Client (Account Summary)</Label>
            <select
              id="report-client"
              className={selectClass}
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
            >
              <option value="">Select client…</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.client_number} — {c.full_name}
                </option>
              ))}
            </select>
          </div>
        )}

        {role === "admin" && (
          <div className="space-y-1.5">
            <Label htmlFor="report-lawyer">Advocate Filter (Admin)</Label>
            <select
              id="report-lawyer"
              className={selectClass}
              value={selectedLawyerId}
              onChange={(e) => setSelectedLawyerId(e.target.value)}
            >
              <option value="">All Advocates / Self</option>
              {lawyers.map((l) => (
                <option key={l.user_id} value={l.user_id}>
                  {l.full_name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="report-from">From Date</Label>
            <Input
              id="report-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="report-to">To Date</Label>
            <Input
              id="report-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>
        </div>
      </div>

      <div className="space-y-6">
        {reportSections.map((sec) => (
          <div key={sec.key} className="space-y-3">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {sec.title}
            </h3>
            <div className="grid gap-4 md:grid-cols-2">
              {sec.reports.map((def) => {
                const dlKey = `${def.id}-download`;
                const pvKey = `${def.id}-preview`;
                const missingMatter = def.needsMatter === "required" && !selectedMatterId;
                const missingClient = Boolean(def.needsClient) && !selectedClientId;
                const missingSelection = missingMatter || missingClient;
                return (
                  <article
                    key={def.id}
                    className="flex flex-col justify-between rounded-lg border bg-card p-4 shadow-card"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-semibold text-foreground">{def.title}</h4>
                        <div className="flex flex-wrap gap-1">
                          {def.needsMatter === "required" && (
                            <Badge variant="secondary" className="text-[10px]">
                              File Required
                            </Badge>
                          )}
                          {def.needsClient && (
                            <Badge variant="secondary" className="text-[10px]">
                              Client Required
                            </Badge>
                          )}
                          {def.supportsDates && (
                            <Badge variant="outline" className="text-[10px]">
                              Date Filter
                            </Badge>
                          )}
                        </div>
                      </div>
                      <p className="text-sm text-muted-foreground">{def.description}</p>
                      <p className="text-xs text-muted-foreground/80">{def.scopeNote}</p>
                      {missingSelection && (
                        <p className="text-xs font-medium text-warning-foreground">
                          {missingMatter
                            ? "Select a specific Legal File above to enable this export."
                            : "Select a specific Client above to enable this export."}
                        </p>
                      )}
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2 border-t pt-3">
                      <Button
                        type="button"
                        size="sm"
                        disabled={generateMutation.isPending || missingSelection}
                        onClick={() => runReport(def, "download")}
                      >
                        <Download className="h-4 w-4" />
                        {activeKey === dlKey ? "Generating…" : "Download PDF"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={generateMutation.isPending || missingSelection}
                        onClick={() => runReport(def, "preview")}
                      >
                        <Eye className="h-4 w-4" />
                        {activeKey === pvKey ? "Opening…" : "Print Preview"}
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
