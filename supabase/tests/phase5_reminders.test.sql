CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(12);

INSERT INTO auth.users (
  id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
  ('77777777-7777-4777-8777-777777777701', 'authenticated', 'authenticated', 'p5-admin@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase5 Admin"}', now(), now()),
  ('77777777-7777-4777-8777-777777777702', 'authenticated', 'authenticated', 'p5-lawyer1@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase5 Lawyer 1"}', now(), now()),
  ('77777777-7777-4777-8777-777777777703', 'authenticated', 'authenticated', 'p5-lawyer2@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase5 Lawyer 2"}', now(), now()),
  ('77777777-7777-4777-8777-777777777704', 'authenticated', 'authenticated', 'p5-secretary@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase5 Secretary"}', now(), now());

UPDATE public.profiles
SET account_status = 'active', is_active = true
WHERE id IN (
  '77777777-7777-4777-8777-777777777701',
  '77777777-7777-4777-8777-777777777702',
  '77777777-7777-4777-8777-777777777703',
  '77777777-7777-4777-8777-777777777704'
);

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('77777777-7777-4777-8777-777777777701', 'admin'),
  ('77777777-7777-4777-8777-777777777702', 'advocate'),
  ('77777777-7777-4777-8777-777777777703', 'advocate'),
  ('77777777-7777-4777-8777-777777777704', 'secretary');

DO $$
BEGIN
  EXECUTE format('GRANT management_staging_login TO %I', current_user);
END $$;
GRANT USAGE ON SCHEMA extensions TO management_staging_login;
ALTER ROLE management_staging_login LOGIN;
SET LOCAL ROLE management_staging_login;

DO $$
DECLARE
  v_client uuid;
  v_matter uuid;
  v_access uuid;
  v_att uuid;
BEGIN
  SELECT id INTO v_client
  FROM management_private.register_client(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000,
    'Reminder Client', 'individual', NULL, NULL, NULL, NULL, NULL, NULL, NULL
  );

  SELECT id INTO v_matter
  FROM management_private.open_workspace_matter_v2(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000,
    v_client, 'civil_litigation', 'Reminder Civil Suit',
    '77777777-7777-4777-8777-777777777702'::uuid,
    'Opponent', 'Milimani Law Courts', 'Civil claim', 'HCCC 77/2026'
  );

  SELECT access_id INTO v_access
  FROM management_private.invite_secretary_to_file(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000,
    v_matter, '77777777-7777-4777-8777-777777777704'::uuid,
    'aaaa7777-0000-4000-8000-000000000001'::uuid
  );

  PERFORM * FROM management_private.decide_secretary_file_invite(
    '77777777-7777-4777-8777-777777777701'::uuid, 'aal1', 2000,
    v_access, true, 'bbbb7777-0000-4000-8000-000000000001'::uuid
  );

  SELECT attendance_id INTO v_att
  FROM management_private.create_court_diary_event(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000,
    v_matter, now() + interval '30 days', 'Milimani Law Courts', 'Court 1',
    'Hearing', 'hearing', 'Witness examination', NULL,
    'cccc7777-0000-4000-8000-000000000001'::uuid
  );
END $$;

-- 1. 15d, 7d, 3d reminders generated for responsible lawyer
SELECT is(
  (SELECT count(*)::integer FROM management_private.list_email_reminders(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000, NULL, 'pending', NULL, 100
  ) WHERE reminder_kind IN ('court_15d', 'court_7d', 'court_3d')),
  3,
  'creating court event 30 days ahead schedules 15-day, 7-day, and 3-day lawyer reminders'
);

-- 2. Secretary receives operational email notice for scheduled court date
SELECT ok(
  EXISTS (
    SELECT 1 FROM management_private.list_email_reminders(
      '77777777-7777-4777-8777-777777777704'::uuid, 'aal1', 2000, NULL, NULL, NULL, 100
    ) WHERE reminder_kind = 'secretary_court_scheduled'
  ),
  'assigned secretary receives operational notice for newly scheduled court date'
);

-- 3. Lawyer 2 cannot see Lawyer 1 reminders
SELECT is(
  (SELECT count(*)::integer FROM management_private.list_email_reminders(
    '77777777-7777-4777-8777-777777777703'::uuid, 'aal1', 2000, NULL, NULL, NULL, 100
  )),
  0,
  'lawyer 2 sees zero reminders belonging to lawyer 1'
);

-- 4. Payload snapshot includes PDF Section 8 fields
SELECT ok(
  (
    SELECT (
      payload_snapshot ? 'lawyer_name'
      AND payload_snapshot ? 'client_name'
      AND payload_snapshot ? 'internal_file_number'
      AND payload_snapshot ? 'court_case_number'
      AND payload_snapshot ? 'court_station'
      AND payload_snapshot ? 'court_date'
      AND payload_snapshot ? 'court_time'
      AND payload_snapshot ? 'current_matter_stage'
      AND payload_snapshot ? 'purpose_of_appearance'
      AND payload_snapshot ? 'required_action'
    )
    FROM management_private.list_email_reminders(
      '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000, NULL, NULL, NULL, 100
    ) WHERE reminder_kind = 'court_15d' LIMIT 1
  ),
  'court reminder snapshot contains all 10 PDF section 8 fields'
);

-- 5. Rescheduling cancels old 15d/7d/3d milestones and generates 3 new pending milestones
SELECT is(
  (SELECT version FROM management_private.reschedule_court_diary_event(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000,
    (SELECT attendance_id FROM management_private.list_court_diary('77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    now() + interval '40 days', 'Milimani Law Courts', 'Court 5',
    'Hearing', 'hearing', 'Rescheduled witness examination', 'Judge unavailable',
    'cccc7777-0000-4000-8000-000000000002'::uuid
  )),
  2,
  'court event rescheduled to 40 days out'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_email_reminders(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000, NULL, 'cancelled', NULL, 100
  ) WHERE reminder_kind IN ('court_15d', 'court_7d', 'court_3d')),
  3,
  'rescheduling cancels all 3 prior pending milestones'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_email_reminders(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000, NULL, 'pending', NULL, 100
  ) WHERE reminder_kind IN ('court_15d', 'court_7d', 'court_3d')),
  3,
  'rescheduling generates 3 fresh milestones for new court date'
);

-- 6. Restricted login role cannot invoke service_role worker RPCs
SELECT throws_ok(
  $$SELECT * FROM public.claim_due_email_reminders(10)$$,
  '42501',
  NULL,
  'restricted login role cannot call worker claim_due_email_reminders'
);

-- 7. Service role claims due reminder (secretary notice scheduled at now()) and records failure -> retrying -> admin manual retry
RESET ROLE;
UPDATE management_private.email_reminders
SET scheduled_send_at = now() - interval '1 minute'
WHERE recipient_user_id = '77777777-7777-4777-8777-777777777702'::uuid
  AND status = 'pending'
  AND reminder_kind = 'court_15d';

SET LOCAL ROLE service_role;
SELECT ok(
  EXISTS (SELECT 1 FROM public.claim_due_email_reminders(50) WHERE reminder_kind = 'court_15d'),
  'service_role can claim due court_15d reminder'
);

SELECT is(
  (SELECT public.record_email_reminder_result(
    (SELECT id FROM management_private.email_reminders WHERE reminder_kind = 'court_15d' AND status = 'processing' LIMIT 1),
    false, NULL, 'SMTP temporary 421'
  )),
  'retrying',
  'first delivery failure transitions reminder to retrying with backoff'
);

RESET ROLE;
SET LOCAL ROLE management_staging_login;

SELECT throws_ok(
  $$SELECT management_private.retry_email_reminder(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_email_reminders('77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000, NULL, 'retrying', NULL, 10) LIMIT 1)
  )$$,
  '42501',
  'Only administrators can manually retry reminders.',
  'non-admin cannot manually retry reminders'
);

SELECT is(
  management_private.retry_email_reminder(
    '77777777-7777-4777-8777-777777777701'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_email_reminders('77777777-7777-4777-8777-777777777701'::uuid, 'aal1', 2000, NULL, 'retrying', NULL, 10) LIMIT 1)
  ),
  true,
  'admin can manually retry a failed/retrying reminder'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
