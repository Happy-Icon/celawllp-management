CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

BEGIN;

SET LOCAL search_path = public, extensions;
SELECT plan(20);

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
  ('11111111-1111-4111-8111-111111111101', 'authenticated', 'authenticated', 'admin@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Test Admin"}', now(), now()),
  ('11111111-1111-4111-8111-111111111102', 'authenticated', 'authenticated', 'active-lawyer@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Active Lawyer"}', now(), now()),
  ('11111111-1111-4111-8111-111111111103', 'authenticated', 'authenticated', 'pending-lawyer@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Pending Lawyer"}', now(), now()),
  ('11111111-1111-4111-8111-111111111104', 'authenticated', 'authenticated', 'suspended-lawyer@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Suspended Lawyer"}', now(), now()),
  ('11111111-1111-4111-8111-111111111105', 'authenticated', 'authenticated', 'legacy-staff@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Legacy Staff"}', now(), now()),
  ('11111111-1111-4111-8111-111111111106', 'authenticated', 'authenticated', 'secretary@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Secretary"}', now(), now()),
  ('11111111-1111-4111-8111-111111111107', 'authenticated', 'authenticated', 'unassigned@example.test', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Unassigned User"}', now(), now());

UPDATE public.profiles SET account_status = 'active', is_active = true
WHERE id IN (
  '11111111-1111-4111-8111-111111111101',
  '11111111-1111-4111-8111-111111111102',
  '11111111-1111-4111-8111-111111111105',
  '11111111-1111-4111-8111-111111111106'
);

UPDATE public.profiles SET account_status = 'suspended', is_active = false
WHERE id = '11111111-1111-4111-8111-111111111104';

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('11111111-1111-4111-8111-111111111101', 'admin'),
  ('11111111-1111-4111-8111-111111111102', 'advocate'),
  ('11111111-1111-4111-8111-111111111103', 'advocate'),
  ('11111111-1111-4111-8111-111111111104', 'advocate'),
  ('11111111-1111-4111-8111-111111111105', 'staff'),
  ('11111111-1111-4111-8111-111111111106', 'secretary');

SELECT is(
  (SELECT count(*)::integer FROM public.user_roles WHERE user_id = '11111111-1111-4111-8111-111111111107'),
  0,
  'new auth users receive no firm role by default'
);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111102', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111102","role":"authenticated","aal":"aal1"}', true);
SELECT is(public.has_role('11111111-1111-4111-8111-111111111102', 'advocate'), true, 'active lawyers retain their assigned role');

SELECT is(public.is_firm_member('11111111-1111-4111-8111-111111111103'), false, 'pending lawyers have no protected membership');
SELECT is(public.is_firm_member('11111111-1111-4111-8111-111111111104'), false, 'suspended lawyers have no protected membership');
SELECT is(public.is_firm_member('11111111-1111-4111-8111-111111111105'), false, 'legacy staff do not retain firm-wide membership');
SELECT is(public.is_firm_member('11111111-1111-4111-8111-111111111106'), false, 'secretaries have no protected membership before file-scoped handlers');

SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111101', true);
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111101","role":"authenticated","aal":"aal1"}', true);
SELECT is(public.has_role('11111111-1111-4111-8111-111111111101', 'admin'), true, 'administrator role is available at AAL1 when optional MFA is disabled');
SELECT is(public.has_firm_wide_access('11111111-1111-4111-8111-111111111101'), true, 'firm-wide access is available at AAL1 when optional MFA is disabled');

RESET ROLE;
UPDATE public.profiles SET mfa_enabled = true WHERE id = '11111111-1111-4111-8111-111111111101';
SET LOCAL ROLE authenticated;

SELECT is(public.has_role('11111111-1111-4111-8111-111111111101', 'admin'), false, 'administrator role is denied at AAL1 when MFA is enabled');
SELECT is(public.has_firm_wide_access('11111111-1111-4111-8111-111111111101'), false, 'firm-wide access is denied at AAL1 when MFA is enabled');
SELECT throws_ok(
  $$SELECT public.set_user_role('11111111-1111-4111-8111-111111111105', 'secretary'::public.app_role)$$,
  'P0001',
  'Only administrators with verified MFA can change user roles.',
  'role changes are denied to an administrator at AAL1 when MFA is enabled'
);

SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111101","role":"authenticated","aal":"aal2","iat":2000}', true);
SELECT is(public.has_role('11111111-1111-4111-8111-111111111101', 'admin'), true, 'administrator role is available at AAL2');
SELECT is(public.has_firm_wide_access('11111111-1111-4111-8111-111111111101'), true, 'firm-wide access requires and accepts AAL2');
SELECT throws_ok(
  $$SELECT public.set_user_account_status('11111111-1111-4111-8111-111111111101', 'suspended')$$,
  'P0001',
  'You cannot suspend your own account.',
  'administrator cannot self-suspend through the account-status operation'
);
SELECT throws_ok(
  $$SELECT public.set_user_account_status('11111111-1111-4111-8111-111111111107', 'active')$$,
  'P0001',
  'An account cannot be activated without an assigned firm role.',
  'roleless applicants cannot be activated through staff management'
);

RESET ROLE;
UPDATE public.profiles
SET admin_mfa_recovery_pending = true, admin_mfa_verified_after = to_timestamp(3000)
WHERE id = '11111111-1111-4111-8111-111111111101';
SET LOCAL ROLE authenticated;
SELECT is(public.has_role('11111111-1111-4111-8111-111111111101', 'admin'), false, 'AAL2 token issued before recovery lock cannot access admin data');
SELECT throws_ok(
  $$UPDATE public.profiles SET admin_mfa_recovery_pending = false WHERE id = '11111111-1111-4111-8111-111111111101'$$,
  '42501',
  'permission denied for table profiles',
  'authenticated administrators cannot clear MFA recovery state directly'
);
SELECT throws_ok(
  $$SELECT public.complete_admin_mfa_recovery()$$,
  'P0001',
  'A fresh AAL2 session issued after recovery began is required.',
  'recovery completion rejects a stale AAL2 token'
);
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111101","role":"authenticated","aal":"aal2","iat":3001}', true);
SELECT lives_ok($$SELECT public.complete_admin_mfa_recovery()$$, 'fresh AAL2 token can complete recovery');
SELECT is(public.has_role('11111111-1111-4111-8111-111111111101', 'admin'), true, 'admin access resumes for a fresh AAL2 token after recovery');

SELECT * FROM finish();
ROLLBACK;