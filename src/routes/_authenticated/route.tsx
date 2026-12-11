import { createFileRoute, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/app/app-shell";

const MEDIATED_ALLOWED_PATHS = new Set([
  "/workspace",
  "/settings",
  "/google-calendar-callback",
  "/users",
  "/audit-logs",
  "/consultations",
  "/website",
]);

// `supabase.auth.getUser()` is a network round-trip, and beforeLoad runs it on
// *every* navigation — that serial request is what made sidebar clicks feel
// stuck. A verified user is cached for a minute (keyed by the local session's
// user id), so repeat navigation is instant; the cache is far shorter than a
// session and AppShell/RLS/server functions remain authoritative regardless.
let verifiedUser: { userId: string; at: number } | null = null;
const VERIFIED_USER_TTL_MS = 60_000;

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) throw redirect({ to: "/auth" });
    const fresh =
      verifiedUser &&
      verifiedUser.userId === session.user.id &&
      Date.now() - verifiedUser.at < VERIFIED_USER_TTL_MS
        ? verifiedUser
        : null;
    if (!fresh) {
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) throw redirect({ to: "/auth" });
      verifiedUser = { userId: data.user.id, at: Date.now() };
    }
    if (
      import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true" &&
      !MEDIATED_ALLOWED_PATHS.has(location.pathname)
    ) {
      throw redirect({ to: "/workspace" });
    }
    return { user: session.user };
  },
  component: AppShell,
});
