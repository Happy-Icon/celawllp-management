import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/app/states";
import { Field } from "@/components/app/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCurrentUser } from "@/hooks/use-current-user";
import { COMPANY_EMAIL_DOMAIN } from "@/lib/auth-rules";
import { TIMEZONE } from "@/lib/format";
import { errMsg } from "@/lib/queries";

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
    if (settingsQ.data.default_vat_rate != null) setVatRate(String(settingsQ.data.default_vat_rate));
    if (settingsQ.data.max_active_users != null) setMaxSeats(String(settingsQ.data.max_active_users));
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
      if (Number.isNaN(vat) || vat < 0 || vat > 100) throw new Error("VAT rate must be between 0 and 100.");
      if (!Number.isInteger(seats) || seats < 1 || seats > 100) throw new Error("Active seats must be between 1 and 100.");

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
        <Field label="Company email">
          <Input value={me?.user.email ?? ""} disabled />
        </Field>
        <Field label="Full name">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g., Partner, Advocate" />
        </Field>
        <Field label="Phone">
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+254 7..." />
        </Field>
        <Button type="submit" disabled={busy}>
          Save profile
        </Button>
      </form>

      <div className="space-y-2 rounded-lg border bg-card p-6 shadow-card">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-emerald-600" />
          <h2 className="text-lg font-semibold">Passwordless Email-Code Security</h2>
        </div>
        <p className="text-sm text-muted-foreground">
          Your account uses one-time 6-digit verification codes sent to your{" "}
          <strong>@{COMPANY_EMAIL_DOMAIN}</strong> inbox protected by Cloudflare Turnstile. No password is stored or
          required.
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
              <Input type="number" step="0.5" min="0" max="100" value={vatRate} onChange={(e) => setVatRate(e.target.value)} />
            </Field>
            <Field label="Active staff seat limit">
              <Input type="number" min="1" max="100" value={maxSeats} onChange={(e) => setMaxSeats(e.target.value)} />
            </Field>
          </div>
          <Button type="submit" disabled={saveFirmSettings.isPending}>
            {saveFirmSettings.isPending ? "Saving…" : "Save firm configuration"}
          </Button>
        </form>
      )}
    </div>
  );
}
