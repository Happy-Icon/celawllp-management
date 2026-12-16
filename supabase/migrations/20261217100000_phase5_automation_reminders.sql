-- Phase 5: Automated 15-day, 7-day, 3-day Court Reminders, Secretary Operational Notices,
-- Delivery Tracking, Retry Backoff, pg_cron Schedule, and Notification Inbox RPCs.

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

-- 1. Tables in management_private
CREATE TABLE management_private.email_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  attendance_id uuid REFERENCES public.court_attendances(id) ON DELETE RESTRICT,
  recipient_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  recipient_email text NOT NULL,
  recipient_role text NOT NULL CHECK (recipient_role IN ('advocate', 'secretary', 'admin')),
  reminder_kind text NOT NULL CHECK (reminder_kind IN (
    'court_15d',
    'court_7d',
    'court_3d',
    'secretary_court_scheduled',
    'secretary_court_rescheduled',
    'secretary_court_cancelled',
    'secretary_access_decided',
    'lawyer_attendance_updated'
  )),
  milestone_days integer,
  court_scheduled_at timestamptz,
  scheduled_send_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'retrying', 'failed', 'cancelled')),
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_retry_at timestamptz,
  last_error text,
  provider_message_id text,
  idempotency_key text NOT NULL,
  payload_snapshot jsonb NOT NULL,
  sent_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX email_reminders_dedupe_active_idx
  ON management_private.email_reminders (attendance_id, recipient_user_id, reminder_kind, court_scheduled_at)
  WHERE attendance_id IS NOT NULL AND status <> 'cancelled';

CREATE INDEX email_reminders_due_idx
  ON management_private.email_reminders (status, scheduled_send_at, next_retry_at);

CREATE INDEX email_reminders_matter_idx
  ON management_private.email_reminders (matter_id, scheduled_send_at DESC);

CREATE TABLE management_private.email_reminder_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reminder_id uuid NOT NULL REFERENCES management_private.email_reminders(id) ON DELETE RESTRICT,
  attempt_number integer NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('sent', 'failed')),
  provider_message_id text,
  error_message text,
  attempted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX email_reminder_attempts_reminder_idx
  ON management_private.email_reminder_attempts (reminder_id, attempted_at DESC);

-- Extend workspace_notifications allowed types for Phase 5 & Phase 6A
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
  CHECK (notification_type IN (
    'court_attendance_updated',
    'court_event_scheduled',
    'court_event_rescheduled',
    'court_event_cancelled',
    'court_reminder_15d',
    'court_reminder_7d',
    'court_reminder_3d',
    'secretary_access_approved',
    'secretary_access_rejected',
    'secretary_access_revoked',
    'closure_requested',
    'closure_decided',
    'correction_requested',
    'correction_decided'
  ));

-- RLS & Grants
ALTER TABLE management_private.email_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.email_reminder_attempts ENABLE ROW LEVEL SECURITY;

CREATE POLICY management_identity_owner_email_reminders_select
  ON management_private.email_reminders
  FOR SELECT TO management_identity_owner
  USING (
    pg_catalog.current_setting('management.reminder_worker', true) = 'on'
    OR management_private.current_actor_is_verified_admin()
    OR recipient_user_id = management_private.current_actor_id()
    OR management_private.is_matter_responsible_advocate(matter_id)
  );

CREATE POLICY management_identity_owner_email_reminders_write
  ON management_private.email_reminders
  FOR ALL TO management_identity_owner
  USING (
    pg_catalog.current_setting('management.reminder_worker', true) = 'on'
    OR management_private.current_actor_id() IS NOT NULL
  )
  WITH CHECK (
    pg_catalog.current_setting('management.reminder_worker', true) = 'on'
    OR management_private.current_actor_id() IS NOT NULL
  );

CREATE POLICY management_identity_owner_reminder_attempts_access
  ON management_private.email_reminder_attempts
  FOR ALL TO management_identity_owner
  USING (
    pg_catalog.current_setting('management.reminder_worker', true) = 'on'
    OR EXISTS (
      SELECT 1 FROM management_private.email_reminders er WHERE er.id = reminder_id
    )
  )
  WITH CHECK (
    pg_catalog.current_setting('management.reminder_worker', true) = 'on'
    OR management_private.current_actor_id() IS NOT NULL
  );

DROP POLICY IF EXISTS management_identity_owner_workspace_notification_insert ON management_private.workspace_notifications;
CREATE POLICY management_identity_owner_workspace_notification_insert ON management_private.workspace_notifications
  FOR INSERT TO management_identity_owner
  WITH CHECK (
    pg_catalog.current_setting('management.reminder_worker', true) = 'on'
    OR management_private.current_actor_id() IS NOT NULL
  );

GRANT SELECT, INSERT, UPDATE ON management_private.email_reminders TO management_identity_owner;
GRANT SELECT, INSERT ON management_private.email_reminder_attempts TO management_identity_owner;
GRANT SELECT (id, email, full_name, is_active, account_status) ON public.profiles TO management_identity_owner;

REVOKE ALL ON management_private.email_reminders, management_private.email_reminder_attempts
  FROM PUBLIC, anon, authenticated, management_workspace_executor, management_staging_login, management_local_login;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'management_prod_login') THEN
    REVOKE ALL ON management_private.email_reminders, management_private.email_reminder_attempts FROM management_prod_login;
  END IF;
END $$;

