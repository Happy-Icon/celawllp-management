import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Download, Upload } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchClients, errMsg } from "@/lib/queries";
import { formatDate } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/documents")({
  head: () => ({ meta: [{ title: "Documents — C&E Law Firm Management System" }, { name: "description", content: "Browse and manage matter and client documents in C&E's private document store." }, { property: "og:title", content: "Client Documents — C&E" }, { property: "og:description", content: "Private matter and client document storage for C&E Advocates." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: DocumentsPage,
});

const MAX = 25 * 1024 * 1024;

function DocumentsPage() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["documents"],
    queryFn: async () => {
      const { data, error } = await supabase.from("documents").select("*, clients(full_name)").order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const clients = useQuery({ queryKey: ["clients"], queryFn: fetchClients });
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [clientId, setClientId] = useState("");
  const [category, setCategory] = useState("general");
  const [err, setErr] = useState<string | null>(null);

  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Choose a file");
      const { data: { user } } = await supabase.auth.getUser();
      const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(-120);
      const path = `${clientId || "general"}/${crypto.randomUUID()}-${safe}`;
      const up = await supabase.storage.from("documents").upload(path, file, { contentType: file.type });
      if (up.error) throw up.error;
      const { error } = await supabase.from("documents").insert({ name: file.name, storage_path: path, client_id: clientId || null, category, mime_type: file.type, size_bytes: file.size, uploaded_by: user?.id });
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Document uploaded"); qc.invalidateQueries({ queryKey: ["documents"] }); setOpen(false); setFile(null); },
    onError: (e) => toast.error(errMsg(e)),
  });

  async function download(path: string) {
    const { data, error } = await supabase.storage.from("documents").createSignedUrl(path, 60);
    if (error) return toast.error(error.message);
    window.open(data.signedUrl, "_blank", "noopener");
  }

  return (
    <div>
      <PageHeader title="Documents" description="Files are stored privately and opened with short-lived links."
        actions={
          <FormDialog open={open} onOpenChange={setOpen} title="Upload document" busy={upload.isPending} submitLabel="Upload"
            onSubmit={() => { setErr(null); if (!file) return setErr("Choose a file."); if (file.size > MAX) return setErr("Files must be 25 MB or smaller."); upload.mutate(); }}
            trigger={<Button><Upload className="h-4 w-4" /> Upload</Button>}>
            <Field label="File *"><Input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
            <Field label="Client"><select className={selectClass} value={clientId} onChange={(e) => setClientId(e.target.value)}>
              <option value="">Not linked</option>{clients.data?.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}</select></Field>
            <Field label="Category"><select className={selectClass} value={category} onChange={(e) => setCategory(e.target.value)}>
              {["general", "agreement", "title", "pleading", "correspondence", "identification", "receipt"].map((c) => <option key={c}>{c}</option>)}</select></Field>
            {err && <p className="text-sm text-destructive">{err}</p>}
          </FormDialog>
        } />
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <DataTable rows={q.data ?? []} getId={(r) => r.id} searchText={(r) => [r.name, r.category, r.clients?.full_name].join(" ")}
          emptyTitle="No documents" emptyDescription="Upload agreements, titles and pleadings."
          columns={[
            { key: "n", header: "Name", cell: (r) => <span className="font-medium">{r.name}</span> },
            { key: "c", header: "Client", cell: (r) => r.clients?.full_name ?? "—" },
            { key: "cat", header: "Category", cell: (r) => <span className="capitalize">{r.category}</span>, hideOnMobile: true },
            { key: "s", header: "Size", cell: (r) => r.size_bytes ? `${(r.size_bytes / 1024 / 1024).toFixed(2)} MB` : "—", hideOnMobile: true },
            { key: "d", header: "Uploaded", cell: (r) => formatDate(r.created_at), hideOnMobile: true },
            { key: "a", header: "", cell: (r) => <Button size="sm" variant="outline" onClick={() => download(r.storage_path)}><Download className="h-3.5 w-3.5" /> Open</Button> },
          ]} />
      )}
    </div>
  );
}
