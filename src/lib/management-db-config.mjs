export const MANAGEMENT_STAGING_PROJECT_REF = "aasqioldkarkxwkbxeft";
export const MANAGEMENT_STAGING_SUPABASE_URL = `https://${MANAGEMENT_STAGING_PROJECT_REF}.supabase.co`;
export const MANAGEMENT_STAGING_DATABASE_HOST = `db.${MANAGEMENT_STAGING_PROJECT_REF}.supabase.co`;

export const MANAGEMENT_PRODUCTION_PROJECT_REF = "rjfrsssybrntbqndoerr";
export const MANAGEMENT_PRODUCTION_SUPABASE_URL = `https://${MANAGEMENT_PRODUCTION_PROJECT_REF}.supabase.co`;
export const MANAGEMENT_PRODUCTION_DATABASE_HOST = `db.${MANAGEMENT_PRODUCTION_PROJECT_REF}.supabase.co`;

export const MANAGEMENT_LOCAL_SUPABASE_URL = "http://127.0.0.1:54321";
const MANAGEMENT_LOCAL_DATABASE_HOST = "127.0.0.1";
const SUPABASE_POOLER_HOST_PATTERN = /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/;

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

function createConfigError(message, code, diagnostic) {
  const error = new Error(message);
  error.code = code;
  if (diagnostic) {
    error.diagnostic = diagnostic;
  }
  return error;
}

const ALLOWED_POOLER_QUERY_KEYS = new Set(["sslmode", "pgbouncer"]);

export function parseManagementDatabaseUrl(value, options = {}) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw createConfigError(
      "MANAGEMENT_DATABASE_URL is not a valid restricted staging connection URL.",
      "DB_URL_SYNTAX_INVALID",
      { hint: "Check URL syntax and percent-encode any special characters in the password." },
    );
  }

  const searchEntries = [...url.searchParams.entries()];
  const soleSslMode =
    searchEntries.length === 1 && searchEntries[0][0] === "sslmode" ? searchEntries[0][1] : null;
  const decodedUsername = decodeURIComponent(url.username);

  const isLocalRehearsal =
    options.localRehearsal === true &&
    options.nodeEnv !== "production" &&
    url.hostname === MANAGEMENT_LOCAL_DATABASE_HOST &&
    ["5432", "54322"].includes(url.port) &&
    decodedUsername === "management_local_login" &&
    soleSslMode === "disable";

  const isPinnedProductionDirect =
    options.productionCutover === true &&
    url.hostname === MANAGEMENT_PRODUCTION_DATABASE_HOST &&
    url.port === "5432" &&
    decodedUsername === "management_prod_login" &&
    (soleSslMode === "verify-full" || soleSslMode === "require");

  const poolerKeysValid = searchEntries.every(([key]) => ALLOWED_POOLER_QUERY_KEYS.has(key));
  const rawPoolerSslMode = url.searchParams.get("sslmode");
  const poolerSslModeValid =
    rawPoolerSslMode === null ||
    rawPoolerSslMode === "require" ||
    rawPoolerSslMode === "verify-full";
  const isPinnedProductionPooler =
    options.productionCutover === true &&
    SUPABASE_POOLER_HOST_PATTERN.test(url.hostname) &&
    ["", "5432", "6543"].includes(url.port) &&
    decodedUsername === `management_prod_login.${MANAGEMENT_PRODUCTION_PROJECT_REF}` &&
    poolerKeysValid &&
    poolerSslModeValid;

  const isPinnedProduction = isPinnedProductionDirect || isPinnedProductionPooler;
  const isPinnedStaging =
    url.hostname === MANAGEMENT_STAGING_DATABASE_HOST &&
    url.port === "5432" &&
    decodedUsername === "management_staging_login" &&
    soleSslMode === "verify-full";

  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.pathname !== "/postgres" ||
    !url.password ||
    url.hash ||
    (!isLocalRehearsal && !isPinnedProduction && !isPinnedStaging)
  ) {
    const hostKind = SUPABASE_POOLER_HOST_PATTERN.test(url.hostname)
      ? "supabase_pooler"
      : url.hostname === MANAGEMENT_PRODUCTION_DATABASE_HOST
        ? "prod_direct"
        : url.hostname === MANAGEMENT_STAGING_DATABASE_HOST
          ? "staging_direct"
          : "other";
    throw createConfigError(
      "MANAGEMENT_DATABASE_URL must use the restricted staging connection or explicitly enabled loopback rehearsal.",
      "DB_URL_POLICY_REJECTED",
      {
        productionCutover: options.productionCutover === true,
        localRehearsal: options.localRehearsal === true,
        protocolValid: ["postgres:", "postgresql:"].includes(url.protocol),
        pathValid: url.pathname === "/postgres",
        hasPassword: Boolean(url.password),
        hasHash: Boolean(url.hash),
        hostKind,
        port: url.port || "default",
        sslMode: rawPoolerSslMode ?? "omitted",
        usernameMatchesProdDirect: decodedUsername === "management_prod_login",
        usernameMatchesProdPooler:
          decodedUsername === `management_prod_login.${MANAGEMENT_PRODUCTION_PROJECT_REF}`,
      },
    );
  }

  const resolvedSslMode = isLocalRehearsal
    ? "disable"
    : isPinnedProductionPooler
      ? (rawPoolerSslMode ?? "require")
      : soleSslMode;

  return {
    connectionString: value,
    host: url.hostname,
    username: decodedUsername,
    environment: isLocalRehearsal ? "local" : isPinnedProduction ? "production" : "staging",
    sslMode: resolvedSslMode,
  };
}
