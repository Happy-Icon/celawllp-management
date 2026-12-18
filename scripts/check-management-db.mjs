import postgres from "postgres";
import {
  assertManagementWorkspaceSupabaseUrl,
  parseManagementDatabaseUrl,
} from "../src/lib/management-db-config.mjs";

const configurationOnly = process.argv.includes("--config-only");
const productionCutover =
  process.argv.includes("--production") || process.env["MANAGEMENT_PRODUCTION_CUTOVER"] === "true";
let sql;

try {
  const supabaseUrl = process.env["SUPABASE_URL"];
  const databaseUrl = process.env["MANAGEMENT_DATABASE_URL"];
  if (!supabaseUrl || !databaseUrl) {
    throw new Error("Required server configuration is missing.");
  }

  assertManagementWorkspaceSupabaseUrl(supabaseUrl, { productionCutover });
  const validatedDatabaseUrl = parseManagementDatabaseUrl(databaseUrl, { productionCutover });
  const envLabel = productionCutover ? "Production" : "Staging";
  const expectedLoginRole = productionCutover ? "management_prod_login" : "management_staging_login";

  if (configurationOnly) {
    console.log(`${envLabel} URL shape passed; no database connection was opened.`);
  } else {
    const customCaCert = process.env["MANAGEMENT_DATABASE_CA_CERT"]?.trim();
    const sslOption = customCaCert
      ? { ca: customCaCert.replace(/\\n/g, "\n"), rejectUnauthorized: true }
      : validatedDatabaseUrl.sslMode === "require"
        ? "require"
        : "verify-full";

    sql = postgres(validatedDatabaseUrl.connectionString, {
      ssl: sslOption,
      connect_timeout: 5,
      idle_timeout: 5,
      max: 1,
      prepare: false,
    });

    const [role] = await sql`
      SELECT
        session_user::text AS session_user,
        current_user::text AS current_user,
        login.rolsuper AS is_superuser,
        login.rolbypassrls AS bypasses_rls,
        login.rolcanlogin AS can_login,
        pg_catalog.pg_has_role(session_user, executor.oid, 'USAGE') AS inherits_executor,
        pg_catalog.has_function_privilege(
          session_user,
          scoped_function.oid,
          'EXECUTE'
        ) AS can_call_identity_read,
        NOT pg_catalog.has_table_privilege(session_user, profile_table.oid, 'SELECT') AS cannot_read_profiles_directly,
        NOT pg_catalog.has_table_privilege(session_user, roles_table.oid, 'SELECT') AS cannot_read_roles_directly,
        owner.rolname AS function_owner,
        owner.rolsuper AS owner_is_superuser,
        owner.rolbypassrls AS owner_bypasses_rls,
        owner.rolcanlogin AS owner_can_login
      FROM pg_catalog.pg_roles AS login
      JOIN pg_catalog.pg_roles AS executor
        ON executor.rolname = 'management_workspace_executor'
      JOIN pg_catalog.pg_roles AS owner
        ON owner.rolname = 'management_identity_owner'
      JOIN pg_catalog.pg_proc AS scoped_function
        ON scoped_function.oid = pg_catalog.to_regprocedure(
          'management_private.read_workspace_identity(uuid)'
        )
      JOIN pg_catalog.pg_class AS profile_table
        ON profile_table.oid = 'public.profiles'::regclass
      JOIN pg_catalog.pg_class AS roles_table
        ON roles_table.oid = 'public.user_roles'::regclass
      WHERE login.rolname = session_user
        AND scoped_function.proowner = owner.oid
        AND scoped_function.prosecdef
        AND profile_table.relowner <> owner.oid
        AND roles_table.relowner <> owner.oid
    `;

    if (
      !role ||
      role.session_user !== expectedLoginRole ||
      role.current_user !== role.session_user ||
      role.is_superuser ||
      role.bypasses_rls ||
      !role.can_login ||
      !role.inherits_executor ||
      !role.can_call_identity_read ||
      !role.cannot_read_profiles_directly ||
      !role.cannot_read_roles_directly ||
      role.function_owner !== "management_identity_owner" ||
      role.owner_is_superuser ||
      role.owner_bypasses_rls ||
      role.owner_can_login
    ) {
      throw new Error("Restricted role configuration did not pass.");
    }

    const probe = await sql`
      SELECT *
      FROM management_private.read_workspace_identity(NULL::uuid)
    `;
    if (probe.length !== 0) throw new Error("The redacted probe returned unexpected rows.");
    console.log(
      `${envLabel} database target and restricted read-only role checks passed; no user records were read.`,
    );
  }
} catch {
  console.error(
    "Management database readiness check failed; configuration and database details were withheld.",
  );
  process.exitCode = 1;
} finally {
  if (sql) await sql.end({ timeout: 1 }).catch(() => undefined);
}