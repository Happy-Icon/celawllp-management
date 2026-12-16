import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  RefreshCw,
  Rss,
  Unlink,
} from "lucide-react";
import { toast } from "sonner";
import {
  disableCalendarFeed,
  downloadMyCalendarIcs,
  enableOrRotateCalendarFeed,
  getCalendarFeedStatus,
} from "@/lib/calendar-feed.functions";
import {
  disconnectGoogleCalendar,
  getGoogleCalendarStatus,
  startGoogleCalendarAuth,
  syncMyGoogleCalendar,
} from "@/lib/google-calendar.functions";
import { formatDateTime } from "@/lib/format";
import { errMsg } from "@/lib/queries";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { LoadingState } from "@/components/app/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function IntegrationsSection() {
  const qc = useQueryClient();
  const [copiedUri, setCopiedUri] = useState(false);
  const [copiedFeedUrl, setCopiedFeedUrl] = useState(false);

  const fetchStatus = useServerFn(getGoogleCalendarStatus);
  const startAuth = useServerFn(startGoogleCalendarAuth);
  const syncNow = useServerFn(syncMyGoogleCalendar);
  const disconnect = useServerFn(disconnectGoogleCalendar);

  const fetchFeedStatus = useServerFn(getCalendarFeedStatus);
  const rotateFeed = useServerFn(enableOrRotateCalendarFeed);
  const disableFeed = useServerFn(disableCalendarFeed);
  const downloadIcs = useServerFn(downloadMyCalendarIcs);

  const statusQ = useQuery({
    queryKey: ["google-calendar-status"],
    queryFn: () => fetchStatus(),
  });

  const feedQ = useQuery({
    queryKey: ["calendar-feed-status"],
    queryFn: () => fetchFeedStatus(),
  });

  const rotateFeedMut = useMutation({
    mutationFn: () => rotateFeed(),
    onSuccess: (res) => {
      toast.success(
        feedQ.data?.enabled
          ? "Calendar feed link rotated. Update subscribed apps with the new URL."
          : "Private calendar feed enabled.",
      );
      qc.setQueryData(["calendar-feed-status"], res);
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const disableFeedMut = useMutation({
    mutationFn: () => disableFeed(),
    onSuccess: () => {
      toast.success("Private calendar feed disabled");
      qc.invalidateQueries({ queryKey: ["calendar-feed-status"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const downloadIcsMut = useMutation({
    mutationFn: () => downloadIcs({ data: { appOrigin: window.location.origin } }),
    onSuccess: ({ filename, content }) => {
      const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success(`Downloaded ${filename}`);
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const connectMut = useMutation({
    mutationFn: async () => {
      const redirectUri = `${window.location.origin}/google-calendar-callback`;
      return await startAuth({ data: { redirectUri, returnTo: "/settings" } });
    },
    onSuccess: ({ authUrl }) => {
      window.location.href = authUrl;
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const syncMut = useMutation({
    mutationFn: () => syncNow({ data: { appOrigin: window.location.origin } }),
    onSuccess: ({ synced }) => {
      const total = synced.courtAttendances + synced.consultations + synced.reminders;
      toast.success(
        `Synced ${total} upcoming event${total === 1 ? "" : "s"} (${synced.courtAttendances} court, ${synced.consultations} consultation, ${synced.reminders} reminder)`,
      );
      qc.invalidateQueries({ queryKey: ["google-calendar-status"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const disconnectMut = useMutation({
    mutationFn: () => disconnect(),
    onSuccess: () => {
      toast.success("Google Calendar disconnected");
      qc.invalidateQueries({ queryKey: ["google-calendar-status"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const st = statusQ.data;
  const feed = feedQ.data;
  const callbackUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/google-calendar-callback`
      : "/google-calendar-callback";
  const feedUrl =
    typeof window !== "undefined" && feed?.feedToken
      ? `${window.location.origin}/api/calendar-feed?token=${encodeURIComponent(feed.feedToken)}`
      : "";
  const webcalUrl = feedUrl ? feedUrl.replace(/^https?:\/\//i, "webcal://") : "";

  async function copyCallbackUri() {
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setCopiedUri(true);
      toast.success("Redirect URI copied");
      setTimeout(() => setCopiedUri(false), 2000);
    } catch {
      toast.error("Could not copy redirect URI.");
    }
  }

  async function copyFeedUrl() {
    if (!feedUrl) return;
    try {
      await navigator.clipboard.writeText(feedUrl);
      setCopiedFeedUrl(true);
      toast.success("Private calendar feed URL copied");
      setTimeout(() => setCopiedFeedUrl(false), 2000);
    } catch {
      toast.error("Could not copy feed URL.");
    }
  }

  return (
    <div className="space-y-6">
      <Card className="shadow-card">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Calendar className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <CardTitle className="text-base">Google Calendar Sync</CardTitle>
                <CardDescription>
                  Automatically mirror your assigned court dates, confirmed consultations, and diary
                  reminders to a dedicated <strong>C &amp; E Law Diary</strong> calendar with live
                  Free/Busy conflict warnings.
                </CardDescription>
              </div>
            </div>

            {!statusQ.isLoading && (
              <Badge
                variant={st?.connected ? "outline" : "secondary"}
                className={
                  st?.connected
                    ? "gap-1 border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                    : ""
                }
              >
                {st?.connected ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" /> Connected
                  </>
                ) : !st?.configured ? (
                  "Setup Pending"
                ) : (
                  "Not Connected"
                )}
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {statusQ.isLoading ? (
            <LoadingState label="Checking calendar connection…" compact />
          ) : !st?.configured ? (
            <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
              <div className="flex items-center gap-2 font-medium text-amber-800 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Google OAuth credentials pending</span>
              </div>
              <div className="space-y-1 text-xs text-muted-foreground">
                <p>Add the required server variables in Vercel to activate OAuth:</p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {(st?.missingEnv ?? []).map((envKey) => (
                    <Badge key={envKey} variant="secondary" className="font-mono text-[11px]">
                      {envKey}
                    </Badge>
                  ))}
                </div>
              </div>
              <div className="space-y-1 pt-1">
                <p className="text-xs font-medium text-foreground">Authorized Redirect URI</p>
                <div className="flex items-center gap-2 rounded-md border bg-background px-3 py-1.5">
                  <code className="flex-1 truncate font-mono text-xs">{callbackUrl}</code>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 px-2"
                    onClick={copyCallbackUri}
                  >
                    {copiedUri ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Copy URI
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          ) : st.connected ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border bg-muted/20 p-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Google Account
                  </p>
                  <p className="mt-1 truncate text-sm font-medium">{st.googleEmail}</p>
                </div>
                <div className="rounded-lg border bg-muted/20 p-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Target Calendar
                  </p>
                  <p className="mt-1 truncate text-sm font-medium">
                    {st.calendarSummary ?? "C & E Law Diary"}
                  </p>
                </div>
                <div className="rounded-lg border bg-muted/20 p-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Synced Events
                  </p>
                  <p className="mt-1 text-sm font-semibold">{st.syncedEventsCount}</p>
                </div>
                <div className="rounded-lg border bg-muted/20 p-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Last Synced
                  </p>
                  <p className="mt-1 text-sm font-medium">
                    {st.lastSyncedAt ? formatDateTime(st.lastSyncedAt) : "Not yet"}
                  </p>
                </div>
              </div>

              {st.lastError && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>Last sync notice: {st.lastError}</span>
                  </div>
                  {st.needsReconnect && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      loading={connectMut.isPending}
                      onClick={() => connectMut.mutate()}
                    >
                      Reconnect Google Calendar
                    </Button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4 rounded-lg border bg-muted/20 p-4">
              <div className="rounded-md border border-primary/20 bg-primary/5 p-3 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  Using a Spaceship custom email (@celawllp.com)?
                </span>{" "}
                Spaceship emails do not require Google Workspace. Sign in with any personal{" "}
                <strong className="text-foreground">@gmail.com</strong> account or register your
                firm email as a free Google Account. Events go into a separate{" "}
                <strong className="text-foreground">C &amp; E Law Diary</strong> calendar and
                client invites never expose your personal Gmail.
              </div>
              <ul className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
                <li className="rounded-md border bg-background p-3">
                  <span className="block font-medium text-foreground">Court Appearances</span>
                  Mentions, hearings, and judgments push to your diary automatically.
                </li>
                <li className="rounded-md border bg-background p-3">
                  <span className="block font-medium text-foreground">Consultations</span>
                  Assigned client bookings include location or Google Meet details.
                </li>
                <li className="rounded-md border bg-background p-3">
                  <span className="block font-medium text-foreground">Conflict Warnings</span>
                  Live Free/Busy checks alert you before double-booking dates.
                </li>
              </ul>
              <Button
                type="button"
                loading={connectMut.isPending}
                onClick={() => connectMut.mutate()}
              >
                {connectMut.isPending ? (
                  "Redirecting to Google…"
                ) : (
                  <>
                    <Calendar className="h-4 w-4" /> Connect Google Calendar
                  </>
                )}
              </Button>
            </div>
          )}
        </CardContent>

        {st?.configured && st.connected && (
          <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-6 py-3.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={syncMut.isPending}
              onClick={() => syncMut.mutate()}
            >
              {!syncMut.isPending && <RefreshCw className="h-3.5 w-3.5" />}
              {syncMut.isPending ? "Syncing…" : "Sync upcoming now"}
            </Button>

            <ConfirmDialog
              title="Disconnect Google Calendar?"
              description="New court dates, consultations, and reminders will stop syncing to your Google Calendar. Previously synced events in your C & E Law Diary calendar will remain untouched."
              confirmLabel="Disconnect"
              onConfirm={() => disconnectMut.mutate()}
              trigger={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                >
                  <Unlink className="h-3.5 w-3.5" /> Disconnect
                </Button>
              }
            />
          </CardFooter>
        )}
      </Card>

      <Card className="shadow-card">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#0f1b2d] text-[#c8a45c]">
                <Rss className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <CardTitle className="text-base">
                  Private Calendar Feed (.ics) — Spaceship, Apple, Outlook &amp; Google
                </CardTitle>
                <CardDescription>
                  Subscribe to your authorized court dates and consultations from any calendar app
                  using a private tokenized feed URL — no Google Workspace or OAuth required.
                </CardDescription>
              </div>
            </div>

            {!feedQ.isLoading && (
              <Badge
                variant={feed?.enabled ? "outline" : "secondary"}
                className={
                  feed?.enabled
                    ? "gap-1 border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                    : ""
                }
              >
                {feed?.enabled ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" /> Feed Active
                  </>
                ) : (
                  "Disabled"
                )}
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {feedQ.isLoading ? (
            <LoadingState label="Checking calendar feed status…" compact />
          ) : feed?.enabled && feedUrl ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-foreground">
                  Private Subscription URL (treat like a password)
                </p>
                <div className="flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-2">
                  <code className="flex-1 truncate font-mono text-xs">{feedUrl}</code>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 shrink-0 px-2.5"
                    onClick={copyFeedUrl}
                  >
                    {copiedFeedUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Copy URL
                      </>
                    )}
                  </Button>
                </div>
              </div>

              <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
                <div className="rounded-md border bg-muted/10 p-2.5">
                  <span className="block font-medium text-foreground">Spaceship / Spacemail</span>
                  Calendar → Add Calendar by URL → paste the feed link.
                </div>
                <div className="rounded-md border bg-muted/10 p-2.5">
                  <span className="block font-medium text-foreground">Google Calendar</span>
                  Other calendars (+) → From URL → paste the feed link.
                </div>
                <div className="rounded-md border bg-muted/10 p-2.5">
                  <span className="block font-medium text-foreground">Apple / Outlook</span>
                  Use Subscribe via <code className="font-mono">webcal://</code> or Add from Web.
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                {feed.rotatedAt && <span>Link active since: {formatDateTime(feed.rotatedAt)}</span>}
                {feed.lastAccessedAt && (
                  <span>Last synced by calendar app: {formatDateTime(feed.lastAccessedAt)}</span>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3 rounded-lg border bg-muted/20 p-4 text-xs text-muted-foreground">
              <p>
                Enable a private <code className="font-mono">.ics</code> subscription feed to view
                your firm court diary and client consultations directly inside Spaceship/Spacemail,
                Apple Calendar, Outlook, or any personal Google Calendar without OAuth token expiry.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  loading={rotateFeedMut.isPending}
                  onClick={() => rotateFeedMut.mutate()}
                >
                  <Rss className="h-3.5 w-3.5" /> Enable Private Calendar Feed
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  loading={downloadIcsMut.isPending}
                  onClick={() => downloadIcsMut.mutate()}
                >
                  <Download className="h-3.5 w-3.5" /> Download .ics Snapshot
                </Button>
              </div>
            </div>
          )}
        </CardContent>

        {feed?.enabled && (
          <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-6 py-3.5">
            <div className="flex flex-wrap gap-2">
              {webcalUrl && (
                <Button asChild type="button" variant="outline" size="sm">
                  <a href={webcalUrl}>
                    <ExternalLink className="h-3.5 w-3.5" /> Open Calendar App
                  </a>
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={downloadIcsMut.isPending}
                onClick={() => downloadIcsMut.mutate()}
              >
                <Download className="h-3.5 w-3.5" /> Download .ics
              </Button>
              <ConfirmDialog
                title="Rotate private calendar URL?"
                description="Your current subscription URL will immediately stop working and a fresh secret token will be generated. You will need to re-add the new URL in your calendar apps."
                confirmLabel="Rotate Link"
                onConfirm={() => rotateFeedMut.mutate()}
                trigger={
                  <Button type="button" variant="outline" size="sm" loading={rotateFeedMut.isPending}>
                    <KeyRound className="h-3.5 w-3.5" /> Rotate Secret Link
                  </Button>
                }
              />
            </div>

            <ConfirmDialog
              title="Disable private calendar feed?"
              description="External calendar apps subscribed to your feed URL will immediately lose access."
              confirmLabel="Disable Feed"
              onConfirm={() => disableFeedMut.mutate()}
              trigger={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  loading={disableFeedMut.isPending}
                >
                  <Unlink className="h-3.5 w-3.5" /> Disable Feed
                </Button>
              }
            />
          </CardFooter>
        )}
      </Card>
    </div>
  );
}
