CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(22);

INSERT INTO auth.users (
  id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
  ('55555555-5555-4555-8555-555555555501', 'authenticated', 'authenticated', 'p4c-admin@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase4C Admin"}', now(), now()),
  ('55555555-5555-4555-8555-555555555502', 'authenticated', 'authenticated', 'p4c-lawyer1@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase4C Lawyer 1"}', now(), now()),
  ('55555555-5555-4555-8555-555555555503', 'authenticated', 'authenticated', 'p4c-lawyer2@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase4C Lawyer 2"}', now(), now()),
  ('55555555-5555-4555-8555-555555555504', 'authenticated', 'authenticated', 'p4c-secretary@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase4C Secretary"}', now(), now());

UPDATE public.profiles
SET account_status = 'active', is_active = true
WHERE id IN (
  '55555555-5555-4555-8555-555555555501',
  '55555555-5555-4555-8555-555555555502',
  '55555555-5555-4555-8555-555555555503',
  '55555555-5555-4555-8555-555555555504'
);

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('55555555-5555-4555-8555-555555555501', 'admin'),
  ('55555555-5555-4555-8555-555555555502', 'advocate'),
  ('55555555-5555-4555-8555-555555555503', 'advocate'),
  ('55555555-5555-4555-8555-555555555504', 'secretary');

UPDATE management_private.financial_settings
SET posting_enabled = true, enabled_at = now(), approved_by = 'pgTAP Phase 4C'
WHERE singleton = true;

DO $$
BEGIN
  EXECUTE format('GRANT management_staging_login TO %I', current_user);
END $$;
GRANT USAGE ON SCHEMA extensions TO management_staging_login;
ALTER ROLE management_staging_login LOGIN;
SET LOCAL ROLE management_staging_login;

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_matter_categories(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000
  )),
  8,
  'all 8 client PDF practice categories are seeded'
);

SELECT throws_ok(
  $$SELECT management_private.upsert_matter_category(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    'arbitration', 'Arbitration', 'ARB', 'litigation'::public.matter_type, true, true, 9
  )$$,
  '42501',
  'Only administrators can manage practice categories.',
  'non-admin cannot manage practice categories'
);

SELECT is(
  management_private.upsert_matter_category(
    '55555555-5555-4555-8555-555555555501'::uuid, 'aal1', 2000,
    'arbitration', 'Arbitration', 'ARB', 'litigation'::public.matter_type, true, true, 9
  ),
  'arbitration',
  'admin can configure additional practice categories'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_category_stages(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'civil_litigation'
  )),
  18,
  'Civil Litigation template contains all 18 PDF stages'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_category_stages(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'criminal_litigation'
  )),
  15,
  'Criminal Litigation template contains all 15 PDF stages'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_category_stages(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'conveyancing'
  )),
  16,
  'Conveyancing template contains all 16 PDF stages'
);

DO $$
DECLARE
  v_client_id uuid;
BEGIN
  SELECT id INTO v_client_id
  FROM management_private.register_client(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    'Phase4C Client', 'company', 'PVT-4C-01', 'P0514C01X', NULL, NULL, NULL, NULL, NULL
  );

  PERFORM * FROM management_private.open_workspace_matter_v2(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    v_client_id, 'civil_litigation', 'Phase4C Civil Suit',
    '55555555-5555-4555-8555-555555555502'::uuid,
    'Opposing Corp', 'Milimani Commercial Court', 'Contract recovery claim', 'HCCC E404 of 2026'
  );

  PERFORM * FROM management_private.open_workspace_matter_v2(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    v_client_id, 'criminal_litigation', 'Phase4C Criminal Case',
    '55555555-5555-4555-8555-555555555502'::uuid,
    'State Prosecutor', 'Mombasa Chief Magistrate Court', 'Bail and defence representation', 'CR 505 of 2026'
  );
END $$;

SELECT ok(
  EXISTS (
    SELECT 1 FROM management_private.list_matter_register(
      '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Civil Suit', NULL
    ) WHERE matter_number LIKE 'CIV-%'
  ),
  'civil litigation file receives CIV prefix'
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM management_private.list_matter_register(
      '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Criminal Case', NULL
    ) WHERE matter_number LIKE 'CRM-%'
  ),
  'criminal litigation file receives CRM prefix'
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM management_private.list_matter_register(
      '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Civil Suit', NULL
    )
    WHERE category_label = 'Civil Litigation'
      AND financial_status = 'NOT BILLED'
      AND opposing_party = 'Opposing Corp'
  ),
  'register returns category label, opposing party, and initial NOT BILLED status'
);

SELECT is(
  (SELECT new_stage FROM management_private.advance_matter_stage(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Civil Suit', NULL) LIMIT 1),
    'client_consultation',
    'file_opened',
    'Opened physical file after consultation',
    NULL,
    'aaaa5555-5555-4555-8555-555555555501'::uuid
  )),
  'file_opened',
  'lawyer advances civil file along seeded 18-stage template'
);

DO $$
DECLARE
  v_matter uuid;
BEGIN
  SELECT id INTO v_matter
  FROM management_private.list_matter_register(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Civil Suit', NULL
  ) LIMIT 1;

  PERFORM * FROM management_private.record_financial_agreement(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    v_matter, 'Legal fees', 'Agreed instruction fee', 'legal_fee', 10000.00,
    NULL, 'bbbb5555-5555-4555-8555-555555555501'::uuid
  );
END $$;

SELECT is(
  (management_private.read_financial_statement(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Civil Suit', NULL) LIMIT 1)
  ))->>'financial_status',
  'OUTSTANDING',
  'billed matter with zero payments derives financial_status OUTSTANDING'
);

