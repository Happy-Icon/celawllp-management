import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { formatDateTime } from "@/lib/format";
import { normalizeLeadDays, previewReminderDates } from "@/lib/reminder-templates";
import type { ReminderScheduleSettings } from "@/server/management-db.server";
import { updateReminderScheduleSettings } from "@/server/modules/reminders.functions";

interface SchedulePreset {
  id: string;
  title: string;
  subtitle: string;
  leadDays: number[];
  sendTimeEat: string;
}

const PRESETS: SchedulePreset[] = [
  {
    id: "standard",
    title: "Standard Litigation",
    subtitle: "Default 15d · 7d · 3d cadence",
    leadDays: [15, 7, 3],
    sendTimeEat: "08:00",
  },
  {
    id: "intensive",
    title: "Intensive Trial Prep",
    subtitle: "21d · 14d · 7d · 3d · 1d prep",
    leadDays: [21, 14, 7, 3, 1],
    sendTimeEat: "07:30",
  },
  {
    id: "concise",
    title: "Concise Docket",
    subtitle: "Focused 7d · 3d · 1d alerts",
    leadDays: [7, 3, 1],
    sendTimeEat: "08:30",
  },
];

const QUICK_ADD_DAYS = [30, 14, 10, 5, 2, 1];
const QUICK_TIMES = ["07:00", "07:30", "08:00", "08:30", "09:00"];

function arraysEqual(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((v, idx) => v === b[idx]);
}

