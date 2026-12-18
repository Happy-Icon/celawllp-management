import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Calendar,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FilePenLine,
  History,
  List,
  MoreHorizontal,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { CalendarConflictBanner } from "@/components/app/calendar-conflict-banner";
import { FormDrawer } from "@/components/app/form-drawer";
import { selectClass } from "@/components/app/form-dialog";
import { ErrorState, LoadingState, PageHeader } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import {
  CorrectionRequestDialog,
  type CorrectionEditableField,
} from "@/components/app/workspace/correction-request-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { downloadGeneratedPdf } from "@/lib/pdf-client";
import { formatDateTime, toNairobiIso } from "@/lib/format";
import { generateWorkspaceReportPdf } from "@/server/modules/reports.functions";
import type { MatterRegisterRow } from "@/server/management-db.server";
import { listCategoryStages } from "@/server/modules/file-register.functions";
import {
  cancelCourtDiaryEvent,
  createCourtDiaryEvent,
  listAttendanceFeeTasks,
  listCourtAttendanceHistory,
  listCourtDiary,
  recordCourtAttendance,
  rescheduleCourtDiaryEvent,
} from "@/server/modules/court-diary.functions";

type Outcome = "proceeded" | "adjourned" | "mentioned";

export function CourtDiaryPanel({
  matters,
  lawyerFilter,
  canAccessFinance,
  isAdmin = false,
  onInspectMatter,
  onOpenLedger,
}: {
  matters: MatterRegisterRow[];
  lawyerFilter: string;
  canAccessFinance: boolean;
  isAdmin?: boolean;
  onInspectMatter: (matterId: string) => void;
  onOpenLedger?: (matterId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "upcoming" | "past" | "cancelled">(
    "all",
  );
  const [viewMode, setViewMode] = useState<"list" | "calendar">("list");
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  });
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [diaryTab, setDiaryTab] = useState("diary");

  const [matterId, setMatterId] = useState("");
  const [scheduledLocal, setScheduledLocal] = useState("");
  const [court, setCourt] = useState("");
  const [venue, setVenue] = useState("");
  const [purpose, setPurpose] = useState("");
  const [expectedStage, setExpectedStage] = useState("");
  const [expectedAction, setExpectedAction] = useState("");
  const [externalCaseNumber, setExternalCaseNumber] = useState("");

  const [activeAttendanceRow, setActiveAttendanceRow] = useState<{
    attendance_id: string;
    matter_number: string;
    purpose: string;
  } | null>(null);
  const [historyAttendanceId, setHistoryAttendanceId] = useState<string | null>(null);
  const [rescheduleTargetRow, setRescheduleTargetRow] = useState<{
    attendance_id: string;
    matter_number: string;
  } | null>(null);
  const [rescheduleLocal, setRescheduleLocal] = useState("");
  const [rescheduleCourt, setRescheduleCourt] = useState("");
  const [rescheduleVenue, setRescheduleVenue] = useState("");
  const [reschedulePurpose, setReschedulePurpose] = useState("");
  const [rescheduleExpectedStage, setRescheduleExpectedStage] = useState("");
  const [rescheduleExpectedAction, setRescheduleExpectedAction] = useState("");
  const [rescheduleReason, setRescheduleReason] = useState("");
  const [cancelTargetRow, setCancelTargetRow] = useState<{
    attendance_id: string;
    matter_number: string;
  } | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [correctionTarget, setCorrectionTarget] = useState<{
    matterId: string;
    entityType: "court_event" | "court_attendance";
    entityId: string;
    title: string;
    fields: CorrectionEditableField[];
  } | null>(null);
  const [outcome, setOutcome] = useState<Outcome>("proceeded");
  const [directions, setDirections] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [nextScheduledLocal, setNextScheduledLocal] = useState("");
  const [note, setNote] = useState("");

  const diaryQuery = useQuery({
    queryKey: ["workspace-court-diary", search, lawyerFilter],
    queryFn: () =>
      listCourtDiary({
        data: { search, responsibleAdvocate: lawyerFilter || null },
      }),
  });

  const historyQuery = useQuery({
    queryKey: ["workspace-attendance-history", historyAttendanceId],
    queryFn: () => listCourtAttendanceHistory({ data: { attendanceId: historyAttendanceId! } }),
    enabled: Boolean(historyAttendanceId),
  });

  const feeTasksQuery = useQuery({
    queryKey: ["workspace-attendance-fee-tasks", lawyerFilter],
    queryFn: () =>
      listAttendanceFeeTasks({ data: { responsibleAdvocate: lawyerFilter || null } }),
    enabled: canAccessFinance,
  });

  const selectedMatter = useMemo(
    () => matters.find((m) => m.id === matterId) ?? null,
    [matters, matterId],
  );

  const selectedCategoryStagesQuery = useQuery({
    queryKey: ["workspace-matter-stages", selectedMatter?.category_code],
    queryFn: () =>
      listCategoryStages({ data: { categoryCode: selectedMatter!.category_code! } }),
    enabled: Boolean(selectedMatter?.category_code),
  });
  const scheduledStartIso = useMemo(() => {
    if (!scheduledLocal) return undefined;
    try {
      return toNairobiIso(scheduledLocal);
    } catch {
      return undefined;
    }
  }, [scheduledLocal]);
  const canEnterInitialCaseNumber =
    (selectedMatter?.matter_type === "litigation" ||
      selectedMatter?.matter_type === "family" ||
      selectedMatter?.category_code === "civil_litigation" ||
      selectedMatter?.category_code === "criminal_litigation" ||
      selectedMatter?.category_code === "family_law" ||
      selectedMatter?.category_code === "employment_labour" ||
      selectedMatter?.category_code === "succession_probate") &&
    !selectedMatter?.external_case_number;

  const diaryRows = useMemo(() => {
    const raw = diaryQuery.data ?? [];
    const nowMs = Date.now();
    return raw.filter((row) => {
      if (statusFilter === "cancelled") return row.status === "cancelled";
      if (statusFilter === "upcoming") {
        return row.status === "scheduled" && new Date(row.scheduled_at).getTime() >= nowMs;
      }
      if (statusFilter === "past") {
        return row.status !== "cancelled" && new Date(row.scheduled_at).getTime() < nowMs;
      }
      return true;
    });
  }, [diaryQuery.data, statusFilter]);

  const calendarCells = useMemo(() => {
    const year = calendarMonth.getUTCFullYear();
    const month = calendarMonth.getUTCMonth();
    const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const eventsByDate = new Map<string, NonNullable<typeof diaryRows>>();
    for (const row of diaryRows ?? []) {
      const d = new Date(row.scheduled_at);
      const dateKey = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Nairobi",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(d);
      const existing = eventsByDate.get(dateKey) ?? [];
      existing.push(row);
      eventsByDate.set(dateKey, existing);
    }
    const cells: Array<{
      dateKey: string | null;
      day: number | null;
      events: NonNullable<typeof diaryRows>;
    }> = [];
    for (let i = 0; i < firstWeekday; i += 1) {
      cells.push({ dateKey: null, day: null, events: [] });
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      cells.push({ dateKey: key, day, events: eventsByDate.get(key) ?? [] });
    }
    return cells;
  }, [calendarMonth, diaryRows]);

  const scheduleMutation = useMutation({
    mutationFn: createCourtDiaryEvent,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-court-diary"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-matters"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-attendance-fee-tasks"] }),
      ]);
      setScheduleOpen(false);
      setScheduledLocal("");
      setCourt("");
      setVenue("");
      setPurpose("");
      setExpectedStage("");
      setExpectedAction("");
      setExternalCaseNumber("");
      toast.success("Court appearance scheduled.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not schedule court appearance.");
    },
  });

  const attendanceMutation = useMutation({
    mutationFn: recordCourtAttendance,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-court-diary"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-attendance-history"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-notifications"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-attendance-fee-tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
      ]);
      setActiveAttendanceRow(null);
      setDirections("");
      setNextAction("");
      setNextScheduledLocal("");
      setNote("");
      toast.success("Court attendance recorded and responsible lawyer notified.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not record attendance update.");
    },
  });

  const rescheduleMutation = useMutation({
    mutationFn: rescheduleCourtDiaryEvent,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-court-diary"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-notifications"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
      ]);
      setRescheduleTargetRow(null);
      setRescheduleReason("");
      toast.success("Court appearance rescheduled.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not reschedule court appearance.");
    },
  });

  const cancelMutation = useMutation({
    mutationFn: cancelCourtDiaryEvent,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-court-diary"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-notifications"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-attendance-fee-tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
      ]);
      setCancelTargetRow(null);
      setCancelReason("");
      toast.success("Court appearance cancelled.");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not cancel court appearance.");
    },
  });

  const exportPdfMutation = useMutation({
    mutationFn: async (
      params:
        | { reportType: "court_diary" }
        | { reportType: "court_attendance"; matterId: string },
    ) =>
      generateWorkspaceReportPdf({
        data:
          params.reportType === "court_diary"
            ? { reportType: "court_diary", lawyerId: lawyerFilter || null }
            : { reportType: "court_attendance", matterId: params.matterId },
      }),
    onSuccess: (res) => {
      downloadGeneratedPdf(res);
      toast.success(`Downloaded ${res.filename}`);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "PDF generation failed.");
    },
  });

  function submitSchedule() {
    let scheduledAt: string;
    try {
      scheduledAt = toNairobiIso(scheduledLocal);
    } catch {
      toast.error("Enter a valid court date and time.");
      return;
    }

    scheduleMutation.mutate({
      data: {
        matterId,
        scheduledAt,
        court: court || null,
        venue: venue || null,
        purpose,
        expectedStage: expectedStage || null,
        expectedAction,
        externalCaseNumber: canEnterInitialCaseNumber ? externalCaseNumber || null : null,
        requestId: crypto.randomUUID(),
      },
    });
  }

  function submitAttendance(attendanceId: string) {
    let nextScheduledAt: string | null = null;
    if (nextScheduledLocal) {
      try {
        nextScheduledAt = toNairobiIso(nextScheduledLocal);
      } catch {
        toast.error("Enter a valid next court date and time.");
        return;
      }
    }

    attendanceMutation.mutate({
      data: {
        attendanceId,
        outcome,
        directions: directions || null,
        nextAction: nextAction || null,
        nextScheduledAt,
        note,
        requestId: crypto.randomUUID(),
      },
    });
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Central Court Diary"
        description="Scoped to your authorized files. Attendance updates are append-only and automatically notify the responsible lawyer."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={exportPdfMutation.isPending}
              onClick={() => exportPdfMutation.mutate({ reportType: "court_diary" })}
            >
              <Download className="h-4 w-4" /> Diary PDF
            </Button>
            <Button type="button" size="sm" onClick={() => setScheduleOpen(true)}>
              <CalendarPlus className="h-4 w-4" /> Schedule Court Date
            </Button>
          </div>
        }
      />

      {diaryQuery.isError && (
        <ErrorState
          error={diaryQuery.error ?? new Error("Court diary could not be verified.")}
          onRetry={() => void diaryQuery.refetch()}
        />
      )}

      <Tabs value={diaryTab} onValueChange={setDiaryTab} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="diary">Court Diary</TabsTrigger>
            {canAccessFinance && (
              <TabsTrigger value="fees">
                Attendance Fee Tasks
                {(feeTasksQuery.data?.length ?? 0) > 0 && (
                  <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">
                    {feeTasksQuery.data?.length}
                  </span>
                )}
              </TabsTrigger>
            )}
          </TabsList>

          {diaryTab === "diary" && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="bg-card pr-8 pl-9"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search file, court, or station…"
                />
                {search && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="inline-flex rounded-md border bg-card p-0.5">
                <Button
                  type="button"
                  size="sm"
                  className="h-8 px-2.5"
                  variant={viewMode === "list" ? "secondary" : "ghost"}
                  onClick={() => setViewMode("list")}
                >
                  <List className="h-4 w-4" /> List
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-8 px-2.5"
                  variant={viewMode === "calendar" ? "secondary" : "ghost"}
                  onClick={() => setViewMode("calendar")}
                >
                  <Calendar className="h-4 w-4" /> Calendar
                </Button>
              </div>
            </div>
          )}
        </div>

        <TabsContent value="diary">
          <div className="mb-4 flex flex-wrap gap-1.5">
            {(
              [
                ["all", "All Events"],
                ["upcoming", "Upcoming"],
                ["past", "Past"],
                ["cancelled", "Cancelled"],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={statusFilter === key ? "default" : "outline"}
                onClick={() => setStatusFilter(key)}
              >
                {label}
              </Button>
            ))}
          </div>
          {diaryQuery.isLoading ? (
            <LoadingState label="Loading court diary…" />
          ) : viewMode === "calendar" ? (
            <div className="space-y-3 rounded-lg border bg-card p-4 shadow-card">
              <div className="flex items-center justify-between">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setCalendarMonth(
                      (prev) =>
                        new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() - 1, 1)),
                    )
                  }
                >
                  <ChevronLeft className="h-4 w-4" /> Prev
                </Button>
                <h3 className="text-sm font-semibold">
                  {calendarMonth.toLocaleString("en-US", {
                    month: "long",
                    year: "numeric",
                    timeZone: "UTC",
                  })}
                </h3>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setCalendarMonth(
                      (prev) =>
                        new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 1)),
                    )
                  }
                >
                  Next <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-muted-foreground">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                  <div key={d} className="py-1">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {calendarCells.map((cell, index) => (
                  <div
                    key={cell.dateKey ?? `empty-${index}`}
                    className="min-h-24 rounded border bg-background p-1.5 text-xs"
                  >
                    {cell.day && (
                      <>
                        <div className="font-semibold text-muted-foreground tabular-nums">
                          {cell.day}
                        </div>
                        <div className="mt-1 space-y-1">
                          {cell.events.map((ev) => (
                            <button
                              key={ev.attendance_id}
                              type="button"
                              onClick={() => onInspectMatter(ev.matter_id)}
                              className="block w-full truncate rounded bg-primary/10 px-1.5 py-0.5 text-left text-[11px] font-medium text-primary hover:bg-primary/20"
                              title={`${ev.matter_number} · ${ev.purpose} · ${ev.court ?? ""}`}
                            >
                              {ev.matter_number} · {ev.purpose}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {diaryRows.map((row) => (
                <article
                  key={row.attendance_id}
                  className="rounded-lg border bg-card p-4 text-sm shadow-card transition-colors hover:border-primary/40"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 font-semibold">
                        <span className="tabular-nums">{row.matter_number}</span>
                        <span className="text-muted-foreground">·</span>
                        <span>{row.purpose}</span>
                        <StatusBadge status={row.status} />
                        {row.outcome && <StatusBadge status={row.outcome} />}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Court Case: {row.external_case_number ?? "Not entered"} · Client:{" "}
                        {row.client_name} · Lawyer: {row.lawyer_name ?? "Assigned"}
                        {row.assigned_secretaries
                          ? ` · Secretary: ${row.assigned_secretaries}`
                          : ""}
                      </p>
                      <p className="text-xs tabular-nums text-foreground">
                        <Clock className="mr-1 inline h-3.5 w-3.5 text-muted-foreground" />
                        {formatDateTime(row.scheduled_at)}
                        {row.court ? ` · ${row.court}` : ""}
                        {row.venue ? ` (${row.venue})` : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Stage: {row.expected_stage ?? "Not set"} · Expected Action:{" "}
                        {row.expected_action ?? "—"}
                      </p>
                      {row.directions && (
                        <p className="text-xs text-foreground/90">
                          <strong>Latest Directions:</strong> {row.directions}
                          {row.next_scheduled_at
                            ? ` · Next date: ${formatDateTime(row.next_scheduled_at)}`
                            : ""}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {row.status === "scheduled" && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setActiveAttendanceRow({
                              attendance_id: row.attendance_id,
                              matter_number: row.matter_number,
                              purpose: row.purpose,
                            });
                            setOutcome("proceeded");
                            setDirections("");
                            setNextAction("");
                            setNextScheduledLocal("");
                            setNote("");
                          }}
                        >
                          Record Attendance
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onInspectMatter(row.matter_id)}
                      >
                        Open File
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 w-8 px-0"
                            aria-label="More court appearance actions"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onClick={() =>
                              setHistoryAttendanceId(
                                historyAttendanceId === row.attendance_id ? null : row.attendance_id,
                              )
                            }
                          >
                            <History className="h-4 w-4" />
                            {historyAttendanceId === row.attendance_id
                              ? "Hide History"
                              : "View Attendance History"}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={exportPdfMutation.isPending}
                            onClick={() =>
                              exportPdfMutation.mutate({
                                reportType: "court_attendance",
                                matterId: row.matter_id,
                              })
                            }
                          >
                            <Download className="h-4 w-4" /> Attendance PDF
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() =>
                              setCorrectionTarget({
                                matterId: row.matter_id,
                                entityType: "court_event",
                                entityId: row.attendance_id,
                                title: `${row.matter_number} Court Date`,
                                fields: [
                                  {
                                    key: "purpose",
                                    label: "Appearance Type",
                                    initialValue: row.purpose,
                                  },
                                  {
                                    key: "court",
                                    label: "Court Station",
                                    initialValue: row.court ?? "",
                                  },
                                  {
                                    key: "venue",
                                    label: "Courtroom",
                                    initialValue: row.venue ?? "",
                                  },
                                  {
                                    key: "expected_stage",
                                    label: "Expected Stage",
                                    initialValue: row.expected_stage ?? "",
                                  },
                                  {
                                    key: "expected_action",
                                    label: "Expected Action",
                                    initialValue: row.expected_action ?? "",
                                  },
                                ],
                              })
                            }
                          >
                            <FilePenLine className="h-4 w-4" /> Request Correction
                          </DropdownMenuItem>
                          {row.status === "scheduled" && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => {
                                  setRescheduleTargetRow({
                                    attendance_id: row.attendance_id,
                                    matter_number: row.matter_number,
                                  });
                                  setRescheduleCourt(row.court ?? "");
                                  setRescheduleVenue(row.venue ?? "");
                                  setReschedulePurpose(row.purpose);
                                  setRescheduleExpectedStage(row.expected_stage ?? "");
                                  setRescheduleExpectedAction(row.expected_action ?? "");
                                  setRescheduleLocal("");
                                  setRescheduleReason("");
                                }}
                              >
                                Reschedule Court Date
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onClick={() => {
                                  setCancelTargetRow({
                                    attendance_id: row.attendance_id,
                                    matter_number: row.matter_number,
                                  });
                                  setCancelReason("");
                                }}
                              >
                                Cancel Court Date
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>

                  {historyAttendanceId === row.attendance_id && (
                    <div className="mt-4 space-y-2 border-t pt-3 text-xs">
                      <p className="font-semibold">Dated Attendance History</p>
                      {historyQuery.isLoading && (
                        <LoadingState label="Loading attendance history…" compact />
                      )}
                      {(historyQuery.data ?? []).map((entry) => (
                        <div key={entry.id} className="rounded border bg-muted/20 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                            <StatusBadge status={entry.outcome} />
                            <span className="text-muted-foreground tabular-nums">
                              {formatDateTime(entry.occurred_at)} ·{" "}
                              {entry.actor_name ?? "Firm member"}
                            </span>
                          </div>
                          <p className="mt-1.5 text-foreground">{entry.note}</p>
                          {entry.directions && (
                            <p className="mt-0.5 text-muted-foreground">
                              Directions: {entry.directions}
                            </p>
                          )}
                          {entry.next_scheduled_at && (
                            <p className="mt-0.5 text-muted-foreground tabular-nums">
                              Next court date: {formatDateTime(entry.next_scheduled_at)} (
                              {entry.next_action ?? "Appearance"})
                            </p>
                          )}
                          <div className="mt-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() =>
                                setCorrectionTarget({
                                  matterId: row.matter_id,
                                  entityType: "court_attendance",
                                  entityId: entry.id,
                                  title: `${row.matter_number} Attendance Note`,
                                  fields: [
                                    {
                                      key: "outcome",
                                      label: "Outcome (proceeded/adjourned/mentioned)",
                                      initialValue: entry.outcome,
                                    },
                                    {
                                      key: "directions",
                                      label: "Court Directions",
                                      initialValue: entry.directions ?? "",
                                      multiline: true,
                                    },
                                    {
                                      key: "next_action",
                                      label: "Next Action",
                                      initialValue: entry.next_action ?? "",
                                    },
                                    {
                                      key: "note",
                                      label: "Attendance Notes",
                                      initialValue: entry.note,
                                      multiline: true,
                                    },
                                  ],
                                })
                              }
                            >
                              <FilePenLine className="h-3 w-3" /> Request Correction
                            </Button>
                          </div>
                        </div>
                      ))}
                      {!historyQuery.isLoading && (historyQuery.data?.length ?? 0) === 0 && (
                        <p className="text-muted-foreground">No attendance updates recorded yet.</p>
                      )}
                    </div>
                  )}
                </article>
              ))}
              {!diaryQuery.isLoading && diaryRows.length === 0 && (
                <p className="rounded-lg border border-dashed bg-card p-6 text-center text-sm text-muted-foreground">
                  No scheduled court appearances for your authorized files.
                </p>
              )}
            </div>
          )}
        </TabsContent>

        {canAccessFinance && (
          <TabsContent value="fees">
            <section className="space-y-3 rounded-lg border bg-card p-5 shadow-card">
              <div>
                <h3 className="text-base font-semibold">
                  Attendance Fee Tasks (Lawyer &amp; Admin)
                </h3>
                <p className="text-xs text-muted-foreground">
                  Per-attendance fees are visible only to the responsible lawyer and administrator.
                </p>
              </div>
              <div className="space-y-2">
                {feeTasksQuery.isLoading && (
                  <LoadingState label="Loading attendance fee tasks…" compact />
                )}
                {(feeTasksQuery.data ?? []).map((task) => (
                  <div
                    key={task.attendance_id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-xs"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium tabular-nums">
                          {task.matter_number} — {task.matter_title} ({task.matter_type})
                        </p>
                        {task.is_criminal_attendance_fee && (
                          <Badge variant="secondary" className="text-[10px]">
                            Criminal Per-Attendance Fee
                          </Badge>
                        )}
                      </div>
                      <p className="text-muted-foreground tabular-nums">
                        {task.purpose} · {formatDateTime(task.scheduled_at)}
                        {task.court ? ` · ${task.court}` : ""}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => (onOpenLedger ?? onInspectMatter)(task.matter_id)}
                    >
                      Open File Ledger
                    </Button>
                  </div>
                ))}
                {!feeTasksQuery.isLoading && (feeTasksQuery.data?.length ?? 0) === 0 && (
                  <p className="text-xs text-muted-foreground">No attendance fee tasks recorded.</p>
                )}
              </div>
            </section>
          </TabsContent>
        )}
      </Tabs>

      <FormDrawer
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
        title="Schedule Court Appearance"
        description="Log a hearing, mention, or court date synced with automated reminder cadences."
        submitLabel="Save Court Date"
        busy={scheduleMutation.isPending}
        onSubmit={() => {
          if (!matterId) {
            toast.error("Select an authorized file first.");
            return;
          }
          submitSchedule();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="diary-file">Authorized file</Label>
          <select
            id="diary-file"
            required
            className={selectClass}
            value={matterId}
            onChange={(e) => setMatterId(e.target.value)}
          >
            <option value="">Select authorized file</option>
            {matters.map((m) => (
              <option key={m.id} value={m.id}>
                {m.matter_number} · {m.client_name} ({m.title})
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="diary-datetime">Court date and time</Label>
          <Input
            id="diary-datetime"
            required
            type="datetime-local"
            value={scheduledLocal}
            onChange={(e) => setScheduledLocal(e.target.value)}
          />
        </div>
        {selectedMatter && scheduledStartIso && (
          <CalendarConflictBanner
            advocateId={selectedMatter.responsible_advocate}
            startIso={scheduledStartIso}
            durationMinutes={60}
          />
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="diary-court">Court station</Label>
            <Input
              id="diary-court"
              maxLength={160}
              value={court}
              onChange={(e) => setCourt(e.target.value)}
              placeholder="e.g., Mombasa Law Courts"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="diary-venue">Courtroom</Label>
            <Input
              id="diary-venue"
              maxLength={160}
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              placeholder="Where applicable"
            />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="diary-purpose">Appearance type</Label>
            <Input
              id="diary-purpose"
              required
              maxLength={200}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="Hearing, Mention, etc."
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="diary-expected-stage">Expected case stage (optional)</Label>
            {(selectedCategoryStagesQuery.data?.length ?? 0) > 0 ? (
              <select
                id="diary-expected-stage"
                className={selectClass}
                value={expectedStage}
                onChange={(e) => setExpectedStage(e.target.value)}
              >
                <option value="">Select expected stage (optional)</option>
                {(selectedCategoryStagesQuery.data ?? [])
                  .filter((st) => st.is_enabled)
                  .map((st) => (
                    <option key={st.stage_code} value={st.stage_code}>
                      {st.display_order}. {st.label}
                    </option>
                  ))}
              </select>
            ) : (
              <Input
                id="diary-expected-stage"
                maxLength={80}
                value={expectedStage}
                onChange={(e) => setExpectedStage(e.target.value)}
                placeholder="Optional"
              />
            )}
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="diary-expected-action">Action expected at this appearance</Label>
          <Textarea
            id="diary-expected-action"
            required
            rows={2}
            maxLength={1000}
            value={expectedAction}
            onChange={(e) => setExpectedAction(e.target.value)}
            placeholder="What should happen at this appearance"
          />
        </div>
        {canEnterInitialCaseNumber && (
          <div className="space-y-1.5">
            <Label htmlFor="diary-ext-case-no">External court case number (optional)</Label>
            <Input
              id="diary-ext-case-no"
              maxLength={120}
              value={externalCaseNumber}
              onChange={(e) => setExternalCaseNumber(e.target.value)}
              placeholder="Writable once while blank"
            />
          </div>
        )}
      </FormDrawer>

      <FormDrawer
        open={Boolean(activeAttendanceRow)}
        onOpenChange={(open) => !open && setActiveAttendanceRow(null)}
        title={`Record Court Attendance — ${activeAttendanceRow?.matter_number ?? ""}`}
        description={activeAttendanceRow?.purpose}
        submitLabel="Submit Attendance Update"
        busy={attendanceMutation.isPending}
        onSubmit={() => {
          if (activeAttendanceRow) submitAttendance(activeAttendanceRow.attendance_id);
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="att-outcome">Outcome</Label>
            <select
              id="att-outcome"
              className={selectClass}
              value={outcome}
              onChange={(e) => setOutcome(e.target.value as Outcome)}
            >
              <option value="proceeded">Proceeded</option>
              <option value="adjourned">Adjourned</option>
              <option value="mentioned">Mentioned</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="att-next-date">Next court date (optional)</Label>
            <Input
              id="att-next-date"
              type="datetime-local"
              value={nextScheduledLocal}
              onChange={(e) => setNextScheduledLocal(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="att-directions">Court directions (optional)</Label>
          <Textarea
            id="att-directions"
            rows={2}
            maxLength={2000}
            value={directions}
            onChange={(e) => setDirections(e.target.value)}
            placeholder="Orders or directions issued by the court"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="att-next-action">
            Next action required {nextScheduledLocal ? "(required)" : "(optional)"}
          </Label>
          <Input
            id="att-next-action"
            maxLength={1000}
            required={Boolean(nextScheduledLocal)}
            value={nextAction}
            onChange={(e) => setNextAction(e.target.value)}
            placeholder="Action expected at next appearance"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="att-note">Brief attendance notes (required)</Label>
          <Textarea
            id="att-note"
            required
            rows={3}
            maxLength={2000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Summary of proceedings and appearance outcome"
          />
        </div>
      </FormDrawer>

      <FormDrawer
        open={Boolean(rescheduleTargetRow)}
        onOpenChange={(open) => !open && setRescheduleTargetRow(null)}
        title={`Reschedule Appearance — ${rescheduleTargetRow?.matter_number ?? ""}`}
        description="Pending automated reminders for the prior court date will be automatically updated."
        submitLabel="Save Reschedule"
        busy={rescheduleMutation.isPending}
        onSubmit={() => {
          if (!rescheduleTargetRow) return;
          let nextIso: string;
          try {
            nextIso = toNairobiIso(rescheduleLocal);
          } catch {
            toast.error("Enter a valid new court date and time.");
            return;
          }
          rescheduleMutation.mutate({
            data: {
              attendanceId: rescheduleTargetRow.attendance_id,
              newScheduledAt: nextIso,
              court: rescheduleCourt || null,
              venue: rescheduleVenue || null,
              purpose: reschedulePurpose,
              expectedStage: rescheduleExpectedStage || null,
              expectedAction: rescheduleExpectedAction,
              reason: rescheduleReason,
              requestId: crypto.randomUUID(),
            },
          });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="resched-datetime">New court date and time</Label>
          <Input
            id="resched-datetime"
            required
            type="datetime-local"
            value={rescheduleLocal}
            onChange={(e) => setRescheduleLocal(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="resched-purpose">Appearance type</Label>
          <Input
            id="resched-purpose"
            required
            maxLength={200}
            value={reschedulePurpose}
            onChange={(e) => setReschedulePurpose(e.target.value)}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="resched-court">Court station</Label>
            <Input
              id="resched-court"
              maxLength={160}
              value={rescheduleCourt}
              onChange={(e) => setRescheduleCourt(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="resched-venue">Courtroom</Label>
            <Input
              id="resched-venue"
              maxLength={160}
              value={rescheduleVenue}
              onChange={(e) => setRescheduleVenue(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="resched-action">Expected action</Label>
          <Input
            id="resched-action"
            required
            maxLength={1000}
            value={rescheduleExpectedAction}
            onChange={(e) => setRescheduleExpectedAction(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="resched-reason">Reason for rescheduling (required)</Label>
          <Textarea
            id="resched-reason"
            required
            rows={2}
            minLength={3}
            maxLength={500}
            value={rescheduleReason}
            onChange={(e) => setRescheduleReason(e.target.value)}
            placeholder="Explain why the court date changed…"
          />
        </div>
      </FormDrawer>

      <FormDrawer
        open={Boolean(cancelTargetRow)}
        onOpenChange={(open) => !open && setCancelTargetRow(null)}
        title={`Cancel Appearance — ${cancelTargetRow?.matter_number ?? ""}`}
        description="Cancelling removes this event from upcoming reminders while preserving audit history."
        submitLabel="Confirm Cancel Court Date"
        busy={cancelMutation.isPending}
        onSubmit={() => {
          if (!cancelTargetRow) return;
          cancelMutation.mutate({
            data: {
              attendanceId: cancelTargetRow.attendance_id,
              reason: cancelReason,
              requestId: crypto.randomUUID(),
            },
          });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="cancel-court-reason">Reason for cancellation (required)</Label>
          <Textarea
            id="cancel-court-reason"
            required
            rows={3}
            minLength={3}
            maxLength={500}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Document why this scheduled court appearance is cancelled…"
          />
        </div>
      </FormDrawer>

      {correctionTarget && (
        <CorrectionRequestDialog
          open={Boolean(correctionTarget)}
          onOpenChange={(open) => {
            if (!open) setCorrectionTarget(null);
          }}
          matterId={correctionTarget.matterId}
          entityType={correctionTarget.entityType}
          entityId={correctionTarget.entityId}
          title={correctionTarget.title}
          fields={correctionTarget.fields}
          isAdmin={isAdmin}
          onSubmitted={async () => {
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ["workspace-court-diary"] }),
              queryClient.invalidateQueries({ queryKey: ["workspace-attendance-history"] }),
            ]);
          }}
        />
      )}
    </div>
  );
}
