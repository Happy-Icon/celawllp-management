-- Staging-only foundation for the first server-mediated identity read.
-- The named login is created without LOGIN or a password; provisioning is separate.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'management_identity_owner') THEN
    CREATE ROLE management_identity_owner
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'management_workspace_executor') THEN
    CREATE ROLE management_workspace_executor
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'management_staging_login') THEN
    CREATE ROLE management_staging_login
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'management_local_login') THEN
    CREATE ROLE management_local_login
      NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;
  END IF;
END $$;

ALTER ROLE management_identity_owner
  NOLOGIN NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE management_workspace_executor
  NOLOGIN NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
ALTER ROLE management_staging_login
  NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;
ALTER ROLE management_local_login
  NOLOGIN NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname IN (
      'management_identity_owner',
      'management_workspace_executor',
      'management_staging_login',
      'management_local_login'
    )
      AND rolsuper
  ) THEN
    RAISE EXCEPTION 'Restricted management roles must not have SUPERUSER.';
  END IF;
END $$;

GRANT management_workspace_executor TO management_staging_login;
GRANT management_workspace_executor TO management_local_login;

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

CREATE SCHEMA IF NOT EXISTS management_private AUTHORIZATION management_identity_owner;
ALTER SCHEMA management_private OWNER TO management_identity_owner;
REVOKE ALL ON SCHEMA management_private FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  EXECUTE format('GRANT USAGE, CREATE ON SCHEMA management_private TO %I', current_user);
END $$;
GRANT USAGE ON SCHEMA management_private TO management_workspace_executor;
GRANT USAGE ON SCHEMA public TO management_identity_owner;
GRANT USAGE ON TYPE public.app_role TO management_identity_owner;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS management_identity_owner_profile_read ON public.profiles;
CREATE POLICY management_identity_owner_profile_read
  ON public.profiles
  FOR SELECT TO management_identity_owner
  USING (
    id = nullif(pg_catalog.current_setting('management.identity_actor_id', true), '')::uuid
  );

DROP POLICY IF EXISTS management_identity_owner_role_read ON public.user_roles;
CREATE POLICY management_identity_owner_role_read
  ON public.user_roles
  FOR SELECT TO management_identity_owner
  USING (
    user_id = nullif(pg_catalog.current_setting('management.identity_actor_id', true), '')::uuid
  );

GRANT SELECT (
  id,
  full_name,
  account_status,
  is_active,
  admin_mfa_recovery_pending,
  admin_mfa_verified_after
) ON public.profiles TO management_identity_owner;
GRANT SELECT (user_id, role) ON public.user_roles TO management_identity_owner;
REVOKE ALL ON public.profiles, public.user_roles
  FROM management_workspace_executor, management_staging_login;

CREATE OR REPLACE FUNCTION management_private.read_workspace_identity(_actor_id uuid)
RETURNS TABLE (
  user_id uuid,
  full_name text,
  roles text[],
  account_status text,
  is_active boolean,
  admin_mfa_recovery_pending boolean,
  admin_mfa_verified_after timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = on
AS $function$
DECLARE
  v_caller text := coalesce(nullif(nullif(pg_catalog.current_setting('role', true), ''), 'none'), session_user);
BEGIN
  IF NOT EXISTS (
    SELECT 1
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
    WHERE login.rolname = v_caller
      AND login.rolname IN ('management_staging_login', 'management_local_login')
      AND login.rolcanlogin
      AND login.rolinherit
      AND NOT login.rolsuper
      AND NOT login.rolcreatedb
      AND NOT login.rolcreaterole
      AND NOT login.rolreplication
      AND NOT login.rolbypassrls
      AND NOT executor.rolcanlogin
      AND NOT executor.rolsuper
      AND NOT executor.rolbypassrls
      AND NOT owner.rolcanlogin
      AND NOT owner.rolsuper
      AND NOT owner.rolbypassrls
      AND scoped_function.proowner = owner.oid
      AND scoped_function.prosecdef
      AND profile_table.relowner <> owner.oid
      AND roles_table.relowner <> owner.oid
      AND pg_catalog.pg_has_role(v_caller, executor.oid, 'USAGE')
      AND pg_catalog.has_function_privilege(v_caller, scoped_function.oid, 'EXECUTE')
      AND NOT pg_catalog.has_table_privilege(v_caller, profile_table.oid, 'SELECT')
      AND NOT pg_catalog.has_table_privilege(v_caller, roles_table.oid, 'SELECT')
  ) THEN
    RAISE EXCEPTION 'Restricted management database role configuration failed verification.'
      USING ERRCODE = '42501';
  END IF;

  IF _actor_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM pg_catalog.set_config('management.identity_actor_id', _actor_id::text, true);

  RETURN QUERY
    SELECT
      profile.id,
      profile.full_name,
      array_agg(user_role.role::text ORDER BY user_role.role::text),
      profile.account_status,
      profile.is_active,
      profile.admin_mfa_recovery_pending,
      profile.admin_mfa_verified_after
    FROM public.profiles AS profile
    JOIN public.user_roles AS user_role ON user_role.user_id = profile.id
    WHERE profile.id = _actor_id
      AND profile.is_active
      AND profile.account_status = 'active'
      AND user_role.role::text IN ('admin', 'advocate', 'secretary')
    GROUP BY
      profile.id,
      profile.full_name,
      profile.account_status,
      profile.is_active,
      profile.admin_mfa_recovery_pending,
      profile.admin_mfa_verified_after;
END;
$function$;

ALTER FUNCTION management_private.read_workspace_identity(uuid)
  OWNER TO management_identity_owner;
REVOKE ALL ON FUNCTION management_private.read_workspace_identity(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION management_private.read_workspace_identity(uuid)
  TO management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;