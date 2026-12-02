import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Check, Plus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { fetchProfiles, filterSearch, errMsg } from "@/lib/queries";
import { formatDateTime } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/reminders")({
  validateSearch: filterSearch,
  head: () => ({ meta: [{ title: "Reminders — C&E Law Firm Management System" }, { name: "description", content: "Track C&E court dates, deadlines and client follow-ups." }, { property: "og:title", content: "Matter Reminders — C&E" }, { property: "og:description", content: "Court dates, legal deadlines and client follow-ups for C&E Advocates." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: RemindersPage,
});

function RemindersPage() {
  const { filter } = Route.useSearch();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["reminders"],
    queryFn: async () => {
      const { data, error } = await supabase.from("reminder_schedules").select("*, assignee:profiles!reminder_schedules_assigned_to_fkey(full_name)").order("due_at");
      if (error) throw error;
      return data;
    },
  });
  const profiles = useQuery({ queryKey: ["profiles"], queryFn: fetchProfiles });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ title: "", details: "", due_at: "", assigned_to: "", recurrence: "none" });
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["reminders"] }); qc.invalidateQueries({ queryKey: ["dashboard-stats"] }); };

  const create = useMutation({
    mutationFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      const { data, error } = await supabase.from("reminder_schedules").insert({
        title: f.title.trim(), details: f.details || null, due_at: new Date(`${f.due_at}:00+03:00`).toISOString(),
        assigned_to: f.assigned_to || null, recurrence: f.recurrence, created_by: user?.id,
      }).select("id").single();
      if (error) throw error;
      await supabase.from("reminder_history").insert({ reminder_id: data.id, action: "created", performed_by: user?.id });
    },
    onSuccess: () => { toast.success("Reminder set"); refresh(); setOpen(false); setF({ title: "", details: "", due_at: "", assigned_to: "", recurrence: "none" }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const complete = useMutation({
    mutationFn: async (id: string) => {
      const { data: { user } } = await supabase.auth.getUser();
      const { error } = await supabase.from("reminder_schedules").update({ status: "done" }).eq("id", id);
      if (error) throw error;
      await supabase.from("reminder_history").insert({ reminder_id: id, action: "completed", performed_by: user?.id });
    },
    onSuccess: () => { toast.success("Marked as done"); refresh(); },
    onError: (e) => toast.error(errMsg(e)),
  });

  let rows = q.data ?? [];
  if (filter === "due") rows = rows.filter((r) => r.status === "open" && new Date(r.due_at).getTime() <= Date.now() + 864e5);

  return (
    <div>
      <PageHeader title="Lawyer Reminders" description={filter === "due" ? "Due within the next 24 hours or overdue." : "Deadlines, follow-ups and diary items."}
        actions={
          <FormDialog open={open} onOpenChange={setOpen} title="New reminder" busy={create.isPending}
            onSubmit={() => { setErr(null); if (!f.title.trim()) return setErr("Enter a title."); if (!f.due_at) return setErr("Choose a due date."); create.mutate(); }}
            trigger={<Button><Plus className="h-4 w-4" /> New reminder</Button>}>
            <Field label="Title *"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={300} /></Field>
            <Field label="Details"><Textarea value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} maxLength={2000} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Due (Nairobi) *"><Input type="datetime-local" value={f.due_at} onChange={(e) => setF({ ...f, due_at: e.target.value })} /></Field>
              <Field label="Repeats"><select className={selectClass} value={f.recurrence} onChange={(e) => setF({ ...f, recurrence: e.target.value })}>
                {["none", "daily", "weekly", "monthly"].map((r) => <option key={r}>{r}</option>)}</select></Field>
              <Field label="Assigned to" className="sm:col-span-2"><select className={selectClass} value={f.assigned_to} onChange={(e) => setF({ ...f, assigned_to: e.target.value })}>
                <option value="">Unassigned</option>{profiles.data?.map((p) => <option key={p.id} value={p.id}>{p.full_name || p.email}</option>)}</select></Field>
            </div>
            {err && <p className="text-sm text-destructive">{err}</p>}
          </FormDialog>
        } />
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <DataTable rows={rows} getId={(r) => r.id} searchText={(r) => [r.title, r.details, r.assignee?.full_name].join(" ")}
          emptyTitle="No reminders" emptyDescription="Add filing deadlines, follow-ups and diary items."
          columns={[
            { key: "due", header: "Due", cell: (r) => <span className={r.status === "open" && new Date(r.due_at) < new Date() ? "font-medium text-destructive" : ""}>{formatDateTime(r.due_at)}</span> },
            { key: "t", header: "Reminder", cell: (r) => <span className="font-medium">{r.title}</span> },
            { key: "a", header: "Assigned", cell: (r) => r.assignee?.full_name || "—", hideOnMobile: true },
            { key: "rep", header: "Repeats", cell: (r) => r.recurrence, hideOnMobile: true },
            { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
            { key: "act", header: "", cell: (r) => r.status === "open" ? <Button size="sm" variant="outline" onClick={() => complete.mutate(r.id)}><Check className="h-3.5 w-3.5" /> Done</Button> : null },
          ]} />
      )}
    </div>
  );
}
