-- Phase 4B: Optional per-user / firm-wide TOTP MFA and pending secretary approval queue.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS mfa_enabled boolean NOT NULL DEFAULT false;

INSERT INTO public.app_settings (key, value)
VALUES ('require_mfa_firm_wide', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

GRANT SELECT (mfa_enabled), UPDATE (mfa_enabled)
  ON public.profiles TO management_identity_owner;
GRANT SELECT, INSERT, UPDATE
  ON public.app_settings TO management_identity_owner;
REVOKE ALL ON public.app_settings
  FROM management_workspace_executor, management_staging_login, management_local_login;

DROP POLICY IF EXISTS management_identity_owner_profile_self_update ON public.profiles;
CREATE POLICY management_identity_owner_profile_self_update
  ON public.profiles
  FOR UPDATE TO management_identity_owner
  USING (id = management_private.current_actor_id())
  WITH CHECK (id = management_private.current_actor_id());

DROP POLICY IF EXISTS management_identity_owner_app_settings_read ON public.app_settings;
CREATE POLICY management_identity_owner_app_settings_read
  ON public.app_settings
  FOR SELECT TO management_identity_owner
  USING (key = 'require_mfa_firm_wide');

DROP POLICY IF EXISTS management_identity_owner_app_settings_write ON public.app_settings;
CREATE POLICY management_identity_owner_app_settings_write
  ON public.app_settings
  FOR ALL TO management_identity_owner
  USING (
    key = 'require_mfa_firm_wide'
    AND management_private.current_actor_is_verified_admin()
  )
  WITH CHECK (
    key = 'require_mfa_firm_wide'
    AND management_private.current_actor_is_verified_admin()
  );

DROP POLICY IF EXISTS management_identity_owner_assigned_lawyer_read ON public.profiles;
CREATE POLICY management_identity_owner_assigned_lawyer_read
  ON public.profiles
  FOR SELECT TO management_identity_owner
  USING (
    EXISTS (
      SELECT 1
      FROM public.matters matter
      JOIN management_private.secretary_file_access access ON access.matter_id = matter.id
      WHERE matter.responsible_advocate = profiles.id
        AND access.secretary_id = management_private.current_actor_id()
        AND access.status = 'active'
    )
    OR EXISTS (
      SELECT 1
      FROM management_private.secretary_file_access access
      WHERE access.invited_by = profiles.id
        AND access.secretary_id = management_private.current_actor_id()
    )
  );

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.profiles p ON p.id = ur.user_id
      LEFT JOIN public.app_settings s ON s.key = 'require_mfa_firm_wide'
      WHERE ur.user_id = _user_id
        AND ur.role = _role
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          NOT (
            coalesce(p.mfa_enabled, false)
            OR coalesce(s.value = 'true'::jsonb, false)
            OR p.admin_mfa_recovery_pending = true
          )
          OR (
            auth.jwt()->>'aal' = 'aal2'
            AND p.admin_mfa_recovery_pending = false
            AND coalesce(nullif(auth.jwt()->>'iat', '')::bigint, 0)
              > floor(extract(epoch FROM p.admin_mfa_verified_after))::bigint
          )
        )
    );
$$;

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

DROP FUNCTION IF EXISTS management_private.read_workspace_identity(uuid);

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

  IF caller_role NOT IN ('management_staging_login', 'management_local_login')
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

