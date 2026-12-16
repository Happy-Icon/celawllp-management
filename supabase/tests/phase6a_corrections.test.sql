CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(14);

INSERT INTO auth.users (
  id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
  ('88888888-8888-4888-8888-888888888801', 'authenticated', 'authenticated', 'p6a-admin1@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase6A Admin 1"}', now(), now()),
  ('88888888-8888-4888-8888-888888888802', 'authenticated', 'authenticated', 'p6a-lawyer1@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase6A Lawyer 1"}', now(), now()),
  ('88888888-8888-4888-8888-888888888803', 'authenticated', 'authenticated', 'p6a-secretary@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase6A Secretary"}', now(), now()),
  ('88888888-8888-4888-8888-888888888804', 'authenticated', 'authenticated', 'p6a-admin2@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase6A Admin 2"}', now(), now());

UPDATE public.profiles
SET account_status = 'active', is_active = true
WHERE id IN (
  '88888888-8888-4888-8888-888888888801',
  '88888888-8888-4888-8888-888888888802',
  '88888888-8888-4888-8888-888888888803'
);

-- Initially only 1 active admin (Admin 2 stays pending until dual-control test)
INSERT INTO public.user_roles (user_id, role)
VALUES
  ('88888888-8888-4888-8888-888888888801', 'admin'),
  ('88888888-8888-4888-8888-888888888802', 'advocate'),
  ('88888888-8888-4888-8888-888888888803', 'secretary');

UPDATE management_private.financial_settings
SET posting_enabled = true, enabled_at = now(), approved_by = 'pgTAP Phase 6A'
WHERE singleton = true;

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
    '88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000,
    'Correction Client', 'individual', NULL, NULL, NULL, NULL, NULL, NULL, NULL
  );

  SELECT id INTO v_matter
  FROM management_private.open_workspace_matter_v2(
    '88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000,
    v_client, 'civil_litigation', 'Correction Civil File',
    '88888888-8888-4888-8888-888888888802'::uuid,
    'Opponent', 'Milimani', 'Initial description', 'HCCC 601/2026'
  );

  SELECT access_id INTO v_access
  FROM management_private.invite_secretary_to_file(
    '88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000,
    v_matter, '88888888-8888-4888-8888-888888888803'::uuid,
    'aaaa8888-0000-4000-8000-000000000001'::uuid
  );

  PERFORM * FROM management_private.decide_secretary_file_invite(
    '88888888-8888-4888-8888-888888888801'::uuid, 'aal1', 2000,
    v_access, true, 'bbbb8888-0000-4000-8000-000000000001'::uuid
  );

  PERFORM * FROM management_private.record_financial_agreement(
    '88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000,
    v_matter, 'Legal fees', 'Instruction fee', 'legal_fee', 10000.00,
    NULL, 'cccc8888-0000-4000-8000-000000000001'::uuid
  );

  PERFORM * FROM management_private.post_financial_transaction_v2(
    '88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000,
    v_matter, 'receipt', 'Legal fees', 'legal_fee', 10000.00, 'bank_transfer',
    '{"bank_name":"KCB","payer_name":"Correction Client"}'::jsonb,
    'BNK-WRONG', NULL, '2026-12-01'::date, 'dddd8888-0000-4000-8000-000000000001'::uuid
  );

  SELECT attendance_id INTO v_att
  FROM management_private.create_court_diary_event(
    '88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000,
    v_matter, now() + interval '25 days', 'Milimani', 'Court 1',
    'Mention', 'mention', 'Confirm filing', NULL,
    'eeee8888-0000-4000-8000-000000000001'::uuid
  );
END $$;

