CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(23);

INSERT INTO auth.users (
  id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
  ('22222222-2222-4222-8222-222222222201', 'authenticated', 'authenticated', 'p2-admin@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase2 Admin"}', now(), now()),
  ('22222222-2222-4222-8222-222222222202', 'authenticated', 'authenticated', 'p2-lawyer1@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase2 Lawyer 1"}', now(), now()),
  ('22222222-2222-4222-8222-222222222203', 'authenticated', 'authenticated', 'p2-lawyer2@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase2 Lawyer 2"}', now(), now()),
  ('22222222-2222-4222-8222-222222222204', 'authenticated', 'authenticated', 'p2-secretary@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Phase2 Secretary"}', now(), now());

UPDATE public.profiles
SET account_status = 'active', is_active = true
WHERE id IN (
  '22222222-2222-4222-8222-222222222201',
  '22222222-2222-4222-8222-222222222202',
  '22222222-2222-4222-8222-222222222203',
  '22222222-2222-4222-8222-222222222204'
);

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('22222222-2222-4222-8222-222222222201', 'admin'),
  ('22222222-2222-4222-8222-222222222202', 'advocate'),
  ('22222222-2222-4222-8222-222222222203', 'advocate'),
  ('22222222-2222-4222-8222-222222222204', 'secretary');

INSERT INTO management_private.matter_stage_catalog (matter_type, stage_code, display_order, label)
VALUES
  ('litigation', 'client_consultation', 1, 'Client Consultation'),
  ('litigation', 'pleadings_preparation', 2, 'Pleadings Preparation');

DO $$
BEGIN
  EXECUTE format('GRANT management_staging_login TO %I', current_user);
END $$;
GRANT USAGE ON SCHEMA extensions TO management_staging_login;
ALTER ROLE management_staging_login LOGIN;
SET LOCAL ROLE management_staging_login;

SELECT throws_ok(
  $$SELECT * FROM public.matters$$,
  '42501',
  'permission denied for table matters',
  'restricted login cannot bypass scoped functions to select matters directly'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222201'::uuid, 'aal1', 2000, NULL, NULL)),
  0,
  'admin at AAL1 can read matter register when optional MFA is disabled'
);

SELECT is(
  (SELECT management_private.set_my_mfa_enabled('22222222-2222-4222-8222-222222222201'::uuid, 'aal1', 2000, true)),
  true,
  'admin can enable personal MFA'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222201'::uuid, 'aal1', 2000, NULL, NULL)$$,
  '42501',
  'Fresh MFA verification is required.',
  'admin at AAL1 cannot read matter register once MFA is enabled'
);

SELECT is(
  (SELECT management_private.set_my_mfa_enabled('22222222-2222-4222-8222-222222222201'::uuid, 'aal2', 2000, false)),
  false,
  'admin with fresh AAL2 can turn off personal MFA'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.register_client(
    '22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000,
    'Client Alpha', 'individual', 'ID-1001', NULL, '+254700000001', 'alpha@example.test', NULL, NULL, NULL
  )),
  1,
  'lawyer 1 can register a client'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.register_client(
    '22222222-2222-4222-8222-222222222204'::uuid, 'aal1', 2000,
    'Client Sec', 'individual', NULL, NULL, NULL, NULL, NULL, NULL, NULL
  )$$,
  '42501',
  'Only lawyers and administrators can register clients.',
  'secretary cannot register clients'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.open_matter_file(
    '22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_workspace_clients('22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000, 'Client Alpha') LIMIT 1),
    'litigation'::public.matter_type,
    'Alpha Civil Claim',
    '22222222-2222-4222-8222-222222222202'::uuid,
    NULL,
    'CIV/001/2026'
  )),
  1,
  'lawyer 1 can open a litigation file with external court number'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000, NULL, NULL)),
  1,
  'lawyer 1 sees their own file'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222203'::uuid, 'aal1', 2000, NULL, NULL)),
  0,
  'lawyer 2 cannot see lawyer 1 files'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222204'::uuid, 'aal1', 2000, NULL, NULL)),
  0,
  'secretary has zero default file access'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222201'::uuid, 'aal2', 2000, NULL, '22222222-2222-4222-8222-222222222202'::uuid)),
  1,
  'admin at AAL2 can inspect lawyer 1 workspace'
);

