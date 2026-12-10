CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(14);

INSERT INTO auth.users (
  id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
  ('33333333-3333-4333-8333-333333333301', 'authenticated', 'authenticated', 'p3-admin@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase3 Admin"}', now(), now()),
  ('33333333-3333-4333-8333-333333333302', 'authenticated', 'authenticated', 'p3-lawyer1@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase3 Lawyer 1"}', now(), now()),
  ('33333333-3333-4333-8333-333333333303', 'authenticated', 'authenticated', 'p3-lawyer2@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase3 Lawyer 2"}', now(), now()),
  ('33333333-3333-4333-8333-333333333304', 'authenticated', 'authenticated', 'p3-secretary@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase3 Secretary"}', now(), now());

UPDATE public.profiles
SET account_status = 'active', is_active = true
WHERE id IN (
  '33333333-3333-4333-8333-333333333301',
  '33333333-3333-4333-8333-333333333302',
  '33333333-3333-4333-8333-333333333303',
  '33333333-3333-4333-8333-333333333304'
);

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('33333333-3333-4333-8333-333333333301', 'admin'),
  ('33333333-3333-4333-8333-333333333302', 'advocate'),
  ('33333333-3333-4333-8333-333333333303', 'advocate'),
  ('33333333-3333-4333-8333-333333333304', 'secretary');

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
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    'Client Finance', 'individual', NULL, NULL, NULL, NULL, NULL, NULL, NULL
  );

  PERFORM * FROM management_private.open_matter_file(
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_workspace_clients('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, 'Client Finance') LIMIT 1),
    'land'::public.matter_type,
    'Diani Transfer',
    '33333333-3333-4333-8333-333333333302'::uuid,
    NULL,
    NULL
  );

  PERFORM * FROM management_private.record_matter_document(
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    'bbbb3333-3333-4333-8333-333333333301'::uuid,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'mpesa-proof.png',
    'payments/' || (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1)::text || '/bbbb3333-3333-4333-8333-333333333301.png',
    'financial_evidence',
    'image/png',
    1500
  );
END $$;

SELECT throws_ok(
  $$SELECT * FROM management_private.post_financial_transaction(
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'receipt', 'Legal fees', 'legal_fee', 10000.00, 'mpesa',
    '{"transaction_code":"QAB12345","payer_name":"Client Finance"}'::jsonb,
    'QAB12345',
    'bbbb3333-3333-4333-8333-333333333301'::uuid,
    'cccc3333-3333-4333-8333-333333333301'::uuid
  )$$,
  '42501',
  'Financial posting is disabled pending firm and accountant approval.',
  'financial posting is blocked while posting_enabled is false'
);

RESET ROLE;
UPDATE management_private.financial_settings
SET posting_enabled = true, enabled_at = now(), approved_by = 'Test Signoff'
WHERE singleton = true;
SET LOCAL ROLE management_staging_login;

SELECT throws_ok(
  $$SELECT * FROM management_private.post_financial_transaction(
    '33333333-3333-4333-8333-333333333304'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'receipt', 'Legal fees', 'legal_fee', 10000.00, 'mpesa',
    '{"transaction_code":"QAB12345","payer_name":"Client Finance"}'::jsonb,
    'QAB12345',
    'bbbb3333-3333-4333-8333-333333333301'::uuid,
    'cccc3333-3333-4333-8333-333333333302'::uuid
  )$$,
  '42501',
  'Secretaries cannot access financial postings.',
  'secretary is denied financial posting'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.post_financial_transaction(
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'receipt', 'Legal fees', 'legal_fee', 10000.00, 'mpesa',
    '{"transaction_code":"QAB12345","payer_name":"Client Finance"}'::jsonb,
    'QAB12345',
    NULL,
    'cccc3333-3333-4333-8333-333333333303'::uuid
  )$$,
  '22023',
  'M-Pesa transactions require an attached screenshot or receipt document.',
  'mpesa posting requires attached evidence document'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.post_financial_transaction(
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'receipt', 'Stamp duty', 'client_funds', 20000.00, 'bank_transfer',
    '{"bank_name":"KCB","payer_name":"Client Finance"}'::jsonb,
    NULL,
    NULL,
    'cccc3333-3333-4333-8333-333333333304'::uuid
  )$$,
  '22023',
  'Bank transaction reference number is required for bank transfers.',
  'bank transfer requires reference number'
);

SELECT is(
  (SELECT replayed FROM management_private.post_financial_transaction(
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'receipt', 'Legal fees', 'legal_fee', 10000.00, 'mpesa',
    '{"transaction_code":"QAB12345","payer_name":"Client Finance"}'::jsonb,
    'QAB12345',
    'bbbb3333-3333-4333-8333-333333333301'::uuid,
    'cccc3333-3333-4333-8333-333333333301'::uuid
  )),
  false,
  'lawyer 1 posts mpesa legal fee receipt'
);

SELECT is(
  (SELECT replayed FROM management_private.post_financial_transaction(
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'receipt', 'Legal fees', 'legal_fee', 10000.00, 'mpesa',
    '{"transaction_code":"QAB12345","payer_name":"Client Finance"}'::jsonb,
    'QAB12345',
    'bbbb3333-3333-4333-8333-333333333301'::uuid,
    'cccc3333-3333-4333-8333-333333333301'::uuid
  )),
  true,
  'repeating identical financial request id returns replayed = true'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.post_financial_transaction(
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'receipt', 'Legal fees', 'legal_fee', 12000.00, 'mpesa',
    '{"transaction_code":"QAB12345","payer_name":"Client Finance"}'::jsonb,
    'QAB12345',
    'bbbb3333-3333-4333-8333-333333333301'::uuid,
    'cccc3333-3333-4333-8333-333333333301'::uuid
  )$$,
  '23505',
  'Request id was already used with different transaction details.',
  'reusing request id with different amount fails'
);

SELECT is(
  (SELECT replayed FROM management_private.post_financial_transaction(
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'receipt', 'Stamp duty deposit', 'client_funds', 20000.00, 'bank_transfer',
    '{"bank_name":"KCB","payer_name":"Client Finance"}'::jsonb,
    'BNK00456',
    NULL,
    'cccc3333-3333-4333-8333-333333333305'::uuid
  )),
  false,
  'lawyer 1 posts bank transfer client funds receipt'
);

SELECT is(
  (SELECT replayed FROM management_private.post_financial_transaction(
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'receipt', 'Search disbursement', 'third_party_disbursement', 5000.00, 'cheque',
    '{"cheque_number":"CHQ-88","bank_name":"Equity"}'::jsonb,
    'CHQ-88',
    NULL,
    'cccc3333-3333-4333-8333-333333333306'::uuid
  )),
  false,
  'lawyer 1 posts cheque disbursement receipt'
);

SELECT is(
  (SELECT replayed FROM management_private.post_financial_transaction(
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'expense', 'Courier fee', 'third_party_disbursement', 1200.00, 'other',
    '{"description":"Petty cash voucher"}'::jsonb,
    NULL,
    NULL,
    'cccc3333-3333-4333-8333-333333333307'::uuid
  )),
  false,
  'other method expense allows null reference when unavailable'
);

SELECT is(
  (SELECT outcome FROM management_private.verify_financial_posting(
    '33333333-3333-4333-8333-333333333301'::uuid, 'aal2', 2000,
    (SELECT (tx->>'id')::uuid
     FROM jsonb_array_elements(
       (management_private.read_financial_statement(
         '33333333-3333-4333-8333-333333333301'::uuid, 'aal2', 2000,
         (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1)
       ))->'transactions'
     ) AS tx
     WHERE tx->>'method' = 'cheque' LIMIT 1),
    'rejected',
    'Bounced cheque',
    'dddd3333-3333-4333-8333-333333333301'::uuid
  )),
  'rejected',
  'distinct admin at AAL2 can reject cheque posting'
);

SELECT is(
  (SELECT (management_private.read_financial_statement(
    '33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1)
  ))->'totals'),
  '{"expenses": 1200, "legal_fee_expenses": 0, "legal_fees_received": 10000, "third_party_expenses": 1200, "third_party_received": 0, "client_funds_expenses": 0, "client_funds_received": 20000, "pending_cheque_amount": 0}'::jsonb,
  'statement separates legal fees, client funds, third-party disbursements, and excludes rejected cheques'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.read_financial_statement(
    '33333333-3333-4333-8333-333333333303'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1)
  )$$,
  '42501',
  'Financial file is not available to this actor.',
  'lawyer 2 cannot read lawyer 1 file statement'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.read_financial_statement(
    '33333333-3333-4333-8333-333333333304'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('33333333-3333-4333-8333-333333333302'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1)
  )$$,
  '42501',
  'Secretaries cannot access financial statements.',
  'secretary cannot read financial statements'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
