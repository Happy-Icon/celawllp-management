import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Lock, Mail, Phone, RotateCcw, Save, User } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentUser } from "@/hooks/use-current-user";
import { Field } from "@/components/app/form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const ROLE_LABELS: Record<string, string> = {
  admin: "Administrator",
  advocate: "Lawyer",
  secretary: "Secretary",
};

function getInitials(name: string, email: string): string {
  const source = name.trim() || email.split("@")[0] || "CE";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const first = parts[0]?.[0] ?? "";
    const last = parts[parts.length - 1]?.[0] ?? "";
    return `${first}${last}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function ProfileSection() {
  const qc = useQueryClient();
  const { data: me } = useCurrentUser();

  const ownProfileQuery = useQuery({
    queryKey: ["my-profile-details", me?.user.id],
    enabled: Boolean(me?.user.id),
    queryFn: async () => {
      if (!me?.user.id) return null;
      const { data, error } = await supabase
        .from("profiles")
        .select("full_name, phone, title")
        .eq("id", me.user.id)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const savedName = ownProfileQuery.data?.full_name ?? me?.profile?.full_name ?? "";
  const savedPhone = ownProfileQuery.data?.phone ?? me?.profile?.phone ?? "";
  const savedTitle = ownProfileQuery.data?.title ?? me?.profile?.title ?? "";

  const [name, setName] = useState(savedName);
  const [phone, setPhone] = useState(savedPhone);
  const [title, setTitle] = useState(savedTitle);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName(savedName);
    setPhone(savedPhone);
    setTitle(savedTitle);
  }, [savedName, savedPhone, savedTitle]);

  const isDirty = name !== savedName || phone !== savedPhone || title !== savedTitle;
  const email = me?.user.email ?? "";
  const roles = me?.roles ?? [];

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!me || !name.trim() || name.trim().length > 120) {
      return toast.error("Enter a valid full name (up to 120 characters).");
    }
    if (phone && !/^\+?[0-9 ]{9,15}$/.test(phone.trim())) {
      return toast.error("Invalid phone number. Use 9 to 15 digits (e.g., +254 712 345 678).");
    }

    setBusy(true);
    const { error } = await supabase
      .from("profiles")
      .update({
        full_name: name.trim(),
        phone: phone.trim() || null,
        title: title.trim() || null,
      })
      .eq("id", me.user.id);
    setBusy(false);

    if (error) return toast.error(error.message);

    toast.success("Profile updated");
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["current-user"] }),
      qc.invalidateQueries({ queryKey: ["my-profile-details", me.user.id] }),
    ]);
  }

  function resetFields() {
    setName(savedName);
    setPhone(savedPhone);
    setTitle(savedTitle);
  }

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden border shadow-card">
        <div className="flex flex-col gap-4 bg-muted/30 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-primary font-display text-lg font-semibold text-primary-foreground shadow-sm">
              {getInitials(savedName, email)}
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate font-display text-xl font-semibold text-foreground">
                  {savedName || email || "Firm Member"}
                </h2>
                {savedTitle && (
                  <span className="text-sm text-muted-foreground">· {savedTitle}</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Mail className="h-3.5 w-3.5" />
                  {email || "No email"}
                </span>
                {savedPhone && (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="h-3.5 w-3.5" />
                    {savedPhone}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {roles.map((role) => (
              <Badge key={role} variant="secondary">
                {ROLE_LABELS[role] ?? role}
              </Badge>
            ))}
            <Badge
              variant="outline"
              className="gap-1 border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
            >
              <CheckCircle2 className="h-3 w-3" /> Active Account
            </Badge>
          </div>
        </div>
      </Card>

      <Card className="shadow-card">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base">
                <User className="h-4 w-4 text-primary" /> Personal Details
              </CardTitle>
              <CardDescription>
                Keep your display name, legal title, and contact number accurate across firm
                documents, files, and client communications.
              </CardDescription>
            </div>
            {isDirty && (
              <Badge
                variant="outline"
                className="border-amber-500/40 text-amber-700 dark:text-amber-300"
              >
                Unsaved changes
              </Badge>
            )}
          </div>
        </CardHeader>

        <form onSubmit={saveProfile}>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Cynthia Wambua"
                maxLength={120}
                required
              />
            </Field>

            <Field label="Professional title">
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Managing Partner, Advocate"
                maxLength={80}
              />
            </Field>

            <Field label="Phone number">
              <Input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+254 712 345 678"
              />
            </Field>

            <Field label="Account email">
              <div className="relative">
                <Input value={email} disabled className="pr-9" />
                <Lock
                  className="pointer-events-none absolute top-1/2 right-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
              </div>
              <p className="text-[11px] text-muted-foreground">
                Verified firm login address (managed by administration).
              </p>
            </Field>
          </CardContent>

          <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/20 px-6 py-3.5">
            <p className="text-xs text-muted-foreground">
              Changes apply immediately to your workspace header and matter assignments.
            </p>
            <div className="flex items-center gap-2">
              {isDirty && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={resetFields}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reset
                </Button>
              )}
              <Button type="submit" size="sm" loading={busy} disabled={!isDirty}>
                {!busy && <Save className="h-3.5 w-3.5" />} {busy ? "Saving…" : "Save profile"}
              </Button>
            </div>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
