import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { Check, Plus, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { fetchClients, fetchProfiles, filterSearch, errMsg } from "@/lib/queries";
import { formatDateTime, toNairobiIso } from "@/lib/format";
import { useCurrentUser } from "@/hooks/use-current-user";
import { syncCalendarEntity } from "@/lib/google-calendar.functions";

export const Route = createFileRoute("/_authenticated/reminders")({
  validateSearch: filterSearch,
  head: () => ({
    meta: [
      { title: "Reminders — C & E Law LLP" },
      { name: "description", content: "Track deadlines, diary items, and recurring follow-ups." },
    ],
  }),
  component: RemindersPage,
});

function RemindersPage() {
  const { filter } = Route.useSearch();
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();
  const syncCal = useServerFn(syncCalendarEntity);

  const q = useQuery({
    queryKey: ["reminders"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("reminder_schedules")
        .select("*, assignee:profiles!reminder_schedules_assigned_to_fkey(full_name), clients(full_name), matters(matter_number, title)")
        .order("due_at");
      if (error) throw error;
      return data;
    },
  });

  const profiles = useQuery({ queryKey: ["profiles"], queryFn: fetchProfiles });
  const clients = useQuery({ queryKey: ["clients"], queryFn: fetchClients });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({
    title: "",
    details: "",
    due_at: "",
    assigned_to: "",
    client_id: "",
    matter_id: "",
    recurrence: "none",
  });
  const [err, setErr] = useState<string | null>(null);

  const clientMatters = useQuery({
    queryKey: ["client-matters", f.client_id],
    enabled: !!f.client_id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("matters")
        .select("id, matter_number, title")
        .eq("client_id", f.client_id)
        .order("opened_on", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["reminders"] });
    qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
    qc.invalidateQueries({ queryKey: ["google-calendar-status"] });
  };

  const create = useMutation({
    mutationFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      const { data, error } = await supabase
        .from("reminder_schedules")
        .insert({
          title: f.title.trim(),
          details: f.details.trim() || null,
          due_at: toNairobiIso(f.due_at),
          assigned_to: f.assigned_to || null,
          client_id: f.client_id || null,
          matter_id: f.matter_id || null,
          recurrence: f.recurrence,
          status: "pending",
          created_by: user?.id,
        })
        .select("id")
        .single();
      if (error) throw error;
      const { error: histErr } = await supabase
        .from("reminder_history")
        .insert({ reminder_id: data.id, action: "created", performed_by: user?.id });
      if (histErr) throw histErr;
      await syncCal({
        data: { entityType: "reminder", entityId: data.id, appOrigin: window.location.origin },
      }).catch(() => {});
    },
    onSuccess: () => {
      toast.success("Reminder set");
      refresh();
      setOpen(false);
      setF({ title: "", details: "", due_at: "", assigned_to: "", client_id: "", matter_id: "", recurrence: "none" });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  // Uses complete_reminder RPC so recurring reminders automatically spawn the next occurrence!
  const complete = useMutation({
    mutationFn: async (id: string) => {
      const { data: nextId, error } = await supabase.rpc("complete_reminder", { _reminder_id: id, _note: null });
      if (error) throw error;
      await syncCal({
        data: { entityType: "reminder", entityId: id, appOrigin: window.location.origin },
      }).catch(() => {});
      if (nextId) {
        await syncCal({
          data: { entityType: "reminder", entityId: nextId, appOrigin: window.location.origin },
        }).catch(() => {});
      }
      return nextId;
    },
    onSuccess: (nextId) => {
      toast.success(nextId ? "Marked done — next recurring reminder scheduled" : "Marked as done");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("reminder_schedules").delete().eq("id", id);
      if (error) throw error;
      await syncCal({
        data: { entityType: "reminder", entityId: id, appOrigin: window.location.origin },
      }).catch(() => {});
    },
    onSuccess: () => {
      toast.success("Reminder deleted");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  let rows = q.data ?? [];
  if (filter === "due") {
    rows = rows.filter((r) => r.status === "pending" && new Date(r.due_at).getTime() <= Date.now() + 7 * 864e5);
  }

  return (
    <div>
      <PageHeader
        title="Lawyer Reminders"
        description={filter === "due" ? "Due within the next 7 days or overdue." : "Deadlines, recurring follow-ups, and diary items."}
        actions={
          <FormDialog
            open={open}
            onOpenChange={setOpen}
            title="New reminder"
            busy={create.isPending}
            onSubmit={() => {
              setErr(null);
              if (!f.title.trim()) return setErr("Enter a title.");
              if (!f.due_at) return setErr("Choose a due date.");
              create.mutate();
            }}
            trigger={
              <Button>
                <Plus className="h-4 w-4" /> New reminder
              </Button>
            }
          >
            <Field label="Title *">
              <Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={300} />
            </Field>
            <Field label="Details">
              <Textarea value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} maxLength={2000} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Due (Nairobi) *">
                <Input type="datetime-local" value={f.due_at} onChange={(e) => setF({ ...f, due_at: e.target.value })} />
              </Field>
              <Field label="Repeats">
                <select className={selectClass} value={f.recurrence} onChange={(e) => setF({ ...f, recurrence: e.target.value })}>
                  {["none", "daily", "weekly", "monthly"].map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </Field>
              <Field label="Client (optional)">
                <select
                  className={selectClass}
                  value={f.client_id}
                  onChange={(e) => setF({ ...f, client_id: e.target.value, matter_id: "" })}
                >
                  <option value="">None</option>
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
                  value={f.matter_id}
                  disabled={!f.client_id}
                  onChange={(e) => setF({ ...f, matter_id: e.target.value })}
                >
                  <option value="">{f.client_id ? "None" : "Select client first"}</option>
                  {clientMatters.data?.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.matter_number} — {m.title}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Assigned to" className="sm:col-span-2">
                <select className={selectClass} value={f.assigned_to} onChange={(e) => setF({ ...f, assigned_to: e.target.value })}>
                  <option value="">Unassigned</option>
                  {profiles.data
                    ?.filter((p) => p.is_active)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name || p.email}
                      </option>
                    ))}
                </select>
              </Field>
            </div>
            {err && <p className="text-sm text-destructive">{err}</p>}
          </FormDialog>
        }
      />

      {q.isLoading ? (
        <LoadingState />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <DataTable
          rows={rows}
          getId={(r) => r.id}
          searchText={(r) => [r.title, r.details, r.assignee?.full_name, r.clients?.full_name, r.matters?.matter_number].join(" ")}
          emptyTitle="No reminders"
          emptyDescription="Add filing deadlines, follow-ups and diary items."
          columns={[
            {
              key: "due",
              header: "Due",
              cell: (r) => (
                <span className={r.status === "pending" && new Date(r.due_at) < new Date() ? "font-medium text-destructive" : ""}>
                  {formatDateTime(r.due_at)}
                </span>
              ),
            },
            {
              key: "t",
              header: "Reminder",
              cell: (r) => (
                <div>
                  <span className="font-medium">{r.title}</span>
                  {(r.clients || r.matters) && (
                    <p className="text-xs text-muted-foreground">
                      {[r.clients?.full_name, r.matters?.matter_number].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>
              ),
            },
            { key: "a", header: "Assigned", cell: (r) => r.assignee?.full_name || "—", hideOnMobile: true },
            { key: "rep", header: "Repeats", cell: (r) => <span className="capitalize">{r.recurrence}</span>, hideOnMobile: true },
            { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
            {
              key: "act",
              header: "",
              cell: (r) => (
                <div className="flex items-center justify-end gap-1">
                  {r.status === "pending" && (
                    <Button size="sm" variant="outline" disabled={complete.isPending} onClick={() => complete.mutate(r.id)}>
                      <Check className="h-3.5 w-3.5" /> Done
                    </Button>
                  )}
                  {me?.isAdmin && (
                    <ConfirmDialog
                      title="Delete reminder?"
                      description="This permanently deletes this diary reminder."
                      confirmLabel="Delete"
                      onConfirm={() => remove.mutate(r.id)}
                      trigger={
                        <Button size="icon" variant="ghost" aria-label="Delete reminder">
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
      )}
    </div>
  );
}
