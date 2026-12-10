-- Phase 4 uses the existing court_attendances IDs so dependent charges and legacy
-- reminder references remain intact. History and schedule versions are append-only.
ALTER TABLE management_private.secretary_file_access
  ADD COLUMN IF NOT EXISTS invite_request_id uuid,
  ADD COLUMN IF NOT EXISTS invite_hash text,
  ADD COLUMN IF NOT EXISTS decision_request_id uuid,
  ADD COLUMN IF NOT EXISTS decision_hash text,
  ADD COLUMN IF NOT EXISTS decision_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS decision_at timestamptz;
ALTER TABLE management_private.secretary_file_access
  DROP CONSTRAINT IF EXISTS secretary_file_access_status_check,
  ADD CONSTRAINT secretary_file_access_status_check
    CHECK (status IN ('pending', 'active', 'suspended', 'revoked', 'rejected')),
  ADD CONSTRAINT secretary_file_access_decision_complete_check
    CHECK ((decision_request_id IS NULL) = (decision_hash IS NULL AND decision_by IS NULL AND decision_at IS NULL));
CREATE UNIQUE INDEX IF NOT EXISTS secretary_file_access_invite_request_idx
  ON management_private.secretary_file_access(invited_by, invite_request_id)
  WHERE invite_request_id IS NOT NULL;

CREATE TABLE management_private.secretary_access_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  access_id uuid NOT NULL REFERENCES management_private.secretary_file_access(id) ON DELETE RESTRICT,
  requested_action text NOT NULL CHECK (requested_action IN ('revoke')),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 1000),
  request_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decision text CHECK (decision IN ('approved', 'rejected')),
  decided_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  decided_at timestamptz,
  decision_request_id uuid,
  decision_hash text CHECK (decision_hash IS NULL OR decision_hash ~ '^[0-9a-f]{64}$'),
  UNIQUE (requested_by, request_id),
  CHECK ((decision IS NULL) = (decided_by IS NULL AND decided_at IS NULL)),
  CHECK ((decision_request_id IS NULL) = (decision_hash IS NULL))
);

CREATE TABLE management_private.court_diary_event_details (
  attendance_id uuid PRIMARY KEY REFERENCES public.court_attendances(id) ON DELETE RESTRICT,
  expected_stage text,
  expected_action text NOT NULL CHECK (length(trim(expected_action)) BETWEEN 1 AND 1000),
  parent_attendance_id uuid REFERENCES public.court_attendances(id) ON DELETE RESTRICT
);

CREATE TABLE management_private.court_diary_schedule_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id uuid NOT NULL REFERENCES public.court_attendances(id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK (version > 0),
  scheduled_at timestamptz NOT NULL,
  court text,
  venue text,
  purpose text NOT NULL,
  expected_stage text,
  expected_action text NOT NULL,
  request_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (attendance_id, version),
  UNIQUE (actor_id, request_id)
);

CREATE TABLE management_private.court_attendance_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id uuid NOT NULL REFERENCES public.court_attendances(id) ON DELETE RESTRICT,
  outcome text NOT NULL CHECK (outcome IN ('proceeded', 'adjourned', 'mentioned')),
  directions text,
  next_action text,
  next_scheduled_at timestamptz,
  note text NOT NULL CHECK (length(trim(note)) BETWEEN 1 AND 2000),
  follow_up_attendance_id uuid REFERENCES public.court_attendances(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_id, request_id),
  CHECK ((next_scheduled_at IS NULL AND follow_up_attendance_id IS NULL)
    OR (next_scheduled_at IS NOT NULL AND follow_up_attendance_id IS NOT NULL))
);

CREATE INDEX court_attendance_history_event_time_idx
  ON management_private.court_attendance_history(attendance_id, occurred_at DESC);

CREATE TABLE management_private.workspace_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  attendance_history_id uuid NOT NULL REFERENCES management_private.court_attendance_history(id) ON DELETE RESTRICT,
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  notification_type text NOT NULL CHECK (notification_type = 'court_attendance_updated'),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  UNIQUE (recipient_id, attendance_history_id)
);

