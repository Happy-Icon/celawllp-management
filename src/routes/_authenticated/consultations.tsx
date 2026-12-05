import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowRightCircle, CalendarClock, Check, Clock, Plus, Trash2, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { TablesUpdate } from "@/integrations/supabase/types";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errMsg } from "@/lib/queries";
import { formatDate } from "@/lib/format";
import { matterTypeLabel } from "@/lib/charge-categories";
import { useCurrentUser } from "@/hooks/use-current-user";
import { notifyConsultationUpdate } from "@/lib/notifications.functions";

export const Route = createFileRoute("/_authenticated/consultations")({
  head: () => ({
    meta: [
      { title: "Consultations & Intake — C & E Law LLP" },
      { name: "description", content: "Manage public consultation bookings, advocate availability, and convert inquiries into clients and matters." },
    ],
  }),
  component: ConsultationsPage,
});

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function ConsultationsPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: me } = useCurrentUser();
  const sendNotice = useServerFn(notifyConsultationUpdate);

  const [statusFilter, setStatusFilter] = useState("pending");
  const [rescheduleTarget, setRescheduleTarget] = useState<{
    id: string;
    client_name: string;
    client_email: string;
    practice_area: string;
    preferred_date: string;
    preferred_time: string;
  } | null>(null);
  const [convertTarget, setConvertTarget] = useState<{
    id: string;
    client_name: string;
    practice_area: string;
    assigned_advocate: string | null;
  } | null>(null);
  const [matterTitle, setMatterTitle] = useState("");
  const [clientType, setClientType] = useState<"individual" | "company">("individual");

  // Availability form state
  const [availOpen, setAvailOpen] = useState(false);
  const [availForm, setAvailForm] = useState({ advocate_id: "", day_of_week: "1", start_time: "09:00", end_time: "17:00" });

  const q = useQuery({
    queryKey: ["consultations"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("consultations")
        .select("*, advocate:profiles!consultations_assigned_advocate_fkey(full_name)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  const advocates = useQuery({
    queryKey: ["advocates"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_advocates");
      if (error) throw error;
      return data ?? [];
    },
  });

  const availability = useQuery({
    queryKey: ["lawyer-availability"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("lawyer_availability")
        .select("*, advocate:profiles!lawyer_availability_advocate_id_fkey(full_name)")
        .order("day_of_week")
        .order("start_time");
      if (error) throw error;
      return data;
    },
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["consultations"] });
    qc.invalidateQueries({ queryKey: ["dashboard-stats"] });
  };

  const updateConsultation = useMutation({
    mutationFn: async (payload: {
      id: string;
      patch: TablesUpdate<"consultations">;
      emailNotice?: {
        template: "consultation-confirmed" | "consultation-rescheduled" | "consultation-cancelled";
        to: string;
        clientName: string;
        practiceArea: string;
        preferredDate: string;
        preferredTime: string;
      };
    }) => {
      const { error } = await supabase.from("consultations").update(payload.patch).eq("id", payload.id);
      if (error) throw error;
      if (payload.emailNotice) {
        await sendNotice({ data: payload.emailNotice }).catch(() => {});
      }
    },
    onSuccess: () => {
      toast.success("Consultation updated");
      refresh();
      setRescheduleTarget(null);
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const convert = useMutation({
    mutationFn: async () => {
      if (!convertTarget) return null;
      const { data, error } = await supabase.rpc("convert_consultation_to_matter", {
        _consultation_id: convertTarget.id,
        _matter_title: matterTitle.trim(),
        _client_type: clientType,
        _responsible_advocate: convertTarget.assigned_advocate,
      });
      if (error) throw error;
      return Array.isArray(data) ? data[0] : data;
    },
    onSuccess: (res) => {
      toast.success(`Converted to matter ${res?.matter_number ?? ""}`);
      refresh();
      qc.invalidateQueries({ queryKey: ["clients"] });
      qc.invalidateQueries({ queryKey: ["matters"] });
      setConvertTarget(null);
      setMatterTitle("");
      if (res?.matter_id) {
        navigate({ to: "/matters/$matterId", params: { matterId: res.matter_id } });
      }
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const removeCons = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("consultations").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Consultation deleted");
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const addAvail = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("lawyer_availability").insert({
        advocate_id: availForm.advocate_id || me?.user.id || "",
        day_of_week: Number(availForm.day_of_week),
        start_time: availForm.start_time,
        end_time: availForm.end_time,
        is_active: true,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Availability window added");
      qc.invalidateQueries({ queryKey: ["lawyer-availability"] });
      setAvailOpen(false);
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const removeAvail = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("lawyer_availability").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Availability removed");
      qc.invalidateQueries({ queryKey: ["lawyer-availability"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const rows = (q.data ?? []).filter((r) => statusFilter === "all" || r.status === statusFilter);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Consultations & Intake"
        description="Bookings from celawllp.com. Confirm, reschedule, assign an advocate, or convert directly into a Client & Matter."
      />

      <Tabs defaultValue="inbox">
        <TabsList>
          <TabsTrigger value="inbox">Consultation Requests</TabsTrigger>
          <TabsTrigger value="availability">Advocate Availability</TabsTrigger>
        </TabsList>

        <TabsContent value="inbox" className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-2">
            {["pending", "confirmed", "rescheduled", "completed", "cancelled", "all"].map((st) => (
              <Button
                key={st}
                size="sm"
                variant={statusFilter === st ? "default" : "outline"}
                className="capitalize"
                onClick={() => setStatusFilter(st)}
              >
                {st}
              </Button>
            ))}
          </div>

          {q.isLoading ? (
            <LoadingState />
          ) : q.error ? (
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          ) : (
            <DataTable
              rows={rows}
              getId={(r) => r.id}
              searchText={(r) => [r.client_name, r.client_email, r.client_phone, r.practice_area, r.notes ?? ""].join(" ")}
              emptyTitle="No consultations in this view"
              emptyDescription="New bookings from celawllp.com/contact will appear here automatically."
              columns={[
                {
                  key: "client",
                  header: "Prospective Client",
                  cell: (r) => (
                    <div>
                      <p className="font-medium">{r.client_name}</p>
                      <p className="text-xs text-muted-foreground">
                        {r.client_email} · {r.client_phone}
                      </p>
                    </div>
                  ),
                },
                { key: "area", header: "Practice Area", cell: (r) => matterTypeLabel(r.practice_area) },
                {
                  key: "slot",
                  header: "Preferred Slot",
                  cell: (r) => (
                    <span>
                      {formatDate(r.preferred_date)} · {r.preferred_time}
                    </span>
                  ),
                },
                {
                  key: "adv",
                  header: "Assigned Advocate",
                  cell: (r) => (
                    <select
                      aria-label="Assign advocate"
                      className="rounded-md border bg-transparent px-2 py-1 text-xs"
                      value={r.assigned_advocate ?? ""}
                      onChange={(e) =>
                        updateConsultation.mutate({
                          id: r.id,
                          patch: { assigned_advocate: e.target.value || null },
                        })
                      }
                    >
                      <option value="">Unassigned</option>
                      {advocates.data?.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.full_name}
                        </option>
                      ))}
                    </select>
                  ),
                },
                { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
                {
                  key: "act",
                  header: "",
                  cell: (r) => (
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      {r.status === "pending" && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={updateConsultation.isPending}
                          onClick={() =>
                            updateConsultation.mutate({
                              id: r.id,
                              patch: { status: "confirmed", confirmed_at: new Date().toISOString() },
                              emailNotice: {
                                template: "consultation-confirmed",
                                to: r.client_email,
                                clientName: r.client_name,
                                practiceArea: matterTypeLabel(r.practice_area),
                                preferredDate: r.preferred_date,
                                preferredTime: r.preferred_time,
                              },
                            })
                          }
                        >
                          <Check className="h-3.5 w-3.5" /> Confirm
                        </Button>
                      )}
                      {r.status !== "cancelled" && r.status !== "completed" && (
                        <>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Reschedule"
                            onClick={() =>
                              setRescheduleTarget({
                                id: r.id,
                                client_name: r.client_name,
                                client_email: r.client_email,
                                practice_area: r.practice_area,
                                preferred_date: r.preferred_date,
                                preferred_time: r.preferred_time,
                              })
                            }
                          >
                            <CalendarClock className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Cancel consultation"
                            onClick={() =>
                              updateConsultation.mutate({
                                id: r.id,
                                patch: { status: "cancelled" },
                                emailNotice: {
                                  template: "consultation-cancelled",
                                  to: r.client_email,
                                  clientName: r.client_name,
                                  practiceArea: matterTypeLabel(r.practice_area),
                                  preferredDate: r.preferred_date,
                                  preferredTime: r.preferred_time,
                                },
                              })
                            }
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </>
                      )}
                      {!r.converted_matter_id && r.status !== "cancelled" ? (
                        <Button
                          size="sm"
                          onClick={() => {
                            setConvertTarget({
                              id: r.id,
                              client_name: r.client_name,
                              practice_area: r.practice_area,
                              assigned_advocate: r.assigned_advocate,
                            });
                            setMatterTitle(`${r.client_name} — ${matterTypeLabel(r.practice_area)}`);
                          }}
                        >
                          <ArrowRightCircle className="h-3.5 w-3.5" /> Convert
                        </Button>
                      ) : r.converted_matter_id ? (
                        <Link
                          to="/matters/$matterId"
                          params={{ matterId: r.converted_matter_id }}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          View matter &rarr;
                        </Link>
                      ) : null}
                      {me?.isAdmin && (
                        <ConfirmDialog
                          title="Delete consultation?"
                          description="This permanently removes this booking request."
                          confirmLabel="Delete"
                          onConfirm={() => removeCons.mutate(r.id)}
                          trigger={
                            <Button size="icon" variant="ghost" aria-label="Delete consultation">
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
        </TabsContent>

        <TabsContent value="availability" className="mt-4 space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted-foreground">Weekly consultation hours published to celawllp.com/contact.</p>
            <FormDialog
              open={availOpen}
              onOpenChange={setAvailOpen}
              title="Add availability window"
              busy={addAvail.isPending}
              onSubmit={() => addAvail.mutate()}
              trigger={
                <Button>
                  <Plus className="h-4 w-4" /> Add slot
                </Button>
              }
            >
              <Field label="Advocate">
                <select
                  className={selectClass}
                  value={availForm.advocate_id}
                  onChange={(e) => setAvailForm({ ...availForm, advocate_id: e.target.value })}
                >
                  <option value="">Myself</option>
                  {advocates.data?.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.full_name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Day of week">
                <select
                  className={selectClass}
                  value={availForm.day_of_week}
                  onChange={(e) => setAvailForm({ ...availForm, day_of_week: e.target.value })}
                >
                  {DAYS.map((day, idx) => (
                    <option key={day} value={idx}>
                      {day}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Start time">
                  <Input
                    type="time"
                    value={availForm.start_time}
                    onChange={(e) => setAvailForm({ ...availForm, start_time: e.target.value })}
                  />
                </Field>
                <Field label="End time">
                  <Input type="time" value={availForm.end_time} onChange={(e) => setAvailForm({ ...availForm, end_time: e.target.value })} />
                </Field>
              </div>
            </FormDialog>
          </div>

          {availability.isLoading ? (
            <LoadingState />
          ) : availability.error ? (
            <ErrorState error={availability.error} onRetry={() => availability.refetch()} />
          ) : (
            <DataTable
              rows={availability.data ?? []}
              getId={(r) => r.id}
              searchText={(r) => [r.advocate?.full_name ?? "", DAYS[r.day_of_week] ?? ""].join(" ")}
              emptyTitle="No availability slots defined"
              emptyDescription="Add weekly consultation windows for firm advocates."
              columns={[
                { key: "adv", header: "Advocate", cell: (r) => r.advocate?.full_name ?? "—" },
                { key: "day", header: "Day", cell: (r) => DAYS[r.day_of_week] ?? "—" },
                {
                  key: "hrs",
                  header: "Hours (Nairobi)",
                  cell: (r) => (
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                      <Clock className="h-3.5 w-3.5" />
                      {r.start_time.slice(0, 5)} – {r.end_time.slice(0, 5)}
                    </span>
                  ),
                },
                {
                  key: "del",
                  header: "",
                  cell: (r) => (
                    <Button size="icon" variant="ghost" aria-label="Remove slot" onClick={() => removeAvail.mutate(r.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </TabsContent>
      </Tabs>

      {/* Reschedule Dialog */}
      <FormDialog
        open={!!rescheduleTarget}
        onOpenChange={(o) => !o && setRescheduleTarget(null)}
        title="Reschedule consultation"
        submitLabel="Save & notify client"
        busy={updateConsultation.isPending}
        onSubmit={() => {
          if (!rescheduleTarget) return;
          updateConsultation.mutate({
            id: rescheduleTarget.id,
            patch: {
              status: "rescheduled",
              preferred_date: rescheduleTarget.preferred_date,
              preferred_time: rescheduleTarget.preferred_time,
            },
            emailNotice: {
              template: "consultation-rescheduled",
              to: rescheduleTarget.client_email,
              clientName: rescheduleTarget.client_name,
              practiceArea: matterTypeLabel(rescheduleTarget.practice_area),
              preferredDate: rescheduleTarget.preferred_date,
              preferredTime: rescheduleTarget.preferred_time,
            },
          });
        }}
      >
        {rescheduleTarget && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="New date *">
              <Input
                type="date"
                value={rescheduleTarget.preferred_date}
                onChange={(e) => setRescheduleTarget({ ...rescheduleTarget, preferred_date: e.target.value })}
              />
            </Field>
            <Field label="New time *">
              <Input
                value={rescheduleTarget.preferred_time}
                onChange={(e) => setRescheduleTarget({ ...rescheduleTarget, preferred_time: e.target.value })}
                placeholder="e.g. 10:00 AM"
              />
            </Field>
          </div>
        )}
      </FormDialog>

      {/* 1-Click Convert to Client & Matter Dialog */}
      <FormDialog
        open={!!convertTarget}
        onOpenChange={(o) => !o && setConvertTarget(null)}
        title="Convert consultation to Client & Matter"
        submitLabel="Create Client & Matter"
        busy={convert.isPending}
        onSubmit={() => {
          if (!matterTitle.trim()) return toast.error("Enter a matter title.");
          convert.mutate();
        }}
      >
        {convertTarget && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Creates (or matches by email) a Client record for <strong>{convertTarget.client_name}</strong> and opens a new{" "}
              <strong>{matterTypeLabel(convertTarget.practice_area)}</strong> matter.
            </p>
            <Field label="Client type">
              <select
                className={selectClass}
                value={clientType}
                onChange={(e) => setClientType(e.target.value as "individual" | "company")}
              >
                <option value="individual">Individual</option>
                <option value="company">Company</option>
              </select>
            </Field>
            <Field label="Matter title *">
              <Input value={matterTitle} onChange={(e) => setMatterTitle(e.target.value)} />
            </Field>
          </div>
        )}
      </FormDialog>
    </div>
  );
}
