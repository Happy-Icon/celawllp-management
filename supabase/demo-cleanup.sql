-- ============================================================================
-- C & E Law LLP Advocates — Phase 4C/4E Surgical Demo Data Cleanup
-- ============================================================================
-- Purpose:
--   Surgically removes ONLY the test data created by supabase/demo-seed.sql
--   (plus any child rows you created while testing on demo clients, matters,
--   attendances, postings, or secretary invitations — in both public.* and
--   management_private.* schemas).
--   Leaves all real firm clients, matters, user profiles, settings, and CMS
--   content untouched.
--
-- Usage:
--   Paste into Supabase Dashboard -> SQL Editor and click Run.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_demo_clients integer;
  v_demo_matters integer;
  v_real_clients integer;
  v_real_matters integer;
BEGIN
  SELECT count(*) INTO v_demo_clients FROM public.clients WHERE id::text LIKE 'd3a00000-%';
  SELECT count(*) INTO v_demo_matters FROM public.matters WHERE id::text LIKE 'd3a00000-%';

  -- 1. Mediated Court Diary notifications, fee tasks, attendance history & schedule details
  DELETE FROM management_private.workspace_notifications wn
  WHERE wn.matter_id::text LIKE 'd3a00000-%'
     OR EXISTS (
       SELECT 1 FROM management_private.court_attendance_history h
       WHERE h.id = wn.attendance_history_id
         AND (h.id::text LIKE 'd3a00000-%' OR h.attendance_id::text LIKE 'd3a00000-%')
     );

  DELETE FROM management_private.attendance_fee_tasks aft
  WHERE aft.matter_id::text LIKE 'd3a00000-%'
     OR aft.attendance_id::text LIKE 'd3a00000-%'
     OR EXISTS (
       SELECT 1 FROM public.court_attendances ca
       WHERE ca.id = aft.attendance_id AND ca.matter_id::text LIKE 'd3a00000-%'
     );

  DELETE FROM management_private.court_attendance_history h
  WHERE h.id::text LIKE 'd3a00000-%'
     OR h.attendance_id::text LIKE 'd3a00000-%'
     OR h.follow_up_attendance_id::text LIKE 'd3a00000-%'
     OR EXISTS (
       SELECT 1 FROM public.court_attendances ca
       WHERE (ca.id = h.attendance_id OR ca.id = h.follow_up_attendance_id)
         AND ca.matter_id::text LIKE 'd3a00000-%'
     );

  DELETE FROM management_private.court_diary_schedule_history sh
  WHERE sh.id::text LIKE 'd3a00000-%'
     OR sh.attendance_id::text LIKE 'd3a00000-%'
     OR EXISTS (
       SELECT 1 FROM public.court_attendances ca
       WHERE ca.id = sh.attendance_id AND ca.matter_id::text LIKE 'd3a00000-%'
     );

  DELETE FROM management_private.court_diary_commands cdc
  WHERE cdc.attendance_id::text LIKE 'd3a00000-%'
     OR EXISTS (
       SELECT 1 FROM public.court_attendances ca
       WHERE ca.id = cdc.attendance_id AND ca.matter_id::text LIKE 'd3a00000-%'
     );

  DELETE FROM management_private.court_diary_event_details cd
  WHERE cd.attendance_id::text LIKE 'd3a00000-%'
     OR cd.parent_attendance_id::text LIKE 'd3a00000-%'
     OR EXISTS (
       SELECT 1 FROM public.court_attendances ca
       WHERE (ca.id = cd.attendance_id OR ca.id = cd.parent_attendance_id)
         AND ca.matter_id::text LIKE 'd3a00000-%'
     );

  -- 2. Mediated Financial Ledgers (verification events before postings)
  DELETE FROM management_private.financial_verification_events fve
  WHERE fve.id::text LIKE 'd3a00000-%'
     OR fve.posting_id::text LIKE 'd3a00000-%'
     OR EXISTS (
       SELECT 1 FROM management_private.financial_postings fp
       WHERE fp.id = fve.posting_id AND fp.matter_id::text LIKE 'd3a00000-%'
     );

  DELETE FROM management_private.financial_postings
  WHERE id::text LIKE 'd3a00000-%'
     OR matter_id::text LIKE 'd3a00000-%';

  DELETE FROM management_private.financial_agreements
  WHERE id::text LIKE 'd3a00000-%'
     OR matter_id::text LIKE 'd3a00000-%'
     OR attendance_id::text LIKE 'd3a00000-%';

  -- 3. Mediated Secretary File Access & Revocation Requests
  DELETE FROM management_private.secretary_access_requests sar
  WHERE EXISTS (
    SELECT 1 FROM management_private.secretary_file_access sfa
    WHERE sfa.id = sar.access_id
      AND (sfa.id::text LIKE 'd3a00000-%' OR sfa.matter_id::text LIKE 'd3a00000-%')
  );

  DELETE FROM management_private.secretary_file_access
  WHERE id::text LIKE 'd3a00000-%'
     OR matter_id::text LIKE 'd3a00000-%';

  -- 4. Mediated Stage History, Stage State & File Metadata
  DELETE FROM management_private.matter_stage_history
  WHERE id::text LIKE 'd3a00000-%'
     OR matter_id::text LIKE 'd3a00000-%';

  DELETE FROM management_private.matter_stage_state
  WHERE matter_id::text LIKE 'd3a00000-%';

  DELETE FROM management_private.matter_file_metadata
  WHERE matter_id::text LIKE 'd3a00000-%';

  -- 5. Legacy / Core Billing, Diary, Documents, Reminders, Consultations & Calendar Sync
  DELETE FROM public.google_calendar_events gce
  WHERE gce.entity_id::text LIKE 'd3a00000-%'
     OR EXISTS (
       SELECT 1 FROM public.court_attendances ca
       WHERE gce.entity_type = 'court_attendance'
         AND ca.id = gce.entity_id
         AND ca.matter_id::text LIKE 'd3a00000-%'
     )
     OR EXISTS (
       SELECT 1 FROM public.reminder_schedules rs
       WHERE gce.entity_type = 'reminder'
         AND rs.id = gce.entity_id
         AND (rs.client_id::text LIKE 'd3a00000-%' OR rs.matter_id::text LIKE 'd3a00000-%')
     );

  DELETE FROM public.payment_allocations pa
  WHERE EXISTS (
    SELECT 1 FROM public.payments p
    WHERE p.id = pa.payment_id
      AND (p.id::text LIKE 'd3a00000-%' OR p.client_id::text LIKE 'd3a00000-%' OR p.matter_id::text LIKE 'd3a00000-%')
  )
  OR EXISTS (
    SELECT 1 FROM public.charges c
    WHERE c.id = pa.charge_id
      AND (c.id::text LIKE 'd3a00000-%' OR c.client_id::text LIKE 'd3a00000-%' OR c.matter_id::text LIKE 'd3a00000-%')
  );

  DELETE FROM public.payments
  WHERE id::text LIKE 'd3a00000-%'
     OR client_id::text LIKE 'd3a00000-%'
     OR matter_id::text LIKE 'd3a00000-%';

  DELETE FROM public.charges
  WHERE id::text LIKE 'd3a00000-%'
     OR client_id::text LIKE 'd3a00000-%'
     OR matter_id::text LIKE 'd3a00000-%'
     OR court_attendance_id::text LIKE 'd3a00000-%'
     OR court_filing_id::text LIKE 'd3a00000-%';

  DELETE FROM public.court_attendances
  WHERE id::text LIKE 'd3a00000-%'
     OR matter_id::text LIKE 'd3a00000-%';

  DELETE FROM public.court_filings
  WHERE id::text LIKE 'd3a00000-%'
     OR matter_id::text LIKE 'd3a00000-%';

  DELETE FROM public.documents
  WHERE client_id::text LIKE 'd3a00000-%'
     OR matter_id::text LIKE 'd3a00000-%';

  DELETE FROM public.reminder_schedules
  WHERE id::text LIKE 'd3a00000-%'
     OR client_id::text LIKE 'd3a00000-%'
     OR matter_id::text LIKE 'd3a00000-%';

  DELETE FROM public.consultations
  WHERE id::text LIKE 'd3a00000-%';

  -- 6. Matters & Clients (matters ON DELETE CASCADE cleans land_transactions, litigation_matters, matter_details)
  DELETE FROM public.matters
  WHERE id::text LIKE 'd3a00000-%'
     OR client_id::text LIKE 'd3a00000-%';

  DELETE FROM public.clients
  WHERE id::text LIKE 'd3a00000-%';

  -- 7. Clean up audit records associated with demo UUIDs
  DELETE FROM management_private.audit_events
  WHERE entity_id::text LIKE 'd3a00000-%';

  DELETE FROM public.audit_logs
  WHERE record_id LIKE 'd3a00000-%'
     OR coalesce(new_data->>'client_id', '') LIKE 'd3a00000-%'
     OR coalesce(new_data->>'matter_id', '') LIKE 'd3a00000-%'
     OR coalesce(new_data->>'payment_id', '') LIKE 'd3a00000-%'
     OR coalesce(new_data->>'charge_id', '') LIKE 'd3a00000-%'
     OR coalesce(new_data->>'court_attendance_id', '') LIKE 'd3a00000-%'
     OR coalesce(new_data->>'court_filing_id', '') LIKE 'd3a00000-%'
     OR coalesce(old_data->>'client_id', '') LIKE 'd3a00000-%'
     OR coalesce(old_data->>'matter_id', '') LIKE 'd3a00000-%'
     OR coalesce(old_data->>'payment_id', '') LIKE 'd3a00000-%'
     OR coalesce(old_data->>'charge_id', '') LIKE 'd3a00000-%'
     OR coalesce(old_data->>'court_attendance_id', '') LIKE 'd3a00000-%'
     OR coalesce(old_data->>'court_filing_id', '') LIKE 'd3a00000-%';

  -- 8. Reset number sequences ONLY if no real clients/matters remain
  SELECT count(*) INTO v_real_clients FROM public.clients;
  SELECT count(*) INTO v_real_matters FROM public.matters;

  IF v_real_clients = 0 THEN
    PERFORM pg_catalog.setval('public.client_number_seq', 1, false);
  END IF;
  IF v_real_matters = 0 THEN
    PERFORM pg_catalog.setval('public.matter_number_seq', 1, false);
  END IF;

  RAISE NOTICE 'Phase 4C Demo cleanup complete: removed % demo clients, % demo matters, and all linked mediated & public test rows. Remaining real clients=%, real matters=%',
    v_demo_clients, v_demo_matters, v_real_clients, v_real_matters;
END $$;

COMMIT;
