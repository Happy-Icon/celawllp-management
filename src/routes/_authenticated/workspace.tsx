import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { useCurrentUser } from "@/hooks/use-current-user";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/app/states";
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

  const [selectedMatterId, setSelectedMatterId] = useState<string | null>(null);
  const [detailIntent, setDetailIntent] = useState<"overview" | "finance">("overview");
  const [matterReturn, setMatterReturn] = useState<{
    tab: WorkspaceTab;
    category: WorkspaceCategoryFilter;
  } | null>(null);
  const [financeMatterId, setFinanceMatterId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [lawyerFilter, setLawyerFilter] = useState("");
  const [clientOpen, setClientOpen] = useState(false);
  const [matterOpen, setMatterOpen] = useState(false);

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

  // Open a matter deep-linked via NotificationBell (?matterId=...)
  useEffect(() => {
    if (!routeMatterId) return;
    setDetailIntent("overview");
    setMatterReturn({ tab: activeTab, category: activeCategory });
    setSelectedMatterId(routeMatterId);
  }, [routeMatterId, activeTab, activeCategory]);

  // Clear cross-tab search filter when switching tabs so filters never leak silently
  useEffect(() => {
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
    closeMatter();
    setCategoryCode(defaultCategoryCodeForFilter(filter));
    setMatterOpen(true);
    selectTab("files", filter);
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
    onError: () => toast.error("Client registration is unavailable."),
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
    onError: () => toast.error("File registration is unavailable."),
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
  const allMatters = useMemo(() => matters.data ?? [], [matters.data]);
  const filteredMatters = useMemo(
    () =>
      allMatters.filter((matter) =>
        matchesCategoryFilter(matter.category_code, matter.matter_type, activeCategory),
      ),
    [allMatters, activeCategory],
  );
  const selectedMatter = useMemo(
    () => allMatters.find((m) => m.id === selectedMatterId) ?? null,
    [allMatters, selectedMatterId],
  );
  const activeFinanceMatter = useMemo(
    () => allMatters.find((m) => m.id === financeMatterId) ?? allMatters[0] ?? null,
    [allMatters, financeMatterId],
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

  function submitClient(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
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

  function submitMatter(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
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

  const portalTitle = isAdmin
    ? "Administrator Portal"
    : isLawyer
      ? "Personal Lawyer Portal"
      : "Secretary Operational Portal";

  const portalDescription = isAdmin
    ? "Firm-wide operational visibility across files, lawyer workspaces, court diary, and ledgers."
    : isLawyer
      ? "Isolated workspace for your assigned legal files, court diary, documents, and per-file ledgers."
      : "Restricted operational portal for files explicitly assigned to you and court diary scheduling.";

  const isLitigationFilter =
    activeCategory === "litigation" ||
    activeCategory === "civil_litigation" ||
    activeCategory === "criminal_litigation";

  return (
    <div className="space-y-6">
      <header className="no-print flex flex-wrap items-end justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-semibold">{portalTitle}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{portalDescription}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <select
              aria-label="Inspect lawyer workspace"
              className="h-10 rounded-md border bg-background px-3 text-sm"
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
      </header>

      {!selectedMatter &&
        isAdmin &&
        activeTab !== "approvals" &&
        activeTab !== "dashboard" &&
        pendingAccessItems.length > 0 && (
          <section className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 text-sm">
            <div>
              <p className="font-semibold">
                {pendingAccessItems.length} Secretary Access Action
                {pendingAccessItems.length === 1 ? "" : "s"} Awaiting Approval
              </p>
              <p className="text-xs text-muted-foreground">
                Review pending file invitations or access revocation requests from firm lawyers.
              </p>
            </div>
            <Button type="button" size="sm" onClick={() => selectTab("approvals")}>
              Review Approvals
            </Button>
          </section>
        )}

      {!selectedMatter &&
        isSecretary &&
        activeTab !== "approvals" &&
        activeTab !== "dashboard" &&
        pendingAccessItems.length > 0 && (
          <section className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 text-sm">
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
        <div role="alert" className="no-print rounded-md border border-destructive/50 p-4 text-sm">
          Workspace data could not be verified. No legacy data path was used.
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
        <section className="no-print space-y-4">
          <div>
            <h2 className="text-lg font-semibold">
              {isAdmin
                ? "Pending Secretary Access Approvals & Revocations"
                : isLawyer
                  ? "Secretary File Invitations & Revocations"
                  : "Pending File Invitations"}
            </h2>
            <p className="text-xs text-muted-foreground">
              {isAdmin
                ? "Approve or reject pending secretary invitations and access revocation requests across the firm."
                : isLawyer
                  ? "Status of secretary invitations and revocation requests for your responsible files."
                  : "Invitations sent by firm lawyers remain pending until approved by a firm administrator."}
            </p>
          </div>

          {pendingAccessQuery.isLoading ? (
            <LoadingState label="Loading pending invitations…" compact />
          ) : pendingAccessItems.length === 0 ? (
            <div className="rounded-lg border bg-card p-6 text-center text-sm text-muted-foreground">
              No pending secretary invitations or revocation requests.
            </div>
          ) : (
            <div className="space-y-3">
              {pendingAccessItems.map((item) => (
                <article key={item.access_id} className="rounded-lg border bg-card p-4 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">
                          {item.matter_number ?? "Pending File"}
                        </span>
                        <Badge variant="outline" className="uppercase">
                          {item.pending_revocation_request_id ? "Revocation Pending" : item.status}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Matter: {item.matter_title ?? "Pending administrator approval"} · Client:{" "}
                        {item.client_name ?? "Pending administrator approval"}
                      </p>
                      <p className="text-xs text-muted-foreground">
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

                      {isSecretary && <Badge variant="secondary">Awaiting Admin Approval</Badge>}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}

          {canRegister && (
            <div className="space-y-3 pt-4">
              <div>
                <h3 className="text-base font-semibold">Pending File Closure Requests</h3>
                <p className="text-xs text-muted-foreground">
                  Files with remaining financial or document checklist items require Administrator
                  approval before marking Closed.
                </p>
              </div>
              {(closureRequestsQuery.data ?? []).filter((r) => r.status === "pending").length ===
              0 ? (
                <div className="rounded-lg border bg-card p-4 text-xs text-muted-foreground">
                  No pending file closure requests.
                </div>
              ) : (
                <div className="space-y-2">
                  {(closureRequestsQuery.data ?? [])
                    .filter((r) => r.status === "pending")
                    .map((req) => (
                      <article key={req.id} className="rounded-lg border bg-card p-4 text-xs">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1">
                            <p className="text-sm font-semibold">
                              {req.matter_number} — {req.matter_title}
                            </p>
                            <p className="text-muted-foreground">
                              Requested by {req.requested_by_name ?? "Lawyer"} ·{" "}
                              {formatDateTime(req.requested_at)} · Financial status:{" "}
                              {req.checklist_snapshot.financial_status}
                            </p>
                            {req.notes && <p>Notes: {req.notes}</p>}
                          </div>
                          {isAdmin && (
                            <div className="flex flex-wrap items-center gap-2">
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
                            </div>
                          )}
                        </div>
                      </article>
                    ))}
                </div>
              )}
            </div>
          )}
          <div className="border-t pt-6">
            <CorrectionsQueuePanel
              isAdmin={isAdmin}
              currentUserId={me?.user.id ?? ""}
              onInspectMatter={(id) => openMatter(id)}
            />
          </div>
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">
                {isAdmin ? "Firm Client Registry" : "My Authorized Clients"}
              </h2>
              <p className="text-xs text-muted-foreground">
                Clients associated with authorized legal matters.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="w-64"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search client name, number, or phone"
              />
              {canRegister && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setClientOpen((open) => !open)}
                >
                  {clientOpen ? "Close Client Form" : "Register Client"}
                </Button>
              )}
            </div>
          </div>

          {clientOpen && canRegister && (
            <form
              onSubmit={submitClient}
              className="grid gap-3 rounded-lg border bg-card p-5 md:grid-cols-2"
            >
              <h3 className="text-base font-medium md:col-span-2">Register Client</h3>
              <Input
                required
                minLength={2}
                maxLength={200}
                value={clientName}
                onChange={(event) => setClientName(event.target.value)}
                placeholder="Full name or company name"
              />
              <select
                aria-label="Client type"
                className="h-10 rounded-md border bg-background px-3 text-sm"
                value={clientType}
                onChange={(event) => setClientType(event.target.value as typeof clientType)}
              >
                <option value="individual">Individual</option>
                <option value="company">Company</option>
              </select>
              <Input
                value={clientIdNumber}
                onChange={(event) => setClientIdNumber(event.target.value)}
                placeholder="Identity / Registration number (optional)"
              />
              <Input
                value={clientKraPin}
                onChange={(event) => setClientKraPin(event.target.value)}
                placeholder="KRA PIN (optional)"
              />
              <Input
                type="tel"
                value={clientPhone}
                onChange={(event) => setClientPhone(event.target.value)}
                placeholder="Phone (optional)"
              />
              <Input
                type="email"
                value={clientEmail}
                onChange={(event) => setClientEmail(event.target.value)}
                placeholder="Email (optional)"
              />
              <Input
                value={clientPostalAddress}
                onChange={(event) => setClientPostalAddress(event.target.value)}
                placeholder="Postal address (optional)"
              />
              <Input
                value={clientPhysicalAddress}
                onChange={(event) => setClientPhysicalAddress(event.target.value)}
                placeholder="Physical address (optional)"
              />
              <Input
                className="md:col-span-2"
                value={clientNotes}
                onChange={(event) => setClientNotes(event.target.value)}
                placeholder="Client notes (optional)"
              />
              <div className="md:col-span-2">
                <Button loading={clientMutation.isPending}>
                  {clientMutation.isPending ? "Saving…" : "Save Client"}
                </Button>
              </div>
            </form>
          )}

          {clients.isLoading ? (
            <LoadingState label="Loading authorized clients…" />
          ) : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted/50 text-muted-foreground">
                  <tr>
                    <th className="p-3">Client No.</th>
                    <th className="p-3">Full Name / Company</th>
                    <th className="p-3">Type</th>
                    <th className="p-3">Phone</th>
                    <th className="p-3">Email</th>
                    <th className="p-3">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {(clients.data ?? []).map((client) => (
                    <tr key={client.id} className="border-t transition-colors hover:bg-muted/40">
                      <td className="p-3 font-medium">{client.client_number}</td>
                      <td className="p-3">{client.full_name}</td>
                      <td className="p-3 capitalize">{client.client_type}</td>
                      <td className="p-3">{client.phone ?? "—"}</td>
                      <td className="p-3">{client.email ?? "—"}</td>
                      <td className="p-3">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSearch(client.full_name);
                            selectTab("files", "all");
                          }}
                        >
                          View Files
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {!clients.isLoading && (clients.data?.length ?? 0) === 0 && (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-muted-foreground">
                        No authorized clients found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : activeTab === "finance" ? (
        <section className="space-y-6">
          <div className="no-print space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">Finance &amp; Per-File Statements</h2>
                <p className="text-xs text-muted-foreground">
                  Independent per-file ledgers separating legal fees, client funds, and third-party
                  disbursements.
                </p>
              </div>
              <Input
                className="w-64"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Filter file, client, or court no."
              />
            </div>

            {matters.isLoading ? (
              <LoadingState label="Loading financial files…" />
            ) : (
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted/50 text-muted-foreground">
                    <tr>
                      <th className="p-3">Internal File</th>
                      <th className="p-3">Matter &amp; Client</th>
                      <th className="p-3">Category</th>
                      <th className="p-3">Responsible Lawyer</th>
                      <th className="p-3">Legal &amp; Financial Status</th>
                      <th className="p-3">Ledger</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allMatters.map((matter) => {
                      const isSelected = activeFinanceMatter?.id === matter.id;
                      return (
                        <tr
                          key={matter.id}
                          className="border-t transition-colors hover:bg-muted/40"
                        >
                          <td className="p-3 font-medium">{matter.matter_number}</td>
                          <td className="p-3">
                            <div className="font-medium">{matter.title}</div>
                            <div className="text-xs text-muted-foreground">
                              {matter.client_name}
                            </div>
                          </td>
                          <td className="p-3 text-xs">
                            {matter.category_label ?? matter.matter_type}
                          </td>
                          <td className="p-3 text-xs">
                            {matter.responsible_advocate === me?.user.id
                              ? "You"
                              : (matter.responsible_lawyer_name ?? "Assigned lawyer")}
                          </td>
                          <td className="p-3">
                            <div className="flex flex-wrap gap-1">
                              <Badge variant="outline" className="text-[10px] uppercase">
                                {(matter.legal_status ?? matter.status).replace(/_/g, " ")}
                              </Badge>
                              {matter.financial_status && (
                                <Badge variant="secondary" className="text-[10px]">
                                  {matter.financial_status}
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="p-3">
                            <Button
                              type="button"
                              size="sm"
                              variant={isSelected ? "default" : "outline"}
                              onClick={() => setFinanceMatterId(matter.id)}
                            >
                              {isSelected ? "Active Ledger" : "Open Statement"}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                    {!matters.isLoading && allMatters.length === 0 && (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-muted-foreground">
                          No authorized files available for financial statements.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {activeFinanceMatter && (
            <MatterFinancePanel
              matterId={activeFinanceMatter.id}
              categoryCode={activeFinanceMatter.category_code}
              documents={financeDocumentsQuery.data ?? []}
              isAdmin={isAdmin}
              currentUserId={me?.user.id ?? ""}
            />
          )}
        </section>
      ) : activeTab === "files" ? (
        <div className="no-print space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">
                {categoryHeading(activeCategory, isSecretary)}
              </h2>
              {isLitigationFilter && (
                <div className="mt-2 flex flex-wrap gap-1.5">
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
                      variant={activeCategory === catKey ? "default" : "outline"}
                      onClick={() => selectTab("files", catKey)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="w-64"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search file, client, or court number"
              />
              {canRegister && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setClientOpen(true);
                    selectTab("clients");
                  }}
                >
                  Register Client
                </Button>
              )}
            </div>
          </div>

          {matterOpen && canRegister && (
            <form
              onSubmit={submitMatter}
              className="grid gap-3 rounded-lg border bg-card p-5 md:grid-cols-2"
            >
              <div className="flex items-center justify-between md:col-span-2">
                <h3 className="text-base font-medium">Open Legal File</h3>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setMatterOpen(false)}
                >
                  Close Form
                </Button>
              </div>
              <select
                required
                aria-label="Client"
                className="h-10 rounded-md border bg-background px-3 text-sm"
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
              <select
                aria-label="Practice category"
                className="h-10 rounded-md border bg-background px-3 text-sm"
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
              <Input
                required
                minLength={2}
                maxLength={240}
                value={matterTitle}
                onChange={(event) => setMatterTitle(event.target.value)}
                placeholder="Matter title"
              />
              {selectedCategory?.is_court_going && (
                <Input
                  maxLength={120}
                  value={externalCaseNumber}
                  onChange={(event) => setExternalCaseNumber(event.target.value)}
                  placeholder="External court case number (optional)"
                />
              )}
              <Input
                maxLength={200}
                value={opposingParty}
                onChange={(event) => setOpposingParty(event.target.value)}
                placeholder="Opposing party / counterparty (optional)"
              />
              <Input
                maxLength={200}
                value={courtOrRegistry}
                onChange={(event) => setCourtOrRegistry(event.target.value)}
                placeholder="Court or relevant registry (optional)"
              />
              <Input
                maxLength={1000}
                className="md:col-span-2"
                value={briefDescription}
                onChange={(event) => setBriefDescription(event.target.value)}
                placeholder="Brief description of the matter (optional)"
              />
              {isAdmin && (
                <select
                  required
                  aria-label="Responsible lawyer"
                  className="h-10 rounded-md border bg-background px-3 text-sm"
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
              )}
              <div className="md:col-span-2">
                <Button
                  loading={matterMutation.isPending}
                  disabled={!canOpenMatter || !selectedClient}
                >
                  {matterMutation.isPending ? "Opening…" : "Open File"}
                </Button>
              </div>
            </form>
          )}

          {matters.isLoading ? (
            <LoadingState label="Loading authorized files…" />
          ) : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted/50 text-muted-foreground">
                  <tr>
                    <th className="p-3">Internal File</th>
                    <th className="p-3">Court Number</th>
                    <th className="p-3">Client</th>
                    <th className="p-3">Matter &amp; Category</th>
                    <th className="p-3">Responsible Lawyer</th>
                    <th className="p-3">Stage &amp; Status</th>
                    <th className="p-3">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMatters.map((matter) => (
                    <tr key={matter.id} className="border-t transition-colors hover:bg-muted/40">
                      <td className="p-3 font-medium">{matter.matter_number}</td>
                      <td className="p-3">{matter.external_case_number ?? "—"}</td>
                      <td className="p-3">{matter.client_name}</td>
                      <td className="p-3">
                        <div className="font-medium">{matter.title}</div>
                        <div className="text-xs text-muted-foreground">
                          {matter.category_label ?? matter.matter_type}
                          {matter.opposing_party ? ` · vs. ${matter.opposing_party}` : ""}
                        </div>
                      </td>
                      <td className="p-3">
                        {matter.responsible_advocate === me?.user.id
                          ? "You"
                          : (matter.responsible_lawyer_name ?? "Assigned lawyer")}
                      </td>
                      <td className="p-3">
                        <div>{matter.current_stage ?? "Initial"}</div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <Badge variant="outline" className="text-[10px] uppercase">
                            {(matter.legal_status ?? matter.status).replace(/_/g, " ")}
                          </Badge>
                          {!isSecretary && matter.financial_status && (
                            <Badge variant="secondary" className="text-[10px]">
                              {matter.financial_status}
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        <Button
                          type="button"
                          size="sm"
                          variant={selectedMatterId === matter.id ? "default" : "outline"}
                          onClick={() =>
                            selectedMatterId === matter.id ? closeMatter() : openMatter(matter.id)
                          }
                        >
                          {selectedMatterId === matter.id ? "Hide File" : "Inspect File"}
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {!matters.isLoading && filteredMatters.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-muted-foreground">
                        {isSecretary
                          ? "No files have been assigned to you yet."
                          : "No authorized files found in this category."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="no-print space-y-6">
          <DashboardOverview
            selectedLawyerId={lawyerFilter}
            onInspectLawyer={(id) => {
              setLawyerFilter(id);
              setSelectedMatterId(null);
            }}
            onOpenApprovals={() => selectTab("approvals")}
            onOpenFiles={(cat) => selectTab("files", cat)}
            onOpenDiary={() => selectTab("diary")}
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
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted/50 text-muted-foreground">
                    <tr>
                      <th className="p-3">Internal File</th>
                      <th className="p-3">Client</th>
                      <th className="p-3">Matter &amp; Category</th>
                      <th className="p-3">Status</th>
                      <th className="p-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allMatters.slice(0, 5).map((matter) => (
                      <tr key={matter.id} className="border-t transition-colors hover:bg-muted/40">
                        <td className="p-3 font-medium">{matter.matter_number}</td>
                        <td className="p-3">{matter.client_name}</td>
                        <td className="p-3">
                          <div className="font-medium">{matter.title}</div>
                          <div className="text-xs text-muted-foreground">
                            {matter.category_label ?? matter.matter_type}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1">
                            <Badge variant="outline" className="text-[10px] uppercase">
                              {(matter.legal_status ?? matter.status).replace(/_/g, " ")}
                            </Badge>
                            {!isSecretary && matter.financial_status && (
                              <Badge variant="secondary" className="text-[10px]">
                                {matter.financial_status}
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="p-3">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openMatter(matter.id)}
                          >
                            Inspect File
                          </Button>
                        </td>
                      </tr>
                    ))}
                    {!matters.isLoading && allMatters.length === 0 && (
                      <tr>
                        <td colSpan={5} className="p-6 text-center text-muted-foreground">
                          {isSecretary
                            ? "No files have been assigned to you yet."
                            : "No authorized files found."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
