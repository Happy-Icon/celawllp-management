import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Calendar,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  List,
} from "lucide-react";
import { toast } from "sonner";
import { CalendarConflictBanner } from "@/components/app/calendar-conflict-banner";
import { LoadingState } from "@/components/app/states";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { formatDateTime, toNairobiIso } from "@/lib/format";
import type { MatterRegisterRow } from "@/server/management-db.server";
import {
  createCourtDiaryEvent,
  listAttendanceFeeTasks,
  listCourtAttendanceHistory,
  listCourtDiary,
  recordCourtAttendance,
} from "@/server/modules/court-diary.functions";

type Outcome = "proceeded" | "adjourned" | "mentioned";

export function CourtDiaryPanel({
  matters,
  lawyerFilter,
  canAccessFinance,
  onInspectMatter,
  onOpenLedger,
}: {
  matters: MatterRegisterRow[];
  lawyerFilter: string;
  canAccessFinance: boolean;
  onInspectMatter: (matterId: string) => void;
  onOpenLedger?: (matterId: string) => void;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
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

  const [activeAttendanceId, setActiveAttendanceId] = useState<string | null>(null);
  const [historyAttendanceId, setHistoryAttendanceId] = useState<string | null>(null);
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
    queryKey: ["workspace-attendance-fee-tasks"],
    queryFn: () => listAttendanceFeeTasks(),
    enabled: canAccessFinance,
  });

  const selectedMatter = useMemo(
    () => matters.find((m) => m.id === matterId) ?? null,
    [matters, matterId],
  );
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

  const diaryRows = diaryQuery.data;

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
      ]);
      setActiveAttendanceId(null);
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

  function submitSchedule(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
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

  function submitAttendance(event: React.FormEvent<HTMLFormElement>, attendanceId: string) {
    event.preventDefault();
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Central Court Diary</h2>
          <p className="text-xs text-muted-foreground">
            Scoped to your authorized files. Attendance entries are append-only and notify the
            responsible lawyer.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input
            className="w-64"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search file, court, client, or station"
          />
          <Button
            type="button"
            variant={viewMode === "list" ? "default" : "outline"}
            onClick={() => setViewMode("list")}
          >
            <List className="h-4 w-4" /> List
          </Button>
          <Button
            type="button"
            variant={viewMode === "calendar" ? "default" : "outline"}
            onClick={() => setViewMode("calendar")}
          >
            <Calendar className="h-4 w-4" /> Calendar
          </Button>
          <Button type="button" onClick={() => setScheduleOpen((open) => !open)}>
            <CalendarPlus className="h-4 w-4" />
            {scheduleOpen ? "Close Scheduler" : "Schedule Court Date"}
          </Button>
        </div>
      </div>

      {scheduleOpen && (
        <form
          onSubmit={submitSchedule}
          className="grid gap-3 rounded-lg border bg-card p-5 md:grid-cols-2"
        >
          <h3 className="text-base font-medium md:col-span-2">Schedule Court Appearance</h3>
          <div className="space-y-1.5">
            <label htmlFor="diary-file" className="block text-xs font-medium text-muted-foreground">
              Authorized file
            </label>
            <select
              id="diary-file"
              required
              aria-label="Authorized file"
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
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
            <label
              htmlFor="diary-datetime"
              className="block text-xs font-medium text-muted-foreground"
            >
              Court date and time
            </label>
            <Input
              id="diary-datetime"
              required
              type="datetime-local"
              aria-label="Court date and time"
              value={scheduledLocal}
              onChange={(e) => setScheduledLocal(e.target.value)}
            />
          </div>
          {selectedMatter && scheduledStartIso && (
            <div className="md:col-span-2">
              <CalendarConflictBanner
                advocateId={selectedMatter.responsible_advocate}
                startIso={scheduledStartIso}
                durationMinutes={60}
              />
            </div>
          )}
          <div className="space-y-1.5">
            <label
              htmlFor="diary-court"
              className="block text-xs font-medium text-muted-foreground"
            >
              Court station
            </label>
            <Input
              id="diary-court"
              maxLength={160}
              value={court}
              onChange={(e) => setCourt(e.target.value)}
              placeholder="e.g., Mombasa Law Courts"
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="diary-venue"
              className="block text-xs font-medium text-muted-foreground"
            >
              Courtroom
            </label>
            <Input
              id="diary-venue"
              maxLength={160}
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              placeholder="Where applicable"
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="diary-purpose"
              className="block text-xs font-medium text-muted-foreground"
            >
              Appearance type
            </label>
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
            <label
              htmlFor="diary-expected-stage"
              className="block text-xs font-medium text-muted-foreground"
            >
              Expected case stage (optional)
            </label>
            <Input
              id="diary-expected-stage"
              maxLength={80}
              value={expectedStage}
              onChange={(e) => setExpectedStage(e.target.value)}
              placeholder="Optional"
            />
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <label
              htmlFor="diary-expected-action"
              className="block text-xs font-medium text-muted-foreground"
            >
              Action expected at this appearance
            </label>
            <Input
              id="diary-expected-action"
              required
              maxLength={1000}
              value={expectedAction}
              onChange={(e) => setExpectedAction(e.target.value)}
              placeholder="What should happen at this appearance"
            />
          </div>
          {canEnterInitialCaseNumber && (
            <Input
              maxLength={120}
              className="md:col-span-2"
              value={externalCaseNumber}
              onChange={(e) => setExternalCaseNumber(e.target.value)}
              placeholder="Initial external court case number (optional, writable once while blank)"
            />
          )}
          <div className="md:col-span-2">
            <Button type="submit" loading={scheduleMutation.isPending} disabled={!matterId}>
              {scheduleMutation.isPending ? "Scheduling…" : "Save Court Date"}
            </Button>
          </div>
        </form>
      )}

      {diaryQuery.isError && (
        <div role="alert" className="rounded-md border border-destructive/40 p-4 text-sm">
          Court diary could not be verified.
        </div>
      )}

      <Tabs value={diaryTab} onValueChange={setDiaryTab} className="space-y-3">
        <TabsList>
          <TabsTrigger value="diary">Court Diary</TabsTrigger>
          {canAccessFinance && (
            <TabsTrigger value="fees">
              Attendance Fee Tasks
              {(feeTasksQuery.data?.length ?? 0) > 0 && (
                <span className="ml-1.5 text-xs text-muted-foreground">
                  {feeTasksQuery.data?.length}
                </span>
              )}
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="diary">
          {diaryQuery.isLoading ? (
            <LoadingState label="Loading court diary…" />
          ) : viewMode === "calendar" ? (
            <div className="space-y-3 rounded-lg border bg-card p-4">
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
                        <div className="font-semibold text-muted-foreground">{cell.day}</div>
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
              {(diaryQuery.data ?? []).map((row) => (
                <article
                  key={row.attendance_id}
                  className="rounded-lg border bg-card p-4 text-sm transition-colors hover:border-primary/40"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 font-semibold">
                        <span>{row.matter_number}</span>
                        <span className="text-muted-foreground">·</span>
                        <span>{row.purpose}</span>
                        {row.outcome && (
                          <span className="rounded bg-muted px-2 py-0.5 text-xs uppercase">
                            {row.outcome}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Court Case: {row.external_case_number ?? "Not entered"} · Client:{" "}
                        {row.client_name} · Lawyer: {row.lawyer_name ?? "Assigned"}
                        {row.assigned_secretaries
                          ? ` · Secretary: ${row.assigned_secretaries}`
                          : ""}
                      </p>
                      <p className="mt-1 text-xs tabular-nums">
                        <Clock className="mr-1 inline h-3.5 w-3.5 text-muted-foreground" />
                        {formatDateTime(row.scheduled_at)}
                        {row.court ? ` · ${row.court}` : ""}
                        {row.venue ? ` (${row.venue})` : ""}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Stage: {row.expected_stage ?? "Not set"} · Expected Action:{" "}
                        {row.expected_action ?? "—"}
                      </p>
                      {row.directions && (
                        <p className="mt-1 text-xs">
                          <strong>Latest Directions:</strong> {row.directions}
                          {row.next_scheduled_at
                            ? ` · Next date: ${formatDateTime(row.next_scheduled_at)}`
                            : ""}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onInspectMatter(row.matter_id)}
                      >
                        Open File
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setHistoryAttendanceId(
                            historyAttendanceId === row.attendance_id ? null : row.attendance_id,
                          )
                        }
                      >
                        <History className="h-3.5 w-3.5" /> History
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setActiveAttendanceId(
                            activeAttendanceId === row.attendance_id ? null : row.attendance_id,
                          );
                          setOutcome("proceeded");
                          setDirections("");
                          setNextAction("");
                          setNextScheduledLocal("");
                          setNote("");
                        }}
                      >
                        Record Attendance
                      </Button>
                    </div>
                  </div>

                  {activeAttendanceId === row.attendance_id && (
                    <form
                      onSubmit={(e) => submitAttendance(e, row.attendance_id)}
                      className="mt-4 grid gap-3 border-t pt-4 md:grid-cols-2"
                    >
                      <div className="space-y-1.5">
                        <label
                          htmlFor="att-outcome"
                          className="block text-xs font-medium text-muted-foreground"
                        >
                          Outcome
                        </label>
                        <select
                          id="att-outcome"
                          aria-label="Attendance outcome"
                          className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                          value={outcome}
                          onChange={(e) => setOutcome(e.target.value as Outcome)}
                        >
                          <option value="proceeded">Proceeded</option>
                          <option value="adjourned">Adjourned</option>
                          <option value="mentioned">Mentioned</option>
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <label
                          htmlFor="att-next-date"
                          className="block text-xs font-medium text-muted-foreground"
                        >
                          Next court date
                        </label>
                        <Input
                          id="att-next-date"
                          type="datetime-local"
                          aria-label="Next court date"
                          value={nextScheduledLocal}
                          onChange={(e) => setNextScheduledLocal(e.target.value)}
                        />
                      </div>
                      <Input
                        maxLength={2000}
                        value={directions}
                        onChange={(e) => setDirections(e.target.value)}
                        placeholder="Court directions (optional)"
                      />
                      <Input
                        maxLength={1000}
                        required={Boolean(nextScheduledLocal)}
                        value={nextAction}
                        onChange={(e) => setNextAction(e.target.value)}
                        placeholder="Next action required (required if setting next date)"
                      />
                      <Input
                        required
                        maxLength={2000}
                        className="md:col-span-2"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="Brief attendance notes (required)"
                      />
                      <div className="md:col-span-2">
                        <Button type="submit" size="sm" loading={attendanceMutation.isPending}>
                          {attendanceMutation.isPending ? "Recording…" : "Submit Attendance Update"}
                        </Button>
                      </div>
                    </form>
                  )}

                  {historyAttendanceId === row.attendance_id && (
                    <div className="mt-4 space-y-2 border-t pt-3 text-xs">
                      <p className="font-semibold">Dated Attendance History</p>
                      {historyQuery.isLoading && (
                        <LoadingState label="Loading attendance history…" compact />
                      )}
                      {(historyQuery.data ?? []).map((entry) => (
                        <div key={entry.id} className="rounded border p-2.5">
                          <div className="flex flex-wrap justify-between gap-2 font-medium">
                            <span className="uppercase">{entry.outcome}</span>
                            <span className="text-muted-foreground">
                              {formatDateTime(entry.occurred_at)} ·{" "}
                              {entry.actor_name ?? "Firm member"}
                            </span>
                          </div>
                          <p className="mt-1">{entry.note}</p>
                          {entry.directions && (
                            <p className="mt-0.5 text-muted-foreground">
                              Directions: {entry.directions}
                            </p>
                          )}
                          {entry.next_scheduled_at && (
                            <p className="mt-0.5 text-muted-foreground">
                              Next court date: {formatDateTime(entry.next_scheduled_at)} (
                              {entry.next_action ?? "Appearance"})
                            </p>
                          )}
                        </div>
                      ))}
                      {!historyQuery.isLoading && (historyQuery.data?.length ?? 0) === 0 && (
                        <p className="text-muted-foreground">No attendance updates recorded yet.</p>
                      )}
                    </div>
                  )}
                </article>
              ))}
              {!diaryQuery.isLoading && (diaryQuery.data?.length ?? 0) === 0 && (
                <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
                  No scheduled court appearances for your authorized files.
                </p>
              )}
            </div>
          )}
        </TabsContent>

        {canAccessFinance && (
          <TabsContent value="fees">
            <section className="space-y-3 rounded-lg border bg-card p-5">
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
                      <p className="font-medium">
                        {task.matter_number} — {task.matter_title} ({task.matter_type})
                      </p>
                      <p className="text-muted-foreground">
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
    </div>
  );
}
