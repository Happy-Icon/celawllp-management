CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(22);

INSERT INTO auth.users (
  id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
  ('99999999-9999-4999-9999-999999999901', 'authenticated', 'authenticated', 'p6c-admin@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase6C Admin"}', now(), now()),
  ('99999999-9999-4999-9999-999999999902', 'authenticated', 'authenticated', 'p6c-lawyer1@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase6C Lawyer 1"}', now(), now()),
  ('99999999-9999-4999-9999-999999999903', 'authenticated', 'authenticated', 'p6c-lawyer2@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase6C Lawyer 2"}', now(), now()),
  ('99999999-9999-4999-9999-999999999904', 'authenticated', 'authenticated', 'p6c-secretary@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase6C Secretary"}', now(), now());

UPDATE public.profiles
SET account_status = 'active', is_active = true
WHERE id IN (
  '99999999-9999-4999-9999-999999999901',
  '99999999-9999-4999-9999-999999999902',
  '99999999-9999-4999-9999-999999999903',
  '99999999-9999-4999-9999-999999999904'
);

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('99999999-9999-4999-9999-999999999901', 'admin'),
  ('99999999-9999-4999-9999-999999999902', 'advocate'),
  ('99999999-9999-4999-9999-999999999903', 'advocate'),
  ('99999999-9999-4999-9999-999999999904', 'secretary');

UPDATE management_private.financial_settings
SET posting_enabled = true, enabled_at = now(), approved_by = 'pgTAP Phase 6C'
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
    '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
    'Acceptance Client Ltd', 'company', NULL, NULL,
    '+254700111222', 'client@acceptance.test', NULL, NULL, NULL,
    'v1:aaaa:bbbb:cccc', '****1234', 'v1:dddd:eeee:ffff', 'A******9Z'
  );

  SELECT id INTO v_matter
  FROM management_private.open_workspace_matter_v2(
    '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
    v_client, 'civil_litigation', 'Acceptance Civil Test File',
    '99999999-9999-4999-9999-999999999902'::uuid,
    'Opponent Co', 'Mombasa High Court', 'Acceptance walkthrough file', 'CMCC/999/2026'
  );

  SELECT access_id INTO v_access
  FROM management_private.invite_secretary_to_file(
    '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
    v_matter, '99999999-9999-4999-9999-999999999904'::uuid,
    '11119999-0000-4000-8000-000000000001'::uuid
  );

  PERFORM * FROM management_private.decide_secretary_file_invite(
    '99999999-9999-4999-9999-999999999901'::uuid, 'aal1', 2000,
    v_access, true, '22229999-0000-4000-8000-000000000001'::uuid
  );

  PERFORM * FROM management_private.record_financial_agreement(
    '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
    v_matter, 'Legal fees', 'Brief fee', 'legal_fee', 50000.00,
    NULL, '33339999-0000-4000-8000-000000000001'::uuid
  );

  PERFORM * FROM management_private.post_financial_transaction_v2(
    '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
    v_matter, 'receipt', 'Legal fees', 'legal_fee', 50000.00, 'mpesa',
    '{"transaction_code":"TKC9999","payer_name":"Acceptance Client Ltd"}'::jsonb,
    'TKC9999', NULL, '2026-12-01'::date, '44449999-0000-4000-8000-000000000001'::uuid
  );

  PERFORM * FROM management_private.post_financial_transaction_v2(
    '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
    v_matter, 'expense', 'Filing Fees', 'third_party_disbursement', 2500.00, 'mpesa',
    '{"transaction_code":"EXP111","payer_name":"Court Registry"}'::jsonb,
    'EXP111', NULL, '2026-12-02'::date, '44449999-0000-4000-8000-000000000002'::uuid
  );

  SELECT attendance_id INTO v_att
  FROM management_private.create_court_diary_event(
    '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
    v_matter, now() + interval '10 days', 'Mombasa High Court', 'Court 2',
    'Hearing', 'hearing', 'Witness cross-examination', NULL,
    '55559999-0000-4000-8000-000000000001'::uuid
  );
END $$;

-- #1: PII Encryption storage check (reset momentarily to inspect physical columns)
RESET ROLE;
SELECT ok(
  EXISTS (
    SELECT 1 FROM public.clients
    WHERE full_name = 'Acceptance Client Ltd'
      AND id_number IS NULL
      AND kra_pin IS NULL
      AND id_number_encrypted = 'v1:aaaa:bbbb:cccc'
      AND id_number_masked = '****1234'
      AND kra_pin_encrypted = 'v1:dddd:eeee:ffff'
      AND kra_pin_masked = 'A******9Z'
  ),
  '1. client PII stored encrypted (v1:) and masked with plaintext nulled'
);

-- #2: Unencrypted value in id_number_encrypted rejected by CHECK constraint
SELECT throws_ok(
  $$UPDATE public.clients SET id_number_encrypted = 'plaintext-123456' WHERE full_name = 'Acceptance Client Ltd'$$,
  '23514',
  NULL,
  '2. id_number_encrypted CHECK constraint rejects non-v1 encrypted payload'
);

SET LOCAL ROLE management_staging_login;

-- #3: Secretary denied access to read_client_pii
SELECT throws_ok(
  $$SELECT management_private.read_client_pii(
    '99999999-9999-4999-9999-999999999904'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_workspace_clients('99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, 'Acceptance Client Ltd', NULL) LIMIT 1)
  )$$,
  '42501',
  NULL,
  '3. secretary blocked from accessing client National ID / KRA PIN PII'
);

-- #4: Lawyer 1 can read client PII and it records client_pii_accessed
SELECT ok(
  (management_private.read_client_pii(
    '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_workspace_clients('99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, 'Acceptance Client Ltd', NULL) LIMIT 1)
  ))->>'id_number_masked' = '****1234',
  '4. authorized lawyer retrieves client encrypted/masked PII'
);

-- #5-#8: Database-level Immutability & Controlled Amendment Triggers
RESET ROLE;

SELECT throws_ok(
  $$DELETE FROM management_private.audit_events WHERE action = 'client_pii_accessed'$$,
  '42501',
  NULL,
  '5. immutability trigger blocks DELETE on management_private.audit_events'
);

SELECT throws_ok(
  $$UPDATE management_private.financial_postings SET amount = 1.00 WHERE reference = 'TKC9999'$$,
  '42501',
  NULL,
  '6. immutability trigger blocks UPDATE on management_private.financial_postings'
);

SELECT throws_ok(
  $$DELETE FROM public.auth_activity_logs$$,
  '42501',
  NULL,
  '7. immutability trigger blocks DELETE on public.auth_activity_logs'
);

SELECT throws_ok(
  $$UPDATE management_private.matter_stage_history SET description = 'Tampered stage'$$,
  '42501',
  NULL,
  '8. controlled amendment trigger blocks direct UPDATE on matter_stage_history'
);

SET LOCAL ROLE management_staging_login;

-- #9-#11: File-View Audit Logging, 5-Min Deduplication & RBAC
SELECT is(
  management_private.record_file_access(
    '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, 'Acceptance Civil Test File', NULL) LIMIT 1),
    'matter_viewed',
    '{"source":"pgtap"}'::jsonb
  ),
  true,
  '9. record_file_access logs initial matter_viewed event'
);

SELECT is(
  management_private.record_file_access(
    '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, 'Acceptance Civil Test File', NULL) LIMIT 1),
    'matter_viewed',
    '{"source":"pgtap"}'::jsonb
  ),
  false,
  '10. record_file_access deduplicates repeat matter_viewed within 5 minutes'
);

SELECT throws_ok(
  $$SELECT management_private.record_file_access(
    '99999999-9999-4999-9999-999999999904'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, 'Acceptance Civil Test File', NULL) LIMIT 1),
    'statement_viewed',
    '{}'::jsonb
  )$$,
  '42501',
  NULL,
  '11. secretary blocked from logging financial statement_viewed access'
);

-- #12: Failed-login audit logging (null user_id with hashed email & IP)
DO $$
BEGIN
  PERFORM pg_catalog.set_config('management.identity_actor_id', '', true);
  PERFORM pg_catalog.set_config('management.identity_actor_is_admin', '', true);
END $$;

SELECT ok(
  management_private.record_auth_event(
    'login_failed', NULL, NULL,
    'sha256_unknown_email_digest', 'sha256_ip_digest', 'pgTAP-Agent/1.0',
    '{"stage":"otp_request","reason":"Signups not allowed"}'::jsonb
  ) > 0,
  '12. record_auth_event inserts login_failed row without exposing raw email'
);

-- #13-#14: Unified Audit v2 Viewer & RBAC
SELECT ok(
  (
    SELECT (management_private.list_workspace_audit_events_v2(
      '99999999-9999-4999-9999-999999999901'::uuid, 'aal1', 2000,
      'auth', 'login_failed', NULL, NULL, NULL, NULL, 50, 0
    )->>'total')::integer >= 1
    AND (management_private.list_workspace_audit_events_v2(
      '99999999-9999-4999-9999-999999999901'::uuid, 'aal1', 2000,
      'file_access', 'matter_viewed', NULL, NULL, NULL, NULL, 50, 0
    )->>'total')::integer >= 1
  ),
  '13. admin inspects login_failed and matter_viewed events in unified audit v2'
);

SELECT throws_ok(
  $$SELECT management_private.list_workspace_audit_events_v2(
    '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
    'all', NULL, NULL, NULL, NULL, NULL, 50, 0
  )$$,
  '42501',
  NULL,
  '14. non-admin lawyer blocked from list_workspace_audit_events_v2'
);

