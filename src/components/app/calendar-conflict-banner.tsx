import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, CalendarCheck2 } from "lucide-react";
import { checkAdvocateCalendarConflict } from "@/lib/google-calendar.functions";
import { GOOGLE_CALENDAR_SYNC_ENABLED } from "@/lib/google-calendar-config";
import { TIMEZONE } from "@/lib/format";

function formatNairobiTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-KE", {
    timeZone: TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

interface CalendarConflictBannerProps {
  advocateId: string | null | undefined;
  startIso?: string | null;
  dateStr?: string | null;
  timeStr?: string | null;
  durationMinutes?: number;
}

/**
 * Soft warning banner querying Google Calendar Free/Busy across the advocate's
 * Primary and "C & E Law Diary" calendars. Never blocks saving.
 */
export function CalendarConflictBanner({
  advocateId,
  startIso,
  dateStr,
  timeStr,
  durationMinutes = 60,
}: CalendarConflictBannerProps) {
  const checkConflict = useServerFn(checkAdvocateCalendarConflict);

  const hasTime = Boolean(startIso || (dateStr && timeStr && timeStr.trim().length >= 3));
  const enabled = GOOGLE_CALENDAR_SYNC_ENABLED && Boolean(advocateId && hasTime);

  const q = useQuery({
    queryKey: [
      "gcal-conflict",
      advocateId ?? "",
      startIso ?? "",
      dateStr ?? "",
      timeStr ?? "",
      durationMinutes,
    ],
    enabled,
    staleTime: 30_000,
    retry: false,
    queryFn: () =>
      checkConflict({
        data: {
          advocateId: advocateId!,
          startIso: startIso ?? undefined,
          dateStr: dateStr ?? undefined,
          timeStr: timeStr ?? undefined,
          durationMinutes,
        },
      }),
  });

  if (!enabled || q.isLoading || !q.data || !q.data.connected) return null;

  if (!q.data.hasConflict) {
    return (
      <div className="flex items-center gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">
        <CalendarCheck2 className="h-3.5 w-3.5 shrink-0" />
        <span>Google Calendar is clear for this slot.</span>
      </div>
    );
  }

  return (
    <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-900 dark:text-amber-200">
      <div className="flex items-center gap-2 font-medium">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span>Google Calendar conflict detected (you can still proceed)</span>
      </div>
      <ul className="list-disc space-y-0.5 pl-6 text-amber-800/90 dark:text-amber-200/90">
        {q.data.conflicts.map((c, idx) => (
          <li key={`${c.start}-${idx}`}>
            Busy {formatNairobiTime(c.start)} – {formatNairobiTime(c.end)} (
            {c.calendar === "primary" ? "Primary Google Calendar" : "C & E Law Diary"})
          </li>
        ))}
      </ul>
    </div>
  );
}
