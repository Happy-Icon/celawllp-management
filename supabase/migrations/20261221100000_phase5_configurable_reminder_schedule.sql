-- Phase 5B: Admin-Configurable Court Reminder Timing & Cadence
-- Allows administrators to customize lead-time days (1-180d), daily EAT send time,
-- urgent short-notice fallback, and live resync of upcoming scheduled appearances.

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

-- 1. Singleton configuration table in management_private
CREATE TABLE IF NOT EXISTS management_private.reminder_schedule_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  lead_days integer[] NOT NULL DEFAULT ARRAY[15, 7, 3]
    CHECK (cardinality(lead_days) BETWEEN 1 AND 8),
  send_time_eat time NOT NULL DEFAULT time '08:00',
  fallback_urgent_enabled boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO management_private.reminder_schedule_settings(singleton)
VALUES (true)
ON CONFLICT (singleton) DO NOTHING;

ALTER TABLE management_private.reminder_schedule_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS management_identity_owner_reminder_schedule_select ON management_private.reminder_schedule_settings;
CREATE POLICY management_identity_owner_reminder_schedule_select
  ON management_private.reminder_schedule_settings
  FOR SELECT TO management_identity_owner
  USING (
    pg_catalog.current_setting('management.reminder_worker', true) = 'on'
    OR management_private.current_actor_id() IS NOT NULL
  );

DROP POLICY IF EXISTS management_identity_owner_reminder_schedule_update ON management_private.reminder_schedule_settings;
CREATE POLICY management_identity_owner_reminder_schedule_update
  ON management_private.reminder_schedule_settings
  FOR UPDATE TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin())
  WITH CHECK (management_private.current_actor_is_verified_admin());

GRANT SELECT, UPDATE ON management_private.reminder_schedule_settings TO management_identity_owner;

REVOKE ALL ON management_private.reminder_schedule_settings
  FROM PUBLIC, anon, authenticated, management_workspace_executor, management_staging_login, management_local_login;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'management_prod_login') THEN
    REVOKE ALL ON management_private.reminder_schedule_settings FROM management_prod_login;
  END IF;
END $$;

-- 2. Generalize email_reminders.reminder_kind & workspace_notifications.notification_type
DO $$
DECLARE
  chk_name text;
BEGIN
  FOR chk_name IN
    SELECT con.conname
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = 'management_private.email_reminders'::regclass
      AND con.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%reminder_kind%'
  LOOP
    EXECUTE format('ALTER TABLE management_private.email_reminders DROP CONSTRAINT IF EXISTS %I', chk_name);
  END LOOP;
END $$;

ALTER TABLE management_private.email_reminders
  ADD CONSTRAINT email_reminders_reminder_kind_check
  CHECK (
    reminder_kind ~ '^court_[1-9][0-9]{0,2}d$'
    OR reminder_kind IN (
      'secretary_court_scheduled',
      'secretary_court_rescheduled',
      'secretary_court_cancelled',
      'secretary_access_decided',
      'lawyer_attendance_updated'
    )
  );

DO $$
DECLARE
  chk_name text;
BEGIN
  FOR chk_name IN
    SELECT con.conname
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = 'management_private.workspace_notifications'::regclass
      AND con.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%notification_type%'
  LOOP
    EXECUTE format('ALTER TABLE management_private.workspace_notifications DROP CONSTRAINT IF EXISTS %I', chk_name);
  END LOOP;
END $$;

ALTER TABLE management_private.workspace_notifications
  ADD CONSTRAINT workspace_notifications_type_check
  CHECK (
    notification_type ~ '^court_reminder_[1-9][0-9]{0,2}d$'
    OR notification_type IN (
      'court_attendance_updated',
      'court_event_scheduled',
      'court_event_rescheduled',
      'court_event_cancelled',
      'secretary_access_approved',
      'secretary_access_rejected',
      'secretary_access_revoked',
      'closure_requested',
      'closure_decided',
      'correction_requested',
      'correction_decided'
    )
  );

