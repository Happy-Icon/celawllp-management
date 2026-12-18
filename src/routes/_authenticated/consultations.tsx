import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { toast } from "sonner";
import {
  ArrowRightCircle,
  CalendarClock,
  Check,
  Clock,
  MoreHorizontal,
  Plus,
  Trash2,
  Video,
  X,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { TablesUpdate } from "@/integrations/supabase/types";
import { PageHeader, LoadingState, ErrorState } from "@/components/app/states";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { FormDialog, Field, selectClass } from "@/components/app/form-dialog";
import { CalendarConflictBanner } from "@/components/app/calendar-conflict-banner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errMsg } from "@/lib/queries";
import { formatDate } from "@/lib/format";
import { matterTypeLabel } from "@/lib/charge-categories";
import { useCurrentUser } from "@/hooks/use-current-user";
import { notifyConsultationUpdate } from "@/lib/notifications.functions";
import { syncCalendarEntity } from "@/lib/google-calendar.functions";

export const Route = createFileRoute("/_authenticated/consultations")({
  head: () => ({
    meta: [
      { title: "Consultations & Intake — C & E Law LLP" },
      {
        name: "description",
        content:
          "Manage public consultation bookings, advocate availability, and convert inquiries into clients and matters.",
      },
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
  const syncCal = useServerFn(syncCalendarEntity);

  const [activeTab, setActiveTab] = useState("inbox");
  const [statusFilter, setStatusFilter] = useState("all");
  const [confirmTarget, setConfirmTarget] = useState<{
    id: string;
    client_name: string;
    client_email: string;
    practice_area: string;
    preferred_date: string;
    preferred_time: string;
    assigned_advocate: string;
    includeClientInvite: boolean;
  } | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<{
    id: string;
    client_name: string;
    client_email: string;
    practice_area: string;
    preferred_date: string;
    preferred_time: string;
    assigned_advocate: string | null;
    includeClientInvite: boolean;
  } | null>(null);
  const [convertTarget, setConvertTarget] = useState<{
    id: string;
    client_name: string;
    practice_area: string;
    practice_area_label?: string | null;
    assigned_advocate: string;
    originallyAssigned: boolean;
  } | null>(null);
  const [matterTitle, setMatterTitle] = useState("");
  const [clientType, setClientType] = useState<"individual" | "company">("individual");
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  // Availability form state
  const [availOpen, setAvailOpen] = useState(false);
  const [availForm, setAvailForm] = useState({
    advocate_id: "",
    day_of_week: "1",
    start_time: "09:00",
    end_time: "17:00",
  });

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
    staleTime: 5 * 60_000,
    queryKey: ["advocates"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_advocates");
      if (error) throw error;
      return data ?? [];
    },
  });

  const availability = useQuery({
    // Only fetched when the availability tab is actually opened — previously
    // it loaded on every entry to this page, delaying the inbox.
    enabled: activeTab === "availability",
    staleTime: 5 * 60_000,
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
    qc.invalidateQueries({ queryKey: ["google-calendar-status"] });
  };

  const updateConsultation = useMutation({
    mutationFn: async (payload: {
      id: string;
      patch: TablesUpdate<"consultations">;
      includeClientInvite?: boolean;
      emailNotice?: {
        template: "consultation-confirmed" | "consultation-rescheduled" | "consultation-cancelled";
      };
    }) => {
      const { error } = await supabase
        .from("consultations")
        .update(payload.patch)
        .eq("id", payload.id);
      if (error) throw error;

      const syncRes = await syncCal({
        data: {
          entityType: "consultation",
          entityId: payload.id,
          includeClientInvite: payload.includeClientInvite,
          appOrigin: window.location.origin,
        },
      }).catch(() => ({ synced: false, meetUrl: null }));

      if (payload.emailNotice) {
        await sendNotice({
          data: {
            consultationId: payload.id,
            template: payload.emailNotice.template,
            meetUrl: syncRes?.meetUrl ?? undefined,
          },
        }).catch(() => {});
      }
    },
    onSuccess: () => {
      toast.success("Consultation updated");
      refresh();
      setConfirmTarget(null);
      setRescheduleTarget(null);
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const convert = useMutation({
    mutationFn: async () => {
      if (!convertTarget) return null;
      const responsibleAdvocateId =
        convertTarget.assigned_advocate || (!me?.isAdmin ? (me?.user.id ?? "") : "");
      if (!responsibleAdvocateId) {
        throw new Error("Select a responsible lawyer before converting.");
      }
      if (me?.isAdmin && !convertTarget.originallyAssigned) {
        const { error: assignErr } = await supabase
          .from("consultations")
          .update({ assigned_advocate: responsibleAdvocateId })
          .eq("id", convertTarget.id);
        if (assignErr) throw assignErr;
      }
      const { data, error } = await supabase.rpc("convert_consultation_to_matter", {
        _consultation_id: convertTarget.id,
        _matter_title: matterTitle.trim(),
        _client_type: clientType,
        _responsible_advocate: responsibleAdvocateId,
      });
      if (error) throw error;
      await syncCal({
        data: {
          entityType: "consultation",
          entityId: convertTarget.id,
          appOrigin: window.location.origin,
        },
      }).catch(() => {});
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
        if (import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true") {
          navigate({ to: "/workspace", search: { tab: "files" } });
        } else {
          navigate({ to: "/matters/$matterId", params: { matterId: res.matter_id } });
        }
      }
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const removeCons = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("consultations").delete().eq("id", id);
      if (error) throw error;
      await syncCal({
        data: { entityType: "consultation", entityId: id, appOrigin: window.location.origin },
      }).catch(() => {});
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

  const allRows = q.data ?? [];
  const rows = allRows.filter((r) => statusFilter === "all" || r.status === statusFilter);
  const statusCounts: Record<string, number> = {
    all: allRows.length,
    pending: 0,
    confirmed: 0,
    rescheduled: 0,
    completed: 0,
    cancelled: 0,
  };
  for (const r of allRows) {
    if (r.status in statusCounts) {
      statusCounts[r.status] = (statusCounts[r.status] ?? 0) + 1;
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Consultations & Intake"
        description="Bookings from celawllp.com. Confirm, reschedule, assign an advocate, or convert directly into a Client & Matter."
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="inbox">Consultation Requests</TabsTrigger>
          <TabsTrigger value="availability">Advocate Availability</TabsTrigger>
        </TabsList>

        <TabsContent value="inbox" className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-2">
            {(["all", "pending", "confirmed", "rescheduled", "completed", "cancelled"] as const).map(
              (st) => (
                <Button
                  key={st}
                  size="sm"
                  variant={statusFilter === st ? "default" : "outline"}
                  className="capitalize"
                  onClick={() => setStatusFilter(st)}
                >
                  {st}{" "}
                  <span className="ml-1 text-xs opacity-75 tabular-nums">
                    ({statusCounts[st] ?? 0})
                  </span>
                </Button>
              ),
            )}
          </div>

          {q.isLoading ? (
            <LoadingState />
          ) : q.error ? (
            <ErrorState error={q.error} onRetry={() => q.refetch()} />
          ) : (
            <DataTable
              rows={rows}
              getId={(r) => r.id}
              searchText={(r) =>
                [
                  r.client_name,
                  r.client_email,
                  r.client_phone,
                  r.practice_area,
                  r.notes ?? "",
                ].join(" ")
              }
              emptyTitle="No consultations in this view"
              emptyDescription="New bookings from celawllp.com/contact will appear here automatically."
              columns={[
                {
                  key: "client",
                  header: "Prospective Client",
                  cell: (r) => (
                    <div className="max-w-xs">
                      <p className="font-medium">{r.client_name}</p>
                      <p className="text-xs text-muted-foreground">
                        {r.client_email} · {r.client_phone}
                      </p>
                      {r.notes && (
                        <p
                          className="mt-1 line-clamp-2 text-xs text-muted-foreground"
                          title={r.notes}
                        >
                          {r.notes}
                        </p>
                      )}
                    </div>
                  ),
                },
                {
                  key: "area",
                  header: "Practice Area",
                  cell: (r) => r.practice_area_label || matterTypeLabel(r.practice_area),
                },
                {
                  key: "slot",
                  header: "Preferred Slot",
                  cell: (r) => (
                    <div className="space-y-0.5 tabular-nums">
                      <span>
                        {formatDate(r.preferred_date)} · {r.preferred_time}
                      </span>
                      {r.google_meet_url && (
                        <div>
                          <a
                            href={r.google_meet_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                          >
                            <Video className="h-3 w-3" /> Google Meet
                          </a>
                        </div>
                      )}
                    </div>
                  ),
                },
                {
                  key: "adv",
                  header: "Assigned Advocate",
                  cell: (r) =>
                    me?.isAdmin ? (
                      <select
                        aria-label="Assign advocate"
                        className={`${selectClass} h-8 w-44 bg-card px-2.5 text-xs`}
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
                    ) : (
                      <span className="text-xs">
                        {(r.advocate as { full_name?: string } | null)?.full_name ??
                          "Assigned to you"}
                      </span>
                    ),
                },
                { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
                {
                  key: "act",
                  header: "",
                  className: "text-right",
                  cell: (r) => {
                    const hasOverflow =
                      (r.status !== "cancelled" && r.status !== "completed") || Boolean(me?.isAdmin);
                    return (
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {r.status === "pending" && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={updateConsultation.isPending}
                            onClick={() =>
                              setConfirmTarget({
                                id: r.id,
                                client_name: r.client_name,
                                client_email: r.client_email,
                                practice_area: r.practice_area,
                                preferred_date: r.preferred_date,
                                preferred_time: r.preferred_time,
                                assigned_advocate:
                                  r.assigned_advocate ?? advocates.data?.[0]?.id ?? "",
                                includeClientInvite: false,
                              })
                            }
                          >
                            <Check className="h-3.5 w-3.5" /> Confirm
                          </Button>
                        )}
                        {!r.converted_matter_id && r.status !== "cancelled" ? (
                          <Button
                            size="sm"
                            onClick={() => {
                              const defaultLawyer =
                                r.assigned_advocate ??
                                (!me?.isAdmin ? me?.user.id : advocates.data?.[0]?.id) ??
                                "";
                              setConvertTarget({
                                id: r.id,
                                client_name: r.client_name,
                                practice_area: r.practice_area,
                                practice_area_label: r.practice_area_label,
                                assigned_advocate: defaultLawyer,
                                originallyAssigned: Boolean(r.assigned_advocate),
                              });
                              setMatterTitle(
                                `${r.client_name} — ${r.practice_area_label || matterTypeLabel(r.practice_area)}`,
                              );
                            }}
                          >
                            <ArrowRightCircle className="h-3.5 w-3.5" /> Convert
                          </Button>
                        ) : r.converted_matter_id ? (
                          import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true" ? (
                            <Link
                              to="/workspace"
                              search={{ tab: "files" }}
                              className="text-xs font-medium text-primary hover:underline"
                            >
                              View in Files &rarr;
                            </Link>
                          ) : (
                            <Link
                              to="/matters/$matterId"
                              params={{ matterId: r.converted_matter_id }}
                              className="text-xs font-medium text-primary hover:underline"
                            >
                              View matter &rarr;
                            </Link>
                          )
                        ) : null}
                        {hasOverflow && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-8 w-8 px-0"
                                aria-label="More consultation actions"
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {r.status !== "cancelled" && r.status !== "completed" && (
                                <>
                                  <DropdownMenuItem
                                    onClick={() =>
                                      setRescheduleTarget({
                                        id: r.id,
                                        client_name: r.client_name,
                                        client_email: r.client_email,
                                        practice_area: r.practice_area,
                                        preferred_date: r.preferred_date,
                                        preferred_time: r.preferred_time,
                                        assigned_advocate: r.assigned_advocate,
                                        includeClientInvite: Boolean(r.google_meet_url),
                                      })
                                    }
                                  >
                                    <CalendarClock className="h-4 w-4" /> Reschedule
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    onClick={() =>
                                      updateConsultation.mutate({
                                        id: r.id,
                                        patch: { status: "cancelled" },
                                        emailNotice: {
                                          template: "consultation-cancelled",
                                        },
                                      })
                                    }
                                  >
                                    <X className="h-4 w-4" /> Cancel consultation
                                  </DropdownMenuItem>
                                </>
                              )}
                              {me?.isAdmin && (
                                <>
                                  {r.status !== "cancelled" && r.status !== "completed" && (
                                    <DropdownMenuSeparator />
                                  )}
                                  <DropdownMenuItem
                                    className="text-destructive focus:text-destructive"
                                    onClick={() => setDeleteTargetId(r.id)}
                                  >
                                    <Trash2 className="h-4 w-4" /> Delete consultation
                                  </DropdownMenuItem>
                                </>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </div>
                    );
                  },
                },
              ]}
            />
          )}
        </TabsContent>

        <TabsContent value="availability" className="mt-4 space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              Weekly consultation hours published to celawllp.com/contact.
            </p>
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
                  <Input
                    type="time"
                    value={availForm.end_time}
                    onChange={(e) => setAvailForm({ ...availForm, end_time: e.target.value })}
                  />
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
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Remove slot"
                      onClick={() => removeAvail.mutate(r.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </TabsContent>
      </Tabs>

      {/* Confirm Consultation Dialog */}
      <FormDialog
        open={!!confirmTarget}
        onOpenChange={(o) => !o && setConfirmTarget(null)}
        title="Confirm consultation"
        submitLabel="Confirm & notify client"
        busy={updateConsultation.isPending}
        onSubmit={() => {
          if (!confirmTarget) return;
          const advName = advocates.data?.find(
            (a) => a.id === confirmTarget.assigned_advocate,
          )?.full_name;
          updateConsultation.mutate({
            id: confirmTarget.id,
            patch: {
              status: "confirmed",
              confirmed_at: new Date().toISOString(),
              assigned_advocate: confirmTarget.assigned_advocate || null,
            },
            includeClientInvite: confirmTarget.includeClientInvite,
            emailNotice: {
              template: "consultation-confirmed",
            },
          });
        }}
      >
        {confirmTarget && (
          <div className="space-y-4">
            <div className="rounded-md border bg-muted/20 p-3 text-sm">
              <p className="font-medium">{confirmTarget.client_name}</p>
              <p className="text-xs text-muted-foreground">
                {matterTypeLabel(confirmTarget.practice_area)} ·{" "}
                {formatDate(confirmTarget.preferred_date)} at {confirmTarget.preferred_time}
              </p>
            </div>
            <Field label="Assigned advocate">
              <select
                className={selectClass}
                value={confirmTarget.assigned_advocate}
                onChange={(e) =>
                  setConfirmTarget({ ...confirmTarget, assigned_advocate: e.target.value })
                }
              >
                <option value="">Unassigned</option>
                {advocates.data?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.full_name}
                  </option>
                ))}
              </select>
            </Field>
            <CalendarConflictBanner
              advocateId={confirmTarget.assigned_advocate || null}
              dateStr={confirmTarget.preferred_date}
              timeStr={confirmTarget.preferred_time}
              durationMinutes={60}
            />
            <label className="flex items-start gap-2.5 rounded-md border p-3 text-sm cursor-pointer">
              <Checkbox
                checked={confirmTarget.includeClientInvite}
                onCheckedChange={(checked) =>
                  setConfirmTarget({ ...confirmTarget, includeClientInvite: Boolean(checked) })
                }
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">Add Google Meet link &amp; send calendar invite</span>
                <span className="block text-xs text-muted-foreground">
                  Generates a Google Meet link and invites {confirmTarget.client_email} via Google
                  Calendar (leave unchecked for in-person appointments).
                </span>
              </span>
            </label>
          </div>
        )}
      </FormDialog>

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
            includeClientInvite: rescheduleTarget.includeClientInvite,
            emailNotice: {
              template: "consultation-rescheduled",
            },
          });
        }}
      >
        {rescheduleTarget && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="New date *">
                <Input
                  type="date"
                  value={rescheduleTarget.preferred_date}
                  onChange={(e) =>
                    setRescheduleTarget({ ...rescheduleTarget, preferred_date: e.target.value })
                  }
                />
              </Field>
              <Field label="New time *">
                <Input
                  value={rescheduleTarget.preferred_time}
                  onChange={(e) =>
                    setRescheduleTarget({ ...rescheduleTarget, preferred_time: e.target.value })
                  }
                  placeholder="e.g. 10:00 AM"
                />
              </Field>
            </div>
            <CalendarConflictBanner
              advocateId={rescheduleTarget.assigned_advocate}
              dateStr={rescheduleTarget.preferred_date}
              timeStr={rescheduleTarget.preferred_time}
              durationMinutes={60}
            />
            <label className="flex items-start gap-2.5 rounded-md border p-3 text-sm cursor-pointer">
              <Checkbox
                checked={rescheduleTarget.includeClientInvite}
                onCheckedChange={(checked) =>
                  setRescheduleTarget({
                    ...rescheduleTarget,
                    includeClientInvite: Boolean(checked),
                  })
                }
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">
                  Include Google Meet link &amp; send calendar invite
                </span>
                <span className="block text-xs text-muted-foreground">
                  Sends the updated slot and Google Meet link to {rescheduleTarget.client_email}.
                </span>
              </span>
            </label>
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
          if (!convertTarget?.assigned_advocate) {
            return toast.error("Select a responsible lawyer for this file.");
          }
          convert.mutate();
        }}
      >
        {convertTarget && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Creates (or matches by email) a Client record for{" "}
              <strong>{convertTarget.client_name}</strong> and opens a new{" "}
              <strong>
                {convertTarget.practice_area_label || matterTypeLabel(convertTarget.practice_area)}
              </strong>{" "}
              file.
            </p>
            <Field label="Responsible lawyer *">
              <select
                className={selectClass}
                value={convertTarget.assigned_advocate}
                disabled={!me?.isAdmin}
                onChange={(e) =>
                  setConvertTarget({ ...convertTarget, assigned_advocate: e.target.value })
                }
              >
                <option value="">Select responsible lawyer</option>
                {advocates.data?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.full_name}
                  </option>
                ))}
              </select>
            </Field>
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

      <AlertDialog
        open={Boolean(deleteTargetId)}
        onOpenChange={(open) => !open && setDeleteTargetId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete consultation?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes this booking request from the intake log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleteTargetId) removeCons.mutate(deleteTargetId);
                setDeleteTargetId(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
