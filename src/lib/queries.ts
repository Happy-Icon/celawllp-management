import { supabase } from "@/integrations/supabase/client";

export async function fetchClients() {
  const { data, error } = await supabase.from("clients").select("*").order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

export async function fetchProfiles() {
  const { data, error } = await supabase.from("profiles").select("id, full_name, email, is_active").order("full_name");
  if (error) throw error;
  return data;
}

export function filterSearch(s: Record<string, unknown>): { filter?: string } {
  return { filter: typeof s.filter === "string" ? s.filter : undefined };
}

export function errMsg(e: unknown) {
  return e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : "Something went wrong";
}
