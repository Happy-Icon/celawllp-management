-- Phase 4E: Allow management_prod_login in workspace identity & actor RPCs and reload PostgREST schema.
-- Intentionally preserves existing LOGIN / password state on management_prod_login.

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

CREATE OR REPLACE FUNCTION management_private.read_workspace_identity(_actor_id uuid)
RETURNS TABLE (
  user_id uuid,
  full_name text,
  roles text[],
  account_status text,
  is_active boolean,
  admin_mfa_recovery_pending boolean,
  admin_mfa_verified_after timestamptz,
  mfa_enabled boolean,
  require_mfa_firm_wide boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = on
AS $function$
DECLARE
  v_caller text := coalesce(nullif(nullif(pg_catalog.current_setting('role', true), ''), 'none'), session_user);
  v_firm_mfa boolean := false;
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
      AND login.rolname IN ('management_staging_login', 'management_local_login', 'management_prod_login')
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

  SELECT coalesce((s.value = 'true'::jsonb), false)
  INTO v_firm_mfa
  FROM public.app_settings AS s
  WHERE s.key = 'require_mfa_firm_wide';

  v_firm_mfa := coalesce(v_firm_mfa, false);

  RETURN QUERY
    SELECT
      profile.id,
      profile.full_name,
      array_agg(user_role.role::text ORDER BY user_role.role::text),
      profile.account_status,
      profile.is_active,
      profile.admin_mfa_recovery_pending,
      profile.admin_mfa_verified_after,
      profile.mfa_enabled,
      v_firm_mfa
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
      profile.admin_mfa_verified_after,
      profile.mfa_enabled;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.assert_workspace_actor(
  _actor_id uuid,
  _aal text,
  _issued_at bigint
)
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  caller_role text := coalesce(nullif(nullif(pg_catalog.current_setting('role', true), ''), 'none'), session_user);
  actor_roles text[];
  actor_status text;
  actor_active boolean;
  recovery_pending boolean;
  mfa_verified_after timestamptz;
  actor_mfa_enabled boolean;
  firm_mfa_required boolean := false;
  mfa_required boolean := false;
  is_verified_admin boolean := false;
BEGIN
  PERFORM pg_catalog.set_config('management.identity_actor_id', '', true);
  PERFORM pg_catalog.set_config('management.identity_actor_is_admin', 'false', true);

  IF caller_role NOT IN ('management_staging_login', 'management_local_login', 'management_prod_login')
    OR NOT pg_catalog.pg_has_role(caller_role, 'management_workspace_executor', 'USAGE') THEN
    RAISE EXCEPTION 'Restricted management workspace role is required.' USING ERRCODE = '42501';
  END IF;
  IF _actor_id IS NULL OR _issued_at IS NULL THEN
    RAISE EXCEPTION 'Verified workspace actor is required.' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.set_config('management.identity_actor_id', _actor_id::text, true);
  SELECT
    profile.account_status,
    profile.is_active,
    profile.admin_mfa_recovery_pending,
    profile.admin_mfa_verified_after,
    profile.mfa_enabled
  INTO
    actor_status,
    actor_active,
    recovery_pending,
    mfa_verified_after,
    actor_mfa_enabled
  FROM public.profiles profile
  WHERE profile.id = _actor_id;

  IF NOT FOUND OR actor_status <> 'active' OR NOT actor_active THEN
    PERFORM pg_catalog.set_config('management.identity_actor_id', '', true);
    RAISE EXCEPTION 'Active management account is required.' USING ERRCODE = '42501';
  END IF;

  SELECT array_agg(user_role.role::text ORDER BY user_role.role::text)
  INTO actor_roles
  FROM public.user_roles user_role
  WHERE user_role.user_id = _actor_id
    AND user_role.role::text IN ('admin', 'advocate', 'secretary');

  IF coalesce(cardinality(actor_roles), 0) = 0 THEN
    PERFORM pg_catalog.set_config('management.identity_actor_id', '', true);
    RAISE EXCEPTION 'Authorized management role is required.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce((s.value = 'true'::jsonb), false)
  INTO firm_mfa_required
  FROM public.app_settings s
  WHERE s.key = 'require_mfa_firm_wide';

  firm_mfa_required := coalesce(firm_mfa_required, false);
  mfa_required := coalesce(actor_mfa_enabled, false) OR firm_mfa_required OR coalesce(recovery_pending, false);

  IF mfa_required THEN
    IF _aal <> 'aal2'
      OR recovery_pending
      OR mfa_verified_after IS NULL
      OR _issued_at <= floor(extract(epoch FROM mfa_verified_after))::bigint THEN
      PERFORM pg_catalog.set_config('management.identity_actor_id', '', true);
      RAISE EXCEPTION 'Fresh MFA verification is required.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF 'admin' = ANY(actor_roles) THEN
    is_verified_admin := true;
  END IF;

  PERFORM pg_catalog.set_config(
    'management.identity_actor_is_admin',
    CASE WHEN is_verified_admin THEN 'true' ELSE 'false' END,
    true
  );
  RETURN actor_roles;
END;
$function$;

ALTER FUNCTION management_private.read_workspace_identity(uuid)
  OWNER TO management_identity_owner;
ALTER FUNCTION management_private.assert_workspace_actor(uuid, text, bigint)
  OWNER TO management_identity_owner;

REVOKE ALL ON FUNCTION management_private.read_workspace_identity(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.assert_workspace_actor(uuid, text, bigint)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION management_private.read_workspace_identity(uuid)
  TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.assert_workspace_actor(uuid, text, bigint)
  TO management_workspace_executor;

REVOKE ALL ON FUNCTION management_private.is_matter_responsible_advocate(uuid)
  FROM management_prod_login;
REVOKE ALL ON public.app_settings FROM management_prod_login;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM management_prod_login;
REVOKE ALL ON ALL TABLES IN SCHEMA management_private FROM management_prod_login;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;

NOTIFY pgrst, 'reload schema';
