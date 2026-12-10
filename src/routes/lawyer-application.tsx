import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { MailCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AuthLayout } from "@/components/app/auth-layout";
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
    setStep("code");
  }

  async function verifyEmail(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const parsed = otpVerifySchema.safeParse({ email, code });
    if (!parsed.success)
      return setError(parsed.error.issues[0]?.message ?? "Enter the current email code.");

    setBusy(true);
    const { error: verifyError } = await supabase.auth.verifyOtp({
      email: parsed.data.email,
      token: parsed.data.code,
      type: "email",
    });
    setBusy(false);
    if (verifyError)
      return setError("The verification code was not accepted. Request a new code and try again.");
    setStep("application");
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
      title={step === "submitted" ? "Application Submitted" : "Lawyer Application"}
      subtitle={
        step === "email"
          ? "Verify any email address before submitting an application. Verification does not grant firm access."
          : step === "code"
            ? `Enter the latest code sent to ${email}.`
            : step === "submitted"
              ? "The firm administrator will review your application. No matter, document, or financial access is granted while it is pending."
              : "Provide your details for administrator review."
      }
    >
      {step === "email" ? (
        <form onSubmit={requestCode} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="application-email">Email address</Label>
            <Input
              id="application-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </div>
          {TURNSTILE_SITE_KEY && (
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
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button
            type="submit"
            className="w-full"
            disabled={busy || (Boolean(TURNSTILE_SITE_KEY) && !captchaToken)}
          >
            {busy ? "Sending code…" : "Verify email"}
          </Button>
        </form>
      ) : step === "code" ? (
        <form onSubmit={verifyEmail} className="space-y-4">
          <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <MailCheck className="h-4 w-4 shrink-0 text-primary" />
            <span className="truncate">Code sent to {email}</span>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="application-code">Email verification code</Label>
            <Input
              id="application-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 8))}
              required
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={busy || code.length < 6}>
            {busy ? "Verifying…" : "Verify and continue"}
          </Button>
          <button
            type="button"
            className="w-full text-sm text-muted-foreground hover:underline"
            onClick={() => setStep("email")}
          >
            Use a different email address
          </button>
        </form>
      ) : step === "application" ? (
        <form onSubmit={apply} className="space-y-4">
          <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
            Verified email: {email}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="applicant-name">Full name</Label>
            <Input
              id="applicant-name"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              maxLength={120}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="applicant-phone">Phone (optional)</Label>
            <Input
              id="applicant-phone"
              type="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              maxLength={40}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="application-statement">Application statement</Label>
            <textarea
              id="application-statement"
              className="min-h-32 w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={statement}
              onChange={(event) => setStatement(event.target.value)}
              minLength={20}
              maxLength={4000}
              required
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button
            type="submit"
            className="w-full"
            disabled={busy || fullName.trim().length < 2 || statement.trim().length < 20}
          >
            {busy ? "Submitting…" : "Submit for administrator review"}
          </Button>
        </form>
      ) : (
        <div className="space-y-4 text-sm">
          <p>Access remains blocked until an administrator approves the application.</p>
          {notified === false && (
            <p className="text-amber-700">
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