CREATE TABLE management_private.attendance_fee_tasks (
  attendance_id uuid PRIMARY KEY REFERENCES public.court_attendances(id) ON DELETE RESTRICT,
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  responsible_advocate uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE TABLE management_private.court_diary_commands (
  attendance_id uuid NOT NULL REFERENCES public.court_attendances(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (actor_id, request_id)
);

-- Cycle-breaking helper owned by migration owner so secretary_file_access policies
-- can check matter ownership without re-entering public.matters RLS.
CREATE OR REPLACE FUNCTION management_private.is_matter_responsible_advocate(_matter_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.matters matter
    WHERE matter.id = _matter_id
      AND matter.responsible_advocate = nullif(
        pg_catalog.current_setting('management.identity_actor_id', true),
        ''
      )::uuid
  );
$$;

REVOKE ALL ON FUNCTION management_private.is_matter_responsible_advocate(uuid)
  FROM PUBLIC, anon, authenticated, management_workspace_executor,
  management_staging_login, management_local_login;
GRANT EXECUTE ON FUNCTION management_private.is_matter_responsible_advocate(uuid)
  TO management_identity_owner;

ALTER TABLE management_private.secretary_access_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.court_diary_event_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.court_diary_schedule_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.court_attendance_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.workspace_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.attendance_fee_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.court_diary_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.court_attendances ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS management_identity_owner_secretary_access ON management_private.secretary_file_access;
CREATE POLICY management_identity_owner_secretary_access ON management_private.secretary_file_access
  FOR ALL TO management_identity_owner
  USING (
    secretary_id = management_private.current_actor_id()
    OR invited_by = management_private.current_actor_id()
    OR management_private.current_actor_is_verified_admin()
    OR management_private.is_matter_responsible_advocate(matter_id)
  )
  WITH CHECK (
    invited_by = management_private.current_actor_id()
    OR management_private.current_actor_is_verified_admin()
  );

CREATE POLICY management_identity_owner_access_request_read ON management_private.secretary_access_requests
  FOR SELECT TO management_identity_owner
  USING (
    requested_by = management_private.current_actor_id()
    OR management_private.current_actor_is_verified_admin()
    OR EXISTS (
      SELECT 1 FROM management_private.secretary_file_access access
      WHERE access.id = access_id
        AND (
          access.secretary_id = management_private.current_actor_id()
          OR management_private.is_matter_responsible_advocate(access.matter_id)
        )
    )
  );
CREATE POLICY management_identity_owner_access_request_write ON management_private.secretary_access_requests
  FOR INSERT TO management_identity_owner
  WITH CHECK (requested_by = management_private.current_actor_id());
CREATE POLICY management_identity_owner_access_request_decide ON management_private.secretary_access_requests
  FOR UPDATE TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin())
  WITH CHECK (management_private.current_actor_is_verified_admin());

CREATE POLICY management_identity_owner_court_diary_details ON management_private.court_diary_event_details
  FOR ALL TO management_identity_owner
  USING (EXISTS (SELECT 1 FROM public.court_attendances event WHERE event.id = attendance_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.court_attendances event WHERE event.id = attendance_id));
CREATE POLICY management_identity_owner_court_schedule_history ON management_private.court_diary_schedule_history
  FOR SELECT TO management_identity_owner
  USING (EXISTS (SELECT 1 FROM public.court_attendances event WHERE event.id = attendance_id));
CREATE POLICY management_identity_owner_court_schedule_history_insert ON management_private.court_diary_schedule_history
  FOR INSERT TO management_identity_owner
  WITH CHECK (
    actor_id = management_private.current_actor_id()
    AND EXISTS (SELECT 1 FROM public.court_attendances event WHERE event.id = attendance_id)
  );
CREATE POLICY management_identity_owner_attendance_history_read ON management_private.court_attendance_history
  FOR SELECT TO management_identity_owner
  USING (EXISTS (SELECT 1 FROM public.court_attendances event WHERE event.id = attendance_id));
CREATE POLICY management_identity_owner_attendance_history_insert ON management_private.court_attendance_history
  FOR INSERT TO management_identity_owner
  WITH CHECK (
    actor_id = management_private.current_actor_id()
    AND EXISTS (SELECT 1 FROM public.court_attendances event WHERE event.id = attendance_id)
  );
CREATE POLICY management_identity_owner_workspace_notification_recipient ON management_private.workspace_notifications
  FOR SELECT TO management_identity_owner
  USING (recipient_id = management_private.current_actor_id());
CREATE POLICY management_identity_owner_workspace_notification_read ON management_private.workspace_notifications
  FOR UPDATE TO management_identity_owner
  USING (recipient_id = management_private.current_actor_id())
  WITH CHECK (recipient_id = management_private.current_actor_id());
CREATE POLICY management_identity_owner_workspace_notification_insert ON management_private.workspace_notifications
  FOR INSERT TO management_identity_owner
  WITH CHECK (EXISTS (SELECT 1 FROM management_private.court_attendance_history history WHERE history.id = attendance_history_id));
CREATE POLICY management_identity_owner_attendance_fee_task_access ON management_private.attendance_fee_tasks
  FOR SELECT TO management_identity_owner
  USING (
    responsible_advocate = management_private.current_actor_id()
    OR management_private.current_actor_is_verified_admin()
  );
CREATE POLICY management_identity_owner_attendance_fee_task_insert ON management_private.attendance_fee_tasks
  FOR INSERT TO management_identity_owner
  WITH CHECK (
    responsible_advocate = management_private.current_actor_id()
    OR management_private.current_actor_is_verified_admin()
    OR EXISTS (
      SELECT 1 FROM management_private.secretary_file_access access
      WHERE access.matter_id = attendance_fee_tasks.matter_id
        AND access.secretary_id = management_private.current_actor_id()
        AND access.status = 'active'
    )
  );
CREATE POLICY management_identity_owner_court_diary_commands ON management_private.court_diary_commands
  FOR ALL TO management_identity_owner
  USING (actor_id = management_private.current_actor_id())
  WITH CHECK (actor_id = management_private.current_actor_id());
CREATE POLICY management_identity_owner_court_attendance_access ON public.court_attendances
  FOR ALL TO management_identity_owner
  USING (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id));

