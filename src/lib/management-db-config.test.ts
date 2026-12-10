import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertManagementStagingSupabaseUrl,
  assertManagementWorkspaceSupabaseUrl,
  MANAGEMENT_LOCAL_SUPABASE_URL,
  MANAGEMENT_PRODUCTION_DATABASE_HOST,
  MANAGEMENT_PRODUCTION_SUPABASE_URL,
  MANAGEMENT_STAGING_DATABASE_HOST,
  MANAGEMENT_STAGING_SUPABASE_URL,
  parseManagementDatabaseUrl,
} from "./management-db-config.mjs";

const fakePassword = "synthetic-password-do-not-log";

function connectionUrl(
  overrides: { host?: string; user?: string; tls?: string; port?: string } = {},
) {
  const host = overrides.host ?? MANAGEMENT_STAGING_DATABASE_HOST;
  const user = overrides.user ?? "management_staging_login";
  const tls = overrides.tls ?? "verify-full";
  const port = overrides.port ?? "5432";
  return `postgresql://${user}:${fakePassword}@${host}:${port}/postgres?sslmode=${tls}`;
}

const assertStagingUrl = (url: string) => () => assertManagementStagingSupabaseUrl(url);

describe("management staging connection guards", () => {
  it("accepts only the confirmed HTTPS Auth project", () => {
    expect(assertStagingUrl(MANAGEMENT_STAGING_SUPABASE_URL)).not.toThrow();
    expect(assertStagingUrl(`${MANAGEMENT_STAGING_SUPABASE_URL}/`)).not.toThrow();
    expect(assertStagingUrl("https://rjfrsssybrntbqndoerr.supabase.co")).toThrow();
    expect(assertStagingUrl("http://aasqioldkarkxwkbxeft.supabase.co")).toThrow();
    expect(assertStagingUrl("https://aasqioldkarkxwkbxeft.supabase.co/path")).toThrow();
  });

  it("accepts the named staging login with the exact database host and verified TLS", () => {
    const parsed = parseManagementDatabaseUrl(connectionUrl());
    expect(parsed.host).toBe(MANAGEMENT_STAGING_DATABASE_HOST);
    expect(parsed.username).toBe("management_staging_login");
    expect(parsed.connectionString).toContain(fakePassword);
  });

  it.each([
    ["shared project host", { host: "db.rjfrsssybrntbqndoerr.supabase.co" }],
    ["wrong database role", { user: "postgres" }],
    ["unverified TLS", { tls: "require" }],
    ["wrong port", { port: "6543" }],
  ])("rejects %s without exposing credentials", (_reason, overrides) => {
    let message = "";
    try {
      parseManagementDatabaseUrl(connectionUrl(overrides));
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).not.toContain(fakePassword);
    expect(message).not.toContain(MANAGEMENT_STAGING_DATABASE_HOST);
    expect(message).toBeTruthy();
  });

  it("keeps the provisioning checker redacted when configuration is invalid", () => {
    const script = resolve(process.cwd(), "scripts", "check-management-db.mjs");
    const result = spawnSync(process.execPath, [script, "--config-only"], {
      encoding: "utf8",
      env: {
        ...process.env,
        SUPABASE_URL: MANAGEMENT_STAGING_SUPABASE_URL,
        MANAGEMENT_DATABASE_URL: connectionUrl({ host: "db.rjfrsssybrntbqndoerr.supabase.co" }),
      },
    });

    expect(result.status).toBe(1);
    expect(`${result.stdout}${result.stderr}`).not.toContain(fakePassword);
    expect(`${result.stdout}${result.stderr}`).not.toContain("rjfrsssybrntbqndoerr");
  });

  it("reports only success when the staging URL shape is valid", () => {
    const script = resolve(process.cwd(), "scripts", "check-management-db.mjs");
    const result = spawnSync(process.execPath, [script, "--config-only"], {
      encoding: "utf8",
      env: {
        ...process.env,
        SUPABASE_URL: MANAGEMENT_STAGING_SUPABASE_URL,
        MANAGEMENT_DATABASE_URL: connectionUrl(),
      },
    });

    expect(result.status).toBe(0);
    expect(`${result.stdout}${result.stderr}`).not.toContain(fakePassword);
    expect(result.stdout).toContain("no database connection was opened");
  });

  it("allows local rehearsal only for the explicit loopback target outside production", () => {
    expect(
      assertManagementWorkspaceSupabaseUrl(MANAGEMENT_LOCAL_SUPABASE_URL, {
        localRehearsal: true,
        nodeEnv: "test",
      }),
    ).toBe("local");
    expect(() =>
      assertManagementWorkspaceSupabaseUrl(MANAGEMENT_LOCAL_SUPABASE_URL, {
        localRehearsal: true,
        nodeEnv: "production",
      }),
    ).toThrow();
    expect(() =>
      assertManagementWorkspaceSupabaseUrl("http://localhost:54321", {
        localRehearsal: true,
        nodeEnv: "test",
      }),
    ).toThrow();
  });

  it("accepts only a loopback database URL and local login for rehearsal", () => {
    const url = `postgresql://management_local_login:${fakePassword}@127.0.0.1:54322/postgres?sslmode=disable`;
    expect(
      parseManagementDatabaseUrl(url, { localRehearsal: true, nodeEnv: "test" }).environment,
    ).toBe("local");
    expect(() =>
      parseManagementDatabaseUrl(url, { localRehearsal: true, nodeEnv: "production" }),
    ).toThrow();
    expect(() =>
      parseManagementDatabaseUrl(url.replace("127.0.0.1", "aasqioldkarkxwkbxeft.supabase.co"), {
        localRehearsal: true,
        nodeEnv: "test",
      }),
    ).toThrow();
  });

  it("allows the restricted production target only when productionCutover is explicitly enabled", () => {
    const prodDbUrl = `postgresql://management_prod_login:${fakePassword}@${MANAGEMENT_PRODUCTION_DATABASE_HOST}:5432/postgres?sslmode=verify-full`;
    expect(() => parseManagementDatabaseUrl(prodDbUrl)).toThrow();
    expect(() =>
      assertManagementWorkspaceSupabaseUrl(MANAGEMENT_PRODUCTION_SUPABASE_URL),
    ).toThrow();

    expect(
      assertManagementWorkspaceSupabaseUrl(MANAGEMENT_PRODUCTION_SUPABASE_URL, {
        productionCutover: true,
      }),
    ).toBe("production");
    expect(parseManagementDatabaseUrl(prodDbUrl, { productionCutover: true }).environment).toBe(
      "production",
    );
  });

  it("allows Supabase IPv4 Session and Transaction Pooler URLs for production cutover", () => {
    const sessionPoolerRequire = `postgresql://management_prod_login.rjfrsssybrntbqndoerr:${fakePassword}@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require`;
    const txPoolerVerifyFull = `postgresql://management_prod_login.rjfrsssybrntbqndoerr:${fakePassword}@aws-1-eu-west-1.pooler.supabase.com:6543/postgres?sslmode=verify-full`;

    expect(() => parseManagementDatabaseUrl(sessionPoolerRequire)).toThrow();

    const parsedSession = parseManagementDatabaseUrl(sessionPoolerRequire, {
      productionCutover: true,
    });
    expect(parsedSession.environment).toBe("production");
    expect(parsedSession.sslMode).toBe("require");
    expect(parsedSession.username).toBe("management_prod_login.rjfrsssybrntbqndoerr");

    const parsedTx = parseManagementDatabaseUrl(txPoolerVerifyFull, {
      productionCutover: true,
    });
    expect(parsedTx.environment).toBe("production");
    expect(parsedTx.sslMode).toBe("verify-full");

    expect(() =>
      parseManagementDatabaseUrl(
        `postgresql://management_prod_login.otherprojectref:${fakePassword}@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require`,
        { productionCutover: true },
      ),
    ).toThrow();
    expect(() =>
      parseManagementDatabaseUrl(
        `postgresql://postgres.rjfrsssybrntbqndoerr:${fakePassword}@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require`,
        { productionCutover: true },
      ),
    ).toThrow();
    expect(() =>
      parseManagementDatabaseUrl(
        `postgresql://management_prod_login.rjfrsssybrntbqndoerr:${fakePassword}@evil.pooler.supabase.com:5432/postgres?sslmode=require`,
        { productionCutover: true },
      ),
    ).toThrow();
    expect(() =>
      parseManagementDatabaseUrl(
        `postgresql://management_prod_login.rjfrsssybrntbqndoerr:${fakePassword}@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=disable`,
        { productionCutover: true },
      ),
    ).toThrow();

    const poolerOmittedSsl = `postgresql://management_prod_login.rjfrsssybrntbqndoerr:${fakePassword}@aws-0-eu-central-1.pooler.supabase.com:5432/postgres`;
    const parsedOmittedSsl = parseManagementDatabaseUrl(poolerOmittedSsl, {
      productionCutover: true,
    });
    expect(parsedOmittedSsl.environment).toBe("production");
    expect(parsedOmittedSsl.sslMode).toBe("require");

    const poolerPgbouncer = `postgresql://management_prod_login.rjfrsssybrntbqndoerr:${fakePassword}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require&pgbouncer=true`;
    expect(parseManagementDatabaseUrl(poolerPgbouncer, { productionCutover: true }).sslMode).toBe(
      "require",
    );

    const poolerPgbouncerOnly = `postgresql://management_prod_login.rjfrsssybrntbqndoerr:${fakePassword}@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?pgbouncer=true`;
    expect(
      parseManagementDatabaseUrl(poolerPgbouncerOnly, { productionCutover: true }).sslMode,
    ).toBe("require");

    let syntaxError: (Error & { code?: string; diagnostic?: unknown }) | undefined;
    try {
      parseManagementDatabaseUrl("not-a-valid-url-p@ss[word", { productionCutover: true });
    } catch (error) {
      syntaxError = error as Error & { code?: string; diagnostic?: unknown };
    }
    expect(syntaxError?.code).toBe("DB_URL_SYNTAX_INVALID");
    expect(syntaxError?.message).not.toContain("p@ss[word");
    expect(JSON.stringify(syntaxError?.diagnostic ?? {})).not.toContain("p@ss[word");

    let hashPasswordError: (Error & { code?: string; diagnostic?: unknown }) | undefined;
    try {
      parseManagementDatabaseUrl(
        `postgresql://management_prod_login.rjfrsssybrntbqndoerr:p@ss#word@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require`,
        { productionCutover: true },
      );
    } catch (error) {
      hashPasswordError = error as Error & { code?: string; diagnostic?: unknown };
    }
    expect(hashPasswordError?.code).toBe("DB_URL_POLICY_REJECTED");
    expect(hashPasswordError?.message).not.toContain("p@ss#word");
    expect(JSON.stringify(hashPasswordError?.diagnostic ?? {})).not.toContain("p@ss#word");

    let policyError: (Error & { code?: string; diagnostic?: unknown }) | undefined;
    try {
      parseManagementDatabaseUrl(
        `postgresql://postgres.rjfrsssybrntbqndoerr:${fakePassword}@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require`,
        { productionCutover: true },
      );
    } catch (error) {
      policyError = error as Error & { code?: string; diagnostic?: unknown };
    }
    expect(policyError?.code).toBe("DB_URL_POLICY_REJECTED");
    expect(policyError?.message).not.toContain(fakePassword);
    expect(JSON.stringify(policyError?.diagnostic ?? {})).not.toContain(fakePassword);
    expect(JSON.stringify(policyError?.diagnostic ?? {})).not.toContain("eu-central-1");
  });
});