-- 3. Update sync_court_event_reminders to read dynamic schedule configuration
CREATE OR REPLACE FUNCTION management_private.sync_court_event_reminders(
  _attendance_id uuid,
  _trigger_action text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  ev record;
  cfg_lead_days integer[] := ARRAY[15, 7, 3];
  cfg_send_time time := time '08:00';
  cfg_fallback_urgent boolean := true;
  min_milestone integer := 3;
  court_date_nairobi date;
  court_date_label text;
  court_time_label text;
  milestone integer;
  kind_name text;
  send_ts timestamptz;
  any_milestone_scheduled boolean := false;
  payload_obj jsonb;
  sec_rec record;
  sec_kind text;
BEGIN
  -- Cancel any non-sent pending/retrying/failed court milestone reminders for this event
  UPDATE management_private.email_reminders
  SET status = 'cancelled',
      cancelled_at = now(),
      cancel_reason = coalesce(_trigger_action, 'updated'),
      updated_at = now()
  WHERE attendance_id = _attendance_id
    AND reminder_kind ~ '^court_[1-9][0-9]{0,2}d$'
    AND status IN ('pending', 'retrying', 'failed');

  SELECT
    coalesce(s.lead_days, ARRAY[15, 7, 3]),
    coalesce(s.send_time_eat, time '08:00'),
    coalesce(s.fallback_urgent_enabled, true)
  INTO cfg_lead_days, cfg_send_time, cfg_fallback_urgent
  FROM management_private.reminder_schedule_settings s
  WHERE s.singleton = true;

  SELECT min(d) INTO min_milestone FROM unnest(cfg_lead_days) AS d;

  SELECT
    ca.id AS attendance_id,
    ca.matter_id,
    ca.scheduled_at,
    ca.court,
    ca.venue,
    ca.purpose,
    ca.status,
    m.matter_number,
    m.title AS matter_title,
    m.responsible_advocate,
    lit.case_number AS external_case_number,
    c.full_name AS client_name,
    lawyer.full_name AS lawyer_name,
    lawyer.email AS lawyer_email,
    coalesce(details.expected_stage, stage.current_stage, 'Initial') AS current_stage,
    coalesce(details.expected_action, ca.purpose) AS required_action
  INTO ev
  FROM public.court_attendances ca
  JOIN public.matters m ON m.id = ca.matter_id
  JOIN public.clients c ON c.id = m.client_id
  JOIN public.profiles lawyer ON lawyer.id = m.responsible_advocate
  LEFT JOIN public.litigation_matters lit ON lit.matter_id = ca.matter_id
  LEFT JOIN management_private.matter_stage_state stage ON stage.matter_id = ca.matter_id
  LEFT JOIN management_private.court_diary_event_details details ON details.attendance_id = ca.id
  WHERE ca.id = _attendance_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  court_date_nairobi := (ev.scheduled_at AT TIME ZONE 'Africa/Nairobi')::date;
  court_date_label := to_char(ev.scheduled_at AT TIME ZONE 'Africa/Nairobi', 'DD/MM/YYYY');
  court_time_label := to_char(ev.scheduled_at AT TIME ZONE 'Africa/Nairobi', 'HH24:MI') || ' EAT';

  payload_obj := jsonb_build_object(
    'lawyer_name', ev.lawyer_name,
    'client_name', ev.client_name,
    'internal_file_number', ev.matter_number,
    'court_case_number', coalesce(ev.external_case_number, 'Pending'),
    'court_station', coalesce(ev.court, 'To be confirmed'),
    'courtroom', coalesce(ev.venue, 'To be confirmed'),
    'court_date', court_date_label,
    'court_time', court_time_label,
    'current_matter_stage', ev.current_stage,
    'purpose_of_appearance', ev.purpose,
    'required_action', ev.required_action,
    'matter_title', ev.matter_title,
    'trigger_action', _trigger_action
  );

  IF ev.status = 'scheduled' AND ev.scheduled_at > now() AND ev.lawyer_email IS NOT NULL THEN
    FOR milestone IN
      SELECT DISTINCT d FROM unnest(cfg_lead_days) AS d ORDER BY d DESC
    LOOP
      kind_name := 'court_' || milestone || 'd';
      send_ts := ((court_date_nairobi - milestone) + cfg_send_time) AT TIME ZONE 'Africa/Nairobi';

      -- Schedule future milestones, milestones within 12h grace window, or fallback to shortest milestone
      IF send_ts >= now() - interval '12 hours'
        OR (cfg_fallback_urgent AND milestone = min_milestone AND NOT any_milestone_scheduled) THEN
        any_milestone_scheduled := true;
        INSERT INTO management_private.email_reminders(
          matter_id, attendance_id, recipient_user_id, recipient_email, recipient_role,
          reminder_kind, milestone_days, court_scheduled_at, scheduled_send_at,
          status, idempotency_key, payload_snapshot
        ) VALUES (
          ev.matter_id, ev.attendance_id, ev.responsible_advocate, ev.lawyer_email, 'advocate',
          kind_name, milestone, ev.scheduled_at, greatest(send_ts, now()),
          'pending',
          format('court-%s-%sd-%s', ev.attendance_id, milestone, floor(extract(epoch FROM ev.scheduled_at))::bigint),
          payload_obj
        )
        ON CONFLICT (attendance_id, recipient_user_id, reminder_kind, court_scheduled_at)
        WHERE attendance_id IS NOT NULL AND status <> 'cancelled'
        DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  -- Operational notices for active assigned secretaries when created, rescheduled, or cancelled
  -- (Skipped when resyncing cadence due to 'schedule_policy_updated')
  IF _trigger_action IN ('created', 'rescheduled', 'cancelled') THEN
    sec_kind := CASE
      WHEN _trigger_action = 'created' THEN 'secretary_court_scheduled'
      WHEN _trigger_action = 'rescheduled' THEN 'secretary_court_rescheduled'
      ELSE 'secretary_court_cancelled'
    END;

    FOR sec_rec IN
      SELECT p.id, p.email, p.full_name
      FROM management_private.secretary_file_access sfa
      JOIN public.profiles p ON p.id = sfa.secretary_id
      WHERE sfa.matter_id = ev.matter_id
        AND sfa.status = 'active'
        AND p.is_active
        AND p.account_status = 'active'
    LOOP
      IF _trigger_action = 'created' THEN
        INSERT INTO management_private.workspace_notifications(
          recipient_id, attendance_history_id, matter_id, notification_type, message
        ) VALUES (
          sec_rec.id, NULL, ev.matter_id, 'court_event_scheduled',
          format('New court appearance scheduled for %s on %s at %s.', ev.matter_number, court_date_label, court_time_label)
        );
      END IF;

      IF sec_rec.email IS NOT NULL THEN
        INSERT INTO management_private.email_reminders(
          matter_id, attendance_id, recipient_user_id, recipient_email, recipient_role,
          reminder_kind, milestone_days, court_scheduled_at, scheduled_send_at,
          status, idempotency_key, payload_snapshot
        ) VALUES (
          ev.matter_id, ev.attendance_id, sec_rec.id, sec_rec.email, 'secretary',
          sec_kind, NULL, ev.scheduled_at, now(),
          'pending',
          format('sec-%s-%s-%s-%s', _trigger_action, ev.attendance_id, sec_rec.id, floor(extract(epoch FROM now()))::bigint),
          payload_obj || jsonb_build_object('recipient_name', sec_rec.full_name)
        )
        ON CONFLICT (attendance_id, recipient_user_id, reminder_kind, court_scheduled_at)
        WHERE attendance_id IS NOT NULL AND status <> 'cancelled'
        DO NOTHING;
      END IF;
    END LOOP;
  END IF;
END;
$function$;

-- 4. Generalize record_email_reminder_result for custom day notifications
CREATE OR REPLACE FUNCTION management_private.record_email_reminder_result(
  _reminder_id uuid,
  _success boolean,
  _provider_message_id text,
  _error_message text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  rem management_private.email_reminders%ROWTYPE;
  next_attempt integer;
  next_status text;
  notif_type text;
  notif_msg text;
  days_val integer;
BEGIN
  PERFORM pg_catalog.set_config('management.reminder_worker', 'on', true);

  SELECT er.* INTO rem
  FROM management_private.email_reminders er
  WHERE er.id = _reminder_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'missing';
  END IF;

  next_attempt := rem.attempt_count + 1;

  INSERT INTO management_private.email_reminder_attempts(
    reminder_id, attempt_number, outcome, provider_message_id, error_message
  ) VALUES (
    rem.id, next_attempt,
    CASE WHEN _success THEN 'sent' ELSE 'failed' END,
    nullif(trim(coalesce(_provider_message_id, '')), ''),
    nullif(trim(coalesce(_error_message, '')), '')
  );

  IF _success THEN
    UPDATE management_private.email_reminders
    SET status = 'sent',
        attempt_count = next_attempt,
        provider_message_id = nullif(trim(coalesce(_provider_message_id, '')), ''),
        last_error = NULL,
        sent_at = now(),
        updated_at = now()
    WHERE id = rem.id;

    IF rem.reminder_kind ~ '^court_[1-9][0-9]{0,2}d$' THEN
      days_val := coalesce(
        rem.milestone_days,
        nullif(substring(rem.reminder_kind FROM 'court_([0-9]+)d'), '')::integer,
        3
      );
      notif_type := 'court_reminder_' || days_val || 'd';
      notif_msg := format(
        'Court Reminder (%s %s to appear): %s on %s at %s (%s).',
        days_val,
        CASE WHEN days_val = 1 THEN 'day' ELSE 'days' END,
        coalesce(rem.payload_snapshot->>'internal_file_number', 'File'),
        coalesce(rem.payload_snapshot->>'court_date', ''),
        coalesce(rem.payload_snapshot->>'court_time', ''),
        coalesce(rem.payload_snapshot->>'court_station', 'Court')
      );
      INSERT INTO management_private.workspace_notifications(
        recipient_id, attendance_history_id, matter_id, notification_type, message
      ) VALUES (
        rem.recipient_user_id, NULL, rem.matter_id, notif_type, notif_msg
      );
    END IF;
    RETURN 'sent';
  END IF;

  IF next_attempt >= rem.max_attempts THEN
    next_status := 'failed';
  ELSE
    next_status := 'retrying';
  END IF;

  UPDATE management_private.email_reminders
  SET status = next_status,
      attempt_count = next_attempt,
      last_error = left(coalesce(nullif(trim(_error_message), ''), 'Email delivery failed'), 1000),
      next_retry_at = CASE
        WHEN next_status = 'retrying'
        THEN now() + (15 * power(2, next_attempt - 1)) * interval '1 minute'
        ELSE NULL
      END,
      updated_at = now()
  WHERE id = rem.id;

  RETURN next_status;
END;
$function$;

-- 5. Read & Admin Update RPCs for Reminder Schedule Settings
CREATE OR REPLACE FUNCTION management_private.read_reminder_schedule_settings(
  _actor_id uuid,
  _aal text,
  _issued_at bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  cfg record;
  upcoming_cnt integer := 0;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);

  SELECT
    s.lead_days,
    to_char(s.send_time_eat, 'HH24:MI') AS send_time_eat,
    s.fallback_urgent_enabled,
    s.updated_by,
    p.full_name AS updated_by_name,
    s.updated_at
  INTO cfg
  FROM management_private.reminder_schedule_settings s
  LEFT JOIN public.profiles p ON p.id = s.updated_by
  WHERE s.singleton = true;

  SELECT count(*)::integer INTO upcoming_cnt
  FROM public.court_attendances ca
  WHERE ca.status = 'scheduled' AND ca.scheduled_at > now();

  RETURN jsonb_build_object(
    'lead_days', coalesce(to_jsonb(cfg.lead_days), '[15, 7, 3]'::jsonb),
    'send_time_eat', coalesce(cfg.send_time_eat, '08:00'),
    'fallback_urgent_enabled', coalesce(cfg.fallback_urgent_enabled, true),
    'updated_by', cfg.updated_by,
    'updated_by_name', cfg.updated_by_name,
    'updated_at', coalesce(cfg.updated_at, now()),
    'upcoming_scheduled_events_count', upcoming_cnt
  );
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.update_reminder_schedule_settings(
  _actor_id uuid,
  _aal text,
  _issued_at bigint,
  _lead_days integer[],
  _send_time_eat text,
  _fallback_urgent_enabled boolean,
  _resync_upcoming boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  clean_days integer[];
  parsed_time time;
  att_rec record;
  resynced_count integer := 0;
  payload jsonb;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can configure firm reminder schedules.' USING ERRCODE = '42501';
  END IF;

  SELECT array_agg(d ORDER BY d DESC)
  INTO clean_days
  FROM (
    SELECT DISTINCT d
    FROM unnest(coalesce(_lead_days, ARRAY[]::integer[])) AS d
    WHERE d BETWEEN 1 AND 180
  ) sub;

  IF clean_days IS NULL OR cardinality(clean_days) < 1 OR cardinality(clean_days) > 8 THEN
    RAISE EXCEPTION 'Specify between 1 and 8 unique lead-time day values (between 1 and 180 days).'
      USING ERRCODE = '22023';
  END IF;

  IF coalesce(trim(_send_time_eat), '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'Send time must be in 24-hour HH:MM EAT format (e.g., 08:00).'
      USING ERRCODE = '22023';
  END IF;
  parsed_time := trim(_send_time_eat)::time;

  UPDATE management_private.reminder_schedule_settings
  SET lead_days = clean_days,
      send_time_eat = parsed_time,
      fallback_urgent_enabled = coalesce(_fallback_urgent_enabled, true),
      updated_by = _actor_id,
      updated_at = now()
  WHERE singleton = true;

  IF coalesce(_resync_upcoming, true) THEN
    FOR att_rec IN
      SELECT ca.id
      FROM public.court_attendances ca
      WHERE ca.status = 'scheduled' AND ca.scheduled_at > now()
    LOOP
      PERFORM management_private.sync_court_event_reminders(att_rec.id, 'schedule_policy_updated');
      resynced_count := resynced_count + 1;
    END LOOP;
  END IF;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    _actor_id,
    'reminder_schedule_updated',
    'reminder_schedule_settings',
    _actor_id,
    jsonb_build_object(
      'lead_days', clean_days,
      'send_time_eat', to_char(parsed_time, 'HH24:MI'),
      'fallback_urgent_enabled', coalesce(_fallback_urgent_enabled, true),
      'resync_upcoming', coalesce(_resync_upcoming, true),
      'resynced_events_count', resynced_count
    )
  );

  payload := management_private.read_reminder_schedule_settings(_actor_id, _aal, _issued_at);
  RETURN payload || jsonb_build_object('resynced_events_count', resynced_count);
END;
$function$;

ALTER FUNCTION management_private.sync_court_event_reminders(uuid, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.record_email_reminder_result(uuid, boolean, text, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_reminder_schedule_settings(uuid, text, bigint) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.update_reminder_schedule_settings(uuid, text, bigint, integer[], text, boolean, boolean) OWNER TO management_identity_owner;

REVOKE ALL ON FUNCTION management_private.read_reminder_schedule_settings(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.update_reminder_schedule_settings(uuid, text, bigint, integer[], text, boolean, boolean) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION management_private.read_reminder_schedule_settings(uuid, text, bigint) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.update_reminder_schedule_settings(uuid, text, bigint, integer[], text, boolean, boolean) TO management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;

NOTIFY pgrst, 'reload schema';
