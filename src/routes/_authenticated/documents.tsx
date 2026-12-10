import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Download, Trash2, Upload } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchClients, errMsg } from "@/lib/queries";
import { formatDate } from "@/lib/format";
import { useCurrentUser } from "@/hooks/use-current-user";

export const Route = createFileRoute("/_authenticated/documents")({
  head: () => ({
    meta: [
      { title: "Documents — C & E Law LLP" },
      { name: "description", content: "Private client and matter document repository." },
    ],
  }),
  component: DocumentsPage,
});

const MAX = 25 * 1024 * 1024;
const PAGE_SIZE = 50;

function DocumentsPage() {
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();
  const canAccessPrivateStorage = me?.isAdmin === true && me.assuranceLevel === "aal2";
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [clientId, setClientId] = useState("");
  const [matterId, setMatterId] = useState("");
  const [category, setCategory] = useState("general");
  const [err, setErr] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["documents", page],
    enabled: canAccessPrivateStorage,
    queryFn: async () => {
      const { data, error, count } = await supabase
        .from("documents")
        .select("*, clients(full_name), matters(matter_number, title)", { count: "exact" })
        .order("created_at", { ascending: false })
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (error) throw error;
      return { rows: data ?? [], total: count ?? 0 };
    },
  });

  const clients = useQuery({
    queryKey: ["clients"],
    enabled: canAccessPrivateStorage,
    queryFn: fetchClients,
  });
  const clientMatters = useQuery({
    queryKey: ["client-matters", clientId],
    enabled: Boolean(canAccessPrivateStorage && clientId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("matters")
        .select("id, matter_number, title")
        .eq("client_id", clientId)
        .order("opened_on", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  const upload = useMutation({
    mutationFn: async () => {
      if (!canAccessPrivateStorage)
        throw new Error(
          "Private file uploads are temporarily restricted to administrators with verified MFA.",
        );
      if (!file) throw new Error("Choose a file");
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const safe = file.name.replace(/[^\w.-]+/g, "_").slice(-120);
      const path = `${clientId || "general"}/${crypto.randomUUID()}-${safe}`;
      const up = await supabase.storage
        .from("documents")
        .upload(path, file, { contentType: file.type });
      if (up.error) throw up.error;
      const { error } = await supabase.from("documents").insert({
        name: file.name,
        storage_path: path,
        client_id: clientId || null,
        matter_id: matterId || null,
        category,
        mime_type: file.type,
        size_bytes: file.size,
        uploaded_by: user?.id,
      });
      if (error) {
        // Attempt cleanup if metadata insert fails (works for admins)
        await supabase.storage
          .from("documents")
          .remove([path])
          .catch(() => {});
        throw error;
      }
    },
    onSuccess: () => {
      toast.success("Document uploaded");
      qc.invalidateQueries({ queryKey: ["documents"] });
      setOpen(false);
      setFile(null);
      setClientId("");
      setMatterId("");
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const removeDoc = useMutation({
    mutationFn: async ({ id, path }: { id: string; path: string }) => {
      if (!canAccessPrivateStorage)
        throw new Error(
          "Private file changes are temporarily restricted to administrators with verified MFA.",
        );
      const { error } = await supabase.from("documents").delete().eq("id", id);
      if (error) throw error;
      await supabase.storage
        .from("documents")
        .remove([path])
        .catch(() => {});
    },
    onSuccess: () => {
      toast.success("Document deleted");
      qc.invalidateQueries({ queryKey: ["documents"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  async function download(path: string) {
    if (!canAccessPrivateStorage)
      return toast.error(
        "Private file access is temporarily restricted to administrators with verified MFA.",
      );
    const { data, error } = await supabase.storage.from("documents").createSignedUrl(path, 60);
    if (error) return toast.error(error.message);
    window.open(data.signedUrl, "_blank", "noopener");
  }

  const rows = q.data?.rows ?? [];
  const total = q.data?.total ?? 0;

  return (
    <div>
      <PageHeader
        title="Documents"
        description="Private client & matter files opened via 60-second signed links."
        actions={
          canAccessPrivateStorage ? (
            <FormDialog
              open={open}
              onOpenChange={setOpen}
              title="Upload document"
              busy={upload.isPending}
              submitLabel="Upload"
              onSubmit={() => {
                setErr(null);
                if (!file) return setErr("Choose a file.");
                if (file.size > MAX) return setErr("Files must be 25 MB or smaller.");
                upload.mutate();
              }}
              trigger={
                <Button>
                  <Upload className="h-4 w-4" /> Upload
                </Button>
              }
            >
              <Field label="File *">
                <Input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </Field>
              <Field label="Client">
                <select
                  className={selectClass}
                  value={clientId}
                  onChange={(e) => {
                    setClientId(e.target.value);
                    setMatterId("");
                  }}
                >
                  <option value="">Not linked</option>
                  {clients.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Matter (optional)">
                <select
                  className={selectClass}
                  value={matterId}
                  disabled={!clientId}
                  onChange={(e) => setMatterId(e.target.value)}
                >
                  <option value="">
                    {clientId ? "Not linked to a specific matter" : "Select a client first"}
                  </option>
                  {clientMatters.data?.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.matter_number} — {m.title}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Category">
                <select
                  className={selectClass}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  {[
                    "general",
                    "agreement",
                    "title",
                    "pleading",
                    "correspondence",
                    "identification",
                    "receipt",
                  ].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              {err && <p className="text-sm text-destructive">{err}</p>}
            </FormDialog>
          ) : undefined
        }
      />

      {!canAccessPrivateStorage ? (
        <div className="rounded-lg border bg-card p-5 text-sm text-muted-foreground">
          Private file access is temporarily disabled for non-administrator accounts while
          authorized server-side file streaming is prepared.
        </div>
      ) : q.isLoading ? (
        <LoadingState />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <DataTable
            rows={rows}
            getId={(r) => r.id}
            searchText={(r) =>
              [
                r.name,
                r.category,
                r.clients?.full_name,
                r.matters?.matter_number,
                r.matters?.title,
              ].join(" ")
            }
            emptyTitle="No documents"
            emptyDescription="Upload agreements, titles, pleadings, and compliance records."
            columns={[
              {
                key: "n",
                header: "Name",
                cell: (r) => <span className="font-medium">{r.name}</span>,
              },
              { key: "c", header: "Client", cell: (r) => r.clients?.full_name ?? "—" },
              {
                key: "m",
                header: "Matter",
                hideOnMobile: true,
                cell: (r) => (r.matters ? `${r.matters.matter_number} — ${r.matters.title}` : "—"),
              },
              {
                key: "cat",
                header: "Category",
                cell: (r) => <span className="capitalize">{r.category}</span>,
                hideOnMobile: true,
              },
              {
                key: "s",
                header: "Size",
                cell: (r) => (r.size_bytes ? `${(r.size_bytes / 1024 / 1024).toFixed(2)} MB` : "—"),
                hideOnMobile: true,
              },
              {
                key: "d",
                header: "Uploaded",
                cell: (r) => formatDate(r.created_at),
                hideOnMobile: true,
              },
              {
                key: "a",
                header: "",
                cell: (r) => (
                  <div className="flex items-center justify-end gap-1">
                    <Button size="sm" variant="outline" onClick={() => download(r.storage_path)}>
                      <Download className="h-3.5 w-3.5" /> Open
                    </Button>
                    {canAccessPrivateStorage && (
                      <ConfirmDialog
                        title={`Delete "${r.name}"?`}
                        description="This removes the file from private storage and deletes its metadata record."
                        confirmLabel="Delete"
                        onConfirm={() => removeDoc.mutate({ id: r.id, path: r.storage_path })}
                        trigger={
                          <Button size="icon" variant="ghost" aria-label="Delete document">
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        }
                      />
                    )}
                  </div>
                ),
              },
            ]}
          />
          {total > PAGE_SIZE && (
            <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
              <span>
                Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={(page + 1) * PAGE_SIZE >= total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
