import { describe, expect, it } from "vitest";
import { isSupabasePublishableKey } from "./supabase-key";

function legacyKey(role: string): string {
  const payload = btoa(JSON.stringify({ role }))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.signature`;
}

describe("Supabase browser key validation", () => {
  it("accepts opaque publishable keys and legacy anon keys", () => {
    expect(isSupabasePublishableKey("sb_publishable_example")).toBe(true);
    expect(isSupabasePublishableKey(legacyKey("anon"))).toBe(true);
  });

  it("rejects secret keys, service-role JWTs, and malformed values", () => {
    expect(isSupabasePublishableKey("sb_secret_example")).toBe(false);
    expect(isSupabasePublishableKey(legacyKey("service_role"))).toBe(false);
    expect(isSupabasePublishableKey("not-a-supabase-key")).toBe(false);
  });
});
