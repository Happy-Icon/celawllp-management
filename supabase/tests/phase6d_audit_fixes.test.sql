CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(5);

INSERT INTO auth.users (
  id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
  ('aaaa6d00-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'p6d-admin@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase6D Admin"}', now(), now()),
  ('aaaa6d00-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'p6d-lawyer@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase6D Lawyer"}', now(), now());

UPDATE public.profiles
SET account_status = 'active', is_active = true
WHERE id IN (
  'aaaa6d00-0000-4000-8000-000000000001',
  'aaaa6d00-0000-4000-8000-000000000002'
);

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('aaaa6d00-0000-4000-8000-000000000001', 'admin'),
  ('aaaa6d00-0000-4000-8000-000000000002', 'advocate');

-- Confirm app_settings update is visible to firm_letterhead_details
INSERT INTO public.app_settings (key, value)
VALUES ('firm_name', '"C & E Law LLP Verified"'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

DO $$
BEGIN
  EXECUTE format('GRANT management_staging_login TO %I', current_user);
END $$;
GRANT USAGE ON SCHEMA extensions TO management_staging_login;
ALTER ROLE management_staging_login LOGIN;
SET LOCAL ROLE management_staging_login;

-- 1. Client PII registration & read_client_pii succeed with column-level grants
SELECT ok(
  (
    WITH inserted AS (
      SELECT id FROM management_private.register_client(
        'aaaa6d00-0000-4000-8000-000000000002'::uuid, 'aal1', 2000,
        'Phase 6D Client', 'individual', NULL, NULL,
        '+254700000099', 'p6d-client@example.test', NULL, NULL, NULL,
        'v1:testiv:testtag:testcipher', '****5678', 'v1:piniv:pintag:pincipher', 'P******9K'
      )
    )
    SELECT
      (management_private.read_client_pii(
        'aaaa6d00-0000-4000-8000-000000000002'::uuid, 'aal1', 2000,
        (SELECT id FROM inserted)
      ))->>'id_number_masked' = '****5678'
  ),
  '1. register_client & read_client_pii succeed with column-level grants on encrypted columns'
);

-- 2. list_payment_purpose_categories returns zero duplicate labels for civil_litigation
SELECT is(
  (
    SELECT count(*)::integer - count(DISTINCT lower(trim(label)))::integer
    FROM management_private.list_payment_purpose_categories(
      'aaaa6d00-0000-4000-8000-000000000002'::uuid, 'aal1', 2000, 'civil_litigation'
    )
  ),
  0,
  '2. list_payment_purpose_categories returns zero duplicate labels for civil_litigation'
);

-- 3. list_payment_purpose_categories returns zero duplicate labels for criminal_litigation & conveyancing
SELECT is(
  (
    SELECT
      (
        SELECT count(*)::integer - count(DISTINCT lower(trim(label)))::integer
        FROM management_private.list_payment_purpose_categories(
          'aaaa6d00-0000-4000-8000-000000000002'::uuid, 'aal1', 2000, 'criminal_litigation'
        )
      ) + (
        SELECT count(*)::integer - count(DISTINCT lower(trim(label)))::integer
        FROM management_private.list_payment_purpose_categories(
          'aaaa6d00-0000-4000-8000-000000000002'::uuid, 'aal1', 2000, 'conveyancing'
        )
      )
  ),
  0,
  '3. list_payment_purpose_categories returns zero duplicate labels for criminal_litigation & conveyancing'
);

-- 4. firm_letterhead_details reflects app_settings firm_name
SELECT is(
  (management_private.read_court_diary_report(
    'aaaa6d00-0000-4000-8000-000000000002'::uuid, 'aal1', 2000, NULL, NULL, NULL
  )->'letterhead'->>'firm_name'),
  'C & E Law LLP Verified',
  '4. firm_letterhead_details reads firm_name from public.app_settings'
);

-- 5. email_reminders has no permissive FOR ALL policy left
RESET ROLE;
SELECT is(
  (
    SELECT count(*)::integer
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'management_private'
      AND tablename = 'email_reminders'
      AND cmd = 'ALL'
  ),
  0,
  '5. management_private.email_reminders has no FOR ALL policy overriding SELECT RLS'
);

SELECT * FROM finish();
ROLLBACK;
