import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Unlink,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/app/states";
import { Field } from "@/components/app/form-dialog";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { useCurrentUser } from "@/hooks/use-current-user";
import { setFirmMfaRequired, setMyMfaEnabled } from "@/server/modules/workspace-identity.functions";
import {
  listCategoryStages,
  listMatterCategories,
  upsertCategoryStage,
  upsertMatterCategory,
} from "@/server/modules/file-register.functions";
import {
  listPaymentPurposeCategories,
  upsertPaymentPurposeCategory,
} from "@/server/modules/finance.functions";
import { TIMEZONE, formatDateTime } from "@/lib/format";
import { errMsg } from "@/lib/queries";
import { GOOGLE_CALENDAR_SYNC_ENABLED } from "@/lib/google-calendar-config";
import {
  disconnectGoogleCalendar,
  getGoogleCalendarStatus,
  startGoogleCalendarAuth,
  syncMyGoogleCalendar,
} from "@/lib/google-calendar.functions";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "Settings — C & E Law LLP" },
      { name: "description", content: "Manage your profile and firm configuration." },
    ],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const settingsQ = useQuery({
    queryKey: ["app-settings"],
    enabled: Boolean(me?.isAdmin),
    queryFn: async () => {
      const { data, error } = await supabase.from("app_settings").select("key, value");
      if (error) throw error;
      const map: Record<string, unknown> = {};
      for (const row of data) map[row.key] = row.value;
      return map;
    },
  });

  const [vatRate, setVatRate] = useState("16");
  const [maxSeats, setMaxSeats] = useState("15");

  useEffect(() => {
    setName(me?.profile?.full_name ?? "");
    setPhone(me?.profile?.phone ?? "");
    setTitle(me?.profile?.title ?? "");
  }, [me]);

  useEffect(() => {
    if (!settingsQ.data) return;
    if (settingsQ.data.default_vat_rate != null)
      setVatRate(String(settingsQ.data.default_vat_rate));
    if (settingsQ.data.max_active_users != null)
      setMaxSeats(String(settingsQ.data.max_active_users));
  }, [settingsQ.data]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!me || !name.trim() || name.length > 120) return toast.error("Enter a valid name.");
    if (phone && !/^\+?[0-9 ]{9,15}$/.test(phone)) return toast.error("Invalid phone number.");
    setBusy(true);
    const { error } = await supabase
      .from("profiles")
      .update({ full_name: name.trim(), phone: phone || null, title: title.trim() || null })
      .eq("id", me.user.id);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Profile saved");
    qc.invalidateQueries({ queryKey: ["current-user"] });
  }

  const saveFirmSettings = useMutation({
    mutationFn: async () => {
      const vat = Number(vatRate);
      const seats = Number(maxSeats);
      if (Number.isNaN(vat) || vat < 0 || vat > 100)
        throw new Error("VAT rate must be between 0 and 100.");
      if (!Number.isInteger(seats) || seats < 1 || seats > 100)
        throw new Error("Active seats must be between 1 and 100.");

      const { error } = await supabase.from("app_settings").upsert([
        { key: "default_vat_rate", value: vat },
        { key: "max_active_users", value: seats },
      ]);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Firm settings updated");
      qc.invalidateQueries({ queryKey: ["app-settings"] });
      qc.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <div className="max-w-2xl space-y-8">
      <PageHeader title="Settings" description={`Currency: KSh · Timezone: ${TIMEZONE}`} />

      <form onSubmit={saveProfile} className="space-y-4 rounded-lg border bg-card p-6 shadow-card">
        <h2 className="text-lg font-semibold">Profile</h2>
        <Field label="Account email">
          <Input value={me?.user.email ?? ""} disabled />
        </Field>
        <Field label="Full name">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Title">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Partner, Advocate"
          />
        </Field>
        <Field label="Phone">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+254 7..." />
        </Field>
        <Button type="submit" disabled={busy}>
          Save profile
        </Button>
      </form>

      {GOOGLE_CALENDAR_SYNC_ENABLED && <GoogleCalendarCard />}

      <TwoFactorAuthCard />

      <div className="space-y-2 rounded-lg border bg-card p-6 shadow-card">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-emerald-600" />
          <h2 className="text-lg font-semibold">Passwordless Email-Code Security</h2>
        </div>
        <p className="text-sm text-muted-foreground">
          Your account uses one-time 6-digit verification codes sent to your account email inbox
          protected by Cloudflare Turnstile. No password is stored or required.
        </p>
      </div>

      {me?.isAdmin && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveFirmSettings.mutate();
          }}
          className="space-y-4 rounded-lg border bg-card p-6 shadow-card"
        >
          <h2 className="text-lg font-semibold">Firm Configuration (Admin)</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Default Kenya VAT rate (%)">
              <Input
                type="number"
                step="0.5"
                min="0"
                max="100"
                value={vatRate}
                onChange={(e) => setVatRate(e.target.value)}
              />
            </Field>
            <Field label="Active staff seat limit">
              <Input
                type="number"
                min="1"
                max="100"
                value={maxSeats}
                onChange={(e) => setMaxSeats(e.target.value)}
              />
            </Field>
          </div>
          <Button type="submit" disabled={saveFirmSettings.isPending}>
            {saveFirmSettings.isPending ? "Saving…" : "Save firm configuration"}
          </Button>
        </form>
      )}

      {me?.isAdmin && import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true" && (
        <PracticeWorkflowSettingsCard />
      )}
    </div>
  );
}

function PracticeWorkflowSettingsCard() {
  const qc = useQueryClient();
  const [catCode, setCatCode] = useState("");
  const [catLabel, setCatLabel] = useState("");
  const [catPrefix, setCatPrefix] = useState("");
  const [catBaseType, setCatBaseType] = useState<
    "land" | "litigation" | "family" | "immigration" | "compliance" | "advisory"
  >("advisory");
  const [catCourtGoing, setCatCourtGoing] = useState(false);
  const [catOrder, setCatOrder] = useState("20");

  const [selectedCat, setSelectedCat] = useState("civil_litigation");
  const [stageCode, setStageCode] = useState("");
  const [stageLabel, setStageLabel] = useState("");
  const [stageOrder, setStageOrder] = useState("20");

  const [purposeGroup, setPurposeGroup] = useState<
    "civil_litigation" | "criminal_litigation" | "conveyancing" | "general"
  >("civil_litigation");
  const [purposeLabel, setPurposeLabel] = useState("");
  const [purposeOrder, setPurposeOrder] = useState("20");

  const categoriesQuery = useQuery({
    queryKey: ["workspace-matter-categories"],
    queryFn: () => listMatterCategories(),
  });

  const stagesQuery = useQuery({
    queryKey: ["workspace-matter-stages", selectedCat],
    queryFn: () => listCategoryStages({ data: { categoryCode: selectedCat } }),
  });

  const purposesQuery = useQuery({
    queryKey: ["workspace-payment-purposes", purposeGroup],
    queryFn: () => listPaymentPurposeCategories({ data: { practiceGroup: purposeGroup } }),
  });

  const saveCategoryMut = useMutation({
    mutationFn: upsertMatterCategory,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["workspace-matter-categories"] });
      setCatCode("");
      setCatLabel("");
      setCatPrefix("");
      toast.success("Practice category saved.");
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const saveStageMut = useMutation({
    mutationFn: upsertCategoryStage,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["workspace-matter-stages", selectedCat] });
      setStageCode("");
      setStageLabel("");
      toast.success("Stage template updated.");
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const savePurposeMut = useMutation({
    mutationFn: upsertPaymentPurposeCategory,
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["workspace-payment-purposes", purposeGroup] });
      setPurposeLabel("");
      toast.success("Payment purpose category saved.");
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  return (
    <div className="space-y-6 rounded-lg border bg-card p-6 shadow-card">
      <div>
        <h2 className="text-lg font-semibold">
          Practice Categories, Stage Templates &amp; Payment Purposes (Admin)
        </h2>
        <p className="text-sm text-muted-foreground">
          Configure practice areas, category-specific case stages, and structured payment purpose
          options without altering core code.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveCategoryMut.mutate({
            data: {
              code: catCode,
              label: catLabel,
              filePrefix: catPrefix.toUpperCase(),
              baseMatterType: catBaseType,
              isCourtGoing: catCourtGoing,
              isEnabled: true,
              displayOrder: Number(catOrder) || 20,
            },
          });
        }}
        className="grid gap-3 rounded-md border p-4 sm:grid-cols-2"
      >
        <h3 className="text-sm font-semibold sm:col-span-2">
          Add or Update Practice Category ({categoriesQuery.data?.length ?? 0} configured)
        </h3>
        <Input
          required
          value={catCode}
          onChange={(e) => setCatCode(e.target.value)}
          placeholder="Code (e.g. intellectual_property)"
        />
        <Input
          required
          value={catLabel}
          onChange={(e) => setCatLabel(e.target.value)}
          placeholder="Label (e.g. Intellectual Property)"
        />
        <Input
          required
          maxLength={8}
          value={catPrefix}
          onChange={(e) => setCatPrefix(e.target.value.toUpperCase())}
          placeholder="File prefix (e.g. IP)"
        />
        <select
          aria-label="Base matter type"
          className="h-10 rounded-md border bg-background px-3 text-sm"
          value={catBaseType}
          onChange={(e) => setCatBaseType(e.target.value as typeof catBaseType)}
        >
          <option value="litigation">Litigation Base</option>
          <option value="land">Conveyancing / Land Base</option>
          <option value="family">Family Base</option>
          <option value="immigration">Immigration Base</option>
          <option value="compliance">Compliance Base</option>
          <option value="advisory">Advisory / Commercial Base</option>
        </select>
        <Input
          type="number"
          min="1"
          value={catOrder}
          onChange={(e) => setCatOrder(e.target.value)}
          placeholder="Display order"
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={catCourtGoing}
            onChange={(e) => setCatCourtGoing(e.target.checked)}
          />
          Court-going category (allows external court case no.)
        </label>
        <div className="sm:col-span-2">
          <Button type="submit" size="sm" disabled={saveCategoryMut.isPending}>
            Save Practice Category
          </Button>
        </div>
      </form>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveStageMut.mutate({
            data: {
              categoryCode: selectedCat,
              stageCode,
              displayOrder: Number(stageOrder) || 20,
              label: stageLabel,
              isEnabled: true,
            },
          });
        }}
        className="grid gap-3 rounded-md border p-4 sm:grid-cols-2"
      >
        <h3 className="text-sm font-semibold sm:col-span-2">
          Add or Update Stage Step ({stagesQuery.data?.length ?? 0} in selected workflow)
        </h3>
        <select
          aria-label="Workflow category"
          className="h-10 rounded-md border bg-background px-3 text-sm sm:col-span-2"
          value={selectedCat}
          onChange={(e) => setSelectedCat(e.target.value)}
        >
          {(categoriesQuery.data ?? []).map((cat) => (
            <option key={cat.code} value={cat.code}>
              {cat.label} ({cat.file_prefix})
            </option>
          ))}
        </select>
        <Input
          required
          value={stageCode}
          onChange={(e) => setStageCode(e.target.value)}
          placeholder="Stage code (e.g. mediation_review)"
        />
        <Input
          required
          value={stageLabel}
          onChange={(e) => setStageLabel(e.target.value)}
          placeholder="Stage label (e.g. Mediation review)"
        />
        <Input
          type="number"
          min="1"
          value={stageOrder}
          onChange={(e) => setStageOrder(e.target.value)}
          placeholder="Order (e.g. 19)"
        />
        <div>
          <Button type="submit" size="sm" disabled={saveStageMut.isPending}>
            Save Stage Step
          </Button>
        </div>
      </form>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          savePurposeMut.mutate({
            data: {
              practiceGroup: purposeGroup,
              label: purposeLabel,
              isEnabled: true,
              displayOrder: Number(purposeOrder) || 20,
            },
          });
        }}
        className="grid gap-3 rounded-md border p-4 sm:grid-cols-2"
      >
        <h3 className="text-sm font-semibold sm:col-span-2">
          Add Payment Purpose Category ({purposesQuery.data?.length ?? 0} listed)
        </h3>
        <select
          aria-label="Purpose practice group"
          className="h-10 rounded-md border bg-background px-3 text-sm"
          value={purposeGroup}
          onChange={(e) => setPurposeGroup(e.target.value as typeof purposeGroup)}
        >
          <option value="civil_litigation">Civil Litigation</option>
          <option value="criminal_litigation">Criminal Litigation</option>
          <option value="conveyancing">Conveyancing</option>
          <option value="general">General / Other Matters</option>
        </select>
        <Input
          required
          value={purposeLabel}
          onChange={(e) => setPurposeLabel(e.target.value)}
          placeholder="Purpose label (e.g. Valuation Tribunal Fee)"
        />
        <Input
          type="number"
          min="1"
          value={purposeOrder}
          onChange={(e) => setPurposeOrder(e.target.value)}
          placeholder="Display order"
        />
        <div>
          <Button type="submit" size="sm" disabled={savePurposeMut.isPending}>
            Save Payment Purpose
          </Button>
        </div>
      </form>
    </div>
  );
}