DROP POLICY IF EXISTS management_identity_owner_active_secretary_lookup ON public.profiles;
CREATE POLICY management_identity_owner_active_secretary_lookup ON public.profiles
  FOR SELECT TO management_identity_owner
  USING (
    management_private.current_actor_id() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = profiles.id AND ur.role::text = 'secretary'
    )
  );
DROP POLICY IF EXISTS management_identity_owner_assigned_lawyer_read ON public.profiles;
CREATE POLICY management_identity_owner_assigned_lawyer_read ON public.profiles
  FOR SELECT TO management_identity_owner
  USING (EXISTS (
    SELECT 1 FROM public.matters matter
    JOIN management_private.secretary_file_access access ON access.matter_id = matter.id
    WHERE matter.responsible_advocate = profiles.id
      AND access.secretary_id = management_private.current_actor_id()
      AND access.status = 'active'
  ));

GRANT SELECT ON management_private.secretary_file_access TO management_identity_owner;
GRANT INSERT, UPDATE ON management_private.secretary_file_access TO management_identity_owner;
GRANT SELECT, INSERT, UPDATE ON management_private.secretary_access_requests TO management_identity_owner;
GRANT SELECT, INSERT ON management_private.court_diary_event_details,
  management_private.court_diary_schedule_history, management_private.court_attendance_history,
  management_private.workspace_notifications, management_private.attendance_fee_tasks,
  management_private.court_diary_commands TO management_identity_owner;
GRANT UPDATE (read_at) ON management_private.workspace_notifications TO management_identity_owner;
GRANT UPDATE (expected_stage, expected_action) ON management_private.court_diary_event_details TO management_identity_owner;
GRANT SELECT (id, full_name, account_status, is_active) ON public.profiles TO management_identity_owner;
GRANT SELECT (id, matter_id, scheduled_at, court, venue, purpose, attending_advocate, outcome, next_date, status, created_by, created_at)
  ON public.court_attendances TO management_identity_owner;
GRANT INSERT (matter_id, scheduled_at, court, venue, purpose, attending_advocate, created_by)
  ON public.court_attendances TO management_identity_owner;
GRANT UPDATE (scheduled_at, court, venue, purpose) ON public.court_attendances TO management_identity_owner;
REVOKE SELECT ON public.litigation_matters FROM management_identity_owner;
GRANT SELECT (matter_id, case_number) ON public.litigation_matters TO management_identity_owner;
GRANT UPDATE (case_number) ON public.litigation_matters TO management_identity_owner;
GRANT SELECT (user_id, role) ON public.user_roles TO management_identity_owner;
GRANT USAGE ON TYPE public.app_role TO management_identity_owner;

REVOKE ALL ON management_private.secretary_access_requests,
  management_private.court_diary_event_details, management_private.court_diary_schedule_history,
  management_private.court_attendance_history, management_private.workspace_notifications,
  management_private.attendance_fee_tasks, management_private.court_diary_commands FROM PUBLIC, anon, authenticated,
  management_workspace_executor, management_staging_login, management_local_login;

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
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  SELECT matter.responsible_advocate, matter.matter_type INTO responsible_actor, matter_type_value
  FROM public.matters matter WHERE matter.id = _matter_id;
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

  IF nullif(trim(_expected_stage), '') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM management_private.matter_stage_catalog catalog
    WHERE catalog.matter_type = matter_type_value AND catalog.stage_code = trim(_expected_stage)
      AND catalog.is_enabled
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
  RETURN QUERY SELECT new_attendance, _scheduled_at, false;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.invite_secretary_to_file(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid,
  _secretary_id uuid, _request_id uuid
)
RETURNS TABLE (access_id uuid, status text, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  responsible_actor uuid;
  request_hash_value text;
  existing_access management_private.secretary_file_access%ROWTYPE;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  SELECT matter.responsible_advocate INTO responsible_actor
  FROM public.matters matter WHERE matter.id = _matter_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'File is not available to this actor.' USING ERRCODE = '42501'; END IF;
  IF NOT ('admin' = ANY(actor_roles) OR ('advocate' = ANY(actor_roles) AND responsible_actor = _actor_id)) THEN
    RAISE EXCEPTION 'Only the administrator or responsible lawyer can invite a secretary.' USING ERRCODE = '42501';
  END IF;
  IF _request_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles profile
    JOIN public.user_roles ur ON ur.user_id = profile.id
    WHERE profile.id = _secretary_id
      AND profile.is_active
      AND profile.account_status = 'active'
      AND ur.role::text = 'secretary'
  ) THEN
    RAISE EXCEPTION 'An active secretary and request id are required.' USING ERRCODE = '22023';
  END IF;
  request_hash_value := encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'matter_id', _matter_id, 'secretary_id', _secretary_id
  )::text, 'UTF8')), 'hex');
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(_actor_id::text || _request_id::text, 0)
  );
  SELECT access.* INTO existing_access
  FROM management_private.secretary_file_access access
  WHERE access.invited_by = _actor_id AND access.invite_request_id = _request_id;
  IF FOUND THEN
    IF existing_access.invite_hash <> request_hash_value OR existing_access.matter_id <> _matter_id
      OR existing_access.secretary_id <> _secretary_id THEN
      RAISE EXCEPTION 'Invitation request id was reused with different file access.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT existing_access.id, existing_access.status, true;
    RETURN;
  END IF;

  SELECT access.* INTO existing_access
  FROM management_private.secretary_file_access access
  WHERE access.matter_id = _matter_id AND access.secretary_id = _secretary_id
  FOR UPDATE;
  IF FOUND THEN
    IF existing_access.status IN ('revoked', 'rejected', 'suspended') THEN
      RAISE EXCEPTION 'This file access requires administrator review before a new invitation.' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY SELECT existing_access.id, existing_access.status, true;
    RETURN;
  END IF;

  INSERT INTO management_private.secretary_file_access(
    matter_id, secretary_id, status, invited_by, invite_request_id, invite_hash
  ) VALUES (_matter_id, _secretary_id, 'pending', _actor_id, _request_id, request_hash_value)
  RETURNING management_private.secretary_file_access.id,
    management_private.secretary_file_access.status
  INTO existing_access.id, existing_access.status;
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'secretary_file_invited', 'matter', _matter_id);
  RETURN QUERY SELECT existing_access.id, existing_access.status, false;
