import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { CalendarPlus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { MattersPage } from "@/components/app/matters-page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { CalendarConflictBanner } from "@/components/app/calendar-conflict-banner";
import { LoadingState, ErrorState } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { filterSearch, errMsg, fetchProfiles } from "@/lib/queries";
import { formatDateTime, toNairobiIso } from "@/lib/format";
import { syncCalendarEntity } from "@/lib/google-calendar.functions";

export const Route = createFileRoute("/_authenticated/litigation")({
  validateSearch: filterSearch,
  head: () => ({
    meta: [
      { title: "Litigation — C & E Law LLP" },
      { name: "description", content: "Litigation matters, unified court calendar, and filing activity." },
    ],
  }),
  component: LitigationPage,
});

function LitigationPage() {
  const { filter } = Route.useSearch();
  return (
    <div className="space-y-10">
      {filter === "upcoming_court" ? (
        <Attendances upcomingOnly />
      ) : (
        <>
          <MattersPage kind="litigation" filter={filter} />
          <Attendances />
        </>
      )}
    </div>
  );
}

function Attendances({ upcomingOnly }: { upcomingOnly?: boolean }) {
  const qc = useQueryClient();
  const syncCal = useServerFn(syncCalendarEntity);
  const q = useQuery({
    queryKey: ["court-attendances"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("court_attendances")
        .select("*, matters(matter_number, title, clients(full_name)), advocate:profiles!court_attendances_attending_advocate_fkey(full_name)")
        .order("scheduled_at");
      if (error) throw error;
      return data;
    },
  });
  const matters = useQuery({
    queryKey: ["matters", "litigation", "options"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("matters")
        .select("id, matter_number, title")
        .eq("matter_type", "litigation")
        .in("status", ["pending", "in_progress"]);
      if (error) throw error;
      return data;
    },
  });
  const profiles = useQuery({ queryKey: ["profiles"], queryFn: fetchProfiles });

  const [open, setOpen] = useState(false);
  const [f, setF] = useState({
    matter_id: "",
    scheduled_at: "",
    court: "",
    venue: "",
    purpose: "mention",
    attending_advocate: "",
    reminder_lead_hours: "24",
  });
  const [err, setErr] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      const { data: inserted, error } = await supabase
        .from("court_attendances")
        .insert({
          matter_id: f.matter_id,
          scheduled_at: toNairobiIso(f.scheduled_at),
          court: f.court.trim() || null,
          venue: f.venue.trim() || null,
          purpose: f.purpose,
          attending_advocate: f.attending_advocate || null,
          reminder_lead_hours: Math.min(336, Math.max(1, Number(f.reminder_lead_hours) || 24)),
          created_by: user?.id,
        })
        .select("id")
        .single();
      if (error) throw error;
      if (inserted?.id) {
        await syncCal({
          data: { entityType: "court_attendance", entityId: inserted.id, appOrigin: window.location.origin },
        }).catch(() => {});
      }
    },
    onSuccess: () => {
      toast.success("Court attendance scheduled");
      qc.invalidateQueries({ queryKey: ["court-attendances"] });
      qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
      qc.invalidateQueries({ queryKey: ["google-calendar-status"] });
      setOpen(false);
      setF({ matter_id: "", scheduled_at: "", court: "", venue: "", purpose: "mention", attending_advocate: "", reminder_lead_hours: "24" });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const markStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      const { error } = await supabase.from("court_attendances").update({ status }).eq("id", id);
      if (error) throw error;
      await syncCal({
        data: { entityType: "court_attendance", entityId: id, appOrigin: window.location.origin },
      }).catch(() => {});
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["court-attendances"] });
      qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
      qc.invalidateQueries({ queryKey: ["google-calendar-status"] });
      toast.success("Attendance updated");
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const now = Date.now();
  let rows = q.data ?? [];
  if (upcomingOnly) {
    rows = rows.filter(
      (r) => r.status === "scheduled" && new Date(r.scheduled_at).getTime() >= now && new Date(r.scheduled_at).getTime() <= now + 14 * 864e5,
    );
  }

  return (
    <section>
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{upcomingOnly ? "Court attendances — next 14 days" : "Unified Court Calendar"}</h2>
          <p className="text-sm text-muted-foreground">Times shown in Nairobi time (UTC+3). Automated email reminders sent before each date.</p>
        </div>
        <FormDialog
          open={open}
          onOpenChange={setOpen}
          title="Schedule court attendance"
          busy={create.isPending}
          onSubmit={() => {
            setErr(null);
            if (!f.matter_id || !f.scheduled_at) return setErr("Matter and date/time are required.");
            create.mutate();
          }}
          trigger={
            <Button variant="outline">
              <CalendarPlus className="h-4 w-4" /> Schedule
            </Button>
          }
        >
          <Field label="Matter *">
            <select className={selectClass} value={f.matter_id} onChange={(e) => setF({ ...f, matter_id: e.target.value })}>
              <option value="">Select matter…</option>
              {matters.data?.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.matter_number} — {m.title}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date & time (Nairobi) *">
              <Input type="datetime-local" value={f.scheduled_at} onChange={(e) => setF({ ...f, scheduled_at: e.target.value })} />
            </Field>
            <Field label="Reminder lead (hours)">
              <Input
                type="number"
                min={1}
                max={336}
                value={f.reminder_lead_hours}
                onChange={(e) => setF({ ...f, reminder_lead_hours: e.target.value })}
              />
            </Field>
            <Field label="Court">
              <Input value={f.court} onChange={(e) => setF({ ...f, court: e.target.value })} placeholder="e.g. Kwale Law Courts" />
            </Field>
            <Field label="Courtroom / Venue">
              <Input value={f.venue} onChange={(e) => setF({ ...f, venue: e.target.value })} placeholder="e.g. Court 2 / Virtual" />
            </Field>
            <Field label="Purpose">
              <select className={selectClass} value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })}>
                {["mention", "hearing", "ruling", "judgment", "directions", "pre-trial", "other"].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </Field>
            <Field label="Attending advocate">
              <select className={selectClass} value={f.attending_advocate} onChange={(e) => setF({ ...f, attending_advocate: e.target.value })}>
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
          {f.attending_advocate && f.scheduled_at && (
            <CalendarConflictBanner
              advocateId={f.attending_advocate}
              startIso={(() => {
                try {
                  return toNairobiIso(f.scheduled_at);
                } catch {
                  return null;
                }
              })()}
              durationMinutes={f.purpose === "hearing" ? 120 : 60}
            />
          )}
          {err && <p className="text-sm text-destructive">{err}</p>}
        </FormDialog>
      </div>

      {q.isLoading ? (
        <LoadingState />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <DataTable
          rows={rows}
          getId={(r) => r.id}
          searchText={(r) => [r.matters?.matter_number, r.matters?.title, r.court, r.venue, r.purpose].join(" ")}
          emptyTitle="No court attendances"
          emptyDescription="Schedule mentions, hearings, and rulings here."
          columns={[
            { key: "when", header: "Date & time", cell: (r) => formatDateTime(r.scheduled_at) },
            { key: "matter", header: "Matter", cell: (r) => `${r.matters?.matter_number ?? ""} ${r.matters?.title ?? ""}` },
            { key: "client", header: "Client", cell: (r) => r.matters?.clients?.full_name ?? "—", hideOnMobile: true },
            {
              key: "court",
              header: "Court / Venue",
              hideOnMobile: true,
              cell: (r) => [r.court, r.venue].filter(Boolean).join(" · ") || "—",
            },
            { key: "adv", header: "Advocate", cell: (r) => r.advocate?.full_name ?? "—", hideOnMobile: true },
            { key: "purpose", header: "Purpose", cell: (r) => <span className="capitalize">{r.purpose}</span> },
            {
              key: "status",
              header: "Status",
              cell: (r) =>
                r.status === "scheduled" ? (
                  <select
                    aria-label="Update attendance"
                    className="rounded-md border bg-transparent px-2 py-1 text-xs"
                    value={r.status}
                    onChange={(e) => markStatus.mutate({ id: r.id, status: e.target.value })}
                  >
                    {["scheduled", "attended", "adjourned", "cancelled"].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                ) : (
                  <StatusBadge status={r.status} />
                ),
            },
          ]}
        />
      )}
    </section>
  );
}
