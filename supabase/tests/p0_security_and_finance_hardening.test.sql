CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(15);

INSERT INTO auth.users (
  id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
  ('77777777-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'p0-admin@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"P0 Admin"}', now(), now()),
  ('77777777-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'p0-adv1@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"P0 Advocate 1"}', now(), now()),
  ('77777777-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'p0-adv2@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"P0 Advocate 2"}', now(), now()),
  ('77777777-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'p0-pending@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"P0 Pending"}', now(), now()),
  ('77777777-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'p0-secretary@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"P0 Secretary"}', now(), now()),
  ('77777777-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'p0-susp@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"P0 Suspended"}', now(), now());

UPDATE public.profiles
SET account_status = 'active', is_active = true
WHERE id IN (
  '77777777-0000-4000-8000-000000000001',
  '77777777-0000-4000-8000-000000000002',
  '77777777-0000-4000-8000-000000000003',
  '77777777-0000-4000-8000-000000000005'
);

UPDATE public.profiles
SET account_status = 'suspended', is_active = false
WHERE id = '77777777-0000-4000-8000-000000000006';

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('77777777-0000-4000-8000-000000000001', 'admin'),
  ('77777777-0000-4000-8000-000000000002', 'advocate'),
  ('77777777-0000-4000-8000-000000000003', 'advocate'),
  ('77777777-0000-4000-8000-000000000005', 'secretary'),
  ('77777777-0000-4000-8000-000000000006', 'advocate');

-- Seed victim client, matters, document, payment, and suspended-user document
INSERT INTO public.clients (id, client_number, full_name, client_type, phone, email, created_by)
VALUES
  ('88888888-0000-4000-8000-000000000001', 'CL-P0-001', 'Victim Client', 'individual', '+254700000101', 'victim@example.test', '77777777-0000-4000-8000-000000000002'),
  ('88888888-0000-4000-8000-000000000002', 'CL-P0-002', 'Attacker Client', 'individual', '+254700000102', 'attacker@example.test', '77777777-0000-4000-8000-000000000003');

INSERT INTO public.matters (id, matter_number, client_id, matter_type, title, status, responsible_advocate, created_by)
VALUES
  ('99999999-0000-4000-8000-000000000001', 'CIV/P0/001', '88888888-0000-4000-8000-000000000001', 'litigation', 'Victim Matter', 'in_progress', '77777777-0000-4000-8000-000000000002', '77777777-0000-4000-8000-000000000002'),
  ('99999999-0000-4000-8000-000000000002', 'CIV/P0/002', '88888888-0000-4000-8000-000000000002', 'litigation', 'Attacker Matter', 'in_progress', '77777777-0000-4000-8000-000000000003', '77777777-0000-4000-8000-000000000003');

INSERT INTO public.documents (id, client_id, matter_id, name, category, storage_path, mime_type, size_bytes, uploaded_by)
VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', '88888888-0000-4000-8000-000000000002', '99999999-0000-4000-8000-000000000002', 'attacker.pdf', 'general', 'matters/99999999-0000-4000-8000-000000000002/doc1.pdf', 'application/pdf', 100, '77777777-0000-4000-8000-000000000003'),
  ('aaaaaaaa-0000-4000-8000-000000000002', '88888888-0000-4000-8000-000000000001', '99999999-0000-4000-8000-000000000001', 'suspended-old.pdf', 'general', 'matters/99999999-0000-4000-8000-000000000001/doc2.pdf', 'application/pdf', 100, '77777777-0000-4000-8000-000000000006');

INSERT INTO public.payments (id, receipt_number, client_id, matter_id, amount, paid_on, method, recorded_by)
VALUES
  ('bbbbbbbb-0000-4000-8000-000000000001', 'RC-P0-001', '88888888-0000-4000-8000-000000000001', '99999999-0000-4000-8000-000000000001', 15000, current_date, 'mpesa', '77777777-0000-4000-8000-000000000002');

-- Switch to Advocate 2 (Attacker) via PostgREST authenticated role
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '77777777-0000-4000-8000-000000000003', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claims', '{"sub":"77777777-0000-4000-8000-000000000003","role":"authenticated","aal":"aal1"}', true);

-- 1. SEC-01: Unauthorized advocate cannot insert court_attendances on victim matter
SELECT throws_ok(
  $$INSERT INTO public.court_attendances (matter_id, scheduled_at, court, purpose, attending_advocate, created_by)
    VALUES ('99999999-0000-4000-8000-000000000001', now() + interval '5 days', 'High Court', 'Mention', '77777777-0000-4000-8000-000000000003', '77777777-0000-4000-8000-000000000003')$$,
  '42501',
  NULL,
  '1. SEC-01: unauthorized advocate cannot insert court_attendances on another advocate matter'
);

-- 2. SEC-01: can_access_matter remains false for attacker
SELECT is(
  public.can_access_matter('77777777-0000-4000-8000-000000000003', '99999999-0000-4000-8000-000000000001'),
  false,
  '2. SEC-01: can_access_matter remains false for unauthorized advocate'
);

-- 3. SEC-02: Advocate cannot call verify_payment()
SELECT throws_ok(
  $$SELECT public.verify_payment('bbbbbbbb-0000-4000-8000-000000000001', 'rejected'::public.payment_verification_status, 'Unauthorized')$$,
  'P0001',
  'Only administrators can verify or reject payments.',
  '3. SEC-02: advocate cannot verify or reject payments'
);

-- 4. SEC-05: Advocate cannot reparent own document onto victim matter
SELECT throws_ok(
  $$UPDATE public.documents
    SET matter_id = '99999999-0000-4000-8000-000000000001', client_id = '88888888-0000-4000-8000-000000000001'
    WHERE id = 'aaaaaaaa-0000-4000-8000-000000000001'$$,
  '42501',
  NULL,
  '4. SEC-05: advocate cannot reparent document onto another advocate matter'
);

-- Switch to Pending User
SELECT set_config('request.jwt.claim.sub', '77777777-0000-4000-8000-000000000004', true);
SELECT set_config('request.jwt.claims', '{"sub":"77777777-0000-4000-8000-000000000004","role":"authenticated","aal":"aal1"}', true);

-- 5. SEC-01: Pending user cannot insert court_attendances
SELECT throws_ok(
  $$INSERT INTO public.court_attendances (matter_id, scheduled_at, court, purpose, attending_advocate, created_by)
    VALUES ('99999999-0000-4000-8000-000000000001', now() + interval '5 days', 'High Court', 'Mention', '77777777-0000-4000-8000-000000000004', '77777777-0000-4000-8000-000000000004')$$,
  '42501',
  NULL,
  '5. SEC-01: pending user cannot insert court_attendances'
);

-- 6. SEC-04: Pending user cannot insert lawyer_availability
SELECT throws_ok(
  $$INSERT INTO public.lawyer_availability (advocate_id, day_of_week, start_time, end_time, is_active)
    VALUES ('77777777-0000-4000-8000-000000000004', 1, '09:00', '17:00', true)$$,
  '42501',
  NULL,
  '6. SEC-04: pending user cannot insert public lawyer_availability'
);

-- Switch to Secretary
SELECT set_config('request.jwt.claim.sub', '77777777-0000-4000-8000-000000000005', true);
SELECT set_config('request.jwt.claims', '{"sub":"77777777-0000-4000-8000-000000000005","role":"authenticated","aal":"aal1"}', true);

-- 7. SEC-04: Secretary cannot insert lawyer_availability
SELECT throws_ok(
  $$INSERT INTO public.lawyer_availability (advocate_id, day_of_week, start_time, end_time, is_active)
    VALUES ('77777777-0000-4000-8000-000000000005', 2, '09:00', '17:00', true)$$,
  '42501',
  NULL,
  '7. SEC-04: secretary cannot insert public lawyer_availability'
);

-- Switch to Suspended User
SELECT set_config('request.jwt.claim.sub', '77777777-0000-4000-8000-000000000006', true);
SELECT set_config('request.jwt.claims', '{"sub":"77777777-0000-4000-8000-000000000006","role":"authenticated","aal":"aal1"}', true);

-- 8. SEC-05: Suspended user cannot read previously uploaded document
SELECT is(
  (SELECT count(*)::integer FROM public.documents WHERE id = 'aaaaaaaa-0000-4000-8000-000000000002'),
  0,
  '8. SEC-05: suspended user cannot read previously uploaded document'
);

-- 9. SEC-05: Suspended user cannot update previously uploaded document
UPDATE public.documents SET name = 'tampered.pdf' WHERE id = 'aaaaaaaa-0000-4000-8000-000000000002';
RESET ROLE;
SELECT is(
  (SELECT name FROM public.documents WHERE id = 'aaaaaaaa-0000-4000-8000-000000000002'),
  'suspended-old.pdf',
  '9. SEC-05: suspended user cannot update previously uploaded document'
);

-- Mediated Workspace Tests: FIN-01 & Reopen Restriction
UPDATE management_private.financial_settings
SET posting_enabled = true, enabled_at = now(), approved_by = 'pgTAP P0'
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
  v_cheque_exp uuid;
BEGIN
  SELECT id INTO v_client
  FROM management_private.register_client(
    '77777777-0000-4000-8000-000000000002'::uuid, 'aal1', 2000,
    'Mediated Fin Client', 'individual', NULL, NULL,
    '+254700000103', 'medfin@example.test', NULL, NULL, NULL,
    NULL, NULL, NULL, NULL
  );

  SELECT id INTO v_matter
  FROM management_private.open_workspace_matter_v2(
    '77777777-0000-4000-8000-000000000002'::uuid, 'aal1', 2000,
    v_client, 'civil_litigation', 'Mediated Fin Matter',
    '77777777-0000-4000-8000-000000000002'::uuid,
    NULL, NULL, 'Test matter', NULL
  );

  PERFORM * FROM management_private.record_financial_agreement(
    '77777777-0000-4000-8000-000000000002'::uuid, 'aal1', 2000,
    v_matter, 'Legal fees', 'Brief fee', 'legal_fee', 20000.00,
    NULL, '77770000-0000-4000-8000-000000000001'::uuid
  );

  -- Mpesa receipt on 2026-12-01
  PERFORM * FROM management_private.post_financial_transaction_v2(
    '77777777-0000-4000-8000-000000000002'::uuid, 'aal1', 2000,
    v_matter, 'receipt', 'Legal fees', 'legal_fee', 10000.00, 'mpesa',
    '{"transaction_code":"P0MPESA1","payer_name":"Client"}'::jsonb,
    'P0MPESA1', NULL, '2026-12-01'::date, '77770000-0000-4000-8000-000000000002'::uuid
  );

  -- Mpesa receipt on 2026-12-10
  PERFORM * FROM management_private.post_financial_transaction_v2(
    '77777777-0000-4000-8000-000000000002'::uuid, 'aal1', 2000,
    v_matter, 'receipt', 'Legal fees', 'legal_fee', 5000.00, 'mpesa',
    '{"transaction_code":"P0MPESA2","payer_name":"Client"}'::jsonb,
    'P0MPESA2', NULL, '2026-12-10'::date, '77770000-0000-4000-8000-000000000003'::uuid
  );

  -- Rejected cheque expense on 2026-12-10
  SELECT posting_id INTO v_cheque_exp
  FROM management_private.post_financial_transaction_v2(
    '77777777-0000-4000-8000-000000000002'::uuid, 'aal1', 2000,
    v_matter, 'expense', 'Filing Fees', 'third_party_disbursement', 3000.00, 'cheque',
    '{"cheque_number":"CHQ999","bank_name":"KCB","drawer":"Firm"}'::jsonb,
    'CHQ999', NULL, '2026-12-10'::date, '77770000-0000-4000-8000-000000000004'::uuid
  );

  PERFORM * FROM management_private.verify_financial_posting(
    '77777777-0000-4000-8000-000000000001'::uuid, 'aal1', 2000,
    v_cheque_exp, 'rejected', 'Bounced cheque', '77770000-0000-4000-8000-000000000005'::uuid
  );

  -- Conclude & archive matter via Admin
  PERFORM management_private.update_matter_legal_status(
    '77777777-0000-4000-8000-000000000001'::uuid, 'aal1', 2000,
    v_matter, 'concluded', 'Concluded'
  );
  PERFORM management_private.update_matter_legal_status(
    '77777777-0000-4000-8000-000000000001'::uuid, 'aal1', 2000,
    v_matter, 'archived', 'Archived'
  );
END $$;

-- 10. FIN-01: Rejected cheque expense excluded from read_expense_statement_report
SELECT is(
  (management_private.read_expense_statement_report(
    '77777777-0000-4000-8000-000000000002'::uuid, 'aal1', 2000,
    NULL, '2026-12-01'::date, '2026-12-31'::date
  )->>'total_expenses')::numeric,
  0::numeric,
  '10. FIN-01: rejected cheque expense is excluded from expense statement report'
);

-- 11. FIN-01: read_firm_financial_report applies date filters consistently across summary_totals and method_breakdown
SELECT is(
  (
    WITH rpt AS (
      SELECT management_private.read_firm_financial_report(
        '77777777-0000-4000-8000-000000000001'::uuid, 'aal1', 2000,
        '2026-12-05'::date, '2026-12-15'::date
      ) AS j
    )
    SELECT (j->'totals'->>'legal_fees_received')::numeric
  ),
  5000::numeric,
  '11. FIN-01: date-filtered firm financial report totals match period receipts (5000)'
);

SELECT is(
  (
    WITH rpt AS (
      SELECT management_private.read_firm_financial_report(
        '77777777-0000-4000-8000-000000000001'::uuid, 'aal1', 2000,
        '2026-12-05'::date, '2026-12-15'::date
      ) AS j
    )
    SELECT coalesce((SELECT sum((el->>'received')::numeric) FROM jsonb_array_elements(j->'method_breakdown') el), 0)
    FROM rpt
  ),
  5000::numeric,
  '12. FIN-01: date-filtered firm financial report method_breakdown matches totals (5000)'
);

-- 13. Advocate cannot reopen an archived matter
SELECT throws_ok(
  $$SELECT management_private.update_matter_legal_status(
    '77777777-0000-4000-8000-000000000002'::uuid, 'aal1', 2000,
    (SELECT id FROM public.matters WHERE title = 'Mediated Fin Matter' LIMIT 1),
    'active', 'Trying to reopen'
  )$$,
  '42501',
  NULL,
  '13. Advocate cannot reopen an archived matter'
);

-- 14. Admin cannot reopen without >= 5 char reason
SELECT throws_ok(
  $$SELECT management_private.update_matter_legal_status(
    '77777777-0000-4000-8000-000000000001'::uuid, 'aal1', 2000,
    (SELECT id FROM public.matters WHERE title = 'Mediated Fin Matter' LIMIT 1),
    'active', 'no'
  )$$,
  '22023',
  NULL,
  '14. Admin reopening archived matter requires a reason of at least 5 characters'
);

-- 15. Admin can reopen an archived matter with a valid reason
SELECT is(
  (management_private.update_matter_legal_status(
    '77777777-0000-4000-8000-000000000001'::uuid, 'aal1', 2000,
    (SELECT id FROM public.matters WHERE title = 'Mediated Fin Matter' LIMIT 1),
    'active', 'Client instructed further application'
  ))->>'legal_status',
  'active',
  '15. Admin can reopen archived matter with valid reason'
);

SELECT * FROM finish();
ROLLBACK;
