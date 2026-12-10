import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, KeyRound, Lock, ShieldAlert, ShieldCheck, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentUser } from "@/hooks/use-current-user";
import { setFirmMfaRequired, setMyMfaEnabled } from "@/server/modules/workspace-identity.functions";
import { errMsg } from "@/lib/queries";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";

export function SecuritySection() {
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();
  const mediatedWorkspace = import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true";

  const [factorId, setFactorId] = useState<string | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);

  const factorsQuery = useQuery({
    queryKey: ["mfa-factors"],
    queryFn: async () => {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) throw error;
      return data;
    },
  });

  const verifiedFactors = (factorsQuery.data?.totp ?? []).filter((f) => f.status === "verified");
  const unverifiedFactors = (factorsQuery.data?.totp ?? []).filter((f) => f.status !== "verified");
  const hasVerifiedFactor = verifiedFactors.length > 0;
  const personalMfaEnabled = Boolean(me?.mfaEnabled);
  const firmMfaRequired = Boolean(me?.firmMfaRequired);

  async function persistPersonalMfa(enabled: boolean) {
    if (mediatedWorkspace) {
      await setMyMfaEnabled({ data: { enabled } });
    } else if (me?.user.id) {
      const { error } = await supabase
        .from("profiles")
        .update({ mfa_enabled: enabled } as never)
        .eq("id", me.user.id);
      if (error) throw error;
    }
  }

  async function startTotpSetup() {
    setBusy(true);
    setMfaError(null);
    for (const stale of unverifiedFactors) {
      await supabase.auth.mfa.unenroll({ factorId: stale.id });
    }
    const { data, error } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "C & E Law LLP Portal",
      issuer: "C & E Law LLP",
    });
    setBusy(false);
    if (error || !data) {
      setMfaError(error?.message ?? "Could not start authenticator setup.");
      return;
    }
    setFactorId(data.id);
    setQrCode(data.totp.qr_code);
    setSecret(data.totp.secret);
    setCode("");
    setCopiedSecret(false);
  }

  async function verifyAndEnableTotp(e: React.FormEvent) {
    e.preventDefault();
    if (!factorId) return;
    setBusy(true);
    setMfaError(null);
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (verifyError) {
      setBusy(false);
      setMfaError("The authenticator code was not accepted. Check the code and try again.");
      return;
    }
    await supabase.rpc("record_auth_activity", { _event_type: "mfa_verified" });
    await supabase.auth.refreshSession();
    try {
      await persistPersonalMfa(true);
    } catch (err) {
      setBusy(false);
      setMfaError(errMsg(err));
      return;
    }
    setBusy(false);
    setFactorId(null);
    setQrCode(null);
    setSecret(null);
    setCode("");
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["mfa-factors"] }),
      qc.invalidateQueries({ queryKey: ["current-user"] }),
    ]);
    toast.success("Authenticator MFA is now enabled for your account.");
  }

  async function enableWithExistingFactor() {
    setBusy(true);
    setMfaError(null);
    try {
      await persistPersonalMfa(true);
      await qc.invalidateQueries({ queryKey: ["current-user"] });
      toast.success("Authenticator MFA enabled for your account.");
    } catch (err) {
      setMfaError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function disablePersonalMfa() {
    setBusy(true);
    setMfaError(null);
    try {
      await persistPersonalMfa(false);
      for (const factor of [...verifiedFactors, ...unverifiedFactors]) {
        await supabase.auth.mfa.unenroll({ factorId: factor.id });
      }
      setFactorId(null);
      setQrCode(null);
      setSecret(null);
      setCode("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["mfa-factors"] }),
        qc.invalidateQueries({ queryKey: ["current-user"] }),
      ]);
      toast.success("Authenticator MFA has been turned off for your account.");
    } catch (err) {
      setMfaError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function copySetupKey() {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopiedSecret(true);
      toast.success("Setup key copied");
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      toast.error("Could not copy setup key automatically.");
    }
  }

  const firmPolicyMutation = useMutation({
    mutationFn: async (required: boolean) => {
      if (required && !hasVerifiedFactor) {
        throw new Error("Enable your own authenticator app below before requiring MFA firm-wide.");
      }
      if (mediatedWorkspace) {
        return setFirmMfaRequired({ data: { required } });
      }
      const { error } = await supabase
        .from("app_settings")
        .upsert({ key: "require_mfa_firm_wide", value: required });
      if (error) throw error;
      return required;
    },
    onSuccess: async (required) => {
      await qc.invalidateQueries({ queryKey: ["current-user"] });
      toast.success(required ? "Firm-wide MFA is now required." : "Firm-wide MFA is now optional.");
    },
    onError: (err) => {
      const msg = errMsg(err);
      setMfaError(msg);
      toast.error(msg);
    },
  });

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4 shadow-card">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <KeyRound className="h-3.5 w-3.5 text-emerald-600" /> Sign-In Method
          </div>
          <p className="mt-1.5 text-sm font-semibold text-foreground">Email OTP + Turnstile</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Passwordless 8-digit verification</p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-card">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Smartphone className="h-3.5 w-3.5 text-primary" /> Personal TOTP MFA
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <p className="text-sm font-semibold text-foreground">
              {personalMfaEnabled ? "Enabled" : "Optional (Off)"}
            </p>
            <Badge variant={personalMfaEnabled ? "default" : "secondary"} className="text-[11px]">
              {personalMfaEnabled ? "Protected" : "Off"}
            </Badge>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {hasVerifiedFactor ? "Authenticator linked" : "No authenticator linked"}
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-card">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Lock className="h-3.5 w-3.5 text-primary" /> Firm Policy
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <p className="text-sm font-semibold text-foreground">
              {firmMfaRequired ? "Required Firm-Wide" : "Per-User Choice"}
            </p>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {firmMfaRequired ? "Enforced for all staff" : "Users may opt in individually"}
          </p>
        </div>
      </div>

      <Card className="shadow-card">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <Smartphone className="h-4 w-4 text-primary" /> Two-Factor Authentication (TOTP)
              </CardTitle>
              <CardDescription>
                Add an authenticator app (Google Authenticator, Authy, 1Password) for secondary
                sign-in verification. Off by default unless enabled by you or required firm-wide.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge variant={personalMfaEnabled ? "default" : "secondary"}>
                {personalMfaEnabled ? "Personal MFA On" : "Personal MFA Off"}
              </Badge>
              {firmMfaRequired && <Badge variant="outline">Required Firm-Wide</Badge>}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {qrCode ? (
            <form
              onSubmit={verifyAndEnableTotp}
              className="grid gap-6 rounded-lg border bg-muted/20 p-5 md:grid-cols-[200px_1fr]"
            >
              <div className="flex flex-col items-center justify-center rounded-lg border bg-white p-3 shadow-xs">
                <img src={qrCode} alt="Authenticator setup QR code" className="h-40 w-40" />
              </div>

              <div className="space-y-4">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-foreground">
                    1. Scan the QR code with your authenticator app
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Cannot scan? Enter the manual setup key below into your authenticator app.
                  </p>
                </div>

                {secret && (
                  <div className="flex items-center gap-2 rounded-md border bg-background px-3 py-2">
                    <code className="flex-1 break-all font-mono text-xs text-foreground">
                      {secret}
                    </code>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 shrink-0 px-2"
                      onClick={copySetupKey}
                    >
                      {copiedSecret ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" /> Copy
                        </>
                      )}
                    </Button>
                  </div>
                )}

                <div className="space-y-2">
                  <p className="text-sm font-semibold text-foreground">
                    2. Enter the 6-digit verification code
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      aria-label="Authenticator 6-digit code"
                      className="max-w-[180px] font-mono tracking-widest"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={8}
                      value={code}
                      onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
                      placeholder="000000"
                      required
                    />
                    <Button type="submit" loading={busy} disabled={code.length < 6}>
                      {busy ? "Verifying…" : "Verify & Enable MFA"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setQrCode(null);
                        setSecret(null);
                        setFactorId(null);
                        setCode("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2.5">
              {!personalMfaEnabled && !hasVerifiedFactor && (
                <Button type="button" loading={busy} onClick={startTotpSetup}>
                  {!busy && <Smartphone className="h-4 w-4" />}
                  {busy ? "Starting setup…" : "Enable Authenticator App"}
                </Button>
              )}
              {!personalMfaEnabled && hasVerifiedFactor && (
                <Button type="button" loading={busy} onClick={enableWithExistingFactor}>
                  {busy ? "Saving…" : "Enable Personal MFA"}
                </Button>
              )}
              {(personalMfaEnabled || hasVerifiedFactor) && (
                <Button
                  type="button"
                  variant="outline"
                  loading={busy}
                  disabled={firmMfaRequired}
                  onClick={disablePersonalMfa}
                >
                  {busy ? "Updating…" : "Disable Authenticator App"}
                </Button>
              )}
              {firmMfaRequired && (
                <p className="text-xs text-muted-foreground">
                  Personal MFA cannot be disabled while firm-wide MFA is required.
                </p>
              )}
            </div>
          )}

          {mfaError && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{mfaError}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {me?.isAdmin && (
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Lock className="h-4 w-4 text-primary" /> Firm-Wide MFA Policy (Admin)
            </CardTitle>
            <CardDescription>
              Enforce authenticator verification across every Administrator, Lawyer, and Secretary
              account before accessing protected firm data.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-muted/20 p-4">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-foreground">Require TOTP MFA firm-wide</p>
                <p className="text-xs text-muted-foreground">
                  {hasVerifiedFactor
                    ? "Your admin authenticator is enrolled and ready."
                    : "Enroll your personal authenticator app above before turning this on."}
                </p>
              </div>
              <Switch
                aria-label="Require TOTP MFA firm-wide"
                checked={firmMfaRequired}
                disabled={firmPolicyMutation.isPending}
                onCheckedChange={(checked) => firmPolicyMutation.mutate(checked)}
              />
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex items-start gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
        <div>
          <p className="font-medium text-foreground">Passwordless Email-Code Authentication</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Your account signs in using single-use 8-digit verification codes delivered to your
            registered inbox and protected by Cloudflare Turnstile. No password is stored or
            required.
          </p>
        </div>
      </div>
    </div>
  );
}