export function ReminderScheduleSettingsCard({
  settings,
  isLoading,
  defaultExpanded = false,
}: {
  settings: ReminderScheduleSettings | undefined;
  isLoading: boolean;
  defaultExpanded?: boolean;
}) {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [draftDays, setDraftDays] = useState<number[]>(settings?.lead_days ?? [15, 7, 3]);
  const [draftTime, setDraftTime] = useState(settings?.send_time_eat ?? "08:00");
  const [draftFallback, setDraftFallback] = useState(settings?.fallback_urgent_enabled ?? true);
  const [resyncUpcoming, setResyncUpcoming] = useState(true);
  const [newDayInput, setNewDayInput] = useState("");

  useEffect(() => {
    if (!settings) return;
    setDraftDays(normalizeLeadDays(settings.lead_days));
    setDraftTime(settings.send_time_eat);
    setDraftFallback(settings.fallback_urgent_enabled);
  }, [settings]);

  const savedDays = useMemo(
    () => normalizeLeadDays(settings?.lead_days ?? [15, 7, 3]),
    [settings?.lead_days],
  );
  const savedTime = settings?.send_time_eat ?? "08:00";
  const savedFallback = settings?.fallback_urgent_enabled ?? true;

  const isDirty =
    !arraysEqual(draftDays, savedDays) ||
    draftTime !== savedTime ||
    draftFallback !== savedFallback;

  const timelineNodes = useMemo(
    () => previewReminderDates(draftDays, draftTime),
    [draftDays, draftTime],
  );

  const saveMutation = useMutation({
    mutationFn: updateReminderScheduleSettings,
    onSuccess: async (updated) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-reminder-schedule-settings"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-email-reminders"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
      ]);
      const count = updated.resynced_events_count ?? 0;
      toast.success(
        resyncUpcoming
          ? `Reminder schedule saved and ${count} upcoming appearance${count === 1 ? "" : "s"} resynced.`
          : "Reminder schedule saved for newly scheduled appearances.",
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not save reminder schedule.");
    },
  });

  function addMilestoneDay(dayValue: number) {
    if (!Number.isInteger(dayValue) || dayValue < 1 || dayValue > 180) {
      toast.error("Lead time must be between 1 and 180 days.");
      return;
    }
    if (draftDays.includes(dayValue)) {
      toast.info(`${dayValue}-day milestone is already included.`);
      return;
    }
    if (draftDays.length >= 8) {
      toast.error("You can configure up to 8 reminder milestones.");
      return;
    }
    setDraftDays((prev) => normalizeLeadDays([...prev, dayValue]));
    setNewDayInput("");
  }

  function removeMilestoneDay(dayValue: number) {
    if (draftDays.length <= 1) {
      toast.error("At least 1 reminder milestone is required.");
      return;
    }
    setDraftDays((prev) => prev.filter((d) => d !== dayValue));
  }

  function handleReset() {
    setDraftDays(savedDays);
    setDraftTime(savedTime);
    setDraftFallback(savedFallback);
  }

  function handleSave() {
    if (draftDays.length === 0) {
      toast.error("Select at least 1 reminder milestone.");
      return;
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draftTime)) {
      toast.error("Enter a valid dispatch time in 24-hour HH:MM EAT format.");
      return;
    }
    saveMutation.mutate({
      data: {
        leadDays: draftDays,
        sendTimeEat: draftTime,
        fallbackUrgentEnabled: draftFallback,
        resyncUpcoming,
      },
    });
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
      {/* Subtle Navy/Gold Executive Accent Bar */}
      <div className="h-1 w-full bg-gradient-to-r from-[#0f1b2d] via-[#c8a45c] to-[#0f1b2d]" />

      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0f1b2d] text-[#c8a45c]">
            <SlidersHorizontal className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold tracking-tight">
                Firm Reminder Cadence &amp; Dispatch Timing
              </h3>
              <Badge variant="outline" className="border-[#c8a45c]/50 bg-[#c8a45c]/10 text-xs">
                {savedDays.map((d) => `${d}d`).join(" · ")} @ {savedTime} EAT
              </Badge>
              {isDirty && (
                <Badge variant="secondary" className="text-[11px]">
                  Unsaved Changes
                </Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Customize how many days before court and at what Nairobi time (EAT) advocates receive
              automated email and in-app reminders.
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? (
            <>
              <ChevronUp className="h-4 w-4" /> Collapse Settings
            </>
          ) : (
            <>
              <ChevronDown className="h-4 w-4" /> Configure Schedule
            </>
          )}
        </Button>
      </div>

      {expanded && (
        <div className="space-y-6 border-t bg-muted/20 px-5 py-5">
          {isLoading ? (
            <p className="text-xs text-muted-foreground">Loading firm reminder configuration…</p>
          ) : (
            <>
              {/* Quick Law-Firm Presets */}
              <div className="space-y-2">
                <p className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  <Sparkles className="h-3.5 w-3.5 text-[#c8a45c]" /> Law-Firm Cadence Presets
                </p>
                <div className="grid gap-3 md:grid-cols-3">
                  {PRESETS.map((preset) => {
                    const active =
                      arraysEqual(draftDays, preset.leadDays) &&
                      draftTime === preset.sendTimeEat;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setDraftDays([...preset.leadDays]);
                          setDraftTime(preset.sendTimeEat);
                        }}
                        className={`flex flex-col items-start rounded-lg border p-3 text-left transition-all ${
                          active
                            ? "border-[#0f1b2d] bg-[#0f1b2d]/5 ring-1 ring-[#0f1b2d]"
                            : "bg-card hover:border-foreground/30"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="text-sm font-semibold">{preset.title}</span>
                          {active && <CheckCircle2 className="h-4 w-4 text-[#0f1b2d]" />}
                        </div>
                        <span className="mt-1 text-xs text-muted-foreground">{preset.subtitle}</span>
                        <span className="mt-2 font-mono text-[11px] text-foreground/80">
                          Dispatch @ {preset.sendTimeEat} EAT
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Milestones + Dispatch Time Controls */}
              <div className="grid gap-5 lg:grid-cols-12">
                {/* Lead-Time Milestones Composer */}
                <div className="space-y-3 rounded-lg border bg-card p-4 lg:col-span-7">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">
                      Lead-Time Milestones (Days Before Court)
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {draftDays.length}/8 active
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {draftDays.map((day) => (
                      <span
                        key={day}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#0f1b2d]/20 bg-[#0f1b2d] px-3 py-1 text-xs font-medium text-white shadow-xs"
                      >
                        <span className="tabular-nums">
                          {day === 1 ? "1 day before" : `${day} days before`}
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove ${day} day milestone`}
                          onClick={() => removeMilestoneDay(day)}
                          className="rounded-full p-0.5 text-white/75 transition hover:bg-white/20 hover:text-white"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Input
                      type="number"
                      min={1}
                      max={180}
                      className="h-9 w-36"
                      placeholder="Days (1–180)"
                      value={newDayInput}
                      onChange={(e) => setNewDayInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addMilestoneDay(Number(newDayInput));
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => addMilestoneDay(Number(newDayInput))}
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Milestone
                    </Button>
                    <div className="flex flex-wrap items-center gap-1 pl-1">
                      {QUICK_ADD_DAYS.filter((d) => !draftDays.includes(d)).map((d) => (
                        <Button
                          key={d}
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                          onClick={() => addMilestoneDay(d)}
                        >
                          +{d}d
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Daily Dispatch Time in EAT */}
                <div className="space-y-3 rounded-lg border bg-card p-4 lg:col-span-5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="reminder-send-time"
                      className="flex items-center gap-1.5 text-sm font-medium"
                    >
                      <Clock className="h-4 w-4 text-[#c8a45c]" /> Daily Dispatch Time (EAT)
                    </label>
                    <span className="text-xs text-muted-foreground">Africa/Nairobi</span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_TIMES.map((timeOption) => (
                      <Button
                        key={timeOption}
                        type="button"
                        size="sm"
                        variant={draftTime === timeOption ? "default" : "outline"}
                        className="h-8 font-mono text-xs"
                        onClick={() => setDraftTime(timeOption)}
                      >
                        {timeOption}
                      </Button>
                    ))}
                  </div>

                  <div className="flex items-center gap-3 pt-1">
                    <Input
                      id="reminder-send-time"
                      type="time"
                      className="h-9 w-36 font-mono"
                      value={draftTime}
                      onChange={(e) => setDraftTime(e.target.value)}
                    />
                    <span className="text-xs text-muted-foreground">
                      Worker sweeps every 15 minutes via pg_cron.
                    </span>
                  </div>
                </div>
              </div>

              {/* Live Visual Countdown Timeline Preview */}
              <div className="rounded-lg border bg-card p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    <CalendarClock className="h-3.5 w-3.5 text-[#0f1b2d]" /> Live Sample Schedule
                    Preview (30-Day Hearing Example)
                  </p>
                  <span className="text-xs text-muted-foreground">
                    {timelineNodes.length} automated email{timelineNodes.length === 1 ? "" : "s"}{" "}
                    per appearance
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {timelineNodes.map((node, index) => (
                    <div key={node.daysBefore} className="flex items-center gap-2">
                      <div className="rounded-md border border-[#0f1b2d]/15 bg-muted/40 px-3 py-2 text-xs">
                        <div className="font-semibold text-[#0f1b2d]">T-{node.daysBefore}d</div>
                        <div className="text-[11px] text-muted-foreground">{node.sendAtLabel}</div>
                      </div>
                      {index < timelineNodes.length - 1 && (
                        <span className="text-xs text-muted-foreground">→</span>
                      )}
                    </div>
                  ))}
                  <span className="text-xs text-muted-foreground">→</span>
                  <div className="rounded-md border border-[#c8a45c] bg-[#c8a45c]/10 px-3 py-2 text-xs">
                    <div className="font-semibold text-[#0f1b2d]">Court Day</div>
                    <div className="text-[11px] text-muted-foreground">Hearing / Mention</div>
                  </div>
                </div>
              </div>

              {/* Policy Toggles */}
              <div className="grid gap-3 md:grid-cols-2">
                <div className="flex items-center justify-between gap-4 rounded-lg border bg-card p-3.5">
                  <div>
                    <p className="text-sm font-medium">Short-notice urgent fallback</p>
                    <p className="text-xs text-muted-foreground">
                      Immediately send the shortest milestone notice if a court date is entered
                      closer than your shortest lead window.
                    </p>
                  </div>
                  <Switch
                    aria-label="Short-notice urgent fallback"
                    checked={draftFallback}
                    onCheckedChange={setDraftFallback}
                  />
                </div>

                <div className="flex items-center justify-between gap-4 rounded-lg border bg-card p-3.5">
                  <div>
                    <p className="text-sm font-medium">
                      Resync upcoming scheduled court dates (
                      {settings?.upcoming_scheduled_events_count ?? 0} active)
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Recompute pending reminders on future appearances right away while keeping
                      already-sent reminders intact.
                    </p>
                  </div>
                  <Switch
                    aria-label="Resync upcoming scheduled court dates"
                    checked={resyncUpcoming}
                    onCheckedChange={setResyncUpcoming}
                  />
                </div>
              </div>

              {/* Footer Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <div className="text-xs text-muted-foreground">
                  {settings?.updated_by_name
                    ? `Last updated by ${settings.updated_by_name} on ${formatDateTime(settings.updated_at)}`
                    : "Firm default cadence active (15d · 7d · 3d @ 08:00 EAT)"}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isDirty && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={saveMutation.isPending}
                      onClick={handleReset}
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Reset
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    loading={saveMutation.isPending}
                    disabled={!isDirty && !resyncUpcoming}
                    onClick={handleSave}
                  >
                    {saveMutation.isPending ? "Saving Schedule…" : "Save Reminder Schedule"}
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
