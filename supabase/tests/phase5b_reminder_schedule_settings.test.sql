CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(8);

INSERT INTO auth.users (
  id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
  ('77777777-7777-4777-8777-777777777701', 'authenticated', 'authenticated', 'p5b-admin@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase5B Admin"}', now(), now()),
  ('77777777-7777-4777-8777-777777777702', 'authenticated', 'authenticated', 'p5b-lawyer@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase5B Lawyer"}', now(), now()),
  ('77777777-7777-4777-8777-777777777703', 'authenticated', 'authenticated', 'p5b-secretary@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase5B Secretary"}', now(), now());

UPDATE public.profiles
SET account_status = 'active', is_active = true
WHERE id IN (
  '77777777-7777-4777-8777-777777777701',
  '77777777-7777-4777-8777-777777777702',
  '77777777-7777-4777-8777-777777777703'
);

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('77777777-7777-4777-8777-777777777701', 'admin'),
  ('77777777-7777-4777-8777-777777777702', 'advocate'),
  ('77777777-7777-4777-8777-777777777703', 'secretary');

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
BEGIN
  SELECT id INTO v_client
  FROM management_private.register_client(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000,
    'Custom Cadence Client', 'individual', NULL, NULL, NULL, NULL, NULL, NULL, NULL
  );

  SELECT id INTO v_matter
  FROM management_private.open_workspace_matter_v2(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000,
    v_client, 'civil_litigation', 'Custom Cadence Matter',
    '77777777-7777-4777-8777-777777777702'::uuid,
    NULL, 'Milimani', NULL, NULL
  );

  PERFORM * FROM management_private.create_court_diary_event(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000,
    v_matter, now() + interval '40 days', 'Milimani Law Courts', 'Court 4',
    'Main Hearing', 'hearing', 'Witness testimony', NULL,
    '77770000-0000-4000-8000-000000000001'::uuid
  );
END $$;

-- 1. Default schedule is [15, 7, 3] @ 08:00 EAT
SELECT ok(
  (
    SELECT
      (cfg->>'send_time_eat') = '08:00'
      AND (cfg->'lead_days') = '[15, 7, 3]'::jsonb
      AND (cfg->>'fallback_urgent_enabled')::boolean = true
    FROM management_private.read_reminder_schedule_settings(
      '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000
    ) AS cfg
  ),
  '1. default reminder schedule is [15, 7, 3] at 08:00 EAT'
);

-- 2. Lawyer and Secretary are denied from updating firm reminder schedule
SELECT throws_ok(
  $$SELECT management_private.update_reminder_schedule_settings(
    '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000,
    ARRAY[10, 5, 1], '07:30', true, true
  )$$,
  '42501',
  NULL,
  '2. lawyer blocked from updating firm reminder schedule'
);

SELECT throws_ok(
  $$SELECT management_private.update_reminder_schedule_settings(
    '77777777-7777-4777-8777-777777777703'::uuid, 'aal1', 2000,
    ARRAY[10, 5, 1], '07:30', true, true
  )$$,
  '42501',
  NULL,
  '3. secretary blocked from updating firm reminder schedule'
);

-- 4. Invalid lead days / invalid time rejected with 22023
SELECT throws_ok(
  $$SELECT management_private.update_reminder_schedule_settings(
    '77777777-7777-4777-8777-777777777701'::uuid, 'aal1', 2000,
    ARRAY[0, 300], '25:99', true, true
  )$$,
  '22023',
  NULL,
  '4. invalid lead_days or send_time_eat rejected'
);

-- 5. Admin updates schedule to [21, 10, 2, 1] @ 07:30 EAT with live resync
SELECT ok(
  (
    SELECT
      (res->'lead_days') = '[21, 10, 2, 1]'::jsonb
      AND (res->>'send_time_eat') = '07:30'
      AND (res->>'resynced_events_count')::integer >= 1
    FROM management_private.update_reminder_schedule_settings(
      '77777777-7777-4777-8777-777777777701'::uuid, 'aal1', 2000,
      ARRAY[1, 10, 21, 2], '07:30', true, true
    ) AS res
  ),
  '5. admin updates lead days & send time and resyncs upcoming appearances'
);

-- 6. Previous pending [15d, 7d, 3d] cancelled and new [21d, 10d, 2d, 1d] scheduled at 07:30 EAT
SELECT ok(
  (
    SELECT
      (SELECT count(*)::integer FROM management_private.list_email_reminders(
        '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000, NULL, 'cancelled', NULL, 100
      ) WHERE reminder_kind IN ('court_15d', 'court_7d', 'court_3d')) = 3
      AND (SELECT count(*)::integer FROM management_private.list_email_reminders(
        '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000, NULL, 'pending', NULL, 100
      ) WHERE reminder_kind IN ('court_21d', 'court_10d', 'court_2d', 'court_1d')
          AND to_char(scheduled_send_at AT TIME ZONE 'Africa/Nairobi', 'HH24:MI') = '07:30') = 4
  ),
  '6. old milestones cancelled and custom milestones scheduled at 07:30 EAT'
);

-- 7. Delivery tracking & notification work on custom milestone court_10d
SELECT is(
  management_private.record_email_reminder_result(
    (SELECT id FROM management_private.list_email_reminders(
      '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000, NULL, 'pending', NULL, 100
    ) WHERE reminder_kind = 'court_10d' LIMIT 1),
    true,
    'resend_msg_custom_10d',
    NULL
  ),
  'sent',
  '7. record_email_reminder_result sends custom court_10d reminder cleanly'
);

-- 8. Custom notification type court_reminder_10d and audit event logged
SELECT ok(
  EXISTS (
    SELECT 1 FROM management_private.list_workspace_notifications(
      '77777777-7777-4777-8777-777777777702'::uuid, 'aal1', 2000, 20
    ) WHERE notification_type = 'court_reminder_10d'
  )
  AND (
    (management_private.list_workspace_audit_events_v2(
      '77777777-7777-4777-8777-777777777701'::uuid, 'aal1', 2000,
      'workspace', 'reminder_schedule_updated', NULL, NULL, NULL, NULL, 20, 0
    )->>'total')::integer >= 1
  ),
  '8. custom notification court_reminder_10d and audit event reminder_schedule_updated recorded'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