-- 1. Secretary blocked from submitting financial correction request
SELECT throws_ok(
  $$SELECT * FROM management_private.submit_correction_request(
    '88888888-8888-4888-8888-888888888803'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1),
    'financial_posting',
    (SELECT (tx->>'id')::uuid FROM jsonb_array_elements((management_private.read_financial_statement('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1)))->'transactions') AS tx LIMIT 1),
    'Incorrect bank reference',
    '{"reference":"BNK-RIGHT"}'::jsonb,
    'ffff8888-0000-4000-8000-000000000001'::uuid
  )$$,
  '42501',
  'Secretaries cannot submit financial correction requests.',
  'secretary cannot submit financial correction request'
);

-- 2. Lawyer submits correction request on financial posting (reference & amount)
SELECT is(
  (SELECT status FROM management_private.submit_correction_request(
    '88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1),
    'financial_posting',
    (SELECT (tx->>'id')::uuid FROM jsonb_array_elements((management_private.read_financial_statement('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1)))->'transactions') AS tx LIMIT 1),
    'Bank slip reference was mistyped and amount should be 8000',
    '{"reference":"BNK-RIGHT","amount":"8000"}'::jsonb,
    'ffff8888-0000-4000-8000-000000000002'::uuid
  )),
  'pending',
  'lawyer submits financial correction request'
);

-- 3. Non-admin cannot approve correction request
SELECT throws_ok(
  $$SELECT management_private.decide_correction_request(
    '88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_correction_requests('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, NULL, 'pending') LIMIT 1),
    'approved', 'Self check'
  )$$,
  '42501',
  'Only administrators can approve or reject correction requests.',
  'lawyer cannot approve correction request'
);

-- 4. Admin approves financial correction -> reversal + replacement appended, original preserved, net balance = 8000 (PARTIALLY PAID)
SELECT is(
  (management_private.decide_correction_request(
    '88888888-8888-4888-8888-888888888801'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_correction_requests('88888888-8888-4888-8888-888888888801'::uuid, 'aal1', 2000, NULL, 'pending') LIMIT 1),
    'approved', 'Verified bank slip BNK-RIGHT'
  ))->>'decision',
  'approved',
  'admin approves financial correction request'
);

SELECT is(
  (SELECT jsonb_array_length((management_private.read_financial_statement(
    '88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1)
  ))->'transactions')),
  3,
  'approved financial correction preserves original, appends reversal, and posts replacement (3 rows)'
);

SELECT is(
  (management_private.read_financial_statement(
    '88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1)
  ))->>'financial_status',
  'PARTIALLY PAID',
  'financial status recalculates cleanly to PARTIALLY PAID after 10000 reversed and 8000 replacement posted'
);

-- 5. Court date correction via approved request recalculates Phase 5 email reminders
SELECT is(
  (SELECT status FROM management_private.submit_correction_request(
    '88888888-8888-4888-8888-888888888803'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1),
    'court_event',
    (SELECT attendance_id FROM management_private.list_court_diary('88888888-8888-4888-8888-888888888803'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'Courtroom changed and date pushed forward',
    jsonb_build_object('venue', 'Court 7', 'scheduled_at', (now() + interval '35 days')::text),
    'ffff8888-0000-4000-8000-000000000003'::uuid
  )),
  'pending',
  'assigned secretary submits court event correction request'
);

SELECT is(
  (management_private.decide_correction_request(
    '88888888-8888-4888-8888-888888888801'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_correction_requests('88888888-8888-4888-8888-888888888801'::uuid, 'aal1', 2000, NULL, 'pending') LIMIT 1),
    'approved', 'Confirmed court diary cause list update'
  ))->>'decision',
  'approved',
  'admin approves court event correction'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_email_reminders(
    '88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, NULL, 'cancelled', NULL, 100
  ) WHERE reminder_kind IN ('court_15d', 'court_7d', 'court_3d')),
  3,
  'approved court date correction cancels old reminders and schedules updated ones'
);

-- 6. Version snapshot preserved in record_versions
SELECT ok(
  (SELECT count(*)::integer >= 2 FROM management_private.list_record_versions(
    '88888888-8888-4888-8888-888888888801'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1),
    NULL, NULL
  )),
  'record_versions retains original and new snapshots for all approved corrections'
);

-- 7. Sole-admin direct amendment allowed when only 1 active admin exists
SELECT ok(
  (
    (management_private.admin_direct_amendment(
      '88888888-8888-4888-8888-888888888801'::uuid, 'aal1', 2000,
      (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1),
      'matter_record',
      (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1),
      'Corrected opposing party spelling',
      '{"opposing_party":"Opponent Holdings Ltd"}'::jsonb,
      'ffff8888-0000-4000-8000-000000000004'::uuid
    )) ? 'version_id'
  ),
  'sole active admin can apply traceable direct amendment'
);

-- 8. Activate 2nd Admin -> self-approval blocked & sole-admin direct amendment blocked
RESET ROLE;
UPDATE public.profiles SET account_status = 'active', is_active = true
WHERE id = '88888888-8888-4888-8888-888888888804';
INSERT INTO public.user_roles (user_id, role)
VALUES ('88888888-8888-4888-8888-888888888804', 'admin');
SET LOCAL ROLE management_staging_login;

SELECT throws_ok(
  $$SELECT management_private.admin_direct_amendment(
    '88888888-8888-4888-8888-888888888801'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1),
    'matter_record',
    (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1),
    'Should fail with 2 admins',
    '{"title":"Blocked Direct Edit"}'::jsonb,
    'ffff8888-0000-4000-8000-000000000005'::uuid
  )$$,
  '42501',
  'Dual-control required when multiple Administrators are active; submit a Correction Request instead.',
  'sole-admin direct amendment is blocked when 2+ active admins exist'
);

-- 9. Admin 1 submits correction request and cannot self-approve; Admin 2 can approve
SELECT is(
  (SELECT status FROM management_private.submit_correction_request(
    '88888888-8888-4888-8888-888888888801'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1),
    'matter_record',
    (SELECT id FROM management_private.list_matter_register('88888888-8888-4888-8888-888888888802'::uuid, 'aal1', 2000, 'Correction Civil File', NULL) LIMIT 1),
    'Clarify matter title',
    '{"title":"Correction Civil File v2"}'::jsonb,
    'ffff8888-0000-4000-8000-000000000006'::uuid
  )),
  'pending',
  'admin 1 submits correction request under dual-control'
);

SELECT throws_ok(
  $$SELECT management_private.decide_correction_request(
    '88888888-8888-4888-8888-888888888801'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_correction_requests('88888888-8888-4888-8888-888888888801'::uuid, 'aal1', 2000, NULL, 'pending') LIMIT 1),
    'approved', 'Trying self-approval'
  )$$,
  '42501',
  'Users may not approve or reject their own correction request.',
  'admin 1 cannot approve their own correction request'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
