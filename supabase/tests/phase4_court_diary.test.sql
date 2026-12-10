CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(22);

INSERT INTO auth.users (
  id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
  ('44444444-4444-4444-8444-444444444401', 'authenticated', 'authenticated', 'p4-admin@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase4 Admin"}', now(), now()),
  ('44444444-4444-4444-8444-444444444402', 'authenticated', 'authenticated', 'p4-lawyer1@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase4 Lawyer 1"}', now(), now()),
  ('44444444-4444-4444-8444-444444444403', 'authenticated', 'authenticated', 'p4-lawyer2@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase4 Lawyer 2"}', now(), now()),
  ('44444444-4444-4444-8444-444444444404', 'authenticated', 'authenticated', 'p4-secretary@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase4 Secretary"}', now(), now());

UPDATE public.profiles
SET account_status = 'active', is_active = true
WHERE id IN (
  '44444444-4444-4444-8444-444444444401',
  '44444444-4444-4444-8444-444444444402',
  '44444444-4444-4444-8444-444444444403',
  '44444444-4444-4444-8444-444444444404'
);

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('44444444-4444-4444-8444-444444444401', 'admin'),
  ('44444444-4444-4444-8444-444444444402', 'advocate'),
  ('44444444-4444-4444-8444-444444444403', 'advocate'),
  ('44444444-4444-4444-8444-444444444404', 'secretary');

DO $$
BEGIN
  EXECUTE format('GRANT management_staging_login TO %I', current_user);
END $$;
GRANT USAGE ON SCHEMA extensions TO management_staging_login;
ALTER ROLE management_staging_login LOGIN;
SET LOCAL ROLE management_staging_login;

DO $$
BEGIN
  PERFORM * FROM management_private.register_client(
    '44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000,
    'Diary Client', 'individual', NULL, NULL, NULL, NULL, NULL, NULL, NULL
  );

  PERFORM * FROM management_private.open_matter_file(
    '44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_workspace_clients('44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000, 'Diary Client') LIMIT 1),
    'litigation'::public.matter_type,
    'Diary Matter A',
    '44444444-4444-4444-8444-444444444402'::uuid,
    NULL,
    NULL
  );

  PERFORM * FROM management_private.open_matter_file(
    '44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_workspace_clients('44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000, 'Diary Client') LIMIT 1),
    'litigation'::public.matter_type,
    'Diary Matter B',
    '44444444-4444-4444-8444-444444444402'::uuid,
    NULL,
    'CIV/999/2026'
  );
END $$;

SELECT is(
  (SELECT status FROM management_private.invite_secretary_to_file(
    '44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000, 'Diary Matter A', NULL) LIMIT 1),
    '44444444-4444-4444-8444-444444444404'::uuid,
    'aaaa4444-4444-4444-8444-444444444401'::uuid
  )),
  'pending',
  'lawyer 1 invites secretary to Matter A in pending state'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_matter_register(
    '44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000, NULL, NULL
  )),
  0,
  'pending invitation does not grant secretary access'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_pending_secretary_access(
    '44444444-4444-4444-8444-444444444401'::uuid, 'aal1', 2000
  )),
  1,
  'admin sees pending secretary invitation in queue'
);

SELECT is(
  (SELECT matter_title FROM management_private.list_pending_secretary_access(
    '44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000
  ) LIMIT 1),
  'Pending administrator approval',
  'secretary sees pending invite notice with masked pre-approval matter details'
);

SELECT is(
  (SELECT status FROM management_private.decide_secretary_file_invite(
    '44444444-4444-4444-8444-444444444401'::uuid, 'aal2', 2000,
    (SELECT access_id FROM management_private.list_file_secretary_access(
      '44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000,
      (SELECT id FROM management_private.list_matter_register('44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000, 'Diary Matter A', NULL) LIMIT 1)
    ) LIMIT 1),
    true,
    'bbbb4444-4444-4444-8444-444444444401'::uuid
  )),
  'active',
  'admin at AAL2 activates secretary file assignment'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_pending_secretary_access(
    '44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000
  )),
  0,
  'approved invitation clears secretary pending queue'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_matter_register(
    '44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000, NULL, NULL
  )),
  1,
  'secretary sees only Matter A and not Matter B'
);

SELECT is(
  (SELECT title FROM management_private.list_matter_register(
    '44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000, NULL, NULL
  ) LIMIT 1),
  'Diary Matter A',
  'secretary authorized file is strictly Matter A'
);

