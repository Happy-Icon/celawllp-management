import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { CalendarPlus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { MattersPage } from "@/components/app/matters-page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { LoadingState, ErrorState } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { filterSearch, errMsg } from "@/lib/queries";
import { formatDateTime } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/litigation")({
  validateSearch: filterSearch,
  head: () => ({ meta: [{ title: "Litigation — C&E Law Firm Management System" }, { name: "description", content: "Manage C&E litigation matters, court attendances and filing activity." }, { property: "og:title", content: "Litigation Matters — C&E" }, { property: "og:description", content: "Court cases, attendance schedules and filing registers for C&E Advocates." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: LitigationPage,
});

function LitigationPage() {
  const { filter } = Route.useSearch();
  return (
    <div className="space-y-10">
      {filter === "upcoming_court" ? <Attendances upcomingOnly /> : <><MattersPage kind="litigation" filter={filter} /><Attendances /></>}
    </div>
  );
}

function Attendances({ upcomingOnly }: { upcomingOnly?: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["court-attendances"],
    queryFn: async () => {
      const { data, error } = await supabase.from("court_attendances").select("*, matters(matter_number, title, clients(full_name))").order("scheduled_at");
      if (error) throw error;
      return data;
    },
  });
  const matters = useQuery({
    queryKey: ["matters", "litigation", "options"],
    queryFn: async () => {
      const { data, error } = await supabase.from("matters").select("id, matter_number, title").eq("matter_type", "litigation").in("status", ["pending", "in_progress"]);
      if (error) throw error;
      return data;
    },
  });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ matter_id: "", scheduled_at: "", court: "", purpose: "mention" });
  const [err, setErr] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      const { error } = await supabase.from("court_attendances").insert({
        matter_id: f.matter_id, scheduled_at: new Date(`${f.scheduled_at}:00+03:00`).toISOString(),
        court: f.court || null, purpose: f.purpose, created_by: user?.id,
      });
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Court attendance scheduled"); qc.invalidateQueries({ queryKey: ["court-attendances"] }); qc.invalidateQueries({ queryKey: ["dashboard-stats"] }); setOpen(false); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const markStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const { error } = await supabase.from("court_attendances").update({ status }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["court-attendances"] }); qc.invalidateQueries({ queryKey: ["dashboard-stats"] }); },
    onError: (e) => toast.error(errMsg(e)),
  });

  const now = Date.now();
  let rows = q.data ?? [];
  if (upcomingOnly) rows = rows.filter((r) => r.status === "scheduled" && new Date(r.scheduled_at).getTime() >= now && new Date(r.scheduled_at).getTime() <= now + 14 * 864e5);

  return (
    <section>
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{upcomingOnly ? "Court attendances — next 14 days" : "Court attendances"}</h2>
          <p className="text-sm text-muted-foreground">Times shown in Nairobi time.</p>
        </div>
        <FormDialog open={open} onOpenChange={setOpen} title="Schedule court attendance" busy={create.isPending}
          onSubmit={() => { setErr(null); if (!f.matter_id || !f.scheduled_at) return setErr("Matter and date/time are required."); create.mutate(); }}
          trigger={<Button variant="outline"><CalendarPlus className="h-4 w-4" /> Schedule</Button>}>
          <Field label="Matter *"><select className={selectClass} value={f.matter_id} onChange={(e) => setF({ ...f, matter_id: e.target.value })}>
            <option value="">Select matter…</option>{matters.data?.map((m) => <option key={m.id} value={m.id}>{m.matter_number} — {m.title}</option>)}
          </select></Field>
          <Field label="Date & time (Nairobi) *"><Input type="datetime-local" value={f.scheduled_at} onChange={(e) => setF({ ...f, scheduled_at: e.target.value })} /></Field>
          <Field label="Court"><Input value={f.court} onChange={(e) => setF({ ...f, court: e.target.value })} /></Field>
          <Field label="Purpose"><select className={selectClass} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })}>
            {["mention", "hearing", "ruling", "judgment", "directions", "pre-trial", "other"].map((p) => <option key={p}>{p}</option>)}
          </select></Field>
          {err && <p className="text-sm text-destructive">{err}</p>}
        </FormDialog>
      </div>
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} /> : (
        <DataTable rows={rows} getId={(r) => r.id} searchText={(r) => [r.matters?.matter_number, r.matters?.title, r.court, r.purpose].join(" ")}
          emptyTitle="No court attendances" emptyDescription="Schedule mentions, hearings and rulings here."
          columns={[
            { key: "when", header: "Date & time", cell: (r) => formatDateTime(r.scheduled_at) },
            { key: "matter", header: "Matter", cell: (r) => `${r.matters?.matter_number ?? ""} ${r.matters?.title ?? ""}` },
            { key: "client", header: "Client", cell: (r) => r.matters?.clients?.full_name ?? "—", hideOnMobile: true },
            { key: "court", header: "Court", cell: (r) => r.court ?? "—", hideOnMobile: true },
            { key: "purpose", header: "Purpose", cell: (r) => <span className="capitalize">{r.purpose}</span> },
            { key: "status", header: "Status", cell: (r) => r.status === "scheduled" ? (
              <select aria-label="Update attendance" className="rounded-md border bg-transparent px-2 py-1 text-xs" value={r.status} onChange={(e) => markStatus.mutate({ id: r.id, status: e.target.value })}>
                {["scheduled", "attended", "adjourned", "cancelled"].map((s) => <option key={s}>{s}</option>)}
              </select>
            ) : <StatusBadge status={r.status} /> },
          ]} />
      )}
    </section>
  );
}