-- 2. Sync Court Event Reminders Helper (15d, 7d, 3d + secretary operational notices)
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
    AND reminder_kind IN ('court_15d', 'court_7d', 'court_3d')
    AND status IN ('pending', 'retrying', 'failed');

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
  LEFT JOIN public.litigation_matters lit ON lit.matter_id = m.id
  LEFT JOIN management_private.matter_stage_state stage ON stage.matter_id = m.id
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
    FOREACH milestone IN ARRAY ARRAY[15, 7, 3]
    LOOP
      kind_name := 'court_' || milestone || 'd';
      send_ts := ((court_date_nairobi - milestone) + time '08:00') AT TIME ZONE 'Africa/Nairobi';

      -- Schedule future milestones, or milestones whose target window opened within the last 12h,
      -- or fall back to an immediate 3-day notice when a court date is created less than 3 days out.
      IF send_ts >= now() - interval '12 hours'
        OR (milestone = 3 AND NOT any_milestone_scheduled) THEN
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

  -- Operational notices for active assigned secretaries when scheduled, rescheduled, or cancelled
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

-- Hook sync_court_event_reminders into all 4 Court Diary RPCs
CREATE OR REPLACE FUNCTION management_private.create_court_diary_event(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid,
  _scheduled_at timestamptz, _court text, _venue text, _purpose text,
  _expected_stage text, _expected_action text, _external_case_number text, _request_id uuid
)
RETURNS TABLE (attendance_id uuid, scheduled_at timestamptz, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  responsible_actor uuid;
  existing_event uuid;
  expected_hash text;
  existing_hash text;
  new_attendance uuid;
  current_case_number text;
  matter_type_value public.matter_type;
  category_code_value text;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  SELECT matter.responsible_advocate, matter.matter_type, meta.category_code
  INTO responsible_actor, matter_type_value, category_code_value
  FROM public.matters matter
  LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = matter.id
  WHERE matter.id = _matter_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'File is not available to this actor.' USING ERRCODE = '42501'; END IF;
  IF NOT (
    'admin' = ANY(actor_roles)
    OR ('advocate' = ANY(actor_roles) AND responsible_actor = _actor_id)
    OR ('secretary' = ANY(actor_roles) AND EXISTS (
      SELECT 1 FROM management_private.secretary_file_access access
      WHERE access.matter_id = _matter_id AND access.secretary_id = _actor_id AND access.status = 'active'
    ))
  ) THEN RAISE EXCEPTION 'Active file assignment is required.' USING ERRCODE = '42501'; END IF;
  IF _scheduled_at IS NULL OR length(trim(coalesce(_purpose, ''))) < 1
    OR length(trim(coalesce(_expected_action, ''))) < 1 OR _request_id IS NULL THEN
    RAISE EXCEPTION 'Court event date, appearance and expected action are required.' USING ERRCODE = '22023';
  END IF;

  expected_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'matter_id', _matter_id, 'scheduled_at', _scheduled_at, 'court', _court, 'venue', _venue,
    'purpose', trim(_purpose), 'expected_stage', _expected_stage,
    'expected_action', trim(_expected_action), 'external_case_number', nullif(trim(_external_case_number), '')
  )::text, 'UTF8')), 'hex');
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(_actor_id::text || _request_id::text, 0)
  );
  SELECT command.attendance_id, command.request_hash INTO existing_event, existing_hash
  FROM management_private.court_diary_commands command
  WHERE command.actor_id = _actor_id AND command.request_id = _request_id;
  IF FOUND THEN
    IF existing_hash <> expected_hash THEN RAISE EXCEPTION 'Request id was reused with different event data.' USING ERRCODE = '23505'; END IF;
    RETURN QUERY SELECT existing_event, _scheduled_at, true;
    RETURN;
  END IF;

  IF nullif(trim(_expected_stage), '') IS NOT NULL AND NOT (
    (category_code_value IS NOT NULL AND EXISTS (
      SELECT 1 FROM management_private.category_stage_templates tpl
      WHERE tpl.category_code = category_code_value AND tpl.stage_code = trim(_expected_stage) AND tpl.is_enabled
    ))
    OR EXISTS (
      SELECT 1 FROM management_private.matter_stage_catalog catalog
      WHERE catalog.matter_type = matter_type_value AND catalog.stage_code = trim(_expected_stage)
        AND catalog.is_enabled
    )
  ) THEN
    RAISE EXCEPTION 'Expected stage is not configured for this matter category.' USING ERRCODE = '42501';
  END IF;
  IF nullif(trim(_external_case_number), '') IS NOT NULL THEN
    SELECT litigation.case_number INTO current_case_number
    FROM public.litigation_matters litigation WHERE litigation.matter_id = _matter_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Court number is available only for litigation files.' USING ERRCODE = '22023';
    END IF;
    IF nullif(trim(current_case_number), '') IS NOT NULL AND current_case_number <> trim(_external_case_number) THEN
      RAISE EXCEPTION 'The external court number is already set and cannot be overwritten.' USING ERRCODE = '42501';
    END IF;
    IF nullif(trim(current_case_number), '') IS NULL THEN
      UPDATE public.litigation_matters SET case_number = trim(_external_case_number)
      WHERE matter_id = _matter_id;
    END IF;
  END IF;

  INSERT INTO public.court_attendances(
    matter_id, scheduled_at, court, venue, purpose, attending_advocate, created_by
  ) VALUES (
    _matter_id, _scheduled_at, nullif(trim(_court), ''), nullif(trim(_venue), ''),
    trim(_purpose), responsible_actor, _actor_id
  ) RETURNING public.court_attendances.id INTO new_attendance;
  INSERT INTO management_private.court_diary_event_details(
    attendance_id, expected_stage, expected_action
  ) VALUES (new_attendance, nullif(trim(_expected_stage), ''), trim(_expected_action));
  INSERT INTO management_private.court_diary_schedule_history(
    attendance_id, version, scheduled_at, court, venue, purpose,
    expected_stage, expected_action, request_id, request_hash, actor_id
  ) VALUES (
    new_attendance, 1, _scheduled_at, nullif(trim(_court), ''), nullif(trim(_venue), ''),
    trim(_purpose), nullif(trim(_expected_stage), ''), trim(_expected_action),
    _request_id, expected_hash, _actor_id
  );
  INSERT INTO management_private.court_diary_commands(attendance_id, actor_id, request_id, request_hash)
    VALUES (new_attendance, _actor_id, _request_id, expected_hash);
  INSERT INTO management_private.attendance_fee_tasks(attendance_id, matter_id, responsible_advocate)
    VALUES (new_attendance, _matter_id, responsible_actor);
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'court_event_scheduled', 'court_attendance', new_attendance);

  PERFORM management_private.sync_court_event_reminders(new_attendance, 'created');

  RETURN QUERY SELECT new_attendance, _scheduled_at, false;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.record_court_attendance(
  _actor_id uuid, _aal text, _issued_at bigint, _attendance_id uuid,
  _outcome text, _directions text, _next_action text, _next_scheduled_at timestamptz,
  _note text, _request_id uuid
)
RETURNS TABLE (history_id uuid, follow_up_attendance_id uuid, occurred_at timestamptz, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  matter_id_value uuid;
  responsible_actor uuid;
  matter_type_value public.matter_type;
  old_scheduled_at timestamptz;
  event_court text;
  event_venue text;
  prior_stage text;
  existing_history management_private.court_attendance_history%ROWTYPE;
  request_hash_value text;
  follow_up_id uuid;
  history_id_value uuid;
  occurred_at_value timestamptz;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  SELECT attendance.matter_id, matter.responsible_advocate, matter.matter_type,
    attendance.scheduled_at, attendance.court, attendance.venue
  INTO matter_id_value, responsible_actor, matter_type_value, old_scheduled_at, event_court, event_venue
  FROM public.court_attendances attendance
  JOIN public.matters matter ON matter.id = attendance.matter_id
  WHERE attendance.id = _attendance_id
  FOR UPDATE OF attendance;
  IF NOT FOUND THEN RAISE EXCEPTION 'Court event is not available.' USING ERRCODE = '42501'; END IF;
  IF NOT (
    'admin' = ANY(actor_roles)
    OR ('advocate' = ANY(actor_roles) AND responsible_actor = _actor_id)
    OR ('secretary' = ANY(actor_roles) AND EXISTS (
      SELECT 1 FROM management_private.secretary_file_access access
      WHERE access.matter_id = matter_id_value AND access.secretary_id = _actor_id AND access.status = 'active'
    ))
  ) THEN RAISE EXCEPTION 'Active file assignment is required.' USING ERRCODE = '42501'; END IF;
  IF _outcome NOT IN ('proceeded', 'adjourned', 'mentioned')
    OR length(trim(coalesce(_note, ''))) < 1 OR _request_id IS NULL
    OR (_next_scheduled_at IS NOT NULL AND length(trim(coalesce(_next_action, ''))) < 1)
    OR (_next_scheduled_at IS NOT NULL AND _next_scheduled_at <= old_scheduled_at) THEN
    RAISE EXCEPTION 'Attendance outcome, note and valid next-action schedule are required.' USING ERRCODE = '22023';
  END IF;
  request_hash_value := encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'attendance_id', _attendance_id, 'outcome', _outcome, 'directions', _directions,
    'next_action', _next_action, 'next_scheduled_at', _next_scheduled_at, 'note', trim(_note)
  )::text, 'UTF8')), 'hex');
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(_actor_id::text || _request_id::text, 0));
  SELECT history.* INTO existing_history FROM management_private.court_attendance_history history
  WHERE history.actor_id = _actor_id AND history.request_id = _request_id;
  IF FOUND THEN
    IF existing_history.request_hash <> request_hash_value OR existing_history.attendance_id <> _attendance_id THEN
      RAISE EXCEPTION 'Attendance request id was reused with different details.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT existing_history.id, existing_history.follow_up_attendance_id,
      existing_history.occurred_at, true;
    RETURN;
  END IF;

  IF _next_scheduled_at IS NOT NULL THEN
    SELECT state.current_stage INTO prior_stage FROM management_private.matter_stage_state state
    WHERE state.matter_id = matter_id_value;
    INSERT INTO public.court_attendances(
      matter_id, scheduled_at, court, venue, purpose, attending_advocate, created_by
    ) VALUES (
      matter_id_value, _next_scheduled_at, event_court, event_venue,
      trim(_next_action), responsible_actor, _actor_id
    ) RETURNING public.court_attendances.id INTO follow_up_id;
    INSERT INTO management_private.court_diary_event_details(
      attendance_id, expected_stage, expected_action, parent_attendance_id
    ) VALUES (follow_up_id, prior_stage, trim(_next_action), _attendance_id);
    INSERT INTO management_private.court_diary_schedule_history(
      attendance_id, version, scheduled_at, court, venue, purpose,
      expected_stage, expected_action, request_id, request_hash, actor_id
    ) VALUES (
      follow_up_id, 1, _next_scheduled_at, event_court, event_venue,
      trim(_next_action), prior_stage, trim(_next_action), _request_id, request_hash_value, _actor_id
    );
    INSERT INTO management_private.attendance_fee_tasks(attendance_id, matter_id, responsible_advocate)
      VALUES (follow_up_id, matter_id_value, responsible_actor);
  END IF;

  INSERT INTO management_private.court_attendance_history(
    attendance_id, outcome, directions, next_action, next_scheduled_at,
    note, follow_up_attendance_id, request_id, request_hash, actor_id
  ) VALUES (
    _attendance_id, _outcome, nullif(trim(_directions), ''), nullif(trim(_next_action), ''),
    _next_scheduled_at, trim(_note), follow_up_id, _request_id, request_hash_value, _actor_id
  ) RETURNING id, management_private.court_attendance_history.occurred_at
    INTO history_id_value, occurred_at_value;

  UPDATE public.court_attendances
  SET status = CASE WHEN _outcome = 'adjourned' THEN 'adjourned' ELSE 'attended' END
  WHERE id = _attendance_id;

  PERFORM management_private.sync_court_event_reminders(_attendance_id, 'attendance_recorded');
  IF follow_up_id IS NOT NULL THEN
    PERFORM management_private.sync_court_event_reminders(follow_up_id, 'created');
  END IF;

  INSERT INTO management_private.workspace_notifications(
    recipient_id, attendance_history_id, matter_id, notification_type
  ) VALUES (responsible_actor, history_id_value, matter_id_value, 'court_attendance_updated');
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'court_attendance_recorded', 'court_attendance', _attendance_id);
  RETURN QUERY SELECT history_id_value, follow_up_id, occurred_at_value, false;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.reschedule_court_diary_event(
  _actor_id uuid, _aal text, _issued_at bigint, _attendance_id uuid,
  _new_scheduled_at timestamptz, _court text, _venue text, _purpose text,
  _expected_stage text, _expected_action text, _reason text, _request_id uuid
)
RETURNS TABLE (attendance_id uuid, scheduled_at timestamptz, version integer, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  att_row record;
  next_version integer;
  expected_hash text;
  existing_cmd management_private.court_diary_commands%ROWTYPE;
  sec_rec record;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  SELECT
    ca.id, ca.matter_id, ca.status, ca.scheduled_at,
    m.responsible_advocate, m.matter_number, m.title
  INTO att_row
  FROM public.court_attendances ca
  JOIN public.matters m ON m.id = ca.matter_id
  WHERE ca.id = _attendance_id
  FOR UPDATE OF ca;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Court event is not available.' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    'admin' = ANY(actor_roles)
    OR ('advocate' = ANY(actor_roles) AND att_row.responsible_advocate = _actor_id)
    OR ('secretary' = ANY(actor_roles) AND EXISTS (
      SELECT 1 FROM management_private.secretary_file_access sfa
      WHERE sfa.matter_id = att_row.matter_id AND sfa.secretary_id = _actor_id AND sfa.status = 'active'
    ))
  ) THEN
    RAISE EXCEPTION 'Active file assignment is required.' USING ERRCODE = '42501';
  END IF;
  IF att_row.status <> 'scheduled' THEN
    RAISE EXCEPTION 'Only scheduled court events can be rescheduled.' USING ERRCODE = '22023';
  END IF;
  IF _new_scheduled_at IS NULL OR length(trim(coalesce(_purpose, ''))) < 1
    OR length(trim(coalesce(_expected_action, ''))) < 1 OR length(trim(coalesce(_reason, ''))) < 3
    OR _request_id IS NULL THEN
    RAISE EXCEPTION 'New schedule, purpose, expected action, reason, and request id are required.' USING ERRCODE = '22023';
  END IF;

  expected_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'action', 'reschedule', 'attendance_id', _attendance_id, 'scheduled_at', _new_scheduled_at,
    'court', _court, 'venue', _venue, 'purpose', trim(_purpose),
    'expected_stage', _expected_stage, 'expected_action', trim(_expected_action), 'reason', trim(_reason)
  )::text, 'UTF8')), 'hex');

  SELECT cmd.* INTO existing_cmd
  FROM management_private.court_diary_commands cmd
  WHERE cmd.actor_id = _actor_id AND cmd.request_id = _request_id;
  IF FOUND THEN
    IF existing_cmd.request_hash <> expected_hash OR existing_cmd.attendance_id <> _attendance_id THEN
      RAISE EXCEPTION 'Request id was reused with different reschedule details.' USING ERRCODE = '23505';
    END IF;
    SELECT coalesce(max(h.version), 1) INTO next_version
    FROM management_private.court_diary_schedule_history h WHERE h.attendance_id = _attendance_id;
    RETURN QUERY SELECT _attendance_id, att_row.scheduled_at, next_version, true;
    RETURN;
  END IF;

  SELECT coalesce(max(h.version), 0) + 1 INTO next_version
  FROM management_private.court_diary_schedule_history h
  WHERE h.attendance_id = _attendance_id;

  UPDATE public.court_attendances
  SET scheduled_at = _new_scheduled_at,
      court = nullif(trim(_court), ''),
      venue = nullif(trim(_venue), ''),
      purpose = trim(_purpose)
  WHERE id = _attendance_id;

  UPDATE management_private.court_diary_event_details
  SET expected_stage = nullif(trim(_expected_stage), ''),
      expected_action = trim(_expected_action)
  WHERE management_private.court_diary_event_details.attendance_id = _attendance_id;

  INSERT INTO management_private.court_diary_schedule_history(
    attendance_id, version, scheduled_at, court, venue, purpose,
    expected_stage, expected_action, request_id, request_hash, actor_id
  ) VALUES (
    _attendance_id, next_version, _new_scheduled_at, nullif(trim(_court), ''),
    nullif(trim(_venue), ''), trim(_purpose), nullif(trim(_expected_stage), ''),
    trim(_expected_action), _request_id, expected_hash, _actor_id
  );

  INSERT INTO management_private.court_diary_commands(attendance_id, actor_id, request_id, request_hash)
  VALUES (_attendance_id, _actor_id, _request_id, expected_hash);

  IF att_row.responsible_advocate <> _actor_id THEN
    INSERT INTO management_private.workspace_notifications(
      recipient_id, attendance_history_id, matter_id, notification_type, message
    ) VALUES (
      att_row.responsible_advocate, NULL, att_row.matter_id, 'court_event_rescheduled',
      format('Court date rescheduled for %s (%s): %s', att_row.matter_number, trim(_purpose), trim(_reason))
    );
  END IF;

  FOR sec_rec IN
    SELECT sfa.secretary_id
    FROM management_private.secretary_file_access sfa
    WHERE sfa.matter_id = att_row.matter_id AND sfa.status = 'active' AND sfa.secretary_id <> _actor_id
  LOOP
    INSERT INTO management_private.workspace_notifications(
      recipient_id, attendance_history_id, matter_id, notification_type, message
    ) VALUES (
      sec_rec.secretary_id, NULL, att_row.matter_id, 'court_event_rescheduled',
      format('Court date rescheduled for %s (%s): %s', att_row.matter_number, trim(_purpose), trim(_reason))
    );
  END LOOP;

  PERFORM management_private.sync_court_event_reminders(_attendance_id, 'rescheduled');

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'court_event_rescheduled', 'court_attendance', _attendance_id);

  RETURN QUERY SELECT _attendance_id, _new_scheduled_at, next_version, false;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.cancel_court_diary_event(
  _actor_id uuid, _aal text, _issued_at bigint, _attendance_id uuid,
  _reason text, _request_id uuid
)
RETURNS TABLE (attendance_id uuid, status text, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  att_row record;
  expected_hash text;
  existing_cmd management_private.court_diary_commands%ROWTYPE;
  sec_rec record;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  SELECT ca.id, ca.matter_id, ca.status, ca.purpose, m.responsible_advocate, m.matter_number
  INTO att_row
  FROM public.court_attendances ca
  JOIN public.matters m ON m.id = ca.matter_id
  WHERE ca.id = _attendance_id
  FOR UPDATE OF ca;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Court event is not available.' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    'admin' = ANY(actor_roles)
    OR ('advocate' = ANY(actor_roles) AND att_row.responsible_advocate = _actor_id)
    OR ('secretary' = ANY(actor_roles) AND EXISTS (
      SELECT 1 FROM management_private.secretary_file_access sfa
      WHERE sfa.matter_id = att_row.matter_id AND sfa.secretary_id = _actor_id AND sfa.status = 'active'
    ))
  ) THEN
    RAISE EXCEPTION 'Active file assignment is required.' USING ERRCODE = '42501';
  END IF;
  IF length(trim(coalesce(_reason, ''))) < 3 OR _request_id IS NULL THEN
    RAISE EXCEPTION 'Cancellation reason and request id are required.' USING ERRCODE = '22023';
  END IF;

  expected_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'action', 'cancel', 'attendance_id', _attendance_id, 'reason', trim(_reason)
  )::text, 'UTF8')), 'hex');

  SELECT cmd.* INTO existing_cmd
  FROM management_private.court_diary_commands cmd
  WHERE cmd.actor_id = _actor_id AND cmd.request_id = _request_id;
  IF FOUND THEN
    IF existing_cmd.request_hash <> expected_hash OR existing_cmd.attendance_id <> _attendance_id THEN
      RAISE EXCEPTION 'Request id was reused with different cancellation details.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT _attendance_id, att_row.status, true;
    RETURN;
  END IF;

  IF att_row.status = 'cancelled' THEN
    RETURN QUERY SELECT _attendance_id, 'cancelled'::text, true;
    RETURN;
  END IF;
  IF att_row.status <> 'scheduled' THEN
    RAISE EXCEPTION 'Only scheduled court events can be cancelled.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.court_attendances
  SET status = 'cancelled'
  WHERE id = _attendance_id;

  INSERT INTO management_private.court_diary_commands(attendance_id, actor_id, request_id, request_hash)
  VALUES (_attendance_id, _actor_id, _request_id, expected_hash);

  IF att_row.responsible_advocate <> _actor_id THEN
    INSERT INTO management_private.workspace_notifications(
      recipient_id, attendance_history_id, matter_id, notification_type, message
    ) VALUES (
      att_row.responsible_advocate, NULL, att_row.matter_id, 'court_event_cancelled',
      format('Court date cancelled for %s (%s): %s', att_row.matter_number, att_row.purpose, trim(_reason))
    );
  END IF;

  FOR sec_rec IN
    SELECT sfa.secretary_id
    FROM management_private.secretary_file_access sfa
    WHERE sfa.matter_id = att_row.matter_id AND sfa.status = 'active' AND sfa.secretary_id <> _actor_id
  LOOP
    INSERT INTO management_private.workspace_notifications(
      recipient_id, attendance_history_id, matter_id, notification_type, message
    ) VALUES (
      sec_rec.secretary_id, NULL, att_row.matter_id, 'court_event_cancelled',
      format('Court date cancelled for %s (%s): %s', att_row.matter_number, att_row.purpose, trim(_reason))
    );
  END LOOP;

  PERFORM management_private.sync_court_event_reminders(_attendance_id, 'cancelled');

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'court_event_cancelled', 'court_attendance', _attendance_id);

  RETURN QUERY SELECT _attendance_id, 'cancelled'::text, false;
