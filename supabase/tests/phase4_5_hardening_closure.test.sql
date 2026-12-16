CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(18);

INSERT INTO auth.users (
  id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
  ('66666666-6666-4666-8666-666666666601', 'authenticated', 'authenticated', 'p45-admin@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase45 Admin"}', now(), now()),
  ('66666666-6666-4666-8666-666666666602', 'authenticated', 'authenticated', 'p45-lawyer1@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase45 Lawyer 1"}', now(), now()),
  ('66666666-6666-4666-8666-666666666603', 'authenticated', 'authenticated', 'p45-lawyer2@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase45 Lawyer 2"}', now(), now()),
  ('66666666-6666-4666-8666-666666666604', 'authenticated', 'authenticated', 'p45-secretary@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase45 Secretary"}', now(), now());

UPDATE public.profiles
SET account_status = 'active', is_active = true
WHERE id IN (
  '66666666-6666-4666-8666-666666666601',
  '66666666-6666-4666-8666-666666666602',
  '66666666-6666-4666-8666-666666666603',
  '66666666-6666-4666-8666-666666666604'
);

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('66666666-6666-4666-8666-666666666601', 'admin'),
  ('66666666-6666-4666-8666-666666666602', 'advocate'),
  ('66666666-6666-4666-8666-666666666603', 'advocate'),
  ('66666666-6666-4666-8666-666666666604', 'secretary');

DO $$
BEGIN
  EXECUTE format('GRANT management_staging_login TO %I', current_user);
END $$;
GRANT USAGE ON SCHEMA extensions TO management_staging_login;
ALTER ROLE management_staging_login LOGIN;
SET LOCAL ROLE management_staging_login;

SELECT throws_ok(
  $$SELECT management_private.set_financial_posting_enabled(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, true, 'Non-admin test'
  )$$,
  '42501',
  'Only administrators can toggle financial posting.',
  'non-admin cannot enable financial posting'
);

SELECT is(
  management_private.set_financial_posting_enabled(
    '66666666-6666-4666-8666-666666666601'::uuid, 'aal1', 2000, true, 'Accountant signoff'
  ),
  true,
  'admin can enable financial posting via audited RPC'
);

DO $$
DECLARE
  v_client uuid;
  v_matter_id uuid;
  v_att_id uuid;
  v_access_id uuid;
BEGIN
  SELECT id INTO v_client
  FROM management_private.register_client(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    'Hardening Client', 'individual', 'ID-45-01', 'A004501X', NULL, NULL, NULL, NULL, NULL
  );

  SELECT id INTO v_matter_id
  FROM management_private.open_workspace_matter_v2(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    v_client, 'criminal_litigation', 'State vs Hardening Client',
    '66666666-6666-4666-8666-666666666602'::uuid,
    'DPP', 'Mombasa Chief Magistrate', 'Criminal defence', 'CR 909/2026'
  );

  PERFORM * FROM management_private.record_financial_agreement(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    v_matter_id, 'Legal fees', 'Defence fee', 'legal_fee', 20000.00,
    NULL, 'aaaa4500-0000-4000-8000-000000000001'::uuid
  );

  -- Client funds receipt must NOT mark legal fees as paid
  PERFORM * FROM management_private.post_financial_transaction_v2(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    v_matter_id, 'receipt', 'Bail deposit', 'client_funds', 50000.00, 'bank_transfer',
    '{"bank_name":"KCB","payer_name":"Hardening Client"}'::jsonb,
    'BNK-TRUST-01', NULL, '2026-12-01'::date, 'bbbb4500-0000-4000-8000-000000000001'::uuid
  );

  -- Pending cheque for legal_fee must NOT count as received until cleared
  PERFORM * FROM management_private.post_financial_transaction_v2(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    v_matter_id, 'receipt', 'Legal fees', 'legal_fee', 20000.00, 'cheque',
    '{"cheque_number":"CHQ-4501","bank_name":"NCBA"}'::jsonb,
    'CHQ-4501', NULL, '2026-12-02'::date, 'bbbb4500-0000-4000-8000-000000000002'::uuid
  );

  SELECT attendance_id INTO v_att_id
  FROM management_private.create_court_diary_event(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    v_matter_id, now() + interval '20 days', 'Mombasa Law Courts', 'Court 2', 'Mention',
    'mention', 'Confirm plea directions', NULL, 'cccc4500-0000-4000-8000-000000000001'::uuid
  );

  SELECT access_id INTO v_access_id
  FROM management_private.invite_secretary_to_file(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    v_matter_id, '66666666-6666-4666-8666-666666666604'::uuid,
    'dddd4500-0000-4000-8000-000000000001'::uuid
  );

  PERFORM * FROM management_private.decide_secretary_file_invite(
    '66666666-6666-4666-8666-666666666601'::uuid, 'aal1', 2000,
    v_access_id, true, 'eeee4500-0000-4000-8000-000000000001'::uuid
  );
END $$;

SELECT is(
  (management_private.read_financial_statement(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, 'State vs Hardening Client', NULL) LIMIT 1)
  ))->>'financial_status',
  'OUTSTANDING',
  'client funds and uncleared cheques do not mask unpaid legal fees'
);

