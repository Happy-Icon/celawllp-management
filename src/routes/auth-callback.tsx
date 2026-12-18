import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
import type { EmailOtpType } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { AuthLayout } from "@/components/app/auth-layout";
import { LoadingState } from "@/components/app/states";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/auth-callback")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Accepting Invitation — C & E Law LLP" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AuthCallbackPage,
});

function AuthCallbackPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function completeAuth() {
      try {
        const url = new URL(window.location.href);
        const errDesc = url.searchParams.get("error_description") || url.searchParams.get("error");
        if (errDesc) throw new Error(errDesc);

        const code = url.searchParams.get("code");
        const tokenHash = url.searchParams.get("token_hash");
        const type = url.searchParams.get("type") as EmailOtpType | null;

        if (code) {
          const { error: exErr } = await supabase.auth.exchangeCodeForSession(code);
          if (exErr) throw exErr;
        } else if (tokenHash && type) {
          const { error: verErr } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
          if (verErr) throw verErr;
        } else if (window.location.hash.includes("access_token=")) {
          const hashParams = new URLSearchParams(window.location.hash.slice(1));
          const access_token = hashParams.get("access_token");
          const refresh_token = hashParams.get("refresh_token");
          if (access_token && refresh_token) {
            const { error: setErr } = await supabase.auth.setSession({
              access_token,
              refresh_token,
            });
            if (setErr) throw setErr;
          }
        }

        const { data } = await supabase.auth.getSession();
        if (!cancelled) {
          if (data.session) {
            const targetRoute =
              import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true"
                ? "/workspace"
                : "/dashboard";
            navigate({ to: targetRoute, replace: true });
          } else {
            setError(
              "This invitation link may have expired or already been used. You can sign in directly with a one-time email code.",
            );
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Could not complete invitation sign-in. Try signing in with a one-time email code instead.",
          );
        }
      }
    }

    completeAuth();
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  return (
    <AuthLayout
      title={error ? "Invitation Link Expired" : "Opening Your Dashboard"}
      subtitle={
        error
          ? "No problem — your account is still ready. Sign in using the email address associated with your firm account."
          : "Verifying your C & E Law LLP invitation…"
      }
    >
      {error ? (
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button asChild className="w-full">
            <Link to="/auth">Sign in with Email Code</Link>
          </Button>
        </div>
      ) : (
        <LoadingState label="Activating your session and redirecting to your dashboard…" compact />
      )}
    </AuthLayout>
  );
}