CREATE OR REPLACE FUNCTION management_private.set_my_mfa_enabled(
  _actor_id uuid,
  _aal text,
  _issued_at bigint,
  _enabled boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF _enabled IS NULL THEN
    RAISE EXCEPTION 'MFA flag is required.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles
  SET mfa_enabled = _enabled
  WHERE id = _actor_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active management account is required.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (
    _actor_id,
    CASE WHEN _enabled THEN 'user_mfa_enabled' ELSE 'user_mfa_disabled' END,
    'profile',
    _actor_id
  );

  RETURN _enabled;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.set_firm_mfa_required(
  _actor_id uuid,
  _aal text,
  _issued_at bigint,
  _required boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can update firm-wide MFA policy.' USING ERRCODE = '42501';
  END IF;
  IF _required IS NULL THEN
    RAISE EXCEPTION 'Firm-wide MFA flag is required.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.app_settings(key, value)
  VALUES ('require_mfa_firm_wide', to_jsonb(_required))
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'firm_mfa_policy_updated', 'app_settings', _actor_id);

  RETURN _required;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_pending_secretary_access(
  _actor_id uuid,
  _aal text,
  _issued_at bigint
)
RETURNS TABLE (
  access_id uuid,
  matter_id uuid,
  matter_number text,
  matter_title text,
  client_name text,
  responsible_advocate uuid,
  lawyer_name text,
  secretary_id uuid,
  secretary_name text,
  invited_by uuid,
  invited_by_name text,
  status text,
  invited_at timestamptz,
  pending_revocation_request_id uuid,
  pending_revocation_reason text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  is_admin_or_advocate boolean;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  is_admin_or_advocate := ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles));

  RETURN QUERY
    SELECT
      access.id,
      access.matter_id,
      CASE
        WHEN is_admin_or_advocate THEN matter.matter_number
        ELSE coalesce(matter.matter_number, 'Pending File')
      END,
      CASE
        WHEN is_admin_or_advocate THEN matter.title
        ELSE 'Pending administrator approval'
      END,
      CASE
        WHEN is_admin_or_advocate THEN client.full_name
        ELSE 'Pending administrator approval'
      END,
      matter.responsible_advocate,
      lawyer.full_name,
      access.secretary_id,
      sec.full_name,
      access.invited_by,
      inviter.full_name,
      access.status,
      access.invited_at,
      req.id,
      req.reason
    FROM management_private.secretary_file_access access
    LEFT JOIN public.matters matter ON matter.id = access.matter_id
    LEFT JOIN public.clients client ON client.id = matter.client_id
    LEFT JOIN public.profiles lawyer ON lawyer.id = matter.responsible_advocate
    LEFT JOIN public.profiles sec ON sec.id = access.secretary_id
    LEFT JOIN public.profiles inviter ON inviter.id = access.invited_by
    LEFT JOIN LATERAL (
      SELECT r.id, r.reason
      FROM management_private.secretary_access_requests r
      WHERE r.access_id = access.id AND r.decision IS NULL
      ORDER BY r.requested_at DESC
      LIMIT 1
    ) req ON true
    WHERE (access.status = 'pending' OR req.id IS NOT NULL)
      AND (
        'admin' = ANY(actor_roles)
        OR ('advocate' = ANY(actor_roles) AND matter.responsible_advocate = _actor_id)
        OR (NOT is_admin_or_advocate AND access.secretary_id = _actor_id AND access.status = 'pending')
      )
    ORDER BY access.invited_at DESC
    LIMIT 100;
END;
$function$;

ALTER FUNCTION management_private.read_workspace_identity(uuid)
  OWNER TO management_identity_owner;
ALTER FUNCTION management_private.assert_workspace_actor(uuid, text, bigint)
  OWNER TO management_identity_owner;
ALTER FUNCTION management_private.set_my_mfa_enabled(uuid, text, bigint, boolean)
  OWNER TO management_identity_owner;
ALTER FUNCTION management_private.set_firm_mfa_required(uuid, text, bigint, boolean)
  OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_pending_secretary_access(uuid, text, bigint)
  OWNER TO management_identity_owner;

REVOKE ALL ON FUNCTION management_private.read_workspace_identity(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.assert_workspace_actor(uuid, text, bigint)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.set_my_mfa_enabled(uuid, text, bigint, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.set_firm_mfa_required(uuid, text, bigint, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_pending_secretary_access(uuid, text, bigint)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION management_private.read_workspace_identity(uuid)
  TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.assert_workspace_actor(uuid, text, bigint)
  TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.set_my_mfa_enabled(uuid, text, bigint, boolean)
  TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.set_firm_mfa_required(uuid, text, bigint, boolean)
  TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_pending_secretary_access(uuid, text, bigint)
  TO management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;
