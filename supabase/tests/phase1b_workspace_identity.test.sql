CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(16);

INSERT INTO auth.users (
  id,
  aud,
  role,
  email,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
VALUES
  ('11111111-1111-4111-8111-111111111201', 'authenticated', 'authenticated', 'phase1b-admin@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Staging Admin"}', now(), now()),
  ('11111111-1111-4111-8111-111111111202', 'authenticated', 'authenticated', 'phase1b-lawyer@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Staging Lawyer"}', now(), now()),
  ('11111111-1111-4111-8111-111111111203', 'authenticated', 'authenticated', 'phase1b-secretary@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Staging Secretary"}', now(), now()),
  ('11111111-1111-4111-8111-111111111204', 'authenticated', 'authenticated', 'phase1b-staff@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Legacy Staff"}', now(), now()),
  ('11111111-1111-4111-8111-111111111205', 'authenticated', 'authenticated', 'phase1b-pending@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Pending Applicant"}', now(), now()),
  ('11111111-1111-4111-8111-111111111206', 'authenticated', 'authenticated', 'phase1b-suspended@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Suspended Lawyer"}', now(), now());

UPDATE public.profiles
SET account_status = 'active', is_active = true
WHERE id IN (
  '11111111-1111-4111-8111-111111111201',
  '11111111-1111-4111-8111-111111111202',
  '11111111-1111-4111-8111-111111111203',
  '11111111-1111-4111-8111-111111111204'
);
UPDATE public.profiles
SET account_status = 'suspended', is_active = false
WHERE id = '11111111-1111-4111-8111-111111111206';

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('11111111-1111-4111-8111-111111111201', 'admin'),
  ('11111111-1111-4111-8111-111111111202', 'advocate'),
  ('11111111-1111-4111-8111-111111111203', 'secretary'),
  ('11111111-1111-4111-8111-111111111204', 'staff'),
  ('11111111-1111-4111-8111-111111111205', 'advocate'),
  ('11111111-1111-4111-8111-111111111206', 'advocate');

SELECT ok(
  NOT (SELECT rolcanlogin OR rolsuper OR rolbypassrls FROM pg_catalog.pg_roles WHERE rolname = 'management_identity_owner'),
  'identity function owner is non-login, non-superuser, and does not bypass RLS'
);
SELECT ok(
  NOT (SELECT rolcanlogin OR rolsuper OR rolbypassrls FROM pg_catalog.pg_roles WHERE rolname = 'management_workspace_executor'),
  'executor role is non-login, non-superuser, and does not bypass RLS'
);
SELECT ok(
  NOT (SELECT rolcanlogin OR rolsuper OR rolbypassrls FROM pg_catalog.pg_roles WHERE rolname = 'management_staging_login'),
  'migration does not create or enable a login or password'
);
SELECT ok(
  pg_catalog.pg_has_role('management_staging_login', 'management_workspace_executor', 'USAGE'),
  'the named login inherits only its executor role grants'
);
SELECT ok(
  pg_catalog.has_function_privilege('management_workspace_executor', 'management_private.read_workspace_identity(uuid)', 'EXECUTE'),
  'executor can invoke the scoped identity read'
);
SELECT ok(
  NOT pg_catalog.has_table_privilege('management_staging_login', 'public.profiles', 'SELECT'),
  'restricted login has no direct profile table read'
);
SELECT ok(
  NOT pg_catalog.has_table_privilege('management_staging_login', 'public.user_roles', 'SELECT'),
  'restricted login has no direct role table read'
);
SELECT ok(
  NOT pg_catalog.has_function_privilege('authenticated', 'management_private.read_workspace_identity(uuid)', 'EXECUTE'),
  'browser authenticated role cannot call the server identity operation'
);

DO $$
BEGIN
  EXECUTE format('GRANT management_staging_login TO %I', current_user);
END $$;
GRANT USAGE ON SCHEMA extensions TO management_staging_login;
ALTER ROLE management_staging_login LOGIN;
SET LOCAL ROLE management_staging_login;
SELECT lives_ok(
  $$SELECT * FROM management_private.read_workspace_identity(NULL::uuid)$$,
  'restricted provisioning probe checks role settings without reading a user'
);
SELECT is(
  (SELECT full_name FROM management_private.read_workspace_identity('11111111-1111-4111-8111-111111111202')),
  'Staging Lawyer',
  'the scoped operation returns the active actor identity'
);
SELECT is(
  (SELECT roles::text FROM management_private.read_workspace_identity('11111111-1111-4111-8111-111111111203')),
  '{secretary}',
  'the scoped operation returns only an allowed secretary role'
);
SELECT is(
  (SELECT count(*)::integer FROM management_private.read_workspace_identity('11111111-1111-4111-8111-111111111204')),
  0,
  'legacy staff role receives no workspace identity'
);
SELECT is(
  (SELECT count(*)::integer FROM management_private.read_workspace_identity('11111111-1111-4111-8111-111111111205')),
  0,
  'pending account receives no workspace identity'
);
SELECT is(
  (SELECT count(*)::integer FROM management_private.read_workspace_identity('11111111-1111-4111-8111-111111111206')),
  0,
  'suspended account receives no workspace identity'
);
SELECT throws_ok(
  $$SELECT * FROM public.profiles$$,
  '42501',
  'permission denied for table profiles',
  'restricted login cannot bypass the scoped read to select profiles'
);
SELECT throws_ok(
  $$SELECT * FROM public.user_roles$$,
  '42501',
  'permission denied for table user_roles',
  'restricted login cannot bypass the scoped read to select roles'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;