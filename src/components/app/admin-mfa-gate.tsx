import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/app/states";
import { useCurrentUser } from "@/hooks/use-current-user";

type SetupState = "loading" | "enroll" | "challenge" | "pending";

export function AdminMfaGate() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: me } = useCurrentUser();
  const [state, setState] = useState<SetupState>("loading");
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void supabase.auth.mfa.listFactors().then(({ data, error: listError }) => {
      if (!active) return;
      if (listError) {
        setError("Could not load authenticator status. Refresh the page or contact firm support.");
        setState("enroll");
        return;
      }
      const verified = data.totp.find((factor) => factor.status === "verified");
      const pending = data.totp.find((factor) => factor.status !== "verified");
      if (verified) {
        setFactorId(verified.id);
        setState("challenge");
      } else if (pending) {
        setFactorId(pending.id);
        setState("pending");
      } else {
        setState("enroll");
      }
    });
    return () => {
      active = false;
    };
  }, []);

  async function beginEnrollment() {
    setBusy(true);
    setError(null);
    const { data, error: enrollError } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "C & E Law LLP administrator",
      issuer: "C & E Law LLP",
    });
    setBusy(false);
    if (enrollError || !data) {
      setError(enrollError?.message ?? "Could not start authenticator enrollment.");
      return;
    }
    setFactorId(data.id);
    setQrCode(data.totp.qr_code);
    setSecret(data.totp.secret);
    setState("pending");
  }

  async function restartEnrollment() {
    if (!factorId) return beginEnrollment();
    setBusy(true);
    setError(null);
    const { error: removeError } = await supabase.auth.mfa.unenroll({ factorId });
    if (removeError) {
      setBusy(false);
      setError(
        "Could not restart the incomplete setup. Contact firm support for account recovery.",
      );
      return;
    }
    setFactorId(null);
    setQrCode(null);
    setSecret(null);
    const { data, error: enrollError } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "C & E Law LLP administrator",
      issuer: "C & E Law LLP",
    });
    setBusy(false);
    if (enrollError || !data) {
      setState("enroll");
      setError(enrollError?.message ?? "Could not start authenticator enrollment.");
      return;
    }
    setFactorId(data.id);
    setQrCode(data.totp.qr_code);
    setSecret(data.totp.secret);
  }

  async function verifyCode(event: React.FormEvent) {
    event.preventDefault();
    if (!factorId) return;
    setBusy(true);
    setError(null);
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    setBusy(false);
    if (verifyError) {
      setError("The authenticator code was not accepted. Check the code and try again.");
      return;
    }
    const { error: logError } = await supabase.rpc("record_auth_activity", {
      _event_type: "mfa_verified",
    });
    if (logError) console.warn("MFA verification activity could not be recorded.");
    if (me?.profile?.admin_mfa_recovery_pending) {
      const { error: recoveryError } = await supabase.rpc("complete_admin_mfa_recovery");
      if (recoveryError) {
        setError(
          "A fresh authenticator session is required. Wait a few seconds, then verify a new code or sign in again.",
        );
        return;
      }
    }
    await supabase.auth.refreshSession();
    await queryClient.invalidateQueries({ queryKey: ["current-user"] });
  }

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="mx-auto mt-8 max-w-xl rounded-lg border bg-card p-6 shadow-sm">
      <h1 className="text-xl font-semibold">Authenticator MFA required</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Verify with an authenticator app to continue into the C &amp; E Practice Portal.
      </p>

      {state === "loading" ? (
        <LoadingState label="Checking authenticator status…" compact />
      ) : state === "enroll" ? (
        <Button className="mt-5" loading={busy} onClick={beginEnrollment}>
          {busy ? "Starting setup…" : "Set up authenticator"}
        </Button>
      ) : (
        <form onSubmit={verifyCode} className="mt-5 space-y-4">
          {qrCode && (
            <div className="space-y-3 rounded-md border p-4">
              <p className="text-sm">Scan this QR code with your authenticator app.</p>
              <img src={qrCode} alt="Authenticator setup QR code" className="mx-auto h-48 w-48" />
              {secret && (
                <p className="break-all font-mono text-xs text-muted-foreground">
                  Manual setup key: {secret}
                </p>
              )}
            </div>
          )}
          {state === "pending" && !qrCode && (
            <p className="text-sm text-muted-foreground">
              An incomplete authenticator setup was found. Verify with its code or restart the
              setup.
            </p>
          )}
          <label className="block space-y-1.5 text-sm" htmlFor="admin-totp-code">
            <span>Authenticator code</span>
            <Input
              id="admin-totp-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 8))}
              required
            />
          </label>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={busy} disabled={code.length < 6}>
              {busy ? "Verifying…" : "Verify and continue"}
            </Button>
            {state === "pending" && !qrCode && (
              <Button type="button" variant="outline" disabled={busy} onClick={restartEnrollment}>
                Restart setup
              </Button>
            )}
          </div>
        </form>
      )}
      {error && state === "enroll" && <p className="mt-3 text-sm text-destructive">{error}</p>}
      <div className="mt-6 border-t pt-4">
        <Button type="button" variant="outline" size="sm" onClick={signOut}>
          Sign out
        </Button>
      </div>
    </div>
  );
}
