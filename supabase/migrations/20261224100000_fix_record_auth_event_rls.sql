-- Fix management_private.record_auth_event RLS failure on unauthenticated / non-admin auth events.
-- PostgreSQL evaluates FOR SELECT RLS policies on INSERT ... RETURNING clauses, which failed
-- when no verified admin context was set (login_failed, otp_failed, session_idle_expired).
-- Removing RETURNING and reading the identity sequence via currval() preserves strict
-- admin-only SELECT RLS on public.auth_activity_logs.

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

DO $$
DECLARE
  seq_name text;
BEGIN
  seq_name := pg_catalog.pg_get_serial_sequence('public.auth_activity_logs', 'id');
  IF seq_name IS NOT NULL THEN
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO management_identity_owner', seq_name);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION management_private.record_auth_event(
  _event_type text,
  _user_id uuid DEFAULT NULL,
  _actor_id uuid DEFAULT NULL,
  _target_email_hash text DEFAULT NULL,
  _ip_hash text DEFAULT NULL,
  _user_agent text DEFAULT NULL,
  _details jsonb DEFAULT '{}'::jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  inserted_id bigint;
BEGIN
  IF _event_type NOT IN (
    'login_failed',
    'otp_failed',
    'session_idle_expired',
    'account_suspended',
    'account_reactivated'
  ) THEN
    RAISE EXCEPTION 'Unsupported auth event type.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.auth_activity_logs(
    user_id, actor_id, event_type, target_email_hash, ip_hash, user_agent, details
  ) VALUES (
    _user_id,
    _actor_id,
    _event_type,
    nullif(trim(_target_email_hash), ''),
    nullif(trim(_ip_hash), ''),
    left(nullif(trim(_user_agent), ''), 300),
    coalesce(_details, '{}'::jsonb)
  );

  SELECT pg_catalog.currval(pg_catalog.pg_get_serial_sequence('public.auth_activity_logs', 'id'))
  INTO inserted_id;

  RETURN inserted_id;
END;
$function$;

ALTER FUNCTION management_private.record_auth_event(text, uuid, uuid, text, text, text, jsonb)
  OWNER TO management_identity_owner;
REVOKE ALL ON FUNCTION management_private.record_auth_event(text, uuid, uuid, text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION management_private.record_auth_event(text, uuid, uuid, text, text, text, jsonb)
  TO management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;

NOTIFY pgrst, 'reload schema';
