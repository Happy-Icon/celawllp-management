import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { assertSupabasePublishableKey } from "@/lib/supabase-key";
import { assertManagementWorkspaceSupabaseUrl } from "@/lib/management-db-config.mjs";

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
    );

    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }

    if (
      supabaseKey.startsWith("sb_publishable_") &&
      headers.get("Authorization") === `Bearer ${supabaseKey}`
    ) {
      headers.delete("Authorization");
    }

    headers.set("apikey", supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

async function authenticateUser(requireManagementWorkspace = false) {
  const SUPABASE_URL = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"];
  const SUPABASE_PUBLISHABLE_KEY =
    process.env["SUPABASE_PUBLISHABLE_KEY"] ||
    process.env["SUPABASE_ANON_KEY"] ||
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    const missing = [
      ...(!SUPABASE_URL ? ["SUPABASE_URL"] : []),
      ...(!SUPABASE_PUBLISHABLE_KEY ? ["SUPABASE_PUBLISHABLE_KEY"] : []),
    ];
    throw new Error(
      `Missing Supabase environment variable(s): ${missing.join(", ")}. See .env.example.`,
    );
  }
  assertSupabasePublishableKey(SUPABASE_PUBLISHABLE_KEY);
  if (requireManagementWorkspace) {
    const serverSupabaseUrl = process.env["SUPABASE_URL"];
    if (!serverSupabaseUrl) {
      throw new Error("SUPABASE_URL must be configured server-side for the management workspace.");
    }
    assertManagementWorkspaceSupabaseUrl(serverSupabaseUrl, {
      localRehearsal: process.env["MANAGEMENT_LOCAL_REHEARSAL"] === "true",
      productionCutover: process.env["MANAGEMENT_PRODUCTION_CUTOVER"] === "true",
      nodeEnv: process.env["NODE_ENV"],
    });
  }

  const request = getRequest();
  if (!request?.headers) throw new Error("Unauthorized: No request headers available");

  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("Unauthorized: Missing bearer token");
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token || token.split(".").length !== 3) {
    throw new Error("Unauthorized: Invalid token");
  }

  const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: {
      fetch: createSupabaseFetch(SUPABASE_PUBLISHABLE_KEY),
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
    auth: {
      storage: undefined,
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  const { data, error } = await supabase.auth.getClaims(token);
  if (error || !data?.claims?.sub) {
    throw new Error("Unauthorized: Invalid or expired session");
  }

  return {
    supabase,
    userId: data.claims.sub,
    claims: data.claims,
  };
}

export const requireAuthenticatedUser = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    return next({ context: await authenticateUser() });
  },
);

export const requireManagementStagingAuth = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    return next({ context: await authenticateUser(true) });
  },
);

export const requireSupabaseAuth = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const context = await authenticateUser();
    const { data: isMember, error } = await context.supabase.rpc("is_firm_member", {
      _user_id: context.userId,
    });
    if (error || !isMember) throw new Error("Forbidden: Active firm access is required.");
    return next({ context });
  },
);
