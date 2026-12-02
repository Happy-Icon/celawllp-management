import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/app/states";
import { Field } from "@/components/app/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCurrentUser } from "@/hooks/use-current-user";
import { TIMEZONE } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({ meta: [{ title: "Settings — C&E Law Firm Management System" }, { name: "description", content: "Manage your C&E profile and account settings." }, { property: "og:title", content: "Firm Settings — C&E" }, { property: "og:description", content: "Profile and account settings for C&E firm users." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: SettingsPage,
});

function SettingsPage() {
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setName(me?.profile?.full_name ?? ""); setPhone(me?.profile?.phone ?? ""); }, [me]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!me || !name.trim() || name.length > 120) return toast.error("Enter a valid name.");
    if (phone && !/^\+?[0-9 ]{9,15}$/.test(phone)) return toast.error("Invalid phone number.");
    setBusy(true);
    const { error } = await supabase.from("profiles").update({ full_name: name.trim(), phone: phone || null }).eq("id", me.user.id);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Profile saved");
    qc.invalidateQueries({ queryKey: ["current-user"] });
  }

  async function changePw(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 8) return toast.error("New password must be at least 8 characters.");
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw, current_password: cur } as never);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Password changed"); setCur(""); setPw("");
  }

  return (
    <div className="max-w-2xl space-y-8">
      <PageHeader title="Settings" description={`Currency: KSh · Timezone: ${TIMEZONE}`} />
      <form onSubmit={saveProfile} className="space-y-4 rounded-lg border bg-card p-6 shadow-card">
        <h2 className="text-lg font-semibold">Profile</h2>
        <Field label="Email"><Input value={me?.user.email ?? ""} disabled /></Field>
        <Field label="Full name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Phone"><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Button type="submit" disabled={busy}>Save profile</Button>
      </form>
      <form onSubmit={changePw} className="space-y-4 rounded-lg border bg-card p-6 shadow-card">
        <h2 className="text-lg font-semibold">Change password</h2>
        <Field label="Current password"><Input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
        <Field label="New password"><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Button type="submit" disabled={busy}>Update password</Button>
      </form>
    </div>
  );
}
