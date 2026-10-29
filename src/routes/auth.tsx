import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { AuthLayout } from "@/components/app/auth-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { devCreateAccount } from "@/lib/dev-signup.functions";

export const Route = createFileRoute("/auth")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Sign in — C&E Law Firm Management System" },
      { name: "description", content: "Sign in to the C&E Law Firm Management System." },
      { property: "og:title", content: "Sign in — C&E" },
      { property: "og:description", content: "Secure sign in for C&E firm users." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (data.user) throw redirect({ to: "/dashboard" });
  },
  component: AuthPage,
});

const schema = z.object({
  email: z.string().trim().email("Enter a valid email").max(255),
  password: z.string().min(6, "Password must be at least 6 characters").max(128),
});

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "forgot" | "create">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = schema.safeParse({ email, password });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Invalid input");
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword(parsed.data);
    setBusy(false);
    if (error) return setError(error.message === "Invalid login credentials" ? "Incorrect email or password." : error.message);
    navigate({ to: "/dashboard", replace: true });
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = schema.safeParse({ email, password });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Invalid input");
    if (!fullName.trim()) return setError("Enter your full name");
    setBusy(true);
    try {
      await devCreateAccount({ data: { ...parsed.data, full_name: fullName.trim() } });
      const { error } = await supabase.auth.signInWithPassword(parsed.data);
      if (error) throw error;
      navigate({ to: "/dashboard", replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create account");
    } finally {
      setBusy(false);
    }
  }

  async function forgot(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = schema.shape.email.safeParse(email);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Invalid input");
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(parsed.data, { redirectTo: `${window.location.origin}/reset-password` });
    setBusy(false);
    if (error) return setError(error.message);
    toast.success("If that email belongs to a firm user, a reset link has been sent.");
    setMode("signin");
  }

  return (
    <AuthLayout
      title={mode === "signin" ? "Sign in" : mode === "create" ? "Create account" : "Reset your password"}
      subtitle={mode === "signin" ? "Accounts are created by your firm administrator." : mode === "create" ? "Temporary while the system is being built. The first account becomes administrator." : "We'll email you a secure reset link."}
    >
      <form onSubmit={mode === "signin" ? signIn : mode === "create" ? create : forgot} className="space-y-4">
        {mode === "create" && (
          <div className="space-y-1.5">
            <Label htmlFor="full_name">Full name</Label>
            <Input id="full_name" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {mode !== "forgot" && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">Password</Label>
              {mode === "signin" && <button type="button" className="text-xs text-info hover:underline" onClick={() => { setMode("forgot"); setError(null); }}>Forgot password?</button>}
            </div>
            <Input id="password" type="password" autoComplete={mode === "create" ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "Please wait…" : mode === "signin" ? "Sign in" : mode === "create" ? "Create account" : "Send reset link"}
        </Button>
        {mode === "signin" && (
          <button type="button" className="w-full text-sm text-muted-foreground hover:underline" onClick={() => { setMode("create"); setError(null); }}>No account yet? Create one</button>
        )}
        {mode !== "signin" && (
          <button type="button" className="w-full text-sm text-muted-foreground hover:underline" onClick={() => setMode("signin")}>Back to sign in</button>
        )}
      </form>
    </AuthLayout>
  );
}
