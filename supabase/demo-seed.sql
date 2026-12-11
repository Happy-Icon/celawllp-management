-- ============================================================================
-- C & E Law LLP Advocates — Compact Phase 4C/4E Demo & Testing Seed
-- ============================================================================
-- Purpose:
--   Seeds a compact, realistic test dataset across BOTH public.* and
--   management_private.* tables so Admin, Lawyer, and Secretary dashboards,
--   practice category filters, stage workflows, per-file financial ledgers,
--   court diary attendances, consultations, and pending secretary invitations
--   can all be tested end-to-end.
--
-- Safety & Cleanliness:
--   - Every demo row uses deterministic UUIDs prefixed 'd3a00000-...'.
--   - Uses explicit 'DEMO-CL-...' / 'DEMO-...' numbers so your live client and
--     matter sequences are NOT incremented or wasted.
--   - Uses '@example.com' addresses so no real external emails are ever sent.
--   - Does NOT modify auth.users, profiles, user_roles, or app_settings.
--   - Run supabase/demo-cleanup.sql at any time to surgically remove ONLY demo
--     data (including any child transactions you post on demo matters).
--
-- Usage:
--   Paste into Supabase Dashboard -> SQL Editor and click Run.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_admin uuid;
  v_lawyers uuid[];
  v_lawyer_count integer;
  v_l1 uuid;
  v_l2 uuid;
  v_secretary uuid;
  v_today date := (timezone('Africa/Nairobi', now())::date);
  v_now timestamptz := now();

  -- Deterministic Demo Client IDs
  c_kamau constant uuid := 'd3a00000-0001-4000-a000-000000000001';
  c_diani constant uuid := 'd3a00000-0001-4000-a000-000000000002';
  c_bakari constant uuid := 'd3a00000-0001-4000-a000-000000000003';
  c_coastal constant uuid := 'd3a00000-0001-4000-a000-000000000004';
  c_moraa constant uuid := 'd3a00000-0001-4000-a000-000000000005';
  c_otieno constant uuid := 'd3a00000-0001-4000-a000-000000000006';

  -- Deterministic Demo Matter IDs (all 8 Phase 4C categories)
  m_civ constant uuid := 'd3a00000-0002-4000-a000-000000000001';
  m_crm constant uuid := 'd3a00000-0002-4000-a000-000000000002';
  m_cnv constant uuid := 'd3a00000-0002-4000-a000-000000000003';
  m_com constant uuid := 'd3a00000-0002-4000-a000-000000000004';
  m_fam constant uuid := 'd3a00000-0002-4000-a000-000000000005';
  m_emp constant uuid := 'd3a00000-0002-4000-a000-000000000006';
  m_suc constant uuid := 'd3a00000-0002-4000-a000-000000000007';
  m_oth constant uuid := 'd3a00000-0002-4000-a000-000000000008';

  -- Deterministic Attendance IDs
  a_civ_past constant uuid := 'd3a00000-0003-4000-a000-000000000001';
  a_civ_next constant uuid := 'd3a00000-0003-4000-a000-000000000002';
  a_crm_next constant uuid := 'd3a00000-0003-4000-a000-000000000003';
  a_emp_next constant uuid := 'd3a00000-0003-4000-a000-000000000004';

  -- Deterministic Financial Posting IDs
  p_civ_rec1 constant uuid := 'd3a00000-0005-4000-a000-000000000001';
  p_civ_exp1 constant uuid := 'd3a00000-0005-4000-a000-000000000002';
  p_cnv_rec1 constant uuid := 'd3a00000-0005-4000-a000-000000000003';
  p_cnv_rec2 constant uuid := 'd3a00000-0005-4000-a000-000000000004';
  p_com_rec1 constant uuid := 'd3a00000-0005-4000-a000-000000000005';
