export function isSupabasePublishableKey(value: string): boolean {
  const key = value.trim();
  if (key.startsWith("sb_publishable_")) return true;
  if (!key.startsWith("eyJ")) return false;

  const payload = key.split(".")[1];
  if (!payload) return false;

  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    return JSON.parse(decoded).role === "anon";
  } catch {
    return false;
  }
}

export function assertSupabasePublishableKey(value: string): void {
  if (!isSupabasePublishableKey(value)) {
    throw new Error(
      "The browser Supabase key must be a publishable or legacy anon key. Privileged keys are server-only.",
    );
  }
}