SELECT is(
  ((management_private.read_financial_statement(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, 'State vs Hardening Client', NULL) LIMIT 1)
  ))->'totals'->>'pending_cheque_amount')::numeric,
  20000.00,
  'uncleared cheque amount is tracked separately in pending_cheque_amount'
);

-- Clear cheque -> legal fees become PAID IN FULL
SELECT is(
  (SELECT outcome FROM management_private.verify_financial_posting(
    '66666666-6666-4666-8666-666666666601'::uuid, 'aal1', 2000,
    (SELECT (tx->>'id')::uuid
     FROM jsonb_array_elements(
       (management_private.read_financial_statement(
         '66666666-6666-4666-8666-666666666601'::uuid, 'aal1', 2000,
         (SELECT id FROM management_private.list_matter_register('66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, 'State vs Hardening Client', NULL) LIMIT 1)
       ))->'transactions'
     ) AS tx
     WHERE tx->>'method' = 'cheque' LIMIT 1),
    'cleared',
    'Cheque cleared on firm bank statement',
    'ffff4500-0000-4000-8000-000000000001'::uuid
  )),
  'cleared',
  'admin clears legal fee cheque'
);

SELECT is(
  (management_private.read_financial_statement(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, 'State vs Hardening Client', NULL) LIMIT 1)
  ))->>'financial_status',
  'PAID IN FULL',
  'clearing legal fee cheque transitions financial_status to PAID IN FULL'
);

-- Overpayment then refund entry_kind clears REFUND PENDING back to PAID IN FULL
DO $$
DECLARE
  v_matter_id uuid;
BEGIN
  SELECT id INTO v_matter_id
  FROM management_private.list_matter_register(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, 'State vs Hardening Client', NULL
  ) LIMIT 1;

  PERFORM * FROM management_private.post_financial_transaction_v2(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    v_matter_id, 'receipt', 'Legal fees overpayment', 'legal_fee', 5000.00, 'other',
    '{"description":"Excess transfer"}'::jsonb,
    'OVR-45', NULL, '2026-12-03'::date, 'bbbb4500-0000-4000-8000-000000000003'::uuid
  );
END $$;

SELECT is(
  (management_private.read_financial_statement(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, 'State vs Hardening Client', NULL) LIMIT 1)
  ))->>'financial_status',
  'REFUND PENDING',
  'excess legal fee receipt enters REFUND PENDING'
);

DO $$
DECLARE
  v_matter_id uuid;
BEGIN
  SELECT id INTO v_matter_id
  FROM management_private.list_matter_register(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, 'State vs Hardening Client', NULL
  ) LIMIT 1;

  PERFORM * FROM management_private.post_financial_transaction_v2(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    v_matter_id, 'refund', 'Refund excess legal fee', 'legal_fee', 5000.00, 'bank_transfer',
    '{"bank_name":"KCB","payer_name":"C & E Law LLP"}'::jsonb,
    'REF-45', NULL, '2026-12-04'::date, 'bbbb4500-0000-4000-8000-000000000004'::uuid
  );
END $$;

SELECT is(
  (management_private.read_financial_statement(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, 'State vs Hardening Client', NULL) LIMIT 1)
  ))->>'financial_status',
  'PAID IN FULL',
  'refund payout clears REFUND PENDING back to PAID IN FULL'
);

-- Criminal per-attendance fee task visibility & completion filtering
SELECT is(
  (SELECT is_criminal_attendance_fee FROM management_private.list_attendance_fee_tasks(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, NULL
  ) LIMIT 1),
  true,
  'criminal court event fee task is flagged as criminal attendance fee'
);