END;
$function$;

-- Also enqueue secretary operational email when invite/revocation is decided
CREATE OR REPLACE FUNCTION management_private.decide_secretary_file_invite(
  _actor_id uuid, _aal text, _issued_at bigint, _access_id uuid,
  _approve boolean, _request_id uuid
)
RETURNS TABLE (access_id uuid, status text, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  existing_access management_private.secretary_file_access%ROWTYPE;
  decision_hash_value text;
  sec_profile record;
  matter_info record;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) OR _request_id IS NULL THEN
    RAISE EXCEPTION 'Administrator approval and request id are required.' USING ERRCODE = '42501';
  END IF;
  decision_hash_value := encode(pg_catalog.sha256(pg_catalog.convert_to(
    jsonb_build_object('access_id', _access_id, 'approve', _approve)::text, 'UTF8'
  )), 'hex');
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(_access_id::text, 0));
  SELECT access.* INTO existing_access FROM management_private.secretary_file_access access
  WHERE access.id = _access_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invitation is not available.' USING ERRCODE = '42501'; END IF;
  IF existing_access.decision_request_id IS NOT NULL THEN
    IF existing_access.decision_request_id <> _request_id OR existing_access.decision_hash <> decision_hash_value THEN
      RAISE EXCEPTION 'Invitation has already received a different administrator decision.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT existing_access.id, existing_access.status, true;
    RETURN;
  END IF;
  IF existing_access.status <> 'pending' THEN
    RAISE EXCEPTION 'Only pending file invitations can be decided.' USING ERRCODE = '23505';
  END IF;
  UPDATE management_private.secretary_file_access access
  SET status = CASE WHEN _approve THEN 'active' ELSE 'rejected' END,
      activated_by = CASE WHEN _approve THEN _actor_id ELSE NULL END,
      activated_at = CASE WHEN _approve THEN now() ELSE NULL END,
      decision_request_id = _request_id,
      decision_hash = decision_hash_value,
      decision_by = _actor_id,
      decision_at = now()
  WHERE access.id = _access_id
  RETURNING access.id, access.status INTO existing_access.id, existing_access.status;

  INSERT INTO management_private.workspace_notifications(
    recipient_id, attendance_history_id, matter_id, notification_type, message
  ) VALUES (
    existing_access.secretary_id,
    NULL,
    existing_access.matter_id,
    CASE WHEN _approve THEN 'secretary_access_approved' ELSE 'secretary_access_rejected' END,
    CASE
      WHEN _approve THEN 'Administrator approved your file assignment. You can now inspect the file and manage its court diary.'
      ELSE 'Administrator declined a pending file assignment request.'
    END
  );

  SELECT p.email, p.full_name INTO sec_profile FROM public.profiles p WHERE p.id = existing_access.secretary_id;
  SELECT m.matter_number, m.title INTO matter_info FROM public.matters m WHERE m.id = existing_access.matter_id;
  IF sec_profile.email IS NOT NULL THEN
    INSERT INTO management_private.email_reminders(
      matter_id, attendance_id, recipient_user_id, recipient_email, recipient_role,
      reminder_kind, scheduled_send_at, status, idempotency_key, payload_snapshot
    ) VALUES (
      existing_access.matter_id, NULL, existing_access.secretary_id, sec_profile.email, 'secretary',
      'secretary_access_decided', now(), 'pending',
      format('sec-access-%s-%s', existing_access.id, existing_access.status),
      jsonb_build_object(
        'recipient_name', sec_profile.full_name,
        'internal_file_number', matter_info.matter_number,
        'matter_title', matter_info.title,
        'decision', existing_access.status
      )
    );
  END IF;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, CASE WHEN _approve THEN 'secretary_file_access_activated' ELSE 'secretary_file_access_rejected' END,
      'matter', existing_access.matter_id);
  RETURN QUERY SELECT existing_access.id, existing_access.status, false;