DO $$
DECLARE
  v_matter uuid;
BEGIN
  SELECT id INTO v_matter
  FROM management_private.list_matter_register(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Civil Suit', NULL
  ) LIMIT 1;

  PERFORM * FROM management_private.post_financial_transaction_v2(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    v_matter, 'receipt', 'Legal fees', 'legal_fee', 4000.00, 'bank_transfer',
    '{"bank_name":"KCB","payer_name":"Phase4C Client"}'::jsonb,
    'BNK4C01', NULL, '2026-12-01'::date, 'cccc5555-5555-4555-8555-555555555501'::uuid
  );
END $$;

SELECT is(
  (management_private.read_financial_statement(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Civil Suit', NULL) LIMIT 1)
  ))->>'financial_status',
  'PARTIALLY PAID',
  'partial receipt derives financial_status PARTIALLY PAID'
);

DO $$
DECLARE
  v_matter uuid;
BEGIN
  SELECT id INTO v_matter
  FROM management_private.list_matter_register(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Civil Suit', NULL
  ) LIMIT 1;

  PERFORM * FROM management_private.post_financial_transaction_v2(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    v_matter, 'receipt', 'Legal fees', 'legal_fee', 6000.00, 'other',
    '{"description":"EFT settlement"}'::jsonb,
    'EFT4C02', NULL, '2026-12-02'::date, 'cccc5555-5555-4555-8555-555555555502'::uuid
  );
END $$;

SELECT is(
  (management_private.read_financial_statement(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Civil Suit', NULL) LIMIT 1)
  ))->>'financial_status',
  'PAID IN FULL',
  'full receipt settlement derives financial_status PAID IN FULL'
);

DO $$
DECLARE
  v_matter uuid;
BEGIN
  SELECT id INTO v_matter
  FROM management_private.list_matter_register(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Civil Suit', NULL
  ) LIMIT 1;

  PERFORM * FROM management_private.post_financial_transaction_v2(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    v_matter, 'receipt', 'Legal fees', 'legal_fee', 1000.00, 'other',
    '{"description":"Duplicate deposit"}'::jsonb,
    'DUP4C03', NULL, '2026-12-03'::date, 'cccc5555-5555-4555-8555-555555555503'::uuid
  );
END $$;

SELECT is(
  (management_private.read_financial_statement(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Civil Suit', NULL) LIMIT 1)
  ))->>'financial_status',
  'REFUND PENDING',
  'overpayment derives financial_status REFUND PENDING'
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM management_private.list_payment_purpose_categories(
      '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'criminal_litigation'
    ) WHERE label = 'Court attendance fees'
  ),
  'criminal litigation purpose categories include Court attendance fees'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.list_payment_purpose_categories(
    '55555555-5555-4555-8555-555555555504'::uuid, 'aal1', 2000, NULL
  )$$,
  '42501',
  'Secretaries cannot access payment purpose categories.',
  'secretary cannot query payment purpose categories'
);

SELECT ok(
  (
    SELECT (d->>'role' = 'admin' AND jsonb_array_length(d->'lawyers') >= 2)
    FROM management_private.read_workspace_dashboard('55555555-5555-4555-8555-555555555501'::uuid, 'aal1', 2000) AS d
  ),
  'admin dashboard returns firm indicators and lawyer-by-lawyer overview'
);

SELECT is(
  (
    SELECT ((d->'indicators')->>'active_files')::integer
    FROM management_private.read_workspace_dashboard('55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000) AS d
  ),
  2,
  'lawyer 1 personal dashboard reports scoped active files'
);

SELECT ok(
  (
    SELECT (
      d->>'role' = 'secretary'
      AND NOT ((d->'indicators') ? 'total_billed_fees')
      AND NOT ((d->'indicators') ? 'total_payments_received')
      AND NOT ((d->'indicators') ? 'outstanding_balances')
    )
    FROM management_private.read_workspace_dashboard('55555555-5555-4555-8555-555555555504'::uuid, 'aal1', 2000) AS d
  ),
  'secretary dashboard omits all financial fields'
);

DO $$
DECLARE
  v_matter uuid;
  v_access uuid;
BEGIN
  SELECT id INTO v_matter
  FROM management_private.list_matter_register(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 'Phase4C Civil Suit', NULL
  ) LIMIT 1;

  SELECT access_id INTO v_access
  FROM management_private.invite_secretary_to_file(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000,
    v_matter, '55555555-5555-4555-8555-555555555504'::uuid,
    'dddd5555-5555-4555-8555-555555555501'::uuid
  );

  PERFORM * FROM management_private.decide_secretary_file_invite(
    '55555555-5555-4555-8555-555555555501'::uuid, 'aal1', 2000,
    v_access, true, 'eeee5555-5555-4555-8555-555555555501'::uuid
  );
END $$;

SELECT is(
  (SELECT notification_type FROM management_private.list_workspace_notifications(
    '55555555-5555-4555-8555-555555555504'::uuid, 'aal1', 2000
  ) LIMIT 1),
  'secretary_access_approved',
  'secretary receives in-app notification when admin approves assignment'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.list_workspace_audit_events(
    '55555555-5555-4555-8555-555555555502'::uuid, 'aal1', 2000, 50
  )$$,
  '42501',
  'Only administrators can inspect firm audit logs.',
  'non-admin cannot inspect workspace audit events'
);

SELECT ok(
  (SELECT count(*)::integer > 0 FROM management_private.list_workspace_audit_events(
    '55555555-5555-4555-8555-555555555501'::uuid, 'aal1', 2000, 50
  )),
  'admin can read combined workspace and auth audit feed'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