SELECT is(
  (SELECT replayed FROM management_private.create_court_diary_event(
    '44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    '2026-12-20T06:00:00Z'::timestamptz,
    'Mombasa High Court',
    'Court 2',
    'Mention',
    NULL,
    'Confirm service',
    'CIV/001/2026',
    'cccc4444-4444-4444-8444-444444444401'::uuid
  )),
  false,
  'assigned secretary schedules court date and sets initial external case number while blank'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.create_court_diary_event(
    '44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    '2026-12-21T06:00:00Z'::timestamptz,
    'Mombasa High Court',
    'Court 2',
    'Hearing',
    NULL,
    'Proceed',
    'CIV/OVERWRITE/2026',
    'cccc4444-4444-4444-8444-444444444402'::uuid
  )$$,
  '42501',
  'The external court number is already set and cannot be overwritten.',
  'secretary cannot overwrite an already-set external case number'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.create_court_diary_event(
    '44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000, 'Diary Matter B', NULL) LIMIT 1),
    '2026-12-22T06:00:00Z'::timestamptz,
    'Mombasa High Court',
    'Court 2',
    'Mention',
    NULL,
    'Mention',
    NULL,
    'cccc4444-4444-4444-8444-444444444403'::uuid
  )$$,
  '42501',
  'File is not available to this actor.',
  'secretary cannot schedule on unassigned Matter B'
);

SELECT is(
  (SELECT replayed FROM management_private.record_court_attendance(
    '44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000,
    (SELECT attendance_id FROM management_private.list_court_diary('44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'adjourned',
    'Parties to file submissions',
    'Submissions mention',
    '2027-01-15T06:00:00Z'::timestamptz,
    'Matter adjourned for submissions',
    'dddd4444-4444-4444-8444-444444444401'::uuid
  )),
  false,
  'secretary records court attendance outcome and spawns follow-up court event'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_court_diary(
    '44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000, NULL, NULL
  )),
  2,
  'court diary preserves original attendance and adds follow-up event'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_court_diary(
    '44444444-4444-4444-8444-444444444403'::uuid, 'aal1', 2000, NULL, NULL
  )),
  0,
  'lawyer 2 cannot see lawyer 1 court diary'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_workspace_notifications(
    '44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000
  )),
  1,
  'responsible lawyer receives notification when secretary records court attendance'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_attendance_fee_tasks(
    '44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000
  )),
  2,
  'responsible lawyer sees attendance fee tasks'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.list_attendance_fee_tasks(
    '44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000
  )$$,
  '42501',
  'Secretaries cannot access attendance fee tasks.',
  'secretary cannot access attendance fee tasks'
);

SELECT is(
  (SELECT decision FROM management_private.decide_secretary_access_revocation(
    '44444444-4444-4444-8444-444444444401'::uuid, 'aal2', 2000,
    (SELECT request_id FROM management_private.request_secretary_access_revocation(
      '44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000,
      (SELECT access_id FROM management_private.list_file_secretary_access(
        '44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000,
        (SELECT id FROM management_private.list_matter_register('44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000, 'Diary Matter A', NULL) LIMIT 1)
      ) LIMIT 1),
      'Matter reassigned',
      'eeee4444-4444-4444-8444-444444444401'::uuid
    ) LIMIT 1),
    true,
    'ffff4444-4444-4444-8444-444444444401'::uuid
  )),
  'approved',
  'admin approves lawyer revocation request'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_matter_register(
    '44444444-4444-4444-8444-444444444404'::uuid, 'aal1', 2000, NULL, NULL
  )),
  0,
  'revoked secretary immediately loses file access'
);

SELECT throws_ok(
  $$SELECT management_private.set_firm_mfa_required('44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000, true)$$,
  '42501',
  'Only administrators can update firm-wide MFA policy.',
  'non-admin cannot update firm-wide MFA policy'
);

SELECT is(
  (SELECT management_private.set_firm_mfa_required('44444444-4444-4444-8444-444444444401'::uuid, 'aal1', 2000, true)),
  true,
  'admin can enable firm-wide MFA policy'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.list_matter_register('44444444-4444-4444-8444-444444444402'::uuid, 'aal1', 2000, NULL, NULL)$$,
  '42501',
  'Fresh MFA verification is required.',
  'firm-wide MFA blocks lawyer at AAL1 when turned on'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
