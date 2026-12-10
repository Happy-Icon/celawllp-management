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

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw redirect({ to: "/auth" });
    if (
      import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true" &&
      !MEDIATED_ALLOWED_PATHS.has(location.pathname)
    ) {
      throw redirect({ to: "/workspace" });
    }
    return { user: data.user };
  },
  component: AppShell,
});
