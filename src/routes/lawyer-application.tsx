import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { AlertCircle, ArrowRight, CheckCircle2, Mail, MailCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AuthLayout } from "@/components/app/auth-layout";
import { OtpCodeInput } from "@/components/app/otp-code-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useServerFn } from "@tanstack/react-start";
import { emailAddressSchema, otpVerifySchema } from "@/lib/auth-rules";
import { submitLawyerApplication } from "@/lib/users.functions";

const TURNSTILE_SITE_KEY = import.meta.env["VITE_TURNSTILE_SITE_KEY"]?.trim() || "";
const REQUIRE_TURNSTILE = Boolean(TURNSTILE_SITE_KEY) || import.meta.env.PROD;

export const Route = createFileRoute("/lawyer-application")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Lawyer Application — C & E Law LLP" },
      { name: "description", content: "Apply to join C & E Law LLP's management portal." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: LawyerApplicationPage,
});

function LawyerApplicationPage() {
  const turnstileRef = useRef<TurnstileInstance | null>(null);
  const verifyingRef = useRef(false);
  const submitApplication = useServerFn(submitLawyerApplication);
  const [step, setStep] = useState<"email" | "code" | "application" | "submitted">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [statement, setStatement] = useState("");
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [notified, setNotified] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function requestCode(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const parsed = emailAddressSchema.safeParse(email);
    if (!parsed.success)
      return setError(parsed.error.issues[0]?.message ?? "Enter a valid email address.");
    if (REQUIRE_TURNSTILE && !TURNSTILE_SITE_KEY) {
      return setError("Security verification is misconfigured. Contact the firm.");
    }
    if (TURNSTILE_SITE_KEY && !captchaToken) {
      return setError("Please complete the security check first.");
    }

    setBusy(true);
    const { error: otpError } = await supabase.auth.signInWithOtp({
      email: parsed.data,
      options: { shouldCreateUser: true, captchaToken: captchaToken ?? undefined },
    });
    setBusy(false);
    setCaptchaToken(null);
    turnstileRef.current?.reset();
    if (otpError)
      return setError("Could not send a verification code. Check the email and try again.");
    setEmail(parsed.data);
    setCode("");
    setStep("code");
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
      const { error: verifyError } = await supabase.auth.verifyOtp({
        email: parsed.data.email,
        token: parsed.data.code,
        type: "email",
      });
      if (verifyError) {
        setError("Wrong verification code. Request a new code and try again.");
        return;
      }
      setStep("application");
    } finally {
      verifyingRef.current = false;
      setBusy(false);
    }
  }

  function verifyEmail(event: React.FormEvent) {
    event.preventDefault();
    void submitVerification(code);
  }

  async function apply(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await submitApplication({
        data: {
          fullName,
          phone: phone || undefined,
          applicationStatement: statement,
        },
      });
      setNotified(result.notified);
      setStep("submitted");
    } catch (submitError) {
      setError(
        submitError instanceof Error ? submitError.message : "Could not submit the application.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      eyebrow={
        step === "email"
          ? "Step 1 of 3 · Verify Email"
          : step === "code"
            ? "Step 2 of 3 · 8-Digit Code"
            : step === "application"
              ? "Step 3 of 3 · Application Details"
              : "Application Received"
      }
      title={step === "submitted" ? "Application Submitted" : "Lawyer Application"}
      subtitle={
        step === "email"
          ? "Verify your email address with an 8-digit code before submitting your application."
          : step === "code"
            ? `Enter the 8-digit verification code sent to ${email}.`
            : step === "submitted"
              ? "The firm administrator will review your application. No matter, document, or financial access is granted while it is pending."
              : "Provide your details for administrator review."
      }
    >
      {step === "email" ? (
        <form onSubmit={requestCode} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="application-email">Email address</Label>
            <div className="relative">
              <Mail
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="application-email"
                type="email"
                autoComplete="email"
                placeholder="advocate@example.com"
                className="h-11 pl-10"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>
          </div>
          {TURNSTILE_SITE_KEY && (
            <div className="flex justify-center pt-1">
              <Turnstile
                ref={turnstileRef}
                siteKey={TURNSTILE_SITE_KEY}
                onSuccess={setCaptchaToken}
                onExpire={() => setCaptchaToken(null)}
                onError={() => {
                  setCaptchaToken(null);
                  setError("Security verification failed to load. Refresh the page and try again.");
                }}
                options={{ theme: "auto", action: "lawyer-application" }}
              />
            </div>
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
                Send 8-digit verification code <ArrowRight className="h-4 w-4" />
              </>
            )}
          </Button>
          <div className="border-t pt-4 text-center text-sm text-muted-foreground">
            Already have an active firm account?{" "}
            <Link to="/auth" className="font-medium text-primary hover:underline">
              Staff sign in
            </Link>
          </div>
        </form>
      ) : step === "code" ? (
        <form onSubmit={verifyEmail} className="space-y-5">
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
            <Label htmlFor="application-code" className="sr-only">
              8-digit email verification code
            </Label>
            <OtpCodeInput
              id="application-code"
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
        </form>
      ) : step === "application" ? (
        <form onSubmit={apply} className="space-y-4">
          <div className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span className="truncate">Verified email: {email}</span>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="applicant-name">Full name</Label>
            <Input
              id="applicant-name"
              placeholder="e.g., Jane Mwangi"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              maxLength={120}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="applicant-phone">Phone number (optional)</Label>
            <Input
              id="applicant-phone"
              type="tel"
              placeholder="+254 712 345 678"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              maxLength={40}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="application-statement">Application statement</Label>
            <textarea
              id="application-statement"
              placeholder="Briefly outline your LSK admission details, practice areas, and experience…"
              className="min-h-32 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={statement}
              onChange={(event) => setStatement(event.target.value)}
              minLength={20}
              maxLength={4000}
              required
            />
          </div>
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <Button
            type="submit"
            className="h-11 w-full"
            loading={busy}
            disabled={fullName.trim().length < 2 || statement.trim().length < 20}
          >
            {busy ? "Submitting…" : "Submit for administrator review"}
          </Button>
        </form>
      ) : (
        <div className="space-y-4 text-sm">
          <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-foreground">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <p>Access remains blocked until an administrator approves the application.</p>
          </div>
          {notified === false && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-800 dark:text-amber-300">
              The application is recorded, but administrator email notification is unavailable; the
              firm should check the pending-application list.
            </p>
          )}
          <Button asChild variant="outline" className="w-full">
            <Link to="/auth">Return to sign in</Link>
          </Button>
        </div>
      )}
    </AuthLayout>
  );
}