END;
$function$;

-- 3. Worker RPCs (service_role only, with public PostgREST bridge for Edge Function)
CREATE OR REPLACE FUNCTION management_private.claim_due_email_reminders(_batch_size integer DEFAULT 50)
RETURNS TABLE (
  id uuid,
  matter_id uuid,
  attendance_id uuid,
  recipient_user_id uuid,
  recipient_email text,
  recipient_role text,
  reminder_kind text,
  milestone_days integer,
  court_scheduled_at timestamptz,
  scheduled_send_at timestamptz,
  attempt_count integer,
  idempotency_key text,
  payload_snapshot jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  capped_batch integer := least(greatest(coalesce(_batch_size, 50), 1), 200);
BEGIN
  PERFORM pg_catalog.set_config('management.reminder_worker', 'on', true);

  -- Recover stale 'processing' rows older than 15 minutes
  UPDATE management_private.email_reminders er
  SET status = 'retrying',
      next_retry_at = now(),
      last_error = coalesce(er.last_error, 'Worker lease expired'),
      updated_at = now()
  WHERE er.status = 'processing'
    AND er.updated_at < now() - interval '15 minutes';

  RETURN QUERY
    WITH due AS (
      SELECT er.id
      FROM management_private.email_reminders er
      WHERE (
        (er.status = 'pending' AND er.scheduled_send_at <= now())
        OR (er.status = 'retrying' AND coalesce(er.next_retry_at, now()) <= now() AND er.attempt_count < er.max_attempts)
      )
      ORDER BY er.scheduled_send_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT capped_batch
    ),
    claimed AS (
      UPDATE management_private.email_reminders er
      SET status = 'processing',
          updated_at = now()
      FROM due
      WHERE er.id = due.id
      RETURNING er.*
    )
    SELECT
      claimed.id, claimed.matter_id, claimed.attendance_id,
      claimed.recipient_user_id, claimed.recipient_email, claimed.recipient_role,
      claimed.reminder_kind, claimed.milestone_days, claimed.court_scheduled_at,
      claimed.scheduled_send_at, claimed.attempt_count, claimed.idempotency_key,
      claimed.payload_snapshot
    FROM claimed;
END;
$function$;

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

    IF rem.reminder_kind IN ('court_15d', 'court_7d', 'court_3d') THEN
      notif_type := CASE rem.reminder_kind
        WHEN 'court_15d' THEN 'court_reminder_15d'
        WHEN 'court_7d' THEN 'court_reminder_7d'
        ELSE 'court_reminder_3d'
      END;
      notif_msg := format(
        'Court Reminder (%s days to appear): %s on %s at %s (%s).',
        rem.milestone_days,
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

CREATE OR REPLACE FUNCTION public.claim_due_email_reminders(_batch_size integer DEFAULT 50)
RETURNS TABLE (
  id uuid,
  matter_id uuid,
  attendance_id uuid,
  recipient_user_id uuid,
  recipient_email text,
  recipient_role text,
  reminder_kind text,
  milestone_days integer,
  court_scheduled_at timestamptz,
  scheduled_send_at timestamptz,
  attempt_count integer,
  idempotency_key text,
  payload_snapshot jsonb
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
AS $$
  SELECT * FROM management_private.claim_due_email_reminders(_batch_size);
$$;

CREATE OR REPLACE FUNCTION public.record_email_reminder_result(
  _reminder_id uuid,
  _success boolean,
  _provider_message_id text,
  _error_message text
)
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
AS $$
  SELECT management_private.record_email_reminder_result(
    _reminder_id, _success, _provider_message_id, _error_message
  );
$$;

-- 4. Workspace Reminder & Notification RPCs
CREATE OR REPLACE FUNCTION management_private.list_email_reminders(
  _actor_id uuid, _aal text, _issued_at bigint,
  _matter_id uuid DEFAULT NULL, _status text DEFAULT NULL,
  _lawyer_id uuid DEFAULT NULL, _limit integer DEFAULT 100
)
RETURNS TABLE (
  id uuid,
  matter_id uuid,
  matter_number text,
  matter_title text,
  attendance_id uuid,
  recipient_user_id uuid,
  recipient_name text,
  recipient_email text,
  recipient_role text,
  reminder_kind text,
  milestone_days integer,
  court_scheduled_at timestamptz,
  scheduled_send_at timestamptz,
  status text,
  attempt_count integer,
  max_attempts integer,
  next_retry_at timestamptz,
  last_error text,
  sent_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  payload_snapshot jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  capped_limit integer := least(greatest(coalesce(_limit, 100), 1), 250);
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF _lawyer_id IS NOT NULL AND NOT ('admin' = ANY(actor_roles)) AND _lawyer_id <> _actor_id THEN
    RAISE EXCEPTION 'Only administrators can filter another lawyer reminders.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT
      er.id, er.matter_id, m.matter_number, m.title, er.attendance_id,
      er.recipient_user_id, rec.full_name, er.recipient_email, er.recipient_role,
      er.reminder_kind, er.milestone_days, er.court_scheduled_at, er.scheduled_send_at,
      er.status, er.attempt_count, er.max_attempts, er.next_retry_at, er.last_error,
      er.sent_at, er.cancelled_at, er.cancel_reason, er.payload_snapshot
    FROM management_private.email_reminders er
    JOIN public.matters m ON m.id = er.matter_id
    LEFT JOIN public.profiles rec ON rec.id = er.recipient_user_id
    WHERE (_matter_id IS NULL OR er.matter_id = _matter_id)
      AND (_status IS NULL OR er.status = _status)
      AND (_lawyer_id IS NULL OR m.responsible_advocate = _lawyer_id)
      AND (
        'admin' = ANY(actor_roles)
        OR ('advocate' = ANY(actor_roles) AND (m.responsible_advocate = _actor_id OR er.recipient_user_id = _actor_id))
        OR ('secretary' = ANY(actor_roles) AND er.recipient_user_id = _actor_id)
      )
    ORDER BY er.scheduled_send_at DESC, er.created_at DESC
    LIMIT capped_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.retry_email_reminder(
  _actor_id uuid, _aal text, _issued_at bigint, _reminder_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  rem management_private.email_reminders%ROWTYPE;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can manually retry reminders.' USING ERRCODE = '42501';
  END IF;

  SELECT er.* INTO rem FROM management_private.email_reminders er WHERE er.id = _reminder_id FOR UPDATE;
  IF NOT FOUND OR rem.status NOT IN ('failed', 'retrying') THEN
    RAISE EXCEPTION 'Only failed or retrying reminders can be retried.' USING ERRCODE = '22023';
  END IF;

  UPDATE management_private.email_reminders
  SET status = 'pending',
      attempt_count = 0,
      next_retry_at = now(),
      scheduled_send_at = least(scheduled_send_at, now()),
      last_error = NULL,
      updated_at = now()
  WHERE id = _reminder_id;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'email_reminder_retried', 'email_reminder', _reminder_id);

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.mark_all_workspace_notifications_read(
  _actor_id uuid, _aal text, _issued_at bigint
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  updated_count integer;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  UPDATE management_private.workspace_notifications
  SET read_at = now()
  WHERE recipient_id = _actor_id AND read_at IS NULL;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  RETURN updated_count;
END;
$function$;

-- Ownership & Grants
ALTER FUNCTION management_private.sync_court_event_reminders(uuid, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.create_court_diary_event(uuid, text, bigint, uuid, timestamptz, text, text, text, text, text, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.record_court_attendance(uuid, text, bigint, uuid, text, text, text, timestamptz, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.reschedule_court_diary_event(uuid, text, bigint, uuid, timestamptz, text, text, text, text, text, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.cancel_court_diary_event(uuid, text, bigint, uuid, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.decide_secretary_file_invite(uuid, text, bigint, uuid, boolean, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.claim_due_email_reminders(integer) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.record_email_reminder_result(uuid, boolean, text, text) OWNER TO management_identity_owner;
ALTER FUNCTION public.claim_due_email_reminders(integer) OWNER TO management_identity_owner;
ALTER FUNCTION public.record_email_reminder_result(uuid, boolean, text, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_email_reminders(uuid, text, bigint, uuid, text, uuid, integer) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.retry_email_reminder(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.mark_all_workspace_notifications_read(uuid, text, bigint) OWNER TO management_identity_owner;

REVOKE ALL ON FUNCTION management_private.sync_court_event_reminders(uuid, text) FROM PUBLIC, anon, authenticated, management_workspace_executor;
REVOKE ALL ON FUNCTION management_private.claim_due_email_reminders(integer) FROM PUBLIC, anon, authenticated, management_workspace_executor;
REVOKE ALL ON FUNCTION management_private.record_email_reminder_result(uuid, boolean, text, text) FROM PUBLIC, anon, authenticated, management_workspace_executor;
REVOKE ALL ON FUNCTION public.claim_due_email_reminders(integer) FROM PUBLIC, anon, authenticated, management_workspace_executor;
REVOKE ALL ON FUNCTION public.record_email_reminder_result(uuid, boolean, text, text) FROM PUBLIC, anon, authenticated, management_workspace_executor;
REVOKE ALL ON FUNCTION management_private.list_email_reminders(uuid, text, bigint, uuid, text, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.retry_email_reminder(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.mark_all_workspace_notifications_read(uuid, text, bigint) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION management_private.sync_court_event_reminders(uuid, text) TO management_identity_owner;
GRANT EXECUTE ON FUNCTION management_private.claim_due_email_reminders(integer) TO service_role, management_identity_owner;
GRANT EXECUTE ON FUNCTION management_private.record_email_reminder_result(uuid, boolean, text, text) TO service_role, management_identity_owner;
GRANT EXECUTE ON FUNCTION public.claim_due_email_reminders(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_email_reminder_result(uuid, boolean, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION management_private.list_email_reminders(uuid, text, bigint, uuid, text, uuid, integer) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.retry_email_reminder(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.mark_all_workspace_notifications_read(uuid, text, bigint) TO management_workspace_executor;

-- Backfill reminders for any existing scheduled future court_attendances
DO $$
DECLARE
  ca_rec record;
BEGIN
  PERFORM pg_catalog.set_config('management.reminder_worker', 'on', true);
  FOR ca_rec IN
    SELECT ca.id FROM public.court_attendances ca
    WHERE coalesce(ca.status, 'scheduled') = 'scheduled' AND ca.scheduled_at > now()
  LOOP
    PERFORM management_private.sync_court_event_reminders(ca_rec.id, 'backfill');
  END LOOP;
END $$;

-- 5. Active pg_cron 15-minute schedule (guarded for environments with pg_cron + pg_net + Vault secrets)
DO $$
DECLARE
  v_url text;
  v_secret text;
  v_job_id bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_cron')
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_net')
     AND to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'project_url' LIMIT 1;
    SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret' LIMIT 1;
    IF v_url IS NOT NULL AND v_secret IS NOT NULL THEN
      SELECT jobid INTO v_job_id FROM cron.job WHERE jobname = 'celawllp-send-reminders-15m' LIMIT 1;
      IF v_job_id IS NOT NULL THEN
        PERFORM cron.unschedule(v_job_id);
      END IF;
      PERFORM cron.schedule(
        'celawllp-send-reminders-15m',
        '*/15 * * * *',
        format(
          $cron$
          SELECT net.http_post(
            url := %L || '/functions/v1/send-reminders',
            headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', %L),
            body := '{}'::jsonb
          ) AS request_id;
          $cron$,
          v_url,
          v_secret
        )
      );
    END IF;
  END IF;
END $$;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;

NOTIFY pgrst, 'reload schema';
