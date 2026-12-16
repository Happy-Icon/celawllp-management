import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { AlertCircle, CalendarCheck } from "lucide-react";
import { toast } from "sonner";
import { completeGoogleCalendarAuth } from "@/lib/google-calendar.functions";
import { GOOGLE_CALENDAR_SYNC_ENABLED } from "@/lib/google-calendar-config";
import { LoadingState } from "@/components/app/states";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/google-calendar-callback")({
  head: () => ({
    meta: [
      { title: "Connecting Google Calendar — C & E Law LLP" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: GoogleCalendarCallbackPage,
});

function GoogleCalendarCallbackPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const completeAuth = useServerFn(completeGoogleCalendarAuth);
  const startedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    async function run() {
      try {
        if (!GOOGLE_CALENDAR_SYNC_ENABLED) {
          throw new Error("Google Calendar sync is disabled pending firm approval.");
        }
        const params = new URLSearchParams(window.location.search);
        const oauthError = params.get("error");
        if (oauthError) {
          if (oauthError === "org_internal") {
            throw new Error(
              "Google Cloud OAuth app is set to 'Internal' (Google Workspace only). Switch OAuth Consent Screen to 'External' in Google Cloud Console so non-Workspace / Spaceship staff can connect.",
            );
          }
          if (oauthError === "access_denied") {
            throw new Error(
              "Google Calendar access was declined or blocked because the Google Cloud app is still in 'Testing' mode without your Google email listed as a Test User.",
            );
          }
          if (oauthError === "redirect_uri_mismatch") {
            throw new Error(
              `Authorized redirect URI mismatch in Google Cloud Console. Ensure ${window.location.origin}/google-calendar-callback is added to your OAuth Client.`,
            );
          }
          throw new Error(`Google authorization error: ${oauthError}`);
        }

        const code = params.get("code");
        const state = params.get("state");
        if (!code || !state) {
          throw new Error("Missing authorization code or state from Google.");
        }

        const res = await completeAuth({
          data: {
            code,
            state,
            appOrigin: window.location.origin,
          },
        });

        await qc.invalidateQueries({ queryKey: ["google-calendar-status"] });

        const totalSynced =
          res.synced.courtAttendances + res.synced.consultations + res.synced.reminders;
        toast.success(
          totalSynced > 0
            ? `Connected ${res.calendarSummary} (${res.googleEmail}) — synced ${totalSynced} upcoming event${totalSynced === 1 ? "" : "s"}`
            : `Connected ${res.calendarSummary} (${res.googleEmail})`,
        );

        navigate({ to: "/settings", replace: true });
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Could not complete Google Calendar connection.",
        );
      }
    }

    run();
  }, [completeAuth, navigate, qc]);

  return (
    <div className="mx-auto max-w-lg py-12">
      <div className="space-y-4 rounded-lg border bg-card p-6 shadow-card">
        <div className="flex items-center gap-2.5">
          {error ? (
            <AlertCircle className="h-5 w-5 text-destructive" />
          ) : (
            <CalendarCheck className="h-5 w-5 text-primary" />
          )}
          <h1 className="text-lg font-semibold">
            {error ? "Google Calendar Connection Failed" : "Connecting Google Calendar"}
          </h1>
        </div>

        {error ? (
          <>
            <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              {error}
            </p>
            <Button asChild>
              <Link to="/settings">Back to Settings</Link>
            </Button>
          </>
        ) : (
          <LoadingState
            label='Setting up your "C & E Law Diary" calendar and syncing upcoming dates…'
            compact
          />
        )}
      </div>
    </div>
  );
}