DO $$
DECLARE
  v_matter_id uuid;
  v_att_id uuid;
BEGIN
  SELECT matter_id, attendance_id INTO v_matter_id, v_att_id
  FROM management_private.list_attendance_fee_tasks(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, NULL
  ) LIMIT 1;

  PERFORM * FROM management_private.record_financial_agreement(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    v_matter_id, 'Court attendance fees', 'Mention attendance fee', 'legal_fee', 5000.00,
    v_att_id, 'aaaa4500-0000-4000-8000-000000000002'::uuid
  );
END $$;

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_attendance_fee_tasks(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, NULL
  )),
  0,
  'completed attendance fee task is filtered out of pending tasks list'
);

-- Court event reschedule by assigned secretary & status update on record_court_attendance
SELECT is(
  (SELECT version FROM management_private.reschedule_court_diary_event(
    '66666666-6666-4666-8666-666666666604'::uuid, 'aal1', 2000,
    (SELECT attendance_id FROM management_private.list_court_diary('66666666-6666-4666-8666-666666666604'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    now() + interval '25 days', 'Mombasa Law Courts', 'Court 4', 'Hearing',
    'hearing', 'Defence hearing', 'Magistrate reassigned date',
    'cccc4500-0000-4000-8000-000000000002'::uuid
  )),
  2,
  'assigned secretary can reschedule court event creating schedule history version 2'
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM management_private.list_workspace_notifications(
      '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000
    ) WHERE notification_type = 'court_event_rescheduled'
  ),
  'rescheduling notifies responsible lawyer'
);

DO $$
DECLARE
  v_att_id uuid;
BEGIN
  SELECT attendance_id INTO v_att_id
  FROM management_private.list_court_diary(
    '66666666-6666-4666-8666-666666666604'::uuid, 'aal1', 2000, NULL, NULL
  ) LIMIT 1;

  PERFORM * FROM management_private.record_court_attendance(
    '66666666-6666-4666-8666-666666666604'::uuid, 'aal1', 2000,
    v_att_id, 'proceeded', 'Matter proceeded smoothly', NULL, NULL,
    'Recorded full hearing notes', 'cccc4500-0000-4000-8000-000000000003'::uuid
  );
END $$;

SELECT is(
  (SELECT status FROM management_private.list_court_diary(
    '66666666-6666-4666-8666-666666666604'::uuid, 'aal1', 2000, NULL, NULL
  ) LIMIT 1),
  'attended',
  'recording court attendance updates court_attendances.status from scheduled to attended'
);

-- Closure checklist & CONCLUDED with OUTSTANDING fees (PDF Acceptance #19)
SELECT is(
  (management_private.update_matter_legal_status(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, 'State vs Hardening Client', NULL) LIMIT 1),
    'concluded', 'Judgment delivered'
  ))->>'financial_status',
  'OUTSTANDING',
  'marking matter legally concluded preserves OUTSTANDING financial status when fees remain unpaid'
);

-- Closure request submitted when trust funds (50,000) & legal fees (5,000) are open -> pending_approval
SELECT is(
  (management_private.request_matter_closure(
    '66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('66666666-6666-4666-8666-666666666602'::uuid, 'aal1', 2000, 'State vs Hardening Client', NULL) LIMIT 1),
    'Client requested file closure', NULL
  ))->>'outcome',
  'pending_approval',
  'closure request with unreconciled funds requires administrator review'
);

-- Admin Inspect-Lawyer Portal scoping
SELECT ok(
  (
    SELECT (d->>'role' = 'advocate'
      AND d->>'inspected_lawyer_id' = '66666666-6666-4666-8666-666666666602'
      AND (d->'indicators'->>'total_billed_fees')::numeric = 25000)
    FROM management_private.read_workspace_dashboard(
      '66666666-6666-4666-8666-666666666601'::uuid, 'aal1', 2000,
      '66666666-6666-4666-8666-666666666602'::uuid
    ) AS d
  ),
  'admin inspecting lawyer 1 portal receives lawyer 1 scoped dashboard KPIs'
);

SELECT throws_ok(
  $$SELECT management_private.read_workspace_dashboard(
    '66666666-6666-4666-8666-666666666603'::uuid, 'aal1', 2000,
    '66666666-6666-4666-8666-666666666602'::uuid
  )$$,
  '42501',
  'Only administrators can inspect another lawyer portal.',
  'lawyer 2 cannot inspect lawyer 1 portal dashboard'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
