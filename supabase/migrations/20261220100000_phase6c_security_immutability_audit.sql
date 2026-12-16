-- Phase 6C: Immutability Triggers, File-View & Auth Audit Logging,
-- Unified Audit Trail v2, and Client PII Encryption-at-Rest Columns

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

GRANT SELECT ON public.audit_logs TO management_identity_owner;
GRANT SELECT, INSERT ON public.auth_activity_logs TO management_identity_owner;

DROP POLICY IF EXISTS management_identity_owner_audit_logs_admin_read ON public.audit_logs;
CREATE POLICY management_identity_owner_audit_logs_admin_read ON public.audit_logs
  FOR SELECT TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin());

DROP POLICY IF EXISTS management_identity_owner_auth_activity_insert ON public.auth_activity_logs;
CREATE POLICY management_identity_owner_auth_activity_insert ON public.auth_activity_logs
  FOR INSERT TO management_identity_owner
  WITH CHECK (true);

-- ============================================================================
-- 1. Database-Level Immutability & Controlled Amendment Triggers
-- ============================================================================

CREATE OR REPLACE FUNCTION management_private.enforce_immutable_record()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
AS $function$
BEGIN
  RAISE EXCEPTION 'Table %.% is append-only and immutable. % operations are prohibited.',
    TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.enforce_controlled_amendment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Deleting rows from %.% is prohibited. Use append-only correction requests.',
      TG_TABLE_SCHEMA, TG_TABLE_NAME
      USING ERRCODE = '42501';
  END IF;

  IF coalesce(pg_catalog.current_setting('management.allow_approved_amendment', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Direct updates to %.% are prohibited without an approved correction amendment.',
      TG_TABLE_SCHEMA, TG_TABLE_NAME
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

-- Strictly append-only immutable tables (no UPDATE, no DELETE ever)
DROP TRIGGER IF EXISTS trg_immutable_audit_events ON management_private.audit_events;
CREATE TRIGGER trg_immutable_audit_events
  BEFORE UPDATE OR DELETE ON management_private.audit_events
  FOR EACH ROW EXECUTE FUNCTION management_private.enforce_immutable_record();

DROP TRIGGER IF EXISTS trg_immutable_financial_postings ON management_private.financial_postings;
CREATE TRIGGER trg_immutable_financial_postings
  BEFORE UPDATE OR DELETE ON management_private.financial_postings
  FOR EACH ROW EXECUTE FUNCTION management_private.enforce_immutable_record();

DROP TRIGGER IF EXISTS trg_immutable_financial_verification_events ON management_private.financial_verification_events;
CREATE TRIGGER trg_immutable_financial_verification_events
  BEFORE UPDATE OR DELETE ON management_private.financial_verification_events
  FOR EACH ROW EXECUTE FUNCTION management_private.enforce_immutable_record();

DROP TRIGGER IF EXISTS trg_immutable_court_schedule_history ON management_private.court_diary_schedule_history;
CREATE TRIGGER trg_immutable_court_schedule_history
  BEFORE UPDATE OR DELETE ON management_private.court_diary_schedule_history
  FOR EACH ROW EXECUTE FUNCTION management_private.enforce_immutable_record();

DROP TRIGGER IF EXISTS trg_immutable_record_versions ON management_private.record_versions;
CREATE TRIGGER trg_immutable_record_versions
  BEFORE UPDATE OR DELETE ON management_private.record_versions
  FOR EACH ROW EXECUTE FUNCTION management_private.enforce_immutable_record();

DROP TRIGGER IF EXISTS trg_immutable_email_reminder_attempts ON management_private.email_reminder_attempts;
CREATE TRIGGER trg_immutable_email_reminder_attempts
  BEFORE UPDATE OR DELETE ON management_private.email_reminder_attempts
  FOR EACH ROW EXECUTE FUNCTION management_private.enforce_immutable_record();

DROP TRIGGER IF EXISTS trg_immutable_auth_activity_logs ON public.auth_activity_logs;
CREATE TRIGGER trg_immutable_auth_activity_logs
  BEFORE UPDATE OR DELETE ON public.auth_activity_logs
  FOR EACH ROW EXECUTE FUNCTION management_private.enforce_immutable_record();

DROP TRIGGER IF EXISTS trg_immutable_public_audit_logs ON public.audit_logs;
CREATE TRIGGER trg_immutable_public_audit_logs
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION management_private.enforce_immutable_record();

-- Controlled-amendment tables (never DELETE; UPDATE only inside apply_approved_amendment)
DROP TRIGGER IF EXISTS trg_controlled_matter_stage_history ON management_private.matter_stage_history;
CREATE TRIGGER trg_controlled_matter_stage_history
  BEFORE UPDATE OR DELETE ON management_private.matter_stage_history
  FOR EACH ROW EXECUTE FUNCTION management_private.enforce_controlled_amendment();

DROP TRIGGER IF EXISTS trg_controlled_court_attendance_history ON management_private.court_attendance_history;
CREATE TRIGGER trg_controlled_court_attendance_history
  BEFORE UPDATE OR DELETE ON management_private.court_attendance_history
  FOR EACH ROW EXECUTE FUNCTION management_private.enforce_controlled_amendment();

DROP TRIGGER IF EXISTS trg_controlled_financial_agreements ON management_private.financial_agreements;
CREATE TRIGGER trg_controlled_financial_agreements
  BEFORE UPDATE OR DELETE ON management_private.financial_agreements
  FOR EACH ROW EXECUTE FUNCTION management_private.enforce_controlled_amendment();

-- ============================================================================
-- 2. Audit Metadata, File-Access Logging, Auth Failure Logging & Audit v2
-- ============================================================================

ALTER TABLE management_private.audit_events
  ADD COLUMN IF NOT EXISTS matter_id uuid REFERENCES public.matters(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS audit_events_matter_time_idx
  ON management_private.audit_events(matter_id, occurred_at DESC)
  WHERE matter_id IS NOT NULL;

CREATE OR REPLACE FUNCTION management_private.record_file_access(
  _actor_id uuid,
  _aal text,
  _issued_at bigint,
  _matter_id uuid,
  _access_type text,
  _metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  matter_exists boolean := false;
  recently_logged boolean := false;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);

  IF _access_type NOT IN ('matter_viewed', 'statement_viewed', 'document_downloaded') THEN
    RAISE EXCEPTION 'Invalid file access audit type.' USING ERRCODE = '22023';
  END IF;

  IF _access_type = 'statement_viewed'
    AND NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot access financial statements.' USING ERRCODE = '42501';
  END IF;

  -- Enforces RLS visibility for the current actor
  SELECT EXISTS (
    SELECT 1 FROM public.matters m WHERE m.id = _matter_id
  ) INTO matter_exists;

  IF NOT matter_exists THEN
    RAISE EXCEPTION 'File is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  -- 5-minute deduplication window per actor/action/matter
  SELECT EXISTS (
    SELECT 1
    FROM management_private.audit_events ae
    WHERE ae.actor_id = _actor_id
      AND ae.action = _access_type
      AND ae.entity_id = _matter_id
      AND ae.occurred_at >= now() - interval '5 minutes'
  ) INTO recently_logged;

  IF recently_logged THEN
    RETURN false;
  END IF;

  INSERT INTO management_private.audit_events(
    actor_id, action, entity_type, entity_id, matter_id, metadata
  ) VALUES (
    _actor_id,
    _access_type,
    CASE WHEN _access_type = 'statement_viewed' THEN 'financial_statement' ELSE 'matter' END,
    _matter_id,
    _matter_id,
    coalesce(_metadata, '{}'::jsonb)
  );

  RETURN true;
END;
$function$;

-- Extend auth_activity_logs for failed logins, OTP failures, and idle expiry
ALTER TABLE public.auth_activity_logs
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS target_email_hash text,
  ADD COLUMN IF NOT EXISTS ip_hash text,
  ADD COLUMN IF NOT EXISTS user_agent text,
  ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
DECLARE
  con_rec record;
BEGIN
  FOR con_rec IN
    SELECT c.conname
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'auth_activity_logs'
      AND c.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%event_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.auth_activity_logs DROP CONSTRAINT %I', con_rec.conname);
  END LOOP;
END $$;

ALTER TABLE public.auth_activity_logs
  ADD CONSTRAINT auth_activity_logs_event_type_check CHECK (
    event_type IN (
      'session_started',
      'session_refreshed',
      'mfa_verified',
      'mfa_recovery_completed',
      'lawyer_application_submitted',
      'lawyer_application_approved',
      'lawyer_application_rejected',
      'role_changed',
      'login_failed',
      'otp_failed',
      'session_idle_expired',
      'account_suspended',
      'account_reactivated'
    )
  );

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
  )
  RETURNING id INTO inserted_id;

  RETURN inserted_id;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_workspace_audit_events_v2(
  _actor_id uuid,
  _aal text,
  _issued_at bigint,
  _channel text DEFAULT NULL,
  _action text DEFAULT NULL,
  _actor_filter uuid DEFAULT NULL,
  _matter_id uuid DEFAULT NULL,
  _from_ts timestamptz DEFAULT NULL,
  _to_ts timestamptz DEFAULT NULL,
  _limit integer DEFAULT 50,
  _offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  capped_limit integer := least(greatest(coalesce(_limit, 50), 1), 200);
  safe_offset integer := greatest(coalesce(_offset, 0), 0);
  total_count bigint := 0;
  rows_json jsonb := '[]'::jsonb;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can inspect unified audit logs.' USING ERRCODE = '42501';
  END IF;

  WITH unified AS (
    SELECT
      ('ws-' || ae.id::text) AS id,
      CASE
        WHEN ae.action IN ('matter_viewed', 'statement_viewed', 'document_downloaded', 'report_generated', 'client_pii_accessed')
          THEN 'file_access'::text
        WHEN ae.entity_type IN ('correction_request', 'record_version')
          OR ae.action IN ('correction_requested', 'correction_approved', 'correction_rejected', 'admin_direct_amendment')
          THEN 'corrections'::text
        ELSE 'workspace'::text
      END AS source,
      ae.action,
      ae.entity_type,
      ae.entity_id::text AS entity_id,
      ae.matter_id,
      ae.actor_id,
      p.full_name AS actor_name,
      ae.occurred_at,
      ae.metadata
    FROM management_private.audit_events ae
    LEFT JOIN public.profiles p ON p.id = ae.actor_id

    UNION ALL

    SELECT
      ('auth-' || al.id::text) AS id,
      'auth'::text AS source,
      al.event_type AS action,
      'auth_activity'::text AS entity_type,
      coalesce(al.user_id::text, al.target_email_hash, 'anonymous') AS entity_id,
      NULL::uuid AS matter_id,
      coalesce(al.actor_id, al.user_id) AS actor_id,
      p.full_name AS actor_name,
      al.created_at AS occurred_at,
      jsonb_strip_nulls(
        coalesce(al.details, '{}'::jsonb) || jsonb_build_object(
          'target_email_hash', al.target_email_hash,
          'ip_hash', al.ip_hash,
          'user_agent', al.user_agent
        )
      ) AS metadata
    FROM public.auth_activity_logs al
    LEFT JOIN public.profiles p ON p.id = coalesce(al.actor_id, al.user_id)

    UNION ALL

    SELECT
      ('tbl-' || t.id::text) AS id,
      'table'::text AS source,
      lower(t.action) AS action,
      t.table_name AS entity_type,
      t.record_id AS entity_id,
      NULL::uuid AS matter_id,
      t.actor AS actor_id,
      p.full_name AS actor_name,
      t.created_at AS occurred_at,
      jsonb_strip_nulls(jsonb_build_object('old_data', t.old_data, 'new_data', t.new_data)) AS metadata
    FROM public.audit_logs t
    LEFT JOIN public.profiles p ON p.id = t.actor
  ),
  filtered AS (
    SELECT *
    FROM unified u
    WHERE (_channel IS NULL OR _channel = '' OR _channel = 'all' OR u.source = _channel)
      AND (
        nullif(trim(coalesce(_action, '')), '') IS NULL
        OR u.action ILIKE '%' || trim(_action) || '%'
        OR u.entity_type ILIKE '%' || trim(_action) || '%'
        OR coalesce(u.actor_name, '') ILIKE '%' || trim(_action) || '%'
      )
      AND (_actor_filter IS NULL OR u.actor_id = _actor_filter)
      AND (_matter_id IS NULL OR u.matter_id = _matter_id)
      AND (_from_ts IS NULL OR u.occurred_at >= _from_ts)
      AND (_to_ts IS NULL OR u.occurred_at <= _to_ts)
  )
  SELECT
    (SELECT count(*) FROM filtered),
    coalesce(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', f.id,
            'source', f.source,
            'action', f.action,
            'entity_type', f.entity_type,
            'entity_id', f.entity_id,
            'matter_id', f.matter_id,
            'actor_id', f.actor_id,
            'actor_name', f.actor_name,
            'occurred_at', f.occurred_at,
            'metadata', f.metadata
          )
          ORDER BY f.occurred_at DESC
        )
        FROM (
          SELECT * FROM filtered
          ORDER BY occurred_at DESC
          LIMIT capped_limit OFFSET safe_offset
        ) f
      ),
      '[]'::jsonb
    )
  INTO total_count, rows_json;

  RETURN jsonb_build_object(
    'total', total_count,
    'rows', rows_json
  );
