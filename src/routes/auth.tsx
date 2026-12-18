import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { toast } from "sonner";
import { AlertCircle, ArrowRight, Mail, MailCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AuthLayout } from "@/components/app/auth-layout";
import { OtpCodeInput } from "@/components/app/otp-code-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { otpRequestSchema, otpVerifySchema } from "@/lib/auth-rules";
import { logFailedAuthAttempt } from "@/server/modules/auth-audit.functions";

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
    if (data.user) {
      const targetRoute =
        import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true" ? "/workspace" : "/dashboard";
      throw redirect({ to: targetRoute });
    }
  },
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const turnstileRef = useRef<TurnstileInstance | null>(null);
  const verifyingRef = useRef(false);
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
        // Strict invite-only: only Admin-invited firm accounts can sign in
        shouldCreateUser: false,
        captchaToken: captchaToken ?? undefined,
      },
    });
    setBusy(false);
    resetCaptcha();

    if (otpErr) {
      void logFailedAuthAttempt({
        data: {
          stage: "otp_request",
          email: parsed.data.email,
          reason: otpErr.message,
        },
      });
      return setError(
        "Could not send a verification code. Verify your email address or contact an administrator.",
      );
    }

    setEmail(parsed.data.email);
    setCode("");
    setStep("code");
    toast.success(`An 8-digit verification code was sent to ${parsed.data.email}`);
  }

  async function submitVerification(codeToVerify: string) {
    if (verifyingRef.current) return;
    setError(null);
    const parsed = otpVerifySchema.safeParse({ email, code: codeToVerify });
    if (!parsed.success) {
      return setError(
        parsed.error.issues[0]?.message ??
          "Enter the 8-digit verification code sent to your email.",
      );
    }

    verifyingRef.current = true;
    setBusy(true);
    try {
      const { error: verifyErr } = await supabase.auth.verifyOtp({
        email: parsed.data.email,
        token: parsed.data.code,
        type: "email",
      });

      if (verifyErr) {
        void logFailedAuthAttempt({
          data: {
            stage: "otp_verify",
            email: parsed.data.email,
            reason: verifyErr.message,
          },
        });
        setError("Wrong verification code, please try again.");
        return;
      }

      queryClient.removeQueries({ queryKey: ["current-user"] });
      toast.success("Signed in");
      const targetRoute =
        import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true" ? "/workspace" : "/dashboard";
      navigate({ to: targetRoute, replace: true });
    } finally {
      verifyingRef.current = false;
      setBusy(false);
    }
  }

  function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    void submitVerification(code);
  }

  return (
    <AuthLayout
      eyebrow={step === "email" ? "Step 1 of 2 · Firm Email" : "Step 2 of 2 · 8-Digit Verification"}
      title={step === "email" ? "Staff Sign In" : "Enter Verification Code"}
      subtitle={
        step === "email"
          ? "Passwordless access — enter your firm email to receive an 8-digit one-time sign-in code."
          : `We sent an 8-digit verification code to ${email}. Enter all digits from the latest email.`
      }
    >
      {step === "email" ? (
        <form onSubmit={requestCode} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email">Firm email address</Label>
            <div className="relative">
              <Mail
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="advocate@celawllp.com"
                className="h-11 pl-10"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          </div>

          {TURNSTILE_SITE_KEY ? (
            <div className="flex justify-center pt-1">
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
            <p className="rounded-lg border border-dashed bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
              {import.meta.env.PROD
                ? "Turnstile site key missing (VITE_TURNSTILE_SITE_KEY)."
                : "Local dev: add Cloudflare's test key 1x00000000000000000000AA to VITE_TURNSTILE_SITE_KEY in .env to test Turnstile."}
            </p>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <Button
            type="submit"
            className="h-11 w-full gap-2"
            loading={busy}
            disabled={Boolean(TURNSTILE_SITE_KEY) && !captchaToken}
          >
            {busy ? (
              "Sending code…"
            ) : (
              <>
                Send 8-digit sign-in code <ArrowRight className="h-4 w-4" />
              </>
            )}
          </Button>

          <div className="border-t pt-4 text-center text-sm text-muted-foreground">
            Applying to join the firm?{" "}
            <Link to="/lawyer-application" className="font-medium text-primary hover:underline">
              Submit a lawyer application
            </Link>
            .
          </div>
        </form>
      ) : (
        <form onSubmit={verifyCode} className="space-y-5">
          <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3.5 py-2.5 text-xs">
            <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
              <MailCheck className="h-4 w-4 shrink-0 text-[#c8a45c]" />
              <span className="truncate font-medium text-foreground">{email}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setStep("email");
                setCode("");
                setError(null);
                resetCaptcha();
              }}
              className="shrink-0 font-medium text-primary hover:underline"
            >
              Change
            </button>
          </div>

          <div className="space-y-3">
            {error && (
              <p role="alert" className="text-center text-sm font-medium text-destructive">
                {error}
              </p>
            )}
            <Label htmlFor="otp-code" className="sr-only">
              8-digit email verification code
            </Label>
            <OtpCodeInput
              id="otp-code"
              value={code}
              onChange={(next) => {
                setCode(next);
                if (error) setError(null);
              }}
              onComplete={(completed) => void submitVerification(completed)}
              length={8}
              disabled={busy}
              error={Boolean(error)}
              autoFocus
            />
          </div>

          <Button
            type="submit"
            className="h-11 w-full gap-2"
            loading={busy}
            disabled={code.length < 8}
          >
            {busy ? (
              "Verifying…"
            ) : (
              <>
                Verify Code <ArrowRight className="h-4 w-4" />
              </>
            )}
          </Button>

          <p className="text-center text-xs text-muted-foreground">
            Didn&apos;t receive the email?{" "}
            <button
              type="button"
              className="font-medium text-primary hover:underline"
              onClick={() => {
                setStep("email");
                setCode("");
                setError(null);
                resetCaptcha();
              }}
            >
              Click here to resend.
            </button>
          </p>
        </form>
      )}
    </AuthLayout>
  );
}
