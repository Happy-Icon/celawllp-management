import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Eye, Plus, User } from "lucide-react";
import { toast } from "sonner";
import { useCurrentUser } from "@/hooks/use-current-user";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { DataTable, type Column } from "@/components/app/data-table";
import { FormDrawer } from "@/components/app/form-drawer";
import { selectClass } from "@/components/app/form-dialog";
import { ErrorState, LoadingState, PageHeader } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { CourtDiaryPanel } from "@/components/app/workspace/court-diary-panel";
import { CorrectionsQueuePanel } from "@/components/app/workspace/corrections-queue-panel";
import { DashboardOverview } from "@/components/app/workspace/dashboard-overview";
import { FileDetailPanel } from "@/components/app/workspace/file-detail-panel";
import { MatterFinancePanel } from "@/components/app/workspace/matter-finance-panel";
import { RemindersPanel } from "@/components/app/workspace/reminders-panel";
import { ReportsHubPanel } from "@/components/app/workspace/reports-hub-panel";
import { formatDateTime } from "@/lib/format";
import {
  canRoleAccessWorkspaceTab,
  defaultCategoryCodeForFilter,
  matchesCategoryFilter,
  parseWorkspaceSearch,
  type WorkspaceCategoryFilter,
  type WorkspaceTab,
} from "@/lib/workspace-navigation";
import type { MatterRegisterRow, WorkspaceClientRow } from "@/server/management-db.server";
import {
  decideMatterClosure,
  listActiveLawyers,
  listMatterCategories,
  listMatterClosureRequests,
  listMatterDocuments,
  listMatterRegister,
  listWorkspaceClients,
  openWorkspaceMatterV2,
  registerWorkspaceClient,
} from "@/server/modules/file-register.functions";
import {
  decideSecretaryAccessRevocation,
  decideSecretaryFileInvite,
  listPendingSecretaryAccess,
} from "@/server/modules/court-diary.functions";
import { listCorrectionRequests } from "@/server/modules/corrections.functions";

export const Route = createFileRoute("/_authenticated/workspace")({
  validateSearch: parseWorkspaceSearch,
  component: WorkspacePage,
});

function categoryHeading(filter: WorkspaceCategoryFilter, isSecretary: boolean): string {
  switch (filter) {
    case "litigation":
      return "Civil & Criminal Litigation";
    case "civil_litigation":
      return "Civil Litigation Files";
    case "criminal_litigation":
      return "Criminal Litigation Files";
    case "conveyancing":
      return "Conveyancing Files";
    case "other":
      return "Other Practice Areas";
    default:
      return isSecretary ? "Assigned Legal Files" : "Matter Register";
  }
}