END;
$function$;

-- ============================================================================
-- 3. Client PII Encryption-at-Rest Columns (AES-256-GCM App-Layer v1 Format)
-- ============================================================================

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS id_number_encrypted text
    CHECK (id_number_encrypted IS NULL OR id_number_encrypted LIKE 'v1:%'),
  ADD COLUMN IF NOT EXISTS id_number_masked text,
  ADD COLUMN IF NOT EXISTS kra_pin_encrypted text
    CHECK (kra_pin_encrypted IS NULL OR kra_pin_encrypted LIKE 'v1:%'),
  ADD COLUMN IF NOT EXISTS kra_pin_masked text;

DROP FUNCTION IF EXISTS management_private.register_client(
  uuid, text, bigint, text, text, text, text, text, text, text, text, text
);

CREATE OR REPLACE FUNCTION management_private.register_client(
  _actor_id uuid, _aal text, _issued_at bigint,
  _full_name text, _client_type text, _id_number text, _kra_pin text,
  _phone text, _email text, _postal_address text, _physical_address text, _notes text,
  _id_number_encrypted text DEFAULT NULL,
  _id_number_masked text DEFAULT NULL,
  _kra_pin_encrypted text DEFAULT NULL,
  _kra_pin_masked text DEFAULT NULL
)
RETURNS TABLE (id uuid, client_number text, full_name text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  client_id_value uuid;
  client_number_value text;
  client_full_name_value text;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only lawyers and administrators can register clients.' USING ERRCODE = '42501';
  END IF;
  IF length(trim(coalesce(_full_name, ''))) < 2 OR _client_type NOT IN ('individual', 'company') THEN
    RAISE EXCEPTION 'Client details are invalid.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.clients (
      full_name, client_type, id_number, kra_pin,
      id_number_encrypted, id_number_masked, kra_pin_encrypted, kra_pin_masked,
      phone, email, postal_address, physical_address, notes, created_by
    ) VALUES (
      trim(_full_name),
      _client_type,
      CASE WHEN _id_number_encrypted IS NOT NULL THEN NULL ELSE nullif(trim(_id_number), '') END,
      CASE WHEN _kra_pin_encrypted IS NOT NULL THEN NULL ELSE nullif(trim(_kra_pin), '') END,
      nullif(trim(_id_number_encrypted), ''),
      nullif(trim(_id_number_masked), ''),
      nullif(trim(_kra_pin_encrypted), ''),
      nullif(trim(_kra_pin_masked), ''),
      nullif(trim(_phone), ''), nullif(trim(_email), ''), nullif(trim(_postal_address), ''),
      nullif(trim(_physical_address), ''), nullif(trim(_notes), ''), _actor_id
    ) RETURNING clients.id, clients.client_number, clients.full_name
    INTO client_id_value, client_number_value, client_full_name_value;
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'client_registered', 'client', client_id_value);
  RETURN QUERY SELECT client_id_value, client_number_value, client_full_name_value;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.read_client_pii(
  _actor_id uuid, _aal text, _issued_at bigint, _client_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  c_rec record;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot access sensitive client identifiers.' USING ERRCODE = '42501';
  END IF;

  SELECT
    c.id, c.client_number, c.full_name,
    c.id_number, c.id_number_encrypted, c.id_number_masked,
    c.kra_pin, c.kra_pin_encrypted, c.kra_pin_masked
  INTO c_rec
  FROM public.clients c
  WHERE c.id = _client_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    _actor_id,
    'client_pii_accessed',
    'client',
    _client_id,
    jsonb_build_object('client_number', c_rec.client_number)
  );

  RETURN jsonb_build_object(
    'client_id', c_rec.id,
    'client_number', c_rec.client_number,
    'full_name', c_rec.full_name,
    'id_number', c_rec.id_number,
    'id_number_encrypted', c_rec.id_number_encrypted,
    'id_number_masked', c_rec.id_number_masked,
    'kra_pin', c_rec.kra_pin,
    'kra_pin_encrypted', c_rec.kra_pin_encrypted,
    'kra_pin_masked', c_rec.kra_pin_masked
  );