END;
$function$;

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
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, CASE WHEN _approve THEN 'secretary_file_access_activated' ELSE 'secretary_file_access_rejected' END,
      'matter', existing_access.matter_id);
  RETURN QUERY SELECT existing_access.id, existing_access.status, false;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.request_secretary_access_revocation(
  _actor_id uuid, _aal text, _issued_at bigint, _access_id uuid,
  _reason text, _request_id uuid
)
RETURNS TABLE (request_id uuid, decision text, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  access_row management_private.secretary_file_access%ROWTYPE;
  request_hash_value text;
  existing_request management_private.secretary_access_requests%ROWTYPE;
  created_request uuid;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF _request_id IS NULL OR length(trim(coalesce(_reason, ''))) < 1 THEN
    RAISE EXCEPTION 'Revocation reason and request id are required.' USING ERRCODE = '22023';
  END IF;
  SELECT access.* INTO access_row FROM management_private.secretary_file_access access
  WHERE access.id = _access_id FOR UPDATE;
  IF NOT FOUND OR access_row.status <> 'active' THEN
    RAISE EXCEPTION 'Active file access is not available.' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    'admin' = ANY(actor_roles)
    OR ('advocate' = ANY(actor_roles) AND EXISTS (
      SELECT 1 FROM public.matters matter
      WHERE matter.id = access_row.matter_id AND matter.responsible_advocate = _actor_id
    ))
    OR ('secretary' = ANY(actor_roles) AND access_row.secretary_id = _actor_id)
  ) THEN RAISE EXCEPTION 'Actor cannot request changes to this file assignment.' USING ERRCODE = '42501'; END IF;

  request_hash_value := encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'access_id', _access_id, 'reason', trim(_reason)
  )::text, 'UTF8')), 'hex');
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(_actor_id::text || _request_id::text, 0));
  SELECT request_row.* INTO existing_request FROM management_private.secretary_access_requests request_row
  WHERE request_row.requested_by = _actor_id AND request_row.request_id = _request_id;
  IF FOUND THEN
    IF existing_request.request_hash <> request_hash_value OR existing_request.access_id <> _access_id THEN
      RAISE EXCEPTION 'Revocation request id was reused with different details.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT existing_request.id, existing_request.decision, true;
    RETURN;
  END IF;
  INSERT INTO management_private.secretary_access_requests(
    access_id, requested_action, reason, request_id, request_hash, requested_by
  ) VALUES (_access_id, 'revoke', trim(_reason), _request_id, request_hash_value, _actor_id)
  RETURNING management_private.secretary_access_requests.id INTO created_request;
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'secretary_access_revocation_requested', 'matter', access_row.matter_id);
  RETURN QUERY SELECT created_request, NULL::text, false;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.decide_secretary_access_revocation(
  _actor_id uuid, _aal text, _issued_at bigint, _request_row_id uuid,
  _approve boolean, _request_id uuid
)
RETURNS TABLE (access_request_id uuid, decision text, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  access_request management_private.secretary_access_requests%ROWTYPE;
  access_row management_private.secretary_file_access%ROWTYPE;
  decision_hash_value text;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) OR _request_id IS NULL THEN
    RAISE EXCEPTION 'Administrator decision and request id are required.' USING ERRCODE = '42501';
  END IF;
  decision_hash_value := encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'access_request_id', _request_row_id, 'approve', _approve
  )::text, 'UTF8')), 'hex');
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(_request_row_id::text, 0));
  SELECT request_row.* INTO access_request FROM management_private.secretary_access_requests request_row
  WHERE request_row.id = _request_row_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Revocation request is not available.' USING ERRCODE = '42501'; END IF;
  IF access_request.decision IS NOT NULL THEN
    IF access_request.decision_request_id <> _request_id OR access_request.decision_hash <> decision_hash_value THEN
      RAISE EXCEPTION 'Revocation request already received a different decision.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT access_request.id, access_request.decision, true;
    RETURN;
  END IF;
  SELECT access.* INTO access_row FROM management_private.secretary_file_access access
  WHERE access.id = access_request.access_id FOR UPDATE;
  IF NOT FOUND OR access_row.status <> 'active' THEN
    RAISE EXCEPTION 'File access is no longer active.' USING ERRCODE = '42501';
  END IF;
  UPDATE management_private.secretary_access_requests request_row
  SET decision = CASE WHEN _approve THEN 'approved' ELSE 'rejected' END,
      decided_by = _actor_id,
      decided_at = now(),
      decision_request_id = _request_id,
      decision_hash = decision_hash_value
  WHERE request_row.id = _request_row_id
  RETURNING request_row.decision INTO access_request.decision;
  IF _approve THEN
    UPDATE management_private.secretary_file_access access
    SET status = 'revoked', revoked_by = _actor_id, revoked_at = now()
    WHERE access.id = access_row.id;
  END IF;
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, CASE WHEN _approve THEN 'secretary_file_access_revoked' ELSE 'secretary_access_revocation_denied' END,
      'matter', access_row.matter_id);
  RETURN QUERY SELECT access_request.id, access_request.decision, false;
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
  INSERT INTO management_private.workspace_notifications(
    recipient_id, attendance_history_id, matter_id, notification_type
  ) VALUES (responsible_actor, history_id_value, matter_id_value, 'court_attendance_updated');
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'court_attendance_recorded', 'court_attendance', _attendance_id);
  RETURN QUERY SELECT history_id_value, follow_up_id, occurred_at_value, false;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_court_diary(
  _actor_id uuid, _aal text, _issued_at bigint, _search text DEFAULT NULL,
  _responsible_advocate uuid DEFAULT NULL
)
RETURNS TABLE (
  attendance_id uuid, matter_id uuid, matter_number text, external_case_number text,
  client_name text, matter_title text, responsible_advocate uuid, lawyer_name text,
  assigned_secretaries text, court text, venue text, purpose text, scheduled_at timestamptz,
  expected_stage text, expected_action text, outcome text, directions text,
  next_action text, next_scheduled_at timestamptz, status text
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF _responsible_advocate IS NOT NULL AND NOT ('admin' = ANY(actor_roles))
    AND _responsible_advocate <> _actor_id THEN
    RAISE EXCEPTION 'Only administrators can filter another lawyer court diary.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT attendance.id, attendance.matter_id, matter.matter_number, litigation.case_number,
      client.full_name, matter.title, matter.responsible_advocate, profile.full_name,
      sec.names, attendance.court, attendance.venue, attendance.purpose, attendance.scheduled_at,
      coalesce(details.expected_stage, stage.current_stage), details.expected_action,
      history.outcome, history.directions, history.next_action, history.next_scheduled_at,
      attendance.status
    FROM public.court_attendances attendance
    JOIN public.matters matter ON matter.id = attendance.matter_id
    JOIN public.clients client ON client.id = matter.client_id
    LEFT JOIN public.litigation_matters litigation ON litigation.matter_id = matter.id
    LEFT JOIN public.profiles profile ON profile.id = matter.responsible_advocate
    LEFT JOIN management_private.matter_stage_state stage ON stage.matter_id = matter.id
    LEFT JOIN management_private.court_diary_event_details details ON details.attendance_id = attendance.id
    LEFT JOIN LATERAL (
      SELECT string_agg(sp.full_name, ', ' ORDER BY sp.full_name) AS names
      FROM management_private.secretary_file_access sfa
      JOIN public.profiles sp ON sp.id = sfa.secretary_id
      WHERE sfa.matter_id = matter.id AND sfa.status = 'active'
    ) sec ON true
    LEFT JOIN LATERAL (
      SELECT latest.outcome, latest.directions, latest.next_action, latest.next_scheduled_at
      FROM management_private.court_attendance_history latest
      WHERE latest.attendance_id = attendance.id
      ORDER BY latest.occurred_at DESC, latest.id DESC LIMIT 1
    ) history ON true
    WHERE (_responsible_advocate IS NULL OR matter.responsible_advocate = _responsible_advocate)
      AND (
        nullif(trim(coalesce(_search, '')), '') IS NULL
        OR matter.matter_number ILIKE '%' || trim(_search) || '%'
        OR coalesce(litigation.case_number, '') ILIKE '%' || trim(_search) || '%'
        OR client.full_name ILIKE '%' || trim(_search) || '%'
        OR matter.title ILIKE '%' || trim(_search) || '%'
        OR coalesce(attendance.court, '') ILIKE '%' || trim(_search) || '%'
      )
    ORDER BY attendance.scheduled_at DESC
    LIMIT 500;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_court_attendance_history(
  _actor_id uuid, _aal text, _issued_at bigint, _attendance_id uuid
)
RETURNS TABLE (
  id uuid, attendance_id uuid, outcome text, directions text, next_action text,
  next_scheduled_at timestamptz, note text, follow_up_attendance_id uuid,
  actor_id uuid, actor_name text, occurred_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT EXISTS (
    SELECT 1 FROM public.court_attendances attendance
    WHERE attendance.id = _attendance_id
  ) THEN
    RAISE EXCEPTION 'Court event is not available.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT history.id, history.attendance_id, history.outcome, history.directions,
      history.next_action, history.next_scheduled_at, history.note,
      history.follow_up_attendance_id, history.actor_id, actor.full_name, history.occurred_at
    FROM management_private.court_attendance_history history
    LEFT JOIN public.profiles actor ON actor.id = history.actor_id
    WHERE history.attendance_id = _attendance_id
    ORDER BY history.occurred_at DESC, history.id DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_active_secretaries(
  _actor_id uuid, _aal text, _issued_at bigint
)
RETURNS TABLE (user_id uuid, full_name text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only lawyers and administrators can list active secretaries.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT profile.id, profile.full_name
    FROM public.profiles profile
    JOIN public.user_roles role ON role.user_id = profile.id
    WHERE profile.is_active AND profile.account_status = 'active'
      AND role.role::text = 'secretary'
    ORDER BY profile.full_name;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_file_secretary_access(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid
)
RETURNS TABLE (
  access_id uuid, matter_id uuid, secretary_id uuid, secretary_name text,
  status text, invited_by uuid, invited_at timestamptz, activated_at timestamptz,
  revoked_at timestamptz, pending_revocation_request_id uuid, pending_revocation_reason text
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  responsible_actor uuid;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  SELECT matter.responsible_advocate INTO responsible_actor
  FROM public.matters matter WHERE matter.id = _matter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'File is not available to this actor.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT access.id, access.matter_id, access.secretary_id, sec.full_name,
      access.status, access.invited_by, access.invited_at, access.activated_at,
      access.revoked_at, req.id, req.reason
    FROM management_private.secretary_file_access access
    LEFT JOIN public.profiles sec ON sec.id = access.secretary_id
    LEFT JOIN LATERAL (
      SELECT r.id, r.reason
      FROM management_private.secretary_access_requests r
      WHERE r.access_id = access.id AND r.decision IS NULL
      ORDER BY r.requested_at DESC LIMIT 1
    ) req ON true
    WHERE access.matter_id = _matter_id
      AND (
        'admin' = ANY(actor_roles)
        OR ('advocate' = ANY(actor_roles) AND responsible_actor = _actor_id)
        OR access.secretary_id = _actor_id
      )
    ORDER BY access.invited_at DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_workspace_notifications(
  _actor_id uuid, _aal text, _issued_at bigint
)
RETURNS TABLE (
  id uuid, matter_id uuid, matter_number text, matter_title text,
  attendance_history_id uuid, outcome text, note text,
  next_scheduled_at timestamptz, notification_type text,
  created_at timestamptz, read_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  RETURN QUERY
    SELECT notification.id, notification.matter_id, matter.matter_number, matter.title,
      notification.attendance_history_id, history.outcome, history.note,
      history.next_scheduled_at, notification.notification_type,
      notification.created_at, notification.read_at
    FROM management_private.workspace_notifications notification
    JOIN public.matters matter ON matter.id = notification.matter_id
    JOIN management_private.court_attendance_history history
      ON history.id = notification.attendance_history_id
    WHERE notification.recipient_id = _actor_id
    ORDER BY notification.created_at DESC
    LIMIT 100;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.mark_workspace_notification_read(
  _actor_id uuid, _aal text, _issued_at bigint, _notification_id uuid
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  UPDATE management_private.workspace_notifications notification
  SET read_at = coalesce(notification.read_at, now())
  WHERE notification.id = _notification_id AND notification.recipient_id = _actor_id;
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_attendance_fee_tasks(
  _actor_id uuid, _aal text, _issued_at bigint
)
RETURNS TABLE (
  attendance_id uuid, matter_id uuid, matter_number text, matter_title text,
  matter_type text, scheduled_at timestamptz, court text, purpose text, created_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot access attendance fee tasks.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT task.attendance_id, task.matter_id, matter.matter_number, matter.title,
      matter.matter_type::text, attendance.scheduled_at, attendance.court,
      attendance.purpose, task.created_at
    FROM management_private.attendance_fee_tasks task
    JOIN public.matters matter ON matter.id = task.matter_id
    JOIN public.court_attendances attendance ON attendance.id = task.attendance_id
    WHERE 'admin' = ANY(actor_roles) OR task.responsible_advocate = _actor_id
    ORDER BY task.created_at DESC LIMIT 100;
END;
$function$;

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

ALTER FUNCTION management_private.create_court_diary_event(uuid, text, bigint, uuid, timestamptz, text, text, text, text, text, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.invite_secretary_to_file(uuid, text, bigint, uuid, uuid, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.decide_secretary_file_invite(uuid, text, bigint, uuid, boolean, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.request_secretary_access_revocation(uuid, text, bigint, uuid, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.decide_secretary_access_revocation(uuid, text, bigint, uuid, boolean, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.record_court_attendance(uuid, text, bigint, uuid, text, text, text, timestamptz, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_court_diary(uuid, text, bigint, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_court_attendance_history(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_active_secretaries(uuid, text, bigint) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_file_secretary_access(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_workspace_notifications(uuid, text, bigint) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.mark_workspace_notification_read(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_attendance_fee_tasks(uuid, text, bigint) OWNER TO management_identity_owner;

REVOKE ALL ON FUNCTION management_private.create_court_diary_event(uuid, text, bigint, uuid, timestamptz, text, text, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.invite_secretary_to_file(uuid, text, bigint, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.decide_secretary_file_invite(uuid, text, bigint, uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.request_secretary_access_revocation(uuid, text, bigint, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.decide_secretary_access_revocation(uuid, text, bigint, uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.record_court_attendance(uuid, text, bigint, uuid, text, text, text, timestamptz, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_court_diary(uuid, text, bigint, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_court_attendance_history(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_active_secretaries(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_file_secretary_access(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_workspace_notifications(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.mark_workspace_notification_read(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_attendance_fee_tasks(uuid, text, bigint) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION management_private.create_court_diary_event(uuid, text, bigint, uuid, timestamptz, text, text, text, text, text, text, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.invite_secretary_to_file(uuid, text, bigint, uuid, uuid, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.decide_secretary_file_invite(uuid, text, bigint, uuid, boolean, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.request_secretary_access_revocation(uuid, text, bigint, uuid, text, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.decide_secretary_access_revocation(uuid, text, bigint, uuid, boolean, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.record_court_attendance(uuid, text, bigint, uuid, text, text, text, timestamptz, text, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_court_diary(uuid, text, bigint, text, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_court_attendance_history(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_active_secretaries(uuid, text, bigint) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_file_secretary_access(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_workspace_notifications(uuid, text, bigint) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.mark_workspace_notification_read(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_attendance_fee_tasks(uuid, text, bigint) TO management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;