BEGIN
  IF EXISTS (SELECT 1 FROM public.clients WHERE id::text LIKE 'd3a00000-%')
     OR EXISTS (SELECT 1 FROM public.matters WHERE id::text LIKE 'd3a00000-%') THEN
    RAISE EXCEPTION 'Demo data already exists. Run supabase/demo-cleanup.sql first before re-seeding.';
  END IF;

  -- Discover active admin
  SELECT p.id INTO v_admin
  FROM public.profiles p
  JOIN public.user_roles ur ON ur.user_id = p.id
  WHERE p.is_active = true
    AND p.account_status = 'active'
    AND ur.role = 'admin'
  ORDER BY p.created_at
  LIMIT 1;

  IF v_admin IS NULL THEN
    SELECT p.id INTO v_admin
    FROM public.profiles p
    WHERE p.is_active = true AND p.account_status = 'active'
    ORDER BY p.created_at
    LIMIT 1;
  END IF;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'No active firm user found in public.profiles. Sign in once as Admin before running demo-seed.sql.';
  END IF;

  -- Discover active advocates (fall back to Admin if no separate advocate exists yet)
  SELECT array_agg(p.id ORDER BY p.created_at) INTO v_lawyers
  FROM public.profiles p
  JOIN public.user_roles ur ON ur.user_id = p.id
  WHERE p.is_active = true
    AND p.account_status = 'active'
    AND ur.role::text = 'advocate';

  v_lawyer_count := coalesce(array_length(v_lawyers, 1), 0);
  IF v_lawyer_count = 0 THEN
    v_l1 := v_admin;
    v_l2 := v_admin;
  ELSIF v_lawyer_count = 1 THEN
    v_l1 := v_lawyers[1];
    v_l2 := v_lawyers[1];
  ELSE
    v_l1 := v_lawyers[1];
    v_l2 := v_lawyers[2];
  END IF;

  -- Discover active secretary (optional)
  SELECT p.id INTO v_secretary
  FROM public.profiles p
  JOIN public.user_roles ur ON ur.user_id = p.id
  WHERE p.is_active = true
    AND p.account_status = 'active'
    AND ur.role::text = 'secretary'
  ORDER BY p.created_at
  LIMIT 1;

  -- ==========================================================================
  -- 1. CLIENTS (6 realistic Kenyan individuals & companies)
  -- ==========================================================================
  INSERT INTO public.clients (
    id, client_number, full_name, client_type, id_number, kra_pin,
    phone, email, postal_address, physical_address, notes, created_by
  ) VALUES
    (c_kamau,   'DEMO-CL-001', 'James Mwangi Kamau',         'individual', '24819032', 'A004819032K', '+254 722 310 411', 'j.kamau@example.com',        'P.O. Box 41203-00100, Nairobi', 'Kileleshwa, Nairobi',        'Demo civil & property client.',    v_admin),
    (c_diani,   'DEMO-CL-002', 'Diani Coral Sands Ltd',      'company',    NULL,       'P051908312Q', '+254 711 200 450', 'accounts@diani.example.com', 'P.O. Box 142-80401, Diani',     'Diani Beach Road, Kwale',    'Demo hospitality group.',          v_admin),
    (c_bakari,  'DEMO-CL-003', 'Zainab Ali Bakari',          'individual', '28301944', 'A006301944Z', '+254 734 612 908', 'z.bakari@example.com',       'P.O. Box 90211-80100, Mombasa', 'Ukunda, Kwale',              'Demo family & succession client.', v_admin),
    (c_coastal, 'DEMO-CL-004', 'Coastal Logistics Group Ltd','company',    NULL,       'P052319004R', '+254 720 441 900', 'legal@coastal.example.com',  'P.O. Box 88012-80100, Mombasa', 'Nyali Centre, Mombasa',      'Demo commercial & labour client.', v_admin),
    (c_moraa,   'DEMO-CL-005', 'Mercy Moraa Nyambane',       'individual', '30992104', 'A008992104X', '+254 705 991 340', 'm.nyambane@example.com',     'P.O. Box 4512-00100, Nairobi',  'Parklands, Nairobi',         'Demo criminal defence brief.',     v_admin),
    (c_otieno,  'DEMO-CL-006', 'David Ochieng Otieno',       'individual', '26590211', 'A005190211P', '+254 712 609 344', 'd.otieno@example.com',       'P.O. Box 12904-00200, Nairobi', 'South C, Nairobi',           'Demo concluded advisory file.',    v_admin);

  -- ==========================================================================
  -- 2. MATTERS (8 files covering every Phase 4C practice category)
  -- ==========================================================================
  INSERT INTO public.matters (
    id, matter_number, client_id, matter_type, title, status,
    responsible_advocate, opened_on, closed_on, notes, created_by
  ) VALUES
    (m_civ, 'DEMO-CIV-001', c_kamau,   'litigation',  'Kamau v. Ukunda Holdings Ltd (Boundary Dispute)',   'in_progress', v_l1, v_today - 45, NULL,       'Demo Civil Litigation matter.',    v_admin),
    (m_crm, 'DEMO-CRM-001', c_moraa,   'litigation',  'Republic v. Mercy Moraa (Traffic Appeal)',          'in_progress', v_l2, v_today - 20, NULL,       'Demo Criminal Litigation matter.', v_admin),
    (m_cnv, 'DEMO-CNV-001', c_diani,   'land',        'Transfer of Kwale/Diani Beach Block/418',           'in_progress', v_l1, v_today - 30, NULL,       'Demo Conveyancing matter.',        v_admin),
    (m_com, 'DEMO-COM-001', c_coastal, 'advisory',    'Shareholders Agreement & Fleet Lease Review',       'in_progress', v_l2, v_today - 18, NULL,       'Demo Commercial Law matter.',      v_admin),
    (m_fam, 'DEMO-FAM-001', c_bakari,  'family',      'Bakari Matrimonial Maintenance Application',        'pending',     v_l1, v_today - 10, NULL,       'Demo Family Law matter.',          v_admin),
    (m_emp, 'DEMO-EMP-001', c_coastal, 'litigation',  'ELRC Claim — Ouma v. Coastal Logistics Group Ltd',  'in_progress', v_l2, v_today - 25, NULL,       'Demo Employment & Labour matter.', v_admin),
    (m_suc, 'DEMO-SUC-001', c_bakari,  'family',      'Estate of Late Ali Bakari (Grant of Probate)',      'in_progress', v_l1, v_today - 40, NULL,       'Demo Succession & Probate file.',  v_admin),
    (m_oth, 'DEMO-OTH-001', c_otieno,  'advisory',    'ODPC Data Protection Registration & Audit',         'completed',   v_l2, v_today - 60, v_today - 5,'Demo Other Legal Matters file.',   v_admin);

  -- Domain sub-tables (litigation & conveyancing)
  INSERT INTO public.litigation_matters (
    id, matter_id, case_number, court, court_station, case_category,
    client_role, opposing_party, opposing_advocate, filed_on
  ) VALUES
    ('d3a00000-0010-4000-a000-000000000001', m_civ, 'ELC E042/2026',    'Environment & Land Court',       'Kwale Law Courts',     'Civil ELC',         'Plaintiff',  'Ukunda Holdings Ltd', 'Mwangi & Co Advocates', v_today - 40),
    ('d3a00000-0010-4000-a000-000000000002', m_crm, 'CR.APP E019/2026', 'High Court of Kenya',            'Mombasa High Court',   'Criminal Appeal',   'Appellant',  'Republic (ODPP)',     'State Counsel',         v_today - 18),
    ('d3a00000-0010-4000-a000-000000000003', m_fam, 'FAM E008/2026',    'Chief Magistrate Court',         'Kwale Law Courts',     'Family',            'Applicant',  'Hassan Bakari',       NULL,                    v_today - 8),
    ('d3a00000-0010-4000-a000-000000000004', m_emp, 'ELRC E114/2026',   'Employment & Labour Relations',  'Mombasa ELRC',         'Employment',        'Respondent', 'Kevin Ouma',          'Kilonzo Advocates',     v_today - 22),
    ('d3a00000-0010-4000-a000-000000000005', m_suc, 'SUCC E031/2026',   'High Court Family Division',     'Mombasa High Court',   'Succession',        'Petitioner', NULL,                  NULL,                    v_today - 35);

  INSERT INTO public.land_transactions (
    id, matter_id, transaction_type, parcel_number, location, county,
    acreage, consideration, counterparty, title_status
  ) VALUES
    ('d3a00000-0011-4000-a000-000000000001', m_cnv, 'sale', 'Kwale/Diani Beach Block/418', 'Diani Beach', 'Kwale', '0.85 Acres', 18500000.00, 'Bahari Ridge Ventures Ltd', 'lodged');

  -- ==========================================================================
  -- 3. MEDIATED FILE METADATA & WORKFLOW STAGES (Phase 2 / 4C)
  -- ==========================================================================
  INSERT INTO management_private.matter_file_metadata (
    matter_id, category_code, opposing_party, court_or_registry, brief_description, legal_status
  ) VALUES
    (m_civ, 'civil_litigation',    'Ukunda Holdings Ltd',       'Kwale ELC Registry',       'Injunction & boundary rectification over Plot 418.',       'awaiting_court_action'),
    (m_crm, 'criminal_litigation', 'Republic (ODPP)',           'Mombasa High Court',       'Appeal against sentence & surety bond variation.',          'active'),
    (m_cnv, 'conveyancing',        'Bahari Ridge Ventures Ltd', 'Kwale Land Registry',      'Sale & transfer of leasehold beach plot (KSh 18.5M).',      'active'),
    (m_com, 'commercial_law',      'Pwani Leasing Ltd',         'Company Registry / BRS',   'Fleet master lease & shareholders voting agreement.',      'active'),
    (m_fam, 'family_law',          'Hassan Bakari',             'Kwale Children''s Court',  'Custody & interim maintenance directions.',                'pending_opening'),
    (m_emp, 'employment_labour',   'Kevin Ouma',                'Mombasa ELRC',             'Unfair termination claim & terminal dues defence.',        'awaiting_court_action'),
    (m_suc, 'succession_probate',  NULL,                        'Mombasa Probate Registry', 'Petition for Grant of Letters of Administration.',         'active'),
    (m_oth, 'other_legal_matters', NULL,                        'ODPC Kenya',               'Data controller registration & privacy policy compliance.', 'concluded');

  INSERT INTO management_private.matter_stage_state (
    matter_id, matter_type, current_stage, updated_by, updated_at
  ) VALUES
    (m_civ, 'litigation', 'pre_trial_directions',  v_l1,    v_now - interval '5 days'),
    (m_crm, 'litigation', 'mention',               v_l2,    v_now - interval '3 days'),
    (m_cnv, 'land',       'stamp_duty_assessment', v_l1,    v_now - interval '2 days'),
    (m_com, 'advisory',   'drafting_and_filing',   v_l2,    v_now - interval '4 days'),
    (m_fam, 'family',     'instructions_received', v_l1,    v_now - interval '6 days'),
    (m_emp, 'litigation', 'active_handling',       v_l2,    v_now - interval '7 days'),
    (m_suc, 'family',     'active_handling',       v_l1,    v_now - interval '9 days'),
    (m_oth, 'advisory',   'matter_concluded',      v_l2,    v_now - interval '5 days');

  -- Baseline 'file_opened' stage history (previous_stage & new_stage must be NULL)
  INSERT INTO management_private.matter_stage_history (
    id, matter_id, previous_stage, new_stage, action, description, request_id, actor_id, occurred_at
  ) VALUES
    ('d3a00000-0020-4000-a000-000000000001', m_civ, NULL, NULL, 'file_opened', 'Demo Civil Litigation file opened.',    'd3a00000-0021-4000-a000-000000000001', v_admin, v_now - interval '45 days'),
    ('d3a00000-0020-4000-a000-000000000002', m_crm, NULL, NULL, 'file_opened', 'Demo Criminal Appeal file opened.',     'd3a00000-0021-4000-a000-000000000002', v_admin, v_now - interval '20 days'),
    ('d3a00000-0020-4000-a000-000000000003', m_cnv, NULL, NULL, 'file_opened', 'Demo Conveyancing transfer opened.',    'd3a00000-0021-4000-a000-000000000003', v_admin, v_now - interval '30 days'),
    ('d3a00000-0020-4000-a000-000000000004', m_com, NULL, NULL, 'file_opened', 'Demo Commercial review opened.',        'd3a00000-0021-4000-a000-000000000004', v_admin, v_now - interval '18 days'),
    ('d3a00000-0020-4000-a000-000000000005', m_fam, NULL, NULL, 'file_opened', 'Demo Family application opened.',       'd3a00000-0021-4000-a000-000000000005', v_admin, v_now - interval '10 days'),
    ('d3a00000-0020-4000-a000-000000000006', m_emp, NULL, NULL, 'file_opened', 'Demo Employment claim file opened.',    'd3a00000-0021-4000-a000-000000000006', v_admin, v_now - interval '25 days'),
    ('d3a00000-0020-4000-a000-000000000007', m_suc, NULL, NULL, 'file_opened', 'Demo Succession petition opened.',      'd3a00000-0021-4000-a000-000000000007', v_admin, v_now - interval '40 days'),
    ('d3a00000-0020-4000-a000-000000000008', m_oth, NULL, NULL, 'file_opened', 'Demo Regulatory advisory file opened.', 'd3a00000-0021-4000-a000-000000000008', v_admin, v_now - interval '60 days');

  -- Sample 'stage_advanced' trail
  INSERT INTO management_private.matter_stage_history (
    id, matter_id, previous_stage, new_stage, action, description, request_id, actor_id, occurred_at
  ) VALUES
    ('d3a00000-0020-4000-a000-000000000011', m_civ, 'pleadings_preparation', 'pre_trial_directions',  'stage_advanced', 'Order 11 witness statements & bundle lodged.',  'd3a00000-0021-4000-a000-000000000011', v_l1, v_now - interval '5 days'),
    ('d3a00000-0020-4000-a000-000000000012', m_cnv, 'agreement_execution',   'stamp_duty_assessment', 'stage_advanced', 'Executed transfer submitted to collector for duty.', 'd3a00000-0021-4000-a000-000000000012', v_l1, v_now - interval '2 days'),
    ('d3a00000-0020-4000-a000-000000000013', m_oth, 'active_handling',       'matter_concluded',      'stage_advanced', 'ODPC registration certificate issued to client.',  'd3a00000-0021-4000-a000-000000000013', v_l2, v_now - interval '5 days');

  -- ==========================================================================
  -- 4. FINANCIAL AGREEMENTS & APPEND-ONLY POSTINGS (Phase 3 / 4C)
  -- ==========================================================================
  INSERT INTO management_private.financial_agreements (
    id, matter_id, category_label, description, fund_class, amount, request_id, actor_id, recorded_at
  ) VALUES
    ('d3a00000-0030-4000-a000-000000000001', m_civ, 'Legal fees',            'Agreed litigation instruction fees (ELC E042/2026)',     'legal_fee',                150000.00, 'd3a00000-0031-4000-a000-000000000001', v_l1,    v_now - interval '40 days'),
    ('d3a00000-0030-4000-a000-000000000002', m_civ, 'Filing fees',           'Estimated court filing & service disbursements',          'third_party_disbursement',  18500.00, 'd3a00000-0031-4000-a000-000000000002', v_l1,    v_now - interval '39 days'),
    ('d3a00000-0030-4000-a000-000000000003', m_cnv, 'Legal fees',            'Conveyancing scale fee on KSh 18.5M sale',                'legal_fee',                320000.00, 'd3a00000-0031-4000-a000-000000000003', v_admin, v_now - interval '28 days'),
    ('d3a00000-0030-4000-a000-000000000004', m_cnv, 'Stamp duty',            'Stamp duty & registry completion funds held on account',  'client_funds',             740000.00, 'd3a00000-0031-4000-a000-000000000004', v_admin, v_now - interval '28 days'),
    ('d3a00000-0030-4000-a000-000000000005', m_com, 'Legal fees',            'Commercial drafting & advisory retainer',                 'legal_fee',                 95000.00, 'd3a00000-0031-4000-a000-000000000005', v_l2,    v_now - interval '15 days'),
    ('d3a00000-0030-4000-a000-000000000006', m_emp, 'Legal fees',            'ELRC defence instruction fee',                            'legal_fee',                120000.00, 'd3a00000-0031-4000-a000-000000000006', v_l2,    v_now - interval '20 days'),
    ('d3a00000-0030-4000-a000-000000000007', m_oth, 'Legal fees',            'ODPC compliance & registration fixed fee',                'legal_fee',                 65000.00, 'd3a00000-0031-4000-a000-000000000007', v_l2,    v_now - interval '55 days');

  INSERT INTO management_private.financial_postings (
    id, matter_id, entry_kind, purpose, fund_class, amount,
    method, method_details, reference, request_id, request_hash, actor_id, recorded_at, transaction_date
  ) VALUES
    (
      p_civ_rec1, m_civ, 'receipt', 'Legal fees', 'legal_fee', 85000.00,
      'mpesa', '{"transaction_code":"UJK49201XM","payer_name":"James Mwangi Kamau"}'::jsonb,
      'UJK49201XM', 'd3a00000-0051-4000-a000-000000000001', md5('demo-post-1a') || md5('demo-post-1b'),
      v_l1, v_now - interval '35 days', v_today - 35
    ),
    (
      p_civ_exp1, m_civ, 'expense', 'Filing fees', 'third_party_disbursement', 12400.00,
      'mpesa', '{"transaction_code":"UJK50112RT","payer_name":"Judiciary eFiling"}'::jsonb,
      'CTS-99214', 'd3a00000-0051-4000-a000-000000000002', md5('demo-post-2a') || md5('demo-post-2b'),
      v_l1, v_now - interval '30 days', v_today - 30
    ),
    (
      p_cnv_rec1, m_cnv, 'receipt', 'Stamp duty', 'client_funds', 740000.00,
      'bank_transfer', '{"bank_name":"KCB Bank Kenya","payer_name":"Diani Coral Sands Ltd"}'::jsonb,
      'KCB-RTGS-7712', 'd3a00000-0051-4000-a000-000000000003', md5('demo-post-3a') || md5('demo-post-3b'),
      v_admin, v_now - interval '12 days', v_today - 12
    ),
    (
      p_cnv_rec2, m_cnv, 'receipt', 'Legal fees', 'legal_fee', 200000.00,
      'cheque', '{"cheque_number":"004819","bank_name":"NCBA Bank"}'::jsonb,
      'CHQ-004819', 'd3a00000-0051-4000-a000-000000000004', md5('demo-post-4a') || md5('demo-post-4b'),
      v_l1, v_now - interval '2 days', v_today - 2
    ),
    (
      p_com_rec1, m_com, 'receipt', 'Legal fees', 'legal_fee', 95000.00,
      'bank_transfer', '{"bank_name":"Equity Bank","payer_name":"Coastal Logistics Group Ltd"}'::jsonb,
      'EQ-884210', 'd3a00000-0051-4000-a000-000000000005', md5('demo-post-5a') || md5('demo-post-5b'),
      v_l2, v_now - interval '1 day', v_today - 1
    );

  -- Clear 3 postings; leave p_cnv_rec2 & p_com_rec1 pending verification so Admin can test verification
  INSERT INTO management_private.financial_verification_events (
    id, posting_id, outcome, reason, request_id, actor_id, occurred_at
  ) VALUES
    ('d3a00000-0060-4000-a000-000000000001', p_civ_rec1, 'cleared', 'Confirmed M-Pesa deposit on firm till.',        'd3a00000-0061-4000-a000-000000000001', v_admin, v_now - interval '34 days'),
    ('d3a00000-0060-4000-a000-000000000002', p_civ_exp1, 'cleared', 'Verified Judiciary CTS filing receipt.',        'd3a00000-0061-4000-a000-000000000002', v_admin, v_now - interval '29 days'),
    ('d3a00000-0060-4000-a000-000000000003', p_cnv_rec1, 'cleared', 'Matched KCB client trust RTGS credit advice.',  'd3a00000-0061-4000-a000-000000000003', v_admin, v_now - interval '11 days');

  -- ==========================================================================
  -- 5. COURT DIARY, HISTORY & ATTENDANCE FEE TASKS (Phase 4)
  -- ==========================================================================
  INSERT INTO public.court_attendances (
    id, matter_id, scheduled_at, court, venue, purpose, attending_advocate, status, fee, notes, created_by
  ) VALUES
    (a_civ_past, m_civ, ((v_today - 5)::timestamp + time '09:00') AT TIME ZONE 'Africa/Nairobi',  'Kwale Law Courts',   'Courtroom 1',    'Order 11 Pre-Trial Mention',    v_l1, 'attended',  0, 'Directions given; pre-trial bundle admitted.', v_l1),
    (a_civ_next, m_civ, ((v_today + 3)::timestamp + time '09:00') AT TIME ZONE 'Africa/Nairobi',  'Kwale Law Courts',   'ELC Chamber 2',  'Pre-Trial Conference Hearing',  v_l1, 'scheduled', 0, 'Demo upcoming hearing.',                       v_l1),
    (a_crm_next, m_crm, ((v_today + 7)::timestamp + time '10:30') AT TIME ZONE 'Africa/Nairobi',  'Mombasa High Court', 'Courtroom 4',    'Appeal Directions & Bail Mention', v_l2, 'scheduled', 0, 'Demo criminal mention.',                    v_l2),
    (a_emp_next, m_emp, ((v_today + 14)::timestamp + time '09:30') AT TIME ZONE 'Africa/Nairobi', 'Mombasa ELRC',       'ELRC Court 1',   'Defence Witness Hearing',       v_l2, 'scheduled', 0, 'Demo ELRC hearing.',                           v_l2);

  INSERT INTO management_private.court_diary_event_details (
    attendance_id, expected_stage, expected_action, parent_attendance_id
  ) VALUES
    (a_civ_past, 'pleadings_preparation', 'Confirm service & file Order 11 trial bundle.',        NULL),
    (a_civ_next, 'pre_trial_directions',  'Confirm hearing readiness and call surveyor witness.', a_civ_past),
    (a_crm_next, 'mention',               'Adopt typed proceedings & submit mitigation notes.',   NULL),
    (a_emp_next, 'active_handling',       'Cross-examine Claimant on HR records.',                NULL);

  INSERT INTO management_private.court_diary_schedule_history (
    id, attendance_id, version, scheduled_at, court, venue, purpose,
    expected_stage, expected_action, request_id, request_hash, actor_id, recorded_at
  ) VALUES
    ('d3a00000-0070-4000-a000-000000000001', a_civ_past, 1, ((v_today - 5)::timestamp + time '09:00') AT TIME ZONE 'Africa/Nairobi',  'Kwale Law Courts',   'Courtroom 1',   'Order 11 Pre-Trial Mention',       'pleadings_preparation', 'Confirm service & file trial bundle.', 'd3a00000-0071-4000-a000-000000000001', md5('demo-sched-1a') || md5('demo-sched-1b'), v_l1, v_now - interval '20 days'),
    ('d3a00000-0070-4000-a000-000000000002', a_civ_next, 1, ((v_today + 3)::timestamp + time '09:00') AT TIME ZONE 'Africa/Nairobi',  'Kwale Law Courts',   'ELC Chamber 2', 'Pre-Trial Conference Hearing',     'pre_trial_directions',  'Call surveyor witness.',               'd3a00000-0071-4000-a000-000000000002', md5('demo-sched-2a') || md5('demo-sched-2b'), v_l1, v_now - interval '5 days'),
    ('d3a00000-0070-4000-a000-000000000003', a_crm_next, 1, ((v_today + 7)::timestamp + time '10:30') AT TIME ZONE 'Africa/Nairobi',  'Mombasa High Court', 'Courtroom 4',   'Appeal Directions & Bail Mention', 'mention',               'Submit mitigation notes.',             'd3a00000-0071-4000-a000-000000000003', md5('demo-sched-3a') || md5('demo-sched-3b'), v_l2, v_now - interval '3 days'),
    ('d3a00000-0070-4000-a000-000000000004', a_emp_next, 1, ((v_today + 14)::timestamp + time '09:30') AT TIME ZONE 'Africa/Nairobi', 'Mombasa ELRC',       'ELRC Court 1',  'Defence Witness Hearing',          'active_handling',       'Cross-examine Claimant.',              'd3a00000-0071-4000-a000-000000000004', md5('demo-sched-4a') || md5('demo-sched-4b'), v_l2, v_now - interval '7 days');

  INSERT INTO management_private.court_attendance_history (
    id, attendance_id, outcome, directions, next_action, next_scheduled_at,
    note, follow_up_attendance_id, request_id, request_hash, actor_id, occurred_at
  ) VALUES (
    'd3a00000-0080-4000-a000-000000000001',
    a_civ_past,
    'proceeded',
    'Parties to confirm witness bundle within 7 days.',
    'Pre-Trial Conference Hearing',
    ((v_today + 3)::timestamp + time '09:00') AT TIME ZONE 'Africa/Nairobi',
    'Both advocates present; Order 11 bundle deemed compliant.',
    a_civ_next,
    'd3a00000-0081-4000-a000-000000000001',
    md5('demo-att-hist-1a') || md5('demo-att-hist-1b'),
    v_l1,
    v_now - interval '5 days'
  );

  INSERT INTO management_private.attendance_fee_tasks (
    attendance_id, matter_id, responsible_advocate, created_at, completed_at
  ) VALUES (
    a_civ_past, m_civ, v_l1, v_now - interval '5 days', NULL
  );

  -- ==========================================================================
  -- 6. SECRETARY FILE ACCESS (if an active secretary exists)
  -- ==========================================================================
  IF v_secretary IS NOT NULL THEN
    INSERT INTO management_private.secretary_file_access (
      id, matter_id, secretary_id, status, invited_by, invited_at,
      activated_by, activated_at, invite_request_id, invite_hash,
      decision_request_id, decision_hash, decision_by, decision_at
    ) VALUES (
      'd3a00000-0090-4000-a000-000000000001',
      m_civ,
      v_secretary,
      'active',
      v_l1,
      v_now - interval '6 days',
      v_admin,
      v_now - interval '5 days',
      'd3a00000-0091-4000-a000-000000000001',
      md5('demo-sec-inv-1a') || md5('demo-sec-inv-1b'),
      'd3a00000-0092-4000-a000-000000000001',
      md5('demo-sec-dec-1a') || md5('demo-sec-dec-1b'),
      v_admin,
      v_now - interval '5 days'
    );

    INSERT INTO management_private.secretary_file_access (
      id, matter_id, secretary_id, status, invited_by, invited_at,
      invite_request_id, invite_hash
    ) VALUES (
      'd3a00000-0090-4000-a000-000000000002',
      m_cnv,
      v_secretary,
      'pending',
      v_l1,
      v_now - interval '1 day',
      'd3a00000-0091-4000-a000-000000000002',
      md5('demo-sec-inv-2a') || md5('demo-sec-inv-2b')
    );
  END IF;

  -- ==========================================================================
  -- 7. PUBLIC CONSULTATIONS (future dates >= Nairobi today)
  -- ==========================================================================
  INSERT INTO public.consultations (
    id, client_name, client_email, client_phone, practice_area, practice_area_label,
    preferred_date, preferred_time, notes, status, assigned_advocate,
    converted_client_id, converted_matter_id, confirmed_at
  ) VALUES
    ('d3a00000-00a0-4000-a000-000000000001', 'Peter Kipchoge Cheruiyot', 'p.cheruiyot@example.com', '+254 720 845 119', 'land',       'Conveyancing',        v_today + 2, '10:00 AM', 'Reviewing title deed & spousal consent before purchase.', 'pending',   NULL,  NULL,     NULL,  NULL),
    ('d3a00000-00a0-4000-a000-000000000002', 'Amina Hassan Mohamed',     'a.mohamed@example.com',   '+254 733 512 008', 'advisory',   'Commercial Law',      v_today + 4, '02:00 PM', 'Lease renewal negotiation for Ukunda retail shop.',     'confirmed', v_l2,  NULL,     NULL,  v_now),
    ('d3a00000-00a0-4000-a000-000000000003', 'Zainab Ali Bakari',        'z.bakari@example.com',    '+254 734 612 908', 'family',     'Family Law',          v_today + 1, '11:30 AM', 'Converted to DEMO-FAM-001.',                             'completed', v_l1,  c_bakari, m_fam, v_now - interval '10 days');

  RAISE NOTICE 'Phase 4C Demo Seed complete: 6 clients, 8 matters (all 8 categories), 7 financial agreements, 5 postings (3 cleared, 2 pending), 4 court dates, 3 consultations. Admin=%, L1=%, L2=%, Secretary=%',
    v_admin, v_l1, v_l2, coalesce(v_secretary::text, 'none');
END $$;

COMMIT;
