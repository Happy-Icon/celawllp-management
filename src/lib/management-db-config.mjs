export const MANAGEMENT_STAGING_PROJECT_REF = "aasqioldkarkxwkbxeft";
export const MANAGEMENT_STAGING_SUPABASE_URL = `https://${MANAGEMENT_STAGING_PROJECT_REF}.supabase.co`;
export const MANAGEMENT_STAGING_DATABASE_HOST = `db.${MANAGEMENT_STAGING_PROJECT_REF}.supabase.co`;

export const MANAGEMENT_PRODUCTION_PROJECT_REF = "rjfrsssybrntbqndoerr";
export const MANAGEMENT_PRODUCTION_SUPABASE_URL = `https://${MANAGEMENT_PRODUCTION_PROJECT_REF}.supabase.co`;
export const MANAGEMENT_PRODUCTION_DATABASE_HOST = `db.${MANAGEMENT_PRODUCTION_PROJECT_REF}.supabase.co`;

export const MANAGEMENT_LOCAL_SUPABASE_URL = "http://127.0.0.1:54321";
const MANAGEMENT_LOCAL_DATABASE_HOST = "127.0.0.1";

export function assertManagementStagingSupabaseUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("SUPABASE_URL must target the confirmed management staging project.");
  }

  if (
    url.protocol !== "https:" ||
    url.origin !== MANAGEMENT_STAGING_SUPABASE_URL ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    throw new Error("SUPABASE_URL must target the confirmed management staging project.");
  }
}

export function assertManagementWorkspaceSupabaseUrl(value, options = {}) {
  if (
    options.localRehearsal === true &&
    options.nodeEnv !== "production" &&
    value === MANAGEMENT_LOCAL_SUPABASE_URL
  ) {
    return "local";
  }

  if (options.productionCutover === true) {
    let url;
    try {
      url = new URL(value);
    } catch {
      throw new Error("SUPABASE_URL must target the confirmed management production project.");
    }
    if (
      url.protocol === "https:" &&
      url.origin === MANAGEMENT_PRODUCTION_SUPABASE_URL &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password
    ) {
      return "production";
    }
    throw new Error("SUPABASE_URL must target the confirmed management production project.");
  }

  assertManagementStagingSupabaseUrl(value);
  return "staging";
}

export function parseManagementDatabaseUrl(value, options = {}) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("MANAGEMENT_DATABASE_URL is not a valid restricted staging connection URL.");
  }

  const searchEntries = [...url.searchParams.entries()];
  const isLocalRehearsal =
    options.localRehearsal === true &&
    options.nodeEnv !== "production" &&
    url.hostname === MANAGEMENT_LOCAL_DATABASE_HOST &&
    ["5432", "54322"].includes(url.port) &&
    decodeURIComponent(url.username) === "management_local_login" &&
    searchEntries.length === 1 &&
    searchEntries[0][0] === "sslmode" &&
    searchEntries[0][1] === "disable";
  const isPinnedProduction =
    options.productionCutover === true &&
    url.hostname === MANAGEMENT_PRODUCTION_DATABASE_HOST &&
    url.port === "5432" &&
    decodeURIComponent(url.username) === "management_prod_login" &&
    searchEntries.length === 1 &&
    searchEntries[0][0] === "sslmode" &&
    searchEntries[0][1] === "verify-full";
  const isPinnedStaging =
    url.hostname === MANAGEMENT_STAGING_DATABASE_HOST &&
    url.port === "5432" &&
    decodeURIComponent(url.username) === "management_staging_login" &&
    searchEntries.length === 1 &&
    searchEntries[0][0] === "sslmode" &&
    searchEntries[0][1] === "verify-full";

  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.pathname !== "/postgres" ||
    !url.password ||
    url.hash ||
    (!isLocalRehearsal && !isPinnedProduction && !isPinnedStaging)
  ) {
    throw new Error(
      "MANAGEMENT_DATABASE_URL must use the restricted staging connection or explicitly enabled loopback rehearsal.",
    );
  }

  return {
    connectionString: value,
    host: url.hostname,
    username: decodeURIComponent(url.username),
    environment: isLocalRehearsal ? "local" : isPinnedProduction ? "production" : "staging",
  };
}