function TwoFactorAuthCard() {
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();
  const mediatedWorkspace = import.meta.env.VITE_MANAGEMENT_MEDIATED_WORKSPACE === "true";

  const [factorId, setFactorId] = useState<string | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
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

  const firmPolicyMutation = useMutation({
    mutationFn: async (required: boolean) => {
      if (required && !hasVerifiedFactor) {
        throw new Error("Enable your own authenticator app above before requiring MFA firm-wide.");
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
    <div className="space-y-4 rounded-lg border bg-card p-6 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Two-Factor Authentication (Optional TOTP MFA)</h2>
          <p className="text-sm text-muted-foreground">
            Add an optional authenticator app (Google Authenticator, Authy, 1Password) for extra
            sign-in security. Off by default unless enabled by you or required firm-wide.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant={personalMfaEnabled ? "default" : "secondary"}>
            {personalMfaEnabled ? "Personal MFA On" : "Personal MFA Off"}
          </Badge>
          {firmMfaRequired && <Badge variant="outline">Required Firm-Wide</Badge>}
        </div>
      </div>

      {qrCode ? (
        <form onSubmit={verifyAndEnableTotp} className="space-y-4 rounded-md border p-4">
          <p className="text-sm font-medium">
            Scan this QR code with your authenticator app, then enter the 6-digit code below.
          </p>
          <img src={qrCode} alt="Authenticator setup QR code" className="mx-auto h-44 w-44" />
          {secret && (
            <p className="break-all font-mono text-xs text-muted-foreground">
              Manual setup key: {secret}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Authenticator 6-digit code"
              className="max-w-xs"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
              placeholder="6-digit code"
              required
            />
            <Button type="submit" disabled={busy || code.length < 6}>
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
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {!personalMfaEnabled && !hasVerifiedFactor && (
            <Button type="button" disabled={busy} onClick={startTotpSetup}>
              {busy ? "Starting setup…" : "Enable Authenticator App"}
            </Button>
          )}
          {!personalMfaEnabled && hasVerifiedFactor && (
            <Button type="button" disabled={busy} onClick={enableWithExistingFactor}>
              {busy ? "Saving…" : "Enable Personal MFA"}
            </Button>
          )}
          {(personalMfaEnabled || hasVerifiedFactor) && (
            <Button
              type="button"
              variant="outline"
              disabled={busy || firmMfaRequired}
              onClick={disablePersonalMfa}
            >
              {busy ? "Updating…" : "Disable Authenticator App"}
            </Button>
          )}
          {firmMfaRequired && (
            <p className="self-center text-xs text-muted-foreground">
              Personal MFA cannot be disabled while firm-wide MFA is required.
            </p>
          )}
        </div>
      )}

      {mfaError && <p className="text-sm text-destructive">{mfaError}</p>}

      {me?.isAdmin && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t pt-4">
          <div className="space-y-0.5">
            <p className="text-sm font-medium">Require TOTP MFA firm-wide</p>
            <p className="text-xs text-muted-foreground">
              When turned on, all firm administrators, lawyers, and secretaries must verify an
              authenticator code before accessing the workspace.
            </p>
          </div>
          <Switch
            aria-label="Require TOTP MFA firm-wide"
            checked={firmMfaRequired}
            disabled={firmPolicyMutation.isPending}
            onCheckedChange={(checked) => firmPolicyMutation.mutate(checked)}
          />
        </div>
      )}
    </div>
  );
}

function GoogleCalendarCard() {
  const qc = useQueryClient();
  const fetchStatus = useServerFn(getGoogleCalendarStatus);
  const startAuth = useServerFn(startGoogleCalendarAuth);
  const syncNow = useServerFn(syncMyGoogleCalendar);
  const disconnect = useServerFn(disconnectGoogleCalendar);

  const statusQ = useQuery({
    queryKey: ["google-calendar-status"],
    queryFn: () => fetchStatus(),
  });

  const connectMut = useMutation({
    mutationFn: async () => {
      const redirectUri = `${window.location.origin}/google-calendar-callback`;
      return await startAuth({ data: { redirectUri, returnTo: "/settings" } });
    },
    onSuccess: ({ authUrl }) => {
      window.location.href = authUrl;
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const syncMut = useMutation({
    mutationFn: () => syncNow({ data: { appOrigin: window.location.origin } }),
    onSuccess: ({ synced }) => {
      const total = synced.courtAttendances + synced.consultations + synced.reminders;
      toast.success(
        `Synced ${total} upcoming event${total === 1 ? "" : "s"} (${synced.courtAttendances} court, ${synced.consultations} consultation, ${synced.reminders} reminder)`,
      );
      qc.invalidateQueries({ queryKey: ["google-calendar-status"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const disconnectMut = useMutation({
    mutationFn: () => disconnect(),
    onSuccess: () => {
      toast.success("Google Calendar disconnected");
      qc.invalidateQueries({ queryKey: ["google-calendar-status"] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const st = statusQ.data;
  const callbackUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/google-calendar-callback`
      : "/google-calendar-callback";

  return (
    <div className="space-y-4 rounded-lg border bg-card p-6 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Calendar className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-semibold">Google Calendar Sync</h2>
          </div>
          <p className="text-sm text-muted-foreground">
            Automatically sync your assigned court dates, confirmed consultations, and diary
            reminders to a dedicated <strong>C &amp; E Law Diary</strong> calendar on your Google
            account, with live Free/Busy conflict warnings.
          </p>
        </div>
        {st?.connected && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" /> Connected
          </span>
        )}
      </div>

      {statusQ.isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Checking calendar connection…
        </div>
      ) : !st?.configured ? (
        <div className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
          <div className="flex items-center gap-2 font-medium text-amber-800 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Google OAuth credentials pending</span>
          </div>
          <p className="text-muted-foreground">
            Add these server environment variables in{" "}
            <code className="rounded bg-muted px-1">.env</code> / Vercel to enable connecting:{" "}
            <code className="rounded bg-muted px-1">{(st?.missingEnv ?? []).join(", ")}</code>
          </p>
          <p className="text-xs text-muted-foreground">
            Authorized Redirect URI for Google Cloud Console:{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 select-all">{callbackUrl}</code>
          </p>
        </div>
      ) : st.connected ? (
        <div className="space-y-4">
          <div className="grid gap-3 rounded-md border bg-muted/20 p-4 text-sm sm:grid-cols-2">
            <div>
              <p className="text-xs text-muted-foreground">Connected Google Account</p>
              <p className="font-medium">{st.googleEmail}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Target Calendar</p>
              <p className="font-medium">{st.calendarSummary ?? "C & E Law Diary"}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Synced Events Tracked</p>
              <p className="font-medium">{st.syncedEventsCount}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Last Synced</p>
              <p className="font-medium">
                {st.lastSyncedAt ? formatDateTime(st.lastSyncedAt) : "Not yet"}
              </p>
            </div>
          </div>

          {st.lastError && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Last sync notice: {st.lastError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={syncMut.isPending}
              onClick={() => syncMut.mutate()}
            >
              <RefreshCw className={`h-4 w-4 ${syncMut.isPending ? "animate-spin" : ""}`} />
              {syncMut.isPending ? "Syncing…" : "Sync upcoming now"}
            </Button>

            <ConfirmDialog
              title="Disconnect Google Calendar?"
              description="New court dates, consultations, and reminders will stop syncing to your Google Calendar. Previously synced events in your C & E Law Diary calendar will remain untouched."
              confirmLabel="Disconnect"
              onConfirm={() => disconnectMut.mutate()}
              trigger={
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                >
                  <Unlink className="h-4 w-4" /> Disconnect
                </Button>
              }
            />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <Button type="button" disabled={connectMut.isPending} onClick={() => connectMut.mutate()}>
            {connectMut.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Redirecting to Google…
              </>
            ) : (
              <>
                <Calendar className="h-4 w-4" /> Connect Google Calendar
              </>
            )}
          </Button>
          <p className="text-xs text-muted-foreground">
            Connecting automatically creates your &ldquo;C &amp; E Law Diary&rdquo; calendar and
            syncs all upcoming court attendances, confirmed consultations, and pending reminders.
          </p>
        </div>
      )}
    </div>
  );
}
