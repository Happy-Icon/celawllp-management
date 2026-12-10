import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { toast } from "sonner";
import { MailCheck, RotateCcw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AuthLayout } from "@/components/app/auth-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { otpRequestSchema, otpVerifySchema } from "@/lib/auth-rules";

const TURNSTILE_SITE_KEY = import.meta.env["VITE_TURNSTILE_SITE_KEY"]?.trim() || "";
const REQUIRE_TURNSTILE = Boolean(TURNSTILE_SITE_KEY) || import.meta.env.PROD;

export const Route = createFileRoute("/auth")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Staff Sign In — C & E Law LLP" },
      {
        name: "description",
        content: "Passwordless email-code sign in for C & E Law LLP Advocates.",
      },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (data.user) throw redirect({ to: "/dashboard" });
  },
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const turnstileRef = useRef<TurnstileInstance | null>(null);
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function resetCaptcha() {
    setCaptchaToken(null);
    turnstileRef.current?.reset();
  }

  async function requestCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = otpRequestSchema.safeParse({ email });
    if (!parsed.success)
      return setError(parsed.error.issues[0]?.message ?? "Enter a valid email address.");
    if (REQUIRE_TURNSTILE && !TURNSTILE_SITE_KEY) {
      return setError("Security verification is misconfigured. Contact the firm administrator.");
    }
    if (TURNSTILE_SITE_KEY && !captchaToken) {
      return setError("Please complete the Cloudflare security check first.");
    }

    setBusy(true);
    const { error: otpErr } = await supabase.auth.signInWithOtp({
      email: parsed.data.email,
      options: {
        // Strict invite-only: only Admin-invited @celawllp.com accounts can sign in
        shouldCreateUser: false,
        captchaToken: captchaToken ?? undefined,
      },
    });
    setBusy(false);
    resetCaptcha();

    if (otpErr) {
      const msg = /signups not allowed/i.test(otpErr.message)
        ? "This email is not active in the firm portal. Apply to join or contact an administrator."
        : otpErr.message;
      return setError(msg);
    }

    setEmail(parsed.data.email);
    setCode("");
    setStep("code");
    toast.success(`A verification code was sent to ${parsed.data.email}`);
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = otpVerifySchema.safeParse({ email, code });
    if (!parsed.success)
      return setError(parsed.error.issues[0]?.message ?? "Enter a valid 6-digit code.");

    setBusy(true);
    const { error: verifyErr } = await supabase.auth.verifyOtp({
      email: parsed.data.email,
      token: parsed.data.code,
      type: "email",
    });
    setBusy(false);

    if (verifyErr) {
      return setError(verifyErr.message);
    }

    toast.success("Signed in");
    navigate({ to: "/dashboard", replace: true });
  }

  return (
    <AuthLayout
      title={step === "email" ? "Staff Sign In" : "Enter verification code"}
      subtitle={
        step === "email"
          ? "Passwordless access — enter your firm account email to receive a one-time code."
          : `We sent a one-time verification code to ${email}. Enter all digits from the latest email.`
      }
    >
      {step === "email" ? (
        <form onSubmit={requestCode} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email">Email address</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          {TURNSTILE_SITE_KEY ? (
            <div className="pt-1">
              <Turnstile
                ref={turnstileRef}
                siteKey={TURNSTILE_SITE_KEY}
                onSuccess={(token) => {
                  setCaptchaToken(token);
                  setError(null);
                }}
                onExpire={() => setCaptchaToken(null)}
                onError={() => {
                  setCaptchaToken(null);
                  setError("Security check failed to load. Please refresh and try again.");
                }}
                options={{ theme: "auto", action: "staff-login" }}
              />
            </div>
          ) : (
            <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
              {import.meta.env.PROD
                ? "Turnstile site key missing (VITE_TURNSTILE_SITE_KEY)."
                : "Local dev: add Cloudflare's test key 1x00000000000000000000AA to VITE_TURNSTILE_SITE_KEY in .env to test Turnstile."}
            </p>
          )}

          {error && <p className="text-sm text-destructive">{error}</p>}

          <Button
            type="submit"
            className="w-full"
            disabled={busy || (Boolean(TURNSTILE_SITE_KEY) && !captchaToken)}
          >
            {busy ? "Sending code…" : "Send sign-in code"}
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            Applying to join the firm?{" "}
            <Link to="/lawyer-application" className="font-medium text-primary hover:underline">
              Submit a lawyer application
            </Link>
            .
          </p>
        </form>
      ) : (
        <form onSubmit={verifyCode} className="space-y-4">
          <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <MailCheck className="h-4 w-4 shrink-0 text-primary" />
            <span className="truncate">Code sent to {email}</span>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="otp-code">Email verification code</Label>
            <Input
              id="otp-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              placeholder="Enter code"
              className="text-center font-mono text-xl tracking-[0.3em]"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
              required
            />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <Button type="submit" className="w-full" disabled={busy || code.length < 6}>
            {busy ? "Verifying…" : "Verify & Sign in"}
          </Button>

          <button
            type="button"
            className="inline-flex w-full items-center justify-center gap-1.5 text-sm text-muted-foreground hover:text-foreground hover:underline"
            onClick={() => {
              setStep("email");
              setCode("");
              setError(null);
              resetCaptcha();
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Use another email or resend code
          </button>
        </form>
      )}
    </AuthLayout>
  );
}