SELECT is(
  (SELECT new_stage FROM management_private.advance_matter_stage(
    '22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    NULL,
    'client_consultation',
    'Initial consultation completed',
    NULL,
    'aaaa2222-2222-4222-8222-222222222201'::uuid
  )),
  'client_consultation',
  'lawyer 1 can advance stage using configured catalog'
);

SELECT is(
  (SELECT new_stage FROM management_private.advance_matter_stage(
    '22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    NULL,
    'client_consultation',
    'Initial consultation completed',
    NULL,
    'aaaa2222-2222-4222-8222-222222222201'::uuid
  )),
  'client_consultation',
  'replaying advance_matter_stage with identical request id is idempotent'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.advance_matter_stage(
    '22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    NULL,
    'pleadings_preparation',
    'Stale expected stage',
    NULL,
    'aaaa2222-2222-4222-8222-222222222202'::uuid
  )$$,
  '40001',
  'Matter stage changed; refresh before retrying.',
  'stale expected stage is rejected by optimistic concurrency guard'
);

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_matter_stage_history(
    '22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1)
  )),
  2,
  'stage history records file_opened and stage_advanced entries'
);

SELECT is(
  (SELECT name FROM management_private.record_matter_document(
    '22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000,
    'bbbb2222-2222-4222-8222-222222222201'::uuid,
    (SELECT id FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'plaint.pdf',
    'matters/' || (SELECT id FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1)::text || '/bbbb2222-2222-4222-8222-222222222201.pdf',
    'pleading',
    'application/pdf',
    1024
  )),
  'plaint.pdf',
  'lawyer 1 can record authorized private file document metadata'
);

SELECT is(
  (SELECT name FROM management_private.record_matter_document(
    '22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000,
    'bbbb2222-2222-4222-8222-222222222202'::uuid,
    (SELECT id FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1),
    'mpesa-receipt.png',
    'payments/' || (SELECT id FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1)::text || '/bbbb2222-2222-4222-8222-222222222202.png',
    'financial_evidence',
    'image/png',
    2048
  )),
  'mpesa-receipt.png',
  'lawyer 1 can record financial_evidence document under payments prefix'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.authorize_matter_document_read(
    '22222222-2222-4222-8222-222222222203'::uuid, 'aal1', 2000,
    'bbbb2222-2222-4222-8222-222222222201'::uuid
  )$$,
  '42501',
  'Document is not available to this actor.',
  'lawyer 2 cannot authorize download of lawyer 1 document'
);

SELECT is(
  (SELECT name FROM management_private.authorize_matter_document_read(
    '22222222-2222-4222-8222-222222222202'::uuid, 'aal1', 2000,
    'bbbb2222-2222-4222-8222-222222222201'::uuid
  )),
  'plaint.pdf',
  'lawyer 1 can authorize download of their own document'
);

RESET ROLE;

INSERT INTO management_private.secretary_file_access (
  matter_id, secretary_id, status, invited_by, activated_by, activated_at
)
SELECT
  id,
  '22222222-2222-4222-8222-222222222204'::uuid,
  'active',
  '22222222-2222-4222-8222-222222222202'::uuid,
  '22222222-2222-4222-8222-222222222201'::uuid,
  now()
FROM public.matters
WHERE responsible_advocate = '22222222-2222-4222-8222-222222222202'::uuid
LIMIT 1;

SET LOCAL ROLE management_staging_login;

SELECT is(
  (SELECT count(*)::integer FROM management_private.list_matter_documents(
    '22222222-2222-4222-8222-222222222204'::uuid, 'aal1', 2000,
    (SELECT id FROM management_private.list_matter_register('22222222-2222-4222-8222-222222222204'::uuid, 'aal1', 2000, NULL, NULL) LIMIT 1)
  )),
  1,
  'assigned secretary sees non-financial documents only'
);

SELECT is(
  (SELECT name FROM management_private.authorize_matter_document_read(
    '22222222-2222-4222-8222-222222222204'::uuid, 'aal1', 2000,
    'bbbb2222-2222-4222-8222-222222222201'::uuid
  )),
  'plaint.pdf',
  'assigned secretary can download non-financial matter document'
);

SELECT throws_ok(
  $$SELECT * FROM management_private.authorize_matter_document_read(
    '22222222-2222-4222-8222-222222222204'::uuid, 'aal1', 2000,
    'bbbb2222-2222-4222-8222-222222222202'::uuid
  )$$,
  '42501',
  'Document is not available to this actor.',
  'assigned secretary cannot access financial_evidence documents'
);

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