END;
$function$;

-- Ownership, Re-grants & Revocations
ALTER FUNCTION management_private.enforce_immutable_record() OWNER TO management_identity_owner;
ALTER FUNCTION management_private.enforce_controlled_amendment() OWNER TO management_identity_owner;
ALTER FUNCTION management_private.record_file_access(uuid, text, bigint, uuid, text, jsonb) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.record_auth_event(text, uuid, uuid, text, text, text, jsonb) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_workspace_audit_events_v2(uuid, text, bigint, text, text, uuid, uuid, timestamptz, timestamptz, integer, integer) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.register_client(uuid, text, bigint, text, text, text, text, text, text, text, text, text, text, text, text, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_client_pii(uuid, text, bigint, uuid) OWNER TO management_identity_owner;

REVOKE ALL ON FUNCTION management_private.enforce_immutable_record() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.enforce_controlled_amendment() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.record_file_access(uuid, text, bigint, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.record_auth_event(text, uuid, uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_workspace_audit_events_v2(uuid, text, bigint, text, text, uuid, uuid, timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.register_client(uuid, text, bigint, text, text, text, text, text, text, text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_client_pii(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION management_private.record_file_access(uuid, text, bigint, uuid, text, jsonb) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.record_auth_event(text, uuid, uuid, text, text, text, jsonb) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_workspace_audit_events_v2(uuid, text, bigint, text, text, uuid, uuid, timestamptz, timestamptz, integer, integer) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.register_client(uuid, text, bigint, text, text, text, text, text, text, text, text, text, text, text, text, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_client_pii(uuid, text, bigint, uuid) TO management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;

NOTIFY pgrst, 'reload schema';