function WorkspacePage() {
  const queryClient = useQueryClient();
  const navigate = Route.useNavigate();
  const { tab, category, matterId: routeMatterId } = Route.useSearch();
  const activeTab: WorkspaceTab = tab ?? "dashboard";
  const activeCategory: WorkspaceCategoryFilter = category ?? "all";
  const { data: me } = useCurrentUser();
  const isAdmin = me?.isAdmin ?? false;
  const isLawyer = !isAdmin && (me?.roles.includes("advocate") ?? false);
  const isSecretary = Boolean(me?.roles.includes("secretary")) && !isAdmin && !isLawyer;
  const canRegister = isAdmin || isLawyer;
  const actorRole: "admin" | "advocate" | "secretary" = isAdmin
    ? "admin"
    : isLawyer
      ? "advocate"
      : "secretary";
  const tabAllowed = canRoleAccessWorkspaceTab(actorRole, activeTab);

  const [selectedMatterId, setSelectedMatterId] = useState<string | null>(routeMatterId ?? null);
  const [detailIntent, setDetailIntent] = useState<"overview" | "finance">("overview");
  const [matterReturn, setMatterReturn] = useState<{
    tab: WorkspaceTab;
    category: WorkspaceCategoryFilter;
  } | null>(null);
  const [financeMatterId, setFinanceMatterId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [lawyerFilter, setLawyerFilter] = useState("");
  const [legalStatusFilter, setLegalStatusFilter] = useState("all");
  const [financeStatusFilter, setFinanceStatusFilter] = useState("all");
  const [clientOpen, setClientOpen] = useState(false);
  const [matterOpen, setMatterOpen] = useState(false);
  const [selectedClientDetail, setSelectedClientDetail] = useState<WorkspaceClientRow | null>(null);

  const [clientName, setClientName] = useState("");
  const [clientType, setClientType] = useState<"individual" | "company">("individual");
  const [clientEmail, setClientEmail] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [clientIdNumber, setClientIdNumber] = useState("");
  const [clientKraPin, setClientKraPin] = useState("");
  const [clientPostalAddress, setClientPostalAddress] = useState("");
  const [clientPhysicalAddress, setClientPhysicalAddress] = useState("");
  const [clientNotes, setClientNotes] = useState("");
  const [closureDecisionNotes, setClosureDecisionNotes] = useState<Record<string, string>>({});

  const [selectedClient, setSelectedClient] = useState("");
  const [categoryCode, setCategoryCode] = useState("civil_litigation");
  const [matterTitle, setMatterTitle] = useState("");
  const [opposingParty, setOpposingParty] = useState("");
  const [courtOrRegistry, setCourtOrRegistry] = useState("");
  const [briefDescription, setBriefDescription] = useState("");
  const [externalCaseNumber, setExternalCaseNumber] = useState("");
  const [responsibleAdvocate, setResponsibleAdvocate] = useState(me?.user.id ?? "");
  const preserveSearchOnNextTabRef = useRef(false);

  useEffect(() => {
    if (me?.user.id && !responsibleAdvocate) {
      setResponsibleAdvocate(me.user.id);
    }
  }, [me?.user.id, responsibleAdvocate]);

  const categoriesQuery = useQuery({
    queryKey: ["workspace-matter-categories"],
    queryFn: () => listMatterCategories(),
  });

  const clients = useQuery({
    queryKey: ["workspace-clients", search, lawyerFilter],
    queryFn: () =>
      listWorkspaceClients({
        data: { search, responsibleAdvocate: lawyerFilter || null },
      }),
    enabled: canRegister,
  });

  const matters = useQuery({
    queryKey: ["workspace-matters", search, lawyerFilter],
    queryFn: () =>
      listMatterRegister({
        data: { search, responsibleAdvocate: lawyerFilter || null },
      }),
  });

  const lawyers = useQuery({
    queryKey: ["workspace-active-lawyers"],
    queryFn: () => listActiveLawyers(),
    enabled: isAdmin,
  });

  const pendingAccessQuery = useQuery({
    queryKey: ["workspace-pending-secretary-access"],
    queryFn: () => listPendingSecretaryAccess(),
  });

  const closureRequestsQuery = useQuery({
    queryKey: ["workspace-closure-requests"],
    queryFn: () => listMatterClosureRequests(),
    enabled: canRegister,
  });

  const pendingCorrectionsQuery = useQuery({
    queryKey: ["workspace-correction-requests", "pending"],
    queryFn: () => listCorrectionRequests({ data: { status: "pending" } }),
    enabled: canRegister,
  });

  const decideClosureMutation = useMutation({
    mutationFn: decideMatterClosure,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-closure-requests"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-matters"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
      ]);
      toast.success("File closure decision saved.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not decide closure request.");
    },
  });

  const decideInviteMutation = useMutation({
    mutationFn: decideSecretaryFileInvite,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-pending-secretary-access"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-file-secretary-access"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-matters"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-court-diary"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
      ]);
      toast.success("Secretary invitation decision saved.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not record invitation decision.");
    },
  });

  const decideRevokeMutation = useMutation({
    mutationFn: decideSecretaryAccessRevocation,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-pending-secretary-access"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-file-secretary-access"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-matters"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-court-diary"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
      ]);
      toast.success("Secretary access revocation decision saved.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not record revocation decision.");
    },
  });

  function selectTab(nextTab: WorkspaceTab, nextCategory?: WorkspaceCategoryFilter) {
    void navigate({
      to: "/workspace",
      search:
        nextTab === "files" && nextCategory && nextCategory !== "all"
          ? { tab: nextTab, category: nextCategory }
          : { tab: nextTab },
    });
  }

  function openMatter(id: string, intent: "overview" | "finance" = "overview") {
    setDetailIntent(intent);
    setMatterReturn({ tab: activeTab, category: activeCategory });
    setSelectedMatterId(id);
    void navigate({
      to: "/workspace",
      search: {
        tab: activeTab,
        ...(activeTab === "files" && activeCategory !== "all" ? { category: activeCategory } : {}),
        matterId: id,
      },
    });
  }

  const closeMatter = useCallback(() => {
    setSelectedMatterId(null);
    setMatterReturn(null);
    setDetailIntent("overview");
    if (routeMatterId) {
      void navigate({
        to: "/workspace",
        search:
          activeTab === "files" && activeCategory !== "all"
            ? { tab: activeTab, category: activeCategory }
            : { tab: activeTab },
        replace: true,
      });
    }
  }, [routeMatterId, navigate, activeTab, activeCategory]);

  // Sync route ?matterId=... with local file inspection state (supports deep-links & Back button)
  useEffect(() => {
    if (routeMatterId) {
      setMatterReturn({ tab: activeTab, category: activeCategory });
      setSelectedMatterId(routeMatterId);
    } else {
      setSelectedMatterId(null);
      setMatterReturn(null);
    }
  }, [routeMatterId, activeTab, activeCategory]);

  // Clear cross-tab search filter when switching tabs so filters never leak silently
  useEffect(() => {
    if (preserveSearchOnNextTabRef.current) {
      preserveSearchOnNextTabRef.current = false;
      return;
    }
    setSearch("");
  }, [activeTab]);

  // A file opens as its own page inside the current menu; leaving that menu closes it.
  useEffect(() => {
    if (!selectedMatterId || !matterReturn) return;
    if (activeTab !== matterReturn.tab || activeCategory !== matterReturn.category) {
      closeMatter();
    }
  }, [activeTab, activeCategory, selectedMatterId, matterReturn, closeMatter]);

  function startNewFile(filter: WorkspaceCategoryFilter) {
    setSelectedMatterId(null);
    setMatterReturn(null);
    setCategoryCode(defaultCategoryCodeForFilter(filter));
    setMatterOpen(true);
    if (activeTab !== "files") {
      selectTab("files", filter);
    }
  }

  const clientMutation = useMutation({
    mutationFn: registerWorkspaceClient,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["workspace-clients"] });
      setClientOpen(false);
      setClientName("");
      setClientEmail("");
      setClientPhone("");
      setClientIdNumber("");
      setClientKraPin("");
      setClientPostalAddress("");
      setClientPhysicalAddress("");
      setClientNotes("");
      toast.success("Client registered.");
    },
    onError: (err) =>
      toast.error(err instanceof Error && err.message ? err.message : "Client registration is unavailable."),
  });

  const matterMutation = useMutation({
    mutationFn: openWorkspaceMatterV2,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-matters"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-clients"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
      ]);
      setMatterOpen(false);
      setMatterTitle("");
      setOpposingParty("");
      setCourtOrRegistry("");
      setBriefDescription("");
      setExternalCaseNumber("");
      toast.success("File opened.");
    },
    onError: (err) =>
      toast.error(err instanceof Error && err.message ? err.message : "File registration is unavailable."),
  });

  const enabledCategories = useMemo(
    () => (categoriesQuery.data ?? []).filter((cat) => cat.is_enabled),
    [categoriesQuery.data],
  );
  const selectedCategory = useMemo(
    () => enabledCategories.find((cat) => cat.code === categoryCode) ?? null,
    [enabledCategories, categoryCode],
  );
  const canOpenMatter = canRegister && (isAdmin ? !!responsibleAdvocate : !!me?.user.id);
  const activeLawyers = useMemo(() => lawyers.data ?? [], [lawyers.data]);
  const inspectedLawyerName = useMemo(
    () => activeLawyers.find((l) => l.user_id === lawyerFilter)?.full_name ?? null,
    [activeLawyers, lawyerFilter],
  );
  const allMatters = useMemo(() => matters.data ?? [], [matters.data]);
  const filteredMatters = useMemo(
    () =>
      allMatters.filter((matter) => {
        if (!matchesCategoryFilter(matter.category_code, matter.matter_type, activeCategory)) {
          return false;
        }
        const effectiveLegalStatus = matter.legal_status ?? matter.status;
        if (legalStatusFilter !== "all" && effectiveLegalStatus !== legalStatusFilter) {
          return false;
        }
        if (
          !isSecretary &&
          financeStatusFilter !== "all" &&
          (matter.financial_status ?? "").toLowerCase() !== financeStatusFilter
        ) {
          return false;
        }
        return true;
      }),
    [allMatters, activeCategory, legalStatusFilter, financeStatusFilter, isSecretary],
  );
  const selectedMatter = useMemo(
    () => allMatters.find((m) => m.id === selectedMatterId) ?? null,
    [allMatters, selectedMatterId],
  );
  const activeFinanceMatter = useMemo(
    () => allMatters.find((m) => m.id === financeMatterId) ?? null,
    [allMatters, financeMatterId],
  );
  const pendingClosures = useMemo(
    () => (closureRequestsQuery.data ?? []).filter((r) => r.status === "pending"),
    [closureRequestsQuery.data],
  );
  const pendingCorrectionsCount = useMemo(
    () => (pendingCorrectionsQuery.data ?? []).filter((r) => r.status === "pending").length,
    [pendingCorrectionsQuery.data],
  );
  const financeDocumentsQuery = useQuery({
    queryKey: ["workspace-matter-documents", activeFinanceMatter?.id],
    queryFn: () => listMatterDocuments({ data: { matterId: activeFinanceMatter!.id } }),
    enabled: Boolean(activeFinanceMatter?.id) && canRegister && activeTab === "finance",
  });
  const pendingAccessItems = useMemo(
    () => pendingAccessQuery.data ?? [],
    [pendingAccessQuery.data],
  );

  function submitClient() {
    clientMutation.mutate({
      data: {
        fullName: clientName,
        clientType,
        idNumber: clientIdNumber || null,
        kraPin: clientKraPin || null,
        phone: clientPhone || null,
        email: clientEmail || null,
        postalAddress: clientPostalAddress || null,
        physicalAddress: clientPhysicalAddress || null,
        notes: clientNotes || null,
      },
    });
  }

  function submitMatter() {
    matterMutation.mutate({
      data: {
        clientId: selectedClient,
        categoryCode,
        title: matterTitle,
        responsibleAdvocate: isAdmin ? responsibleAdvocate : (me?.user.id ?? ""),
        opposingParty: opposingParty || null,
        courtOrRegistry: courtOrRegistry || null,
        briefDescription: briefDescription || null,
        externalCaseNumber: selectedCategory?.is_court_going ? externalCaseNumber || null : null,
      },
    });
  }

  const clientColumns: Column<WorkspaceClientRow>[] = [
    {
      key: "client_number",
      header: "Client No.",
      cell: (client) => <span className="font-medium tabular-nums">{client.client_number}</span>,
    },
    {
      key: "full_name",
      header: "Full Name / Company",
      cell: (client) => <span className="font-medium text-foreground">{client.full_name}</span>,
    },
    {
      key: "client_type",
      header: "Type",
      cell: (client) => (
        <Badge variant="outline" className="capitalize">
          {client.client_type}
        </Badge>
      ),
    },
    {
      key: "phone",
      header: "Phone",
      hideOnMobile: true,
      cell: (client) => <span className="tabular-nums">{client.phone ?? "—"}</span>,
    },
    {
      key: "email",
      header: "Email",
      hideOnMobile: true,
      cell: (client) => (
        <span className="text-muted-foreground">{client.email ?? "—"}</span>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      className: "text-right",
      cell: (client) => (
        <div
          className="flex justify-end gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setSelectedClientDetail(client)}
          >
            Details
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              preserveSearchOnNextTabRef.current = true;
              setSearch(client.full_name);
              selectTab("files", "all");
            }}
          >
            View Files
          </Button>
        </div>
      ),
    },
  ];

  const matterColumns: Column<MatterRegisterRow>[] = [
    {
      key: "matter_number",
      header: "File No.",
      cell: (matter) => (
        <div>
          <p className="font-medium tabular-nums text-foreground">{matter.matter_number}</p>
          {matter.external_case_number && (
            <p className="text-xs text-muted-foreground tabular-nums">
              {matter.external_case_number}
            </p>
          )}
        </div>
      ),
    },
    {
      key: "title",
      header: "Matter & Client",
      cell: (matter) => (
        <div>
          <p className="font-medium text-foreground">{matter.title}</p>
          <p className="text-xs text-muted-foreground">
            {matter.client_name} · {matter.category_label ?? matter.matter_type}
            {matter.opposing_party ? ` · vs. ${matter.opposing_party}` : ""}
          </p>
        </div>
      ),
    },
    {
      key: "lawyer",
      header: "Responsible Lawyer",
      hideOnMobile: true,
      cell: (matter) => (
        <span className="text-sm">
          {matter.responsible_advocate === me?.user.id
            ? "You"
            : (matter.responsible_lawyer_name ?? "Assigned lawyer")}
        </span>
      ),
    },
    {
      key: "stage_status",
      header: "Stage & Status",
      cell: (matter) => (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">{matter.current_stage ?? "Initial"}</p>
          <div className="flex flex-wrap gap-1">
            <StatusBadge status={matter.legal_status ?? matter.status} />
            {!isSecretary && matter.financial_status && (
              <StatusBadge status={matter.financial_status} />
            )}
          </div>
        </div>
      ),
    },
    {
      key: "actions",
      header: "File",
      className: "text-right",
      cell: (matter) => (
        <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => openMatter(matter.id)}
          >
            Inspect
          </Button>
        </div>
      ),
    },
  ];

  const isLitigationFilter =
    activeCategory === "litigation" ||
    activeCategory === "civil_litigation" ||
    activeCategory === "criminal_litigation";

  return (
    <div className="space-y-6">
      {isAdmin && lawyerFilter && (
        <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ring/40 bg-accent/40 px-4 py-2.5 text-sm">
          <span className="flex items-center gap-2 text-foreground">
            <Eye className="h-4 w-4 text-primary" />
            Inspecting individual workspace for{" "}
            <strong>{inspectedLawyerName ?? "Selected Lawyer"}</strong>
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setLawyerFilter("");
              closeMatter();
            }}
          >
            Return to All Firm Files
          </Button>
        </div>
      )}

      {!selectedMatter &&
        isSecretary &&
        activeTab !== "approvals" &&
        activeTab !== "dashboard" &&
        pendingAccessItems.length > 0 && (
          <section className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 text-sm shadow-card">
            <div>
              <p className="font-semibold">
                You have {pendingAccessItems.length} pending file invitation
                {pendingAccessItems.length === 1 ? "" : "s"} awaiting Administrator approval
              </p>
              <p className="text-xs text-muted-foreground">
                Once an Administrator approves your assignment, the file and its court dates will
                appear in Assigned Files and Court Diary.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => selectTab("approvals")}
            >
              View Pending Invitations
            </Button>
          </section>
        )}

      {!selectedMatter && (clients.isError || matters.isError || lawyers.isError) && (
        <div className="no-print">
          <ErrorState
            error={
              clients.error ??
              matters.error ??
              lawyers.error ??
              new Error("Workspace data could not be verified. No legacy data path was used.")
            }
            onRetry={() => {
              void clients.refetch();
              void matters.refetch();
              if (isAdmin) void lawyers.refetch();
            }}
          />
        </div>
      )}

      {selectedMatter ? (
        <FileDetailPanel
          key={`${selectedMatter.id}-${detailIntent}`}
          matter={selectedMatter}
          initialTab={detailIntent}
          isAdmin={isAdmin}
          isLawyer={isLawyer}
          isSecretary={isSecretary}
          currentUserId={me?.user.id ?? ""}
          onClose={closeMatter}
          onMatterUpdated={async () => {
            await queryClient.invalidateQueries({ queryKey: ["workspace-matters"] });
          }}
        />
      ) : !tabAllowed ? (
        <div className="no-print rounded-lg border bg-card p-8 text-center">
          <h2 className="text-xl font-semibold">Restricted operational scope</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Financial records, statements, and firm-wide client directories are restricted to
            lawyers and firm administrators.
          </p>
          <Button
            type="button"
            variant="outline"
            className="mt-4"
            onClick={() => selectTab("dashboard")}
          >
            Return to Dashboard
          </Button>
        </div>
      ) : activeTab === "approvals" ? (
        <section className="no-print space-y-5">
          <PageHeader
            title={
              isAdmin
                ? "Approvals & Verification Queues"
                : isLawyer
                  ? "Invitations, Closures & Corrections"
                  : "Pending File Invitations"
            }
            description={
              isAdmin
                ? "Review pending secretary file access, file closure requests, and traceable record corrections."
                : isLawyer
                  ? "Track secretary invitations, closure requests, and amendment requests across your files."
                  : "Invitations sent by firm lawyers remain pending until approved by a firm administrator."
            }
          />

          <Tabs defaultValue="access" className="space-y-4">
            <TabsList>
              <TabsTrigger value="access">
                Secretary Access
                {pendingAccessItems.length > 0 && (
                  <span className="ml-1.5 rounded-full bg-warning/25 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-warning-foreground tabular-nums">
                    {pendingAccessItems.length}
                  </span>
                )}
              </TabsTrigger>
              {canRegister && (
                <TabsTrigger value="closures">
                  File Closures
                  {pendingClosures.length > 0 && (
                    <span className="ml-1.5 rounded-full bg-info/15 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-info tabular-nums">
                      {pendingClosures.length}
                    </span>
                  )}
                </TabsTrigger>
              )}
              {canRegister && (
                <TabsTrigger value="corrections">
                  Corrections
                  {pendingCorrectionsCount > 0 && (
                    <span className="ml-1.5 rounded-full bg-warning/25 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-warning-foreground tabular-nums">
                      {pendingCorrectionsCount}
                    </span>
                  )}
                </TabsTrigger>
              )}
            </TabsList>

            <TabsContent value="access" className="space-y-3">
              {pendingAccessQuery.isLoading ? (
                <LoadingState label="Loading pending invitations…" compact />
              ) : pendingAccessItems.length === 0 ? (
                <div className="rounded-lg border border-dashed bg-card p-6 text-center text-sm text-muted-foreground">
                  No pending secretary invitations or revocation requests.
                </div>
              ) : (
                <div className="space-y-3">
                  {pendingAccessItems.map((item) => (
                    <article key={item.access_id} className="rounded-lg border bg-card p-4 text-sm shadow-card">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold tabular-nums">
                              {item.matter_number ?? "Pending File"}
                            </span>
                            <StatusBadge
                              status={item.pending_revocation_request_id ? "pending" : item.status}
                            />
                            {item.pending_revocation_request_id && (
                              <Badge variant="outline" className="text-[11px]">
                                Revocation Request
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            Matter: {item.matter_title ?? "Pending administrator approval"} · Client:{" "}
                            {item.client_name ?? "Pending administrator approval"}
                          </p>
                          <p className="text-xs text-muted-foreground tabular-nums">
                            Secretary: {item.secretary_name ?? "Assigned secretary"} · Invited by{" "}
                            {item.invited_by_name ?? item.lawyer_name ?? "Firm lawyer"} ·{" "}
                            {formatDateTime(item.invited_at)}
                          </p>
                          {item.pending_revocation_reason && (
                            <p className="text-xs text-destructive">
                              Revocation reason: {item.pending_revocation_reason}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {item.matter_id && !isSecretary && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => openMatter(item.matter_id!)}
                            >
                              Open File
                            </Button>
                          )}
                          {isAdmin && item.status === "pending" && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                disabled={decideInviteMutation.isPending}
                                onClick={() =>
                                  decideInviteMutation.mutate({
                                    data: {
                                      accessId: item.access_id,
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
                                      accessId: item.access_id,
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

                          {isAdmin && item.pending_revocation_request_id && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="destructive"
                                disabled={decideRevokeMutation.isPending}
                                onClick={() =>
                                  decideRevokeMutation.mutate({
                                    data: {
                                      accessRequestId: item.pending_revocation_request_id!,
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
                                      accessRequestId: item.pending_revocation_request_id!,
                                      approve: false,
                                      requestId: crypto.randomUUID(),
                                    },
                                  })
                                }
                              >
                                Deny
                              </Button>
                            </>
                          )}

                          {isSecretary && <StatusBadge status="pending" />}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </TabsContent>

            {canRegister && (
              <TabsContent value="closures" className="space-y-3">
                <p className="text-xs text-muted-foreground">
                  Files with remaining financial or document checklist items require Administrator
                  approval before marking Closed.
                </p>
                {pendingClosures.length === 0 ? (
                  <div className="rounded-lg border border-dashed bg-card p-6 text-center text-sm text-muted-foreground">
                    No pending file closure requests.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pendingClosures.map((req) => (
                      <article key={req.id} className="rounded-lg border bg-card p-4 text-xs shadow-card">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-semibold tabular-nums">
                                {req.matter_number} — {req.matter_title}
                              </p>
                              <StatusBadge status={req.checklist_snapshot.financial_status} />
                            </div>
                            <p className="text-muted-foreground tabular-nums">
                              Requested by {req.requested_by_name ?? "Lawyer"} ·{" "}
                              {formatDateTime(req.requested_at)}
                            </p>
                            {req.notes && <p className="text-foreground/90">Notes: {req.notes}</p>}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => openMatter(req.matter_id)}
                            >
                              Open File
                            </Button>
                            {isAdmin && (
                              <>
                                <Input
                                  className="h-8 w-56 text-xs"
                                  value={closureDecisionNotes[req.id] ?? ""}
                                  onChange={(e) =>
                                    setClosureDecisionNotes((prev) => ({
                                      ...prev,
                                      [req.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Decision reason (required)"
                                />
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={
                                    decideClosureMutation.isPending ||
                                    !(closureDecisionNotes[req.id] ?? "").trim()
                                  }
                                  onClick={() =>
                                    decideClosureMutation.mutate({
                                      data: {
                                        requestId: req.id,
                                        decision: "approved",
                                        decisionNotes: (closureDecisionNotes[req.id] ?? "").trim(),
                                      },
                                    })
                                  }
                                >
                                  Approve Closure
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={
                                    decideClosureMutation.isPending ||
                                    !(closureDecisionNotes[req.id] ?? "").trim()
                                  }
                                  onClick={() =>
                                    decideClosureMutation.mutate({
                                      data: {
                                        requestId: req.id,
                                        decision: "rejected",
                                        decisionNotes: (closureDecisionNotes[req.id] ?? "").trim(),
                                      },
                                    })
                                  }
                                >
                                  Reject
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </TabsContent>
            )}

            {canRegister && (
              <TabsContent value="corrections">
                <CorrectionsQueuePanel
                  isAdmin={isAdmin}
                  currentUserId={me?.user.id ?? ""}
                  onInspectMatter={(id) => openMatter(id)}
                />
              </TabsContent>
            )}
          </Tabs>
        </section>
      ) : activeTab === "diary" ? (
        <CourtDiaryPanel
          matters={allMatters}
          lawyerFilter={lawyerFilter}
          canAccessFinance={canRegister}
          isAdmin={isAdmin}
          onInspectMatter={(id) => openMatter(id)}
          onOpenLedger={(id) => openMatter(id, "finance")}
        />
      ) : activeTab === "reminders" ? (
        <RemindersPanel
          isAdmin={isAdmin}
          isSecretary={isSecretary}
          lawyerFilter={lawyerFilter}
          onInspectMatter={(id) => openMatter(id)}
        />
      ) : activeTab === "reports" ? (
        <ReportsHubPanel
          role={isAdmin ? "admin" : isLawyer ? "advocate" : "secretary"}
          matters={allMatters}
          clients={clients.data ?? []}
          lawyers={activeLawyers}
          defaultLawyerId={lawyerFilter}
        />
      ) : activeTab === "clients" ? (
        <section className="no-print space-y-5">
          <PageHeader
            title={isAdmin ? "Firm Client Registry" : "My Authorized Clients"}
            description="Clients associated with authorized legal matters. Click a row to view contact info and linked files."
            actions={
              canRegister ? (
                <Button type="button" size="sm" onClick={() => setClientOpen(true)}>
                  <Plus className="h-4 w-4" /> Register Client
                </Button>
              ) : undefined
            }
          />

          {clients.isLoading ? (
            <LoadingState label="Loading authorized clients…" />
          ) : (
            <DataTable
              rows={clients.data ?? []}
              columns={clientColumns}
              getId={(c) => c.id}
              searchValue={search}
              onSearchChange={setSearch}
              searchText={(c) => `${c.client_number} ${c.full_name} ${c.phone ?? ""} ${c.email ?? ""}`}
              placeholder="Search client name, number, or phone…"
              emptyTitle="No authorized clients found"
              emptyDescription="Register a client to associate new legal files."
              onRowClick={(client) => setSelectedClientDetail(client)}
            />
          )}
        </section>
      ) : activeTab === "finance" ? (
        <section className="space-y-5">
          {activeFinanceMatter ? (
            <>
              <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="-ml-2 h-8 px-2 text-muted-foreground hover:text-foreground"
                    onClick={() => setFinanceMatterId(null)}
                  >
                    <ArrowLeft className="h-4 w-4" /> Finance Directory
                  </Button>
                  <span className="text-muted-foreground/50">|</span>
                  <span className="font-semibold tabular-nums">
                    {activeFinanceMatter.matter_number}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {activeFinanceMatter.title} · {activeFinanceMatter.client_name}
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openMatter(activeFinanceMatter.id)}
                >
                  Open Legal File
                </Button>
              </div>
              <MatterFinancePanel
                matterId={activeFinanceMatter.id}
                categoryCode={activeFinanceMatter.category_code}
                documents={financeDocumentsQuery.data ?? []}
                isAdmin={isAdmin}
                currentUserId={me?.user.id ?? ""}
              />
            </>
          ) : (
            <div className="no-print space-y-5">
              <PageHeader
                title="Finance & Per-File Statements"
                description="Select any authorized file to open its independent legal fees, client funds, and disbursements statement."
              />

              {matters.isLoading ? (
                <LoadingState label="Loading financial files…" />
              ) : (
                <DataTable
                  rows={allMatters}
                  getId={(m) => m.id}
                  searchValue={search}
                  onSearchChange={setSearch}
                  searchText={(m) =>
                    `${m.matter_number} ${m.external_case_number ?? ""} ${m.title} ${m.client_name}`
                  }
                  placeholder="Filter file, client, or court number…"
                  emptyTitle="No authorized files available"
                  emptyDescription="Files with financial ledger scope will appear here."
                  onRowClick={(matter) => setFinanceMatterId(matter.id)}
                  columns={[
                    {
                      key: "matter_number",
                      header: "File No.",
                      cell: (m) => (
                        <span className="font-medium tabular-nums text-foreground">
                          {m.matter_number}
                        </span>
                      ),
                    },
                    {
                      key: "title",
                      header: "Matter & Client",
                      cell: (m) => (
                        <div>
                          <p className="font-medium text-foreground">{m.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {m.client_name} · {m.category_label ?? m.matter_type}
                          </p>
                        </div>
                      ),
                    },
                    {
                      key: "lawyer",
                      header: "Responsible Lawyer",
                      hideOnMobile: true,
                      cell: (m) => (
                        <span className="text-xs">
                          {m.responsible_advocate === me?.user.id
                            ? "You"
                            : (m.responsible_lawyer_name ?? "Assigned lawyer")}
                        </span>
                      ),
                    },
                    {
                      key: "status",
                      header: "Legal & Financial Status",
                      cell: (m) => (
                        <div className="flex flex-wrap gap-1">
                          <StatusBadge status={m.legal_status ?? m.status} />
                          {m.financial_status && <StatusBadge status={m.financial_status} />}
                        </div>
                      ),
                    },
                    {
                      key: "actions",
                      header: "Ledger",
                      className: "text-right",
                      cell: (m) => (
                        <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setFinanceMatterId(m.id)}
                          >
                            Open Statement
                          </Button>
                        </div>
                      ),
                    },
                  ]}
                />
              )}
            </div>
          )}
        </section>
      ) : activeTab === "files" ? (
        <div className="no-print space-y-5">
          <PageHeader
            title={categoryHeading(activeCategory, isSecretary)}
            description={
              isSecretary
                ? "Files explicitly assigned to you with stage and court schedule access."
                : "Practice matter register organized by category, legal lifecycle, and billing status."
            }
            actions={
              canRegister ? (
                <Button type="button" size="sm" onClick={() => startNewFile(activeCategory)}>
                  <Plus className="h-4 w-4" /> Open Legal File
                </Button>
              ) : undefined
            }
          />

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", "All Files"],
                  ["litigation", "Litigation"],
                  ["conveyancing", "Conveyancing"],
                  ["other", "Other Practice Areas"],
                ] as const
              ).map(([catKey, label]) => {
                const isSelected =
                  catKey === "litigation" ? isLitigationFilter : activeCategory === catKey;
                return (
                  <Button
                    key={catKey}
                    type="button"
                    size="sm"
                    variant={isSelected ? "default" : "outline"}
                    onClick={() => selectTab("files", catKey)}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>

            {isLitigationFilter && (
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ["litigation", "All Litigation"],
                    ["civil_litigation", "Civil Litigation"],
                    ["criminal_litigation", "Criminal Litigation"],
                  ] as const
                ).map(([catKey, label]) => (
                  <Button
                    key={catKey}
                    type="button"
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    variant={activeCategory === catKey ? "secondary" : "ghost"}
                    onClick={() => selectTab("files", catKey)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            )}
          </div>

          {matters.isLoading ? (
            <LoadingState label="Loading authorized files…" />
          ) : (
            <DataTable
              rows={filteredMatters}
              columns={matterColumns}
              getId={(m) => m.id}
              searchValue={search}
              onSearchChange={setSearch}
              searchText={(m) =>
                `${m.matter_number} ${m.external_case_number ?? ""} ${m.title} ${m.client_name} ${m.opposing_party ?? ""}`
              }
              placeholder="Search file, client, or court number…"
              emptyTitle={isSecretary ? "No assigned files found" : "No authorized files found"}
              emptyDescription="Adjust category or status filters, or open a new legal file."
              onRowClick={(matter) => openMatter(matter.id)}
              toolbarActions={
                <>
                  <select
                    aria-label="Filter by legal status"
                    className={`${selectClass} w-40 bg-card`}
                    value={legalStatusFilter}
                    onChange={(e) => setLegalStatusFilter(e.target.value)}
                  >
                    <option value="all">All legal statuses</option>
                    <option value="active">Active</option>
                    <option value="awaiting_court_action">Awaiting court action</option>
                    <option value="concluded">Concluded</option>
                    <option value="closed">Closed</option>
                    <option value="archived">Archived</option>
                  </select>
                  {!isSecretary && (
                    <select
                      aria-label="Filter by financial status"
                      className={`${selectClass} w-40 bg-card`}
                      value={financeStatusFilter}
                      onChange={(e) => setFinanceStatusFilter(e.target.value)}
                    >
                      <option value="all">All financial statuses</option>
                      <option value="unpaid">Unpaid</option>
                      <option value="partially_paid">Partially paid</option>
                      <option value="paid">Paid</option>
                    </select>
                  )}
                </>
              }
            />
          )}
        </div>
      ) : (
        <div className="no-print space-y-6">
          <PageHeader
            title={
              isAdmin
                ? "Administrator Morning Briefing"
                : isLawyer
                  ? "My Practice Briefing"
                  : "Operational Briefing"
            }
            description={
              isAdmin
                ? "Firm-wide operational health, action queues, and lawyer workloads."
                : isLawyer
                  ? "Your active files, upcoming court attendances, and fee balances."
                  : "Your assigned files, court schedule, and pending file invitations."
            }
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {isAdmin && (
                  <select
                    aria-label="Inspect lawyer workspace"
                    className={`${selectClass} w-56 bg-card`}
                    value={lawyerFilter}
                    onChange={(event) => {
                      setLawyerFilter(event.target.value);
                      closeMatter();
                    }}
                  >
                    <option value="">All firm files (Firm View)</option>
                    {activeLawyers.map((lawyer) => (
                      <option key={lawyer.user_id} value={lawyer.user_id}>
                        Inspect: {lawyer.full_name}
                      </option>
                    ))}
                  </select>
                )}
                {canRegister && (
                  <Button type="button" size="sm" onClick={() => startNewFile(activeCategory)}>
                    <Plus className="h-4 w-4" /> Open Legal File
                  </Button>
                )}
              </div>
            }
          />

          <DashboardOverview
            selectedLawyerId={lawyerFilter}
            onInspectLawyer={(nextId) => {
              setLawyerFilter(nextId);
              closeMatter();
            }}
            onOpenApprovals={() => selectTab("approvals")}
            onOpenFiles={(cat) => selectTab("files", cat)}
            onOpenDiary={() => selectTab("diary")}
            onOpenReminders={() => selectTab("reminders")}
            onOpenFinance={canRegister ? () => selectTab("finance") : undefined}
          />

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">
                {isSecretary ? "Recent Assigned Files" : "Recent Authorized Files"}
              </h2>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => selectTab("files", "all")}
              >
                View All Files
              </Button>
            </div>
            {matters.isLoading ? (
              <LoadingState label="Loading files…" />
            ) : (
              <DataTable
                rows={allMatters.slice(0, 5)}
                columns={matterColumns}
                getId={(m) => m.id}
                searchText={(m) => `${m.matter_number} ${m.title} ${m.client_name}`}
                hideSearch
                hideFooter
                emptyTitle={
                  isSecretary ? "No files have been assigned to you yet" : "No authorized files found"
                }
                onRowClick={(matter) => openMatter(matter.id)}
              />
            )}
          </section>
        </div>
      )}

      {canRegister && (
        <FormDrawer
          open={clientOpen}
          onOpenChange={setClientOpen}
          title="Register Client"
          description="Record a new individual or corporate client for matter registration."
          submitLabel="Save Client"
          busy={clientMutation.isPending}
          onSubmit={submitClient}
        >
          <div className="space-y-1.5">
            <Label htmlFor="client-name-input">Full name or company name</Label>
            <Input
              id="client-name-input"
              required
              minLength={2}
              maxLength={200}
              value={clientName}
              onChange={(event) => setClientName(event.target.value)}
              placeholder="e.g. Wanjiku Mwangi or Acme Holdings Ltd"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="client-type-select">Client type</Label>
              <select
                id="client-type-select"
                className={selectClass}
                value={clientType}
                onChange={(event) => setClientType(event.target.value as typeof clientType)}
              >
                <option value="individual">Individual</option>
                <option value="company">Company</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="client-id-input">ID / Registration No. (optional)</Label>
              <Input
                id="client-id-input"
                value={clientIdNumber}
                onChange={(event) => setClientIdNumber(event.target.value)}
                placeholder="National ID or Co. Reg"
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="client-kra-input">KRA PIN (optional)</Label>
              <Input
                id="client-kra-input"
                value={clientKraPin}
                onChange={(event) => setClientKraPin(event.target.value)}
                placeholder="A000000000Z"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="client-phone-input">Phone (optional)</Label>
              <Input
                id="client-phone-input"
                type="tel"
                value={clientPhone}
                onChange={(event) => setClientPhone(event.target.value)}
                placeholder="+254 7XX XXX XXX"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="client-email-input">Email (optional)</Label>
            <Input
              id="client-email-input"
              type="email"
              value={clientEmail}
              onChange={(event) => setClientEmail(event.target.value)}
              placeholder="client@example.com"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="client-postal-input">Postal address (optional)</Label>
              <Input
                id="client-postal-input"
                value={clientPostalAddress}
                onChange={(event) => setClientPostalAddress(event.target.value)}
                placeholder="P.O. Box …"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="client-physical-input">Physical address (optional)</Label>
              <Input
                id="client-physical-input"
                value={clientPhysicalAddress}
                onChange={(event) => setClientPhysicalAddress(event.target.value)}
                placeholder="Street, building, town"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="client-notes-input">Notes (optional)</Label>
            <Textarea
              id="client-notes-input"
              rows={3}
              value={clientNotes}
              onChange={(event) => setClientNotes(event.target.value)}
              placeholder="Intake remarks or special instructions…"
            />
          </div>
        </FormDrawer>
      )}

      {canRegister && (
        <FormDrawer
          open={matterOpen}
          onOpenChange={setMatterOpen}
          title="Open Legal File"
          description="Register a new legal matter with an assigned category and responsible lawyer."
          submitLabel="Open File"
          busy={matterMutation.isPending}
          onSubmit={() => {
            if (!canOpenMatter || !selectedClient) {
              toast.error("Select a client and responsible lawyer first.");
              return;
            }
            submitMatter();
          }}
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="matter-client-select">Client</Label>
              <button
                type="button"
                className="text-xs font-medium text-primary hover:underline"
                onClick={() => setClientOpen(true)}
              >
                + New Client
              </button>
            </div>
            <select
              id="matter-client-select"
              required
              className={selectClass}
              value={selectedClient}
              onChange={(event) => setSelectedClient(event.target.value)}
            >
              <option value="">Select client</option>
              {(clients.data ?? []).map((client) => (
                <option key={client.id} value={client.id}>
                  {client.client_number} · {client.full_name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="matter-category-select">Practice category</Label>
            <select
              id="matter-category-select"
              className={selectClass}
              value={categoryCode}
              onChange={(event) => setCategoryCode(event.target.value)}
            >
              {(enabledCategories.length > 0
                ? enabledCategories
                : [{ code: "civil_litigation", label: "Civil Litigation", file_prefix: "CIV" }]
              ).map((cat) => (
                <option key={cat.code} value={cat.code}>
                  {cat.label} ({cat.file_prefix})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="matter-title-input">Matter title</Label>
            <Input
              id="matter-title-input"
              required
              minLength={2}
              maxLength={240}
              value={matterTitle}
              onChange={(event) => setMatterTitle(event.target.value)}
              placeholder="e.g. Estate of … or Republic v. …"
            />
          </div>
          {selectedCategory?.is_court_going && (
            <div className="space-y-1.5">
              <Label htmlFor="matter-court-no-input">External court case number (optional)</Label>
              <Input
                id="matter-court-no-input"
                maxLength={120}
                value={externalCaseNumber}
                onChange={(event) => setExternalCaseNumber(event.target.value)}
                placeholder="e.g. ELCC No. E123 of 2026"
              />
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="matter-opposing-input">Opposing party (optional)</Label>
              <Input
                id="matter-opposing-input"
                maxLength={200}
                value={opposingParty}
                onChange={(event) => setOpposingParty(event.target.value)}
                placeholder="Counterparty name"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="matter-registry-input">Court / Registry (optional)</Label>
              <Input
                id="matter-registry-input"
                maxLength={200}
                value={courtOrRegistry}
                onChange={(event) => setCourtOrRegistry(event.target.value)}
                placeholder="Milimani / Lands Registry"
              />
            </div>
          </div>
          {isAdmin && (
            <div className="space-y-1.5">
              <Label htmlFor="matter-lawyer-select">Responsible lawyer</Label>
              <select
                id="matter-lawyer-select"
                required
                className={selectClass}
                value={responsibleAdvocate}
                onChange={(event) => setResponsibleAdvocate(event.target.value)}
              >
                <option value="">Select responsible lawyer</option>
                {activeLawyers.map((lawyer) => (
                  <option key={lawyer.user_id} value={lawyer.user_id}>
                    {lawyer.full_name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="matter-description-input">Brief description (optional)</Label>
            <Textarea
              id="matter-description-input"
              maxLength={1000}
              rows={3}
              value={briefDescription}
              onChange={(event) => setBriefDescription(event.target.value)}
              placeholder="Summary of client instructions and scope…"
            />
          </div>
        </FormDrawer>
      )}

      <Sheet
        open={Boolean(selectedClientDetail)}
        onOpenChange={(open) => !open && setSelectedClientDetail(null)}
      >
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          {selectedClientDetail && (
            <>
              <SheetHeader className="border-b px-6 py-4">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <User className="h-4 w-4" />
                  </span>
                  <div>
                    <SheetTitle>{selectedClientDetail.full_name}</SheetTitle>
                    <SheetDescription className="tabular-nums">
                      {selectedClientDetail.client_number} ·{" "}
                      <span className="capitalize">{selectedClientDetail.client_type}</span>
                    </SheetDescription>
                  </div>
                </div>
              </SheetHeader>
              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm">
                <dl className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-muted-foreground">Client Number</dt>
                    <dd className="mt-0.5 font-medium tabular-nums">
                      {selectedClientDetail.client_number}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Client Type</dt>
                    <dd className="mt-0.5 font-medium capitalize">
                      {selectedClientDetail.client_type}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Phone</dt>
                    <dd className="mt-0.5 font-medium tabular-nums">
                      {selectedClientDetail.phone ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Email</dt>
                    <dd className="mt-0.5 font-medium break-all">
                      {selectedClientDetail.email ?? "—"}
                    </dd>
                  </div>
                </dl>

                <div className="rounded-md border bg-muted/20 p-3 text-xs text-muted-foreground">
                  National ID, KRA PIN, and address records captured at intake are stored encrypted
                  for confidentiality and omitted from directory listings.
                </div>

                <div className="space-y-2 border-t pt-4">
                  <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Authorized Legal Files
                  </p>
                  {allMatters
                    .filter((m) => m.client_id === selectedClientDetail.id)
                    .map((matter) => (
                      <button
                        key={matter.id}
                        type="button"
                        onClick={() => {
                          setSelectedClientDetail(null);
                          openMatter(matter.id);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-md border p-2.5 text-left text-xs transition-colors hover:bg-muted/40"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">
                            {matter.matter_number} — {matter.title}
                          </p>
                          <p className="text-muted-foreground">
                            {matter.category_label ?? matter.matter_type}
                          </p>
                        </div>
                        <StatusBadge status={matter.legal_status ?? matter.status} />
                      </button>
                    ))}
                  {allMatters.filter((m) => m.client_id === selectedClientDetail.id).length ===
                    0 && (
                    <p className="text-xs text-muted-foreground">
                      No legal files linked yet under your scope.
                    </p>
                  )}
                </div>
              </div>
              <SheetFooter className="border-t bg-muted/20 px-6 py-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSelectedClientDetail(null)}
                >
                  Close
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    preserveSearchOnNextTabRef.current = true;
                    setSearch(selectedClientDetail.full_name);
                    setSelectedClientDetail(null);
                    selectTab("files", "all");
                  }}
                >
                  View All Client Files
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