-- #15-#22: All 10 Official Reports & Strict Role Isolation
SELECT ok(
  (
    management_private.read_individual_file_dossier(
      '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
      (SELECT id FROM management_private.list_matter_register('99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, 'Acceptance Civil Test File', NULL) LIMIT 1)
    )->'financial_summary'->>'financial_status' = 'PAID IN FULL'
  ),
  '15. lawyer receives full financial dossier for owned matter (PAID IN FULL)'
);

SELECT ok(
  (
    SELECT
      (rep->>'financial_summary') IS NULL
      AND (rep->>'transactions') IS NULL
      AND (rep->'matter'->>'matter_number') IS NOT NULL
    FROM management_private.read_individual_file_dossier(
      '99999999-9999-4999-9999-999999999904'::uuid, 'aal1', 2000,
      (SELECT id FROM management_private.list_matter_register('99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, 'Acceptance Civil Test File', NULL) LIMIT 1)
    ) AS rep
  ),
  '16. assigned secretary dossier strictly strips financial_summary and transactions'
);

SELECT ok(
  (
    jsonb_array_length(
      management_private.read_case_progress_report(
        '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
        (SELECT id FROM management_private.list_matter_register('99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, 'Acceptance Civil Test File', NULL) LIMIT 1)
      )->'stages'
    ) >= 1
    AND jsonb_array_length(
      management_private.read_court_attendance_report(
        '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
        (SELECT id FROM management_private.list_matter_register('99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, 'Acceptance Civil Test File', NULL) LIMIT 1)
      )->'attendances'
    ) >= 1
  ),
  '17. case progress and court attendance reports return chronological records'
);

SELECT throws_ok(
  $$SELECT management_private.read_payment_statement_report(
    '99999999-9999-4999-9999-999999999904'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, 'Acceptance Civil Test File', NULL) LIMIT 1)
  )$$,
  '42501',
  NULL,
  '18. secretary blocked from payment statement report'
);

SELECT throws_ok(
  $$SELECT management_private.read_expense_statement_report(
    '99999999-9999-4999-9999-999999999904'::uuid, 'aal1', 2000, NULL, NULL, NULL
  )$$,
  '42501',
  NULL,
  '19. secretary blocked from expense statement report'
);

SELECT ok(
  (
    (management_private.read_client_account_summary_report(
      '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
      (SELECT id FROM management_private.list_workspace_clients('99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, 'Acceptance Client Ltd', NULL) LIMIT 1)
    )->'totals'->>'legal_fees_billed')::numeric = 50000.00
    AND jsonb_array_length(
      management_private.read_court_diary_report(
        '99999999-9999-4999-9999-999999999904'::uuid, 'aal1', 2000, NULL, NULL, NULL
      )->'events'
    ) >= 1
  ),
  '20. client account summary and court diary reports succeed with proper totals'
);

SELECT throws_ok(
  $$SELECT management_private.read_firm_financial_report(
    '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, NULL, NULL
  )$$,
  '42501',
  NULL,
  '21. non-admin lawyer blocked from firm-wide financial report'
);

-- Admin checks remaining reports (Firm Financial, Lawyer Report, Closed Files) & audit logging
SELECT ok(
  (
    ((management_private.read_firm_financial_report(
      '99999999-9999-4999-9999-999999999901'::uuid, 'aal1', 2000, NULL, NULL
    )->'totals'->>'legal_fees_billed')::numeric >= 50000.00)
    AND ((management_private.read_lawyer_report(
      '99999999-9999-4999-9999-999999999901'::uuid, 'aal1', 2000,
      '99999999-9999-4999-9999-999999999902'::uuid, NULL, NULL
    )->>'lawyer_name') = 'Phase6C Lawyer 1')
    AND ((management_private.read_payment_statement_report(
      '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000,
      (SELECT id FROM management_private.list_matter_register('99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, 'Acceptance Civil Test File', NULL) LIMIT 1)
    )->'statement'->>'financial_status') = 'PAID IN FULL')
    AND ((management_private.read_expense_statement_report(
      '99999999-9999-4999-9999-999999999902'::uuid, 'aal1', 2000, NULL, NULL, NULL
    )->>'total_expenses')::numeric >= 2500.00)
    AND (management_private.read_closed_files_report(
      '99999999-9999-4999-9999-999999999901'::uuid, 'aal1', 2000, NULL, NULL, NULL
    ) ? 'files')
    AND (
      (management_private.list_workspace_audit_events_v2(
        '99999999-9999-4999-9999-999999999901'::uuid, 'aal1', 2000,
        'file_access', 'report_generated', NULL, NULL, NULL, NULL, 100, 0
      )->>'total')::integer >= 6
    )
  ),
  '22. admin executes firm/lawyer/payment/expense/closed-files reports and report_generated audit trail records all runs'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
