import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileUp, Shield, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/app/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MatterFinancePanel } from "@/components/app/workspace/matter-finance-panel";
import { formatDate, formatDateTime } from "@/lib/format";
import type { MatterFileInput, MatterRegisterRow } from "@/server/management-db.server";
import {
  advanceMatterStage,
  downloadMatterDocument,
  listCategoryStages,
  listMatterDocuments,
  listMatterStageHistory,
  listMatterStages,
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

  const [detailTab, setDetailTab] = useState<string>(initialTab);
  const [newStage, setNewStage] = useState("");
  const [stageDescription, setStageDescription] = useState("");
  const [stageDocumentId, setStageDocumentId] = useState("");
  const [stageRequestId, setStageRequestId] = useState(() => crypto.randomUUID());

  const [uploadCategory, setUploadCategory] = useState("general");
  const [uploadFile, setUploadFile] = useState<File | null>(null);

  const [selectedSecretaryId, setSelectedSecretaryId] = useState("");
  const [revocationTargetId, setRevocationTargetId] = useState<string | null>(null);
  const [revocationReason, setRevocationReason] = useState("");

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
      toast.success("Document uploaded.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Upload failed.");
    },
  });

  const downloadMutation = useMutation({
    mutationFn: downloadMatterDocument,
    onSuccess: (file) => {
      const binary = atob(file.contentBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: file.mimeType });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Download unavailable.");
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
  const documents = documentsQuery.data ?? [];
  const categories = canAccessFinance
    ? [
        ...GENERAL_CATEGORIES,
        ["financial_evidence", "Financial Evidence (Receipt / M-Pesa)"] as const,
      ]
    : GENERAL_CATEGORIES;

  function submitStageAdvance(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
    <div className="space-y-6 rounded-lg border bg-muted/20 p-5">
      <div className="no-print flex flex-wrap items-start justify-between gap-4 border-b pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{matter.category_label ?? matter.matter_type}</Badge>
            <Badge variant="secondary" className="uppercase">
              Legal: {(matter.legal_status ?? matter.status).replace(/_/g, " ")}
            </Badge>
            {!isSecretary && matter.financial_status && (
              <Badge variant="outline">Financial: {matter.financial_status}</Badge>
            )}
          </div>
          <h2 className="mt-1.5 text-xl font-semibold">
            {matter.matter_number} — {matter.title}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Client: {matter.client_name} · Court Case:{" "}
            {matter.external_case_number ?? "Not entered"} · Responsible Lawyer:{" "}
            {matter.responsible_lawyer_name ?? "Assigned"} · Opened {formatDate(matter.opened_on)}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          <X className="h-4 w-4" /> Close File View
        </Button>
      </div>

      <Tabs value={detailTab} onValueChange={setDetailTab} className="space-y-3">
        <TabsList className="no-print flex-wrap">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="documents">
            Documents
            {documents.length > 0 && (
              <span className="ml-1.5 text-xs text-muted-foreground">{documents.length}</span>
            )}
          </TabsTrigger>
          <TabsTrigger value="stages">Stages</TabsTrigger>
          {canAccessFinance && <TabsTrigger value="finance">Finance</TabsTrigger>}
          <TabsTrigger value="access">Access</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <div className="space-y-4 rounded-lg border bg-card p-5">
            <h3 className="text-base font-semibold">Matter Overview</h3>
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
          </div>
        </TabsContent>

        <TabsContent value="stages">
          <section className="no-print space-y-4 rounded-lg border bg-card p-5">
            <div>
              <h3 className="text-base font-semibold">Case Stage &amp; Append-Only History</h3>
              <p className="text-xs text-muted-foreground">
                Current stage: {matter.current_stage ?? "Workflow not configured"}
              </p>
            </div>

            {canManageStages &&
              (stages.length === 0 ? (
                <p className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
                  Stage advancement stays unavailable until the firm approves the workflow for this
                  category.
                </p>
              ) : (
                <form onSubmit={submitStageAdvance} className="grid gap-3 md:grid-cols-2">
                  <select
                    required
                    aria-label="Next case stage"
                    className="h-10 rounded-md border bg-background px-3 text-sm"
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
                  <select
                    aria-label="Supporting stage document"
                    className="h-10 rounded-md border bg-background px-3 text-sm"
                    value={stageDocumentId}
                    onChange={(e) => setStageDocumentId(e.target.value)}
                  >
                    <option value="">Supporting document (optional)</option>
                    {documents.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {doc.name}
                      </option>
                    ))}
                  </select>
                  <Input
                    required
                    maxLength={2000}
                    className="md:col-span-2"
                    value={stageDescription}
                    onChange={(e) => setStageDescription(e.target.value)}
                    placeholder="Stage update description"
                  />
                  <div className="md:col-span-2">
                    <Button type="submit" size="sm" loading={advanceMutation.isPending}>
                      {advanceMutation.isPending ? "Saving…" : "Advance Stage"}
                    </Button>
                  </div>
                </form>
              ))}

            <div className="space-y-2">
              {(stageHistoryQuery.data ?? []).map((item) => (
                <div key={item.id} className="rounded-md border p-3 text-xs">
                  <div className="flex flex-wrap justify-between gap-2 font-medium">
                    <span>
                      {item.action === "file_opened"
                        ? "File Opened"
                        : `${item.previous_stage ?? "Initial"} → ${item.new_stage ?? ""}`}
                    </span>
                    <span className="text-muted-foreground">
                      {formatDateTime(item.occurred_at)}
                    </span>
                  </div>
                  <p className="mt-1">{item.description}</p>
                  <p className="mt-1 text-muted-foreground">
                    By {item.actor_name ?? "Firm member"}
                    {item.document_name ? ` · Document: ${item.document_name}` : ""}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </TabsContent>

        <TabsContent value="documents">
          <section className="no-print space-y-4 rounded-lg border bg-card p-5">
            <div>
              <h3 className="text-base font-semibold">Private File Documents</h3>
              <p className="text-xs text-muted-foreground">
                Authorized documents are verified and streamed through server access controls.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                uploadMutation.mutate();
              }}
              className="flex flex-wrap items-center gap-3"
            >
              <select
                aria-label="Document category"
                className="h-10 rounded-md border bg-background px-3 text-sm"
                value={uploadCategory}
                onChange={(e) => setUploadCategory(e.target.value)}
              >
                {categories.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <Input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.docx"
                className="max-w-xs"
                onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
              />
              <Button
                type="submit"
                size="sm"
                loading={uploadMutation.isPending}
                disabled={!uploadFile}
              >
                {!uploadMutation.isPending && <FileUp className="h-4 w-4" />}
                {uploadMutation.isPending ? "Uploading…" : "Upload Document"}
              </Button>
            </form>

            <div className="space-y-2">
              {documentsQuery.isLoading && <LoadingState label="Loading file documents…" compact />}
              {documents.map((doc) => (
                <div
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-xs"
                >
                  <div>
                    <p className="font-medium">{doc.name}</p>
                    <p className="text-muted-foreground">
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
              {!documentsQuery.isLoading && documents.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  No documents attached to this file yet.
                </p>
              )}
            </div>
          </section>
        </TabsContent>

        <TabsContent value="access">
          <section className="no-print space-y-4 rounded-lg border bg-card p-5">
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
                className="flex flex-wrap items-center gap-3"
              >
                <select
                  aria-label="Secretary to invite"
                  className="h-10 min-w-60 rounded-md border bg-background px-3 text-sm"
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
                <div key={access.access_id} className="rounded-md border p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-medium">
                        {access.secretary_name ?? "Assigned secretary"}
                      </span>{" "}
                      · <span className="uppercase">{access.status}</span>
                      <p className="text-muted-foreground">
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
                    <div className="mt-2 flex flex-wrap gap-2">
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
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded bg-muted/50 p-2">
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
                  <p className="text-xs text-muted-foreground">
                    {isSecretary
                      ? "Active assignment verified."
                      : "No secretary has been invited to this file."}
                  </p>
                )}
            </div>
          </section>
        </TabsContent>

        {canAccessFinance && (
          <TabsContent value="finance" forceMount className="print:block">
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
    </div>
  );
}
