-- Phase 6A: File Correction & Administrator Approval System (PDF Section 9)
-- Immutable record versioning, append-only financial reversal+replacement,
-- strict non-self-approval, sole-admin direct amendment guard, and dashboard counters.

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

-- 1. Core tables: correction_requests & record_versions
CREATE TABLE management_private.correction_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  entity_type text NOT NULL CHECK (entity_type IN (
    'matter_record',
    'stage_entry',
    'financial_posting',
    'financial_agreement',
    'court_event',
    'court_attendance'
  )),
  entity_id uuid NOT NULL,
  reason text NOT NULL CHECK (length(trim(reason)) >= 5),
  original_snapshot jsonb NOT NULL,
  proposed_changes jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  review_notes text,
  applied_version_id uuid,
  request_id uuid NOT NULL,
  UNIQUE (requested_by, request_id),
  CHECK (reviewed_by IS NULL OR reviewed_by <> requested_by)
);

CREATE INDEX correction_requests_matter_idx
  ON management_private.correction_requests (matter_id, requested_at DESC);
CREATE INDEX correction_requests_status_idx
  ON management_private.correction_requests (status, requested_at DESC);

CREATE TABLE management_private.record_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  version_number integer NOT NULL CHECK (version_number > 0),
  old_snapshot jsonb NOT NULL,
  new_snapshot jsonb NOT NULL,
  change_source text NOT NULL CHECK (change_source IN ('correction_approved', 'admin_direct_amendment')),
  correction_request_id uuid REFERENCES management_private.correction_requests(id) ON DELETE RESTRICT,
  reason text NOT NULL,
  approved_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  approved_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (entity_type, entity_id, version_number)
);

CREATE INDEX record_versions_matter_idx
  ON management_private.record_versions (matter_id, approved_at DESC);

-- 2. Extend financial_postings (reversal + replacement lineage) & financial_agreements (superseded lineage)
DO $$
DECLARE
  chk_name text;
BEGIN
  FOR chk_name IN
    SELECT con.conname
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = 'management_private.financial_postings'::regclass
      AND con.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%entry_kind%'
  LOOP
    EXECUTE format('ALTER TABLE management_private.financial_postings DROP CONSTRAINT IF EXISTS %I', chk_name);
  END LOOP;
END $$;

ALTER TABLE management_private.financial_postings
  ADD CONSTRAINT financial_postings_entry_kind_check
  CHECK (entry_kind IN ('receipt', 'expense', 'refund', 'reversal'));

ALTER TABLE management_private.financial_postings
  ADD COLUMN IF NOT EXISTS supersedes_posting_id uuid REFERENCES management_private.financial_postings(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS reverses_posting_id uuid REFERENCES management_private.financial_postings(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS correction_request_id uuid REFERENCES management_private.correction_requests(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS financial_postings_one_reversal_idx
  ON management_private.financial_postings (reverses_posting_id)
  WHERE reverses_posting_id IS NOT NULL;

ALTER TABLE management_private.financial_agreements
  ADD COLUMN IF NOT EXISTS is_superseded boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS superseded_by_id uuid REFERENCES management_private.financial_agreements(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS correction_request_id uuid REFERENCES management_private.correction_requests(id) ON DELETE RESTRICT;

-- RLS & Grants
ALTER TABLE management_private.correction_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.record_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY management_identity_owner_corrections_read
  ON management_private.correction_requests
  FOR SELECT TO management_identity_owner
  USING (
    management_private.current_actor_is_verified_admin()
    OR requested_by = management_private.current_actor_id()
    OR management_private.is_matter_responsible_advocate(matter_id)
  );

CREATE POLICY management_identity_owner_corrections_insert
  ON management_private.correction_requests
  FOR INSERT TO management_identity_owner
  WITH CHECK (requested_by = management_private.current_actor_id());

CREATE POLICY management_identity_owner_corrections_update
  ON management_private.correction_requests
  FOR UPDATE TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin())
  WITH CHECK (management_private.current_actor_is_verified_admin());

CREATE POLICY management_identity_owner_record_versions_read
  ON management_private.record_versions
  FOR SELECT TO management_identity_owner
  USING (
    management_private.current_actor_is_verified_admin()
    OR management_private.is_matter_responsible_advocate(matter_id)
    OR EXISTS (
      SELECT 1 FROM management_private.secretary_file_access sfa
      WHERE sfa.matter_id = record_versions.matter_id
        AND sfa.secretary_id = management_private.current_actor_id()
        AND sfa.status = 'active'
    )
  );

CREATE POLICY management_identity_owner_record_versions_insert
  ON management_private.record_versions
  FOR INSERT TO management_identity_owner
  WITH CHECK (management_private.current_actor_is_verified_admin());

CREATE POLICY management_identity_owner_financial_agreements_supersede
  ON management_private.financial_agreements
  FOR UPDATE TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin())
  WITH CHECK (management_private.current_actor_is_verified_admin());

CREATE POLICY management_identity_owner_stage_history_amend
  ON management_private.matter_stage_history
  FOR UPDATE TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin())
  WITH CHECK (management_private.current_actor_is_verified_admin());

CREATE POLICY management_identity_owner_attendance_history_amend
  ON management_private.court_attendance_history
  FOR UPDATE TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin())
  WITH CHECK (management_private.current_actor_is_verified_admin());

GRANT SELECT, INSERT, UPDATE ON management_private.correction_requests TO management_identity_owner;
GRANT SELECT, INSERT ON management_private.record_versions TO management_identity_owner;
GRANT UPDATE (is_superseded, superseded_by_id, correction_request_id) ON management_private.financial_agreements TO management_identity_owner;
GRANT UPDATE (title, notes) ON public.matters TO management_identity_owner;
GRANT UPDATE (previous_stage, new_stage, description) ON management_private.matter_stage_history TO management_identity_owner;
GRANT UPDATE (outcome, directions, next_action, note) ON management_private.court_attendance_history TO management_identity_owner;

REVOKE ALL ON management_private.correction_requests, management_private.record_versions
  FROM PUBLIC, anon, authenticated, management_workspace_executor, management_staging_login, management_local_login;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'management_prod_login') THEN
    REVOKE ALL ON management_private.correction_requests, management_private.record_versions FROM management_prod_login;
  END IF;
END $$;

-- 3. Update compute_matter_financial_summary & read_financial_statement for reversals & superseded agreements
CREATE OR REPLACE FUNCTION management_private.compute_matter_financial_summary(_matter_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
  WITH agg AS (
    SELECT
      coalesce(sum(fa.amount), 0)::numeric(14,2) AS total_billed,
      coalesce(sum(fa.amount) FILTER (WHERE fa.fund_class = 'legal_fee'), 0)::numeric(14,2) AS legal_fees_billed,
      coalesce(sum(fa.amount) FILTER (WHERE fa.fund_class = 'client_funds'), 0)::numeric(14,2) AS client_funds_billed,
      coalesce(sum(fa.amount) FILTER (WHERE fa.fund_class = 'third_party_disbursement'), 0)::numeric(14,2) AS third_party_billed
    FROM management_private.financial_agreements fa
    WHERE fa.matter_id = _matter_id
      AND NOT fa.is_superseded
  ),
  postings_enriched AS (
    SELECT
      fp.id,
      fp.entry_kind,
      fp.fund_class,
      fp.amount,
      fp.method,
      ver.outcome AS verification_outcome,
      (fp.method <> 'cheque' OR ver.outcome = 'cleared') AS is_cleared,
      (fp.method = 'cheque' AND ver.outcome IS NULL) AS is_pending_cheque,
      (coalesce(ver.outcome, '') = 'rejected') AS is_rejected
    FROM management_private.financial_postings fp
    LEFT JOIN LATERAL (
      SELECT ev.outcome
      FROM management_private.financial_verification_events ev
      WHERE ev.posting_id = fp.id
      ORDER BY ev.occurred_at DESC
      LIMIT 1
    ) ver ON true
    WHERE fp.matter_id = _matter_id
      AND fp.entry_kind <> 'reversal'
      AND NOT EXISTS (
        SELECT 1 FROM management_private.financial_postings rev
        WHERE rev.reverses_posting_id = fp.id
      )
  ),
  ledger AS (
    SELECT
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'receipt' AND is_cleared), 0)::numeric(14,2) AS total_received,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'receipt' AND fund_class = 'legal_fee' AND is_cleared), 0)::numeric(14,2) AS legal_fees_received,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'receipt' AND fund_class = 'client_funds' AND is_cleared), 0)::numeric(14,2) AS client_funds_received,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'receipt' AND fund_class = 'third_party_disbursement' AND is_cleared), 0)::numeric(14,2) AS third_party_received,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'expense' AND NOT is_rejected), 0)::numeric(14,2) AS expenses,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'expense' AND fund_class = 'legal_fee' AND NOT is_rejected), 0)::numeric(14,2) AS legal_fee_expenses,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'expense' AND fund_class = 'client_funds' AND NOT is_rejected), 0)::numeric(14,2) AS client_funds_expenses,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'expense' AND fund_class = 'third_party_disbursement' AND NOT is_rejected), 0)::numeric(14,2) AS third_party_expenses,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'refund' AND NOT is_rejected), 0)::numeric(14,2) AS total_refunds,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'refund' AND fund_class = 'legal_fee' AND NOT is_rejected), 0)::numeric(14,2) AS legal_fee_refunds,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'refund' AND fund_class = 'client_funds' AND NOT is_rejected), 0)::numeric(14,2) AS client_funds_refunds,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'refund' AND fund_class = 'third_party_disbursement' AND NOT is_rejected), 0)::numeric(14,2) AS third_party_refunds,
      coalesce(sum(amount) FILTER (WHERE is_pending_cheque), 0)::numeric(14,2) AS pending_cheque_amount
    FROM postings_enriched
  )
  SELECT jsonb_build_object(
    'financial_status', CASE
      WHEN agg.legal_fees_billed = 0 AND (ledger.legal_fees_received - ledger.legal_fee_refunds) = 0 THEN 'NOT BILLED'
      WHEN (ledger.legal_fees_received - ledger.legal_fee_refunds) > agg.legal_fees_billed THEN 'REFUND PENDING'
      WHEN agg.legal_fees_billed > 0 AND (ledger.legal_fees_received - ledger.legal_fee_refunds) = agg.legal_fees_billed THEN 'PAID IN FULL'
      WHEN (ledger.legal_fees_received - ledger.legal_fee_refunds) > 0 THEN 'PARTIALLY PAID'
      ELSE 'OUTSTANDING'
    END,
    'legal_fees_billed', agg.legal_fees_billed,
    'legal_fees_received', ledger.legal_fees_received,
    'legal_fee_expenses', ledger.legal_fee_expenses,
    'legal_fee_refunds', ledger.legal_fee_refunds,
    'legal_fees_net_received', (ledger.legal_fees_received - ledger.legal_fee_refunds),
    'legal_fees_outstanding', greatest(agg.legal_fees_billed - (ledger.legal_fees_received - ledger.legal_fee_refunds), 0),
    'client_funds_billed', agg.client_funds_billed,
    'client_funds_received', ledger.client_funds_received,
    'client_funds_expenses', ledger.client_funds_expenses,
    'client_funds_refunds', ledger.client_funds_refunds,
    'client_funds_balance', (ledger.client_funds_received - ledger.client_funds_expenses - ledger.client_funds_refunds),
    'third_party_billed', agg.third_party_billed,
    'third_party_received', ledger.third_party_received,
    'third_party_expenses', ledger.third_party_expenses,
    'third_party_refunds', ledger.third_party_refunds,
    'third_party_balance', (ledger.third_party_received - ledger.third_party_expenses - ledger.third_party_refunds),
    'total_billed', agg.total_billed,
    'total_received', ledger.total_received,
    'expenses', ledger.expenses,
    'total_refunds', ledger.total_refunds,
    'pending_cheque_amount', ledger.pending_cheque_amount,
    'trust_reconciled', (
      (ledger.client_funds_received - ledger.client_funds_expenses - ledger.client_funds_refunds) = 0
      AND (ledger.third_party_received - ledger.third_party_expenses - ledger.third_party_refunds) = 0
      AND ledger.pending_cheque_amount = 0
    )
  )
  FROM agg CROSS JOIN ledger;
$function$;

CREATE OR REPLACE FUNCTION management_private.read_financial_statement(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  matter_info record;
  posting_enabled_flag boolean := false;
  summary_obj jsonb;
  statement jsonb;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot access financial statements.' USING ERRCODE = '42501';
  END IF;
  SELECT
    matter.id,
    matter.matter_number,
    litigation.case_number AS external_case_number,
    matter.title,
    coalesce(cat.label, matter.matter_type::text) AS matter_type,
    coalesce(meta.legal_status, matter.status::text) AS legal_status,
    matter.responsible_advocate,
    client.full_name AS client_name,
    advocate.full_name AS responsible_lawyer_name
  INTO matter_info
  FROM public.matters matter
  JOIN public.clients client ON client.id = matter.client_id
  LEFT JOIN public.litigation_matters litigation ON litigation.matter_id = matter.id
  LEFT JOIN public.profiles advocate ON advocate.id = matter.responsible_advocate
  LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = matter.id
  LEFT JOIN management_private.matter_categories cat ON cat.code = meta.category_code
  WHERE matter.id = _matter_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Financial file is not available to this actor.' USING ERRCODE = '42501';
  END IF;
  IF NOT ('admin' = ANY(actor_roles)) AND matter_info.responsible_advocate <> _actor_id THEN
    RAISE EXCEPTION 'Financial file is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(settings.posting_enabled, false) INTO posting_enabled_flag
  FROM management_private.financial_settings settings WHERE settings.singleton;

  summary_obj := management_private.compute_matter_financial_summary(_matter_id);

  SELECT jsonb_build_object(
    'firm_name', 'C & E Law LLP Advocates',
    'generated_at', statement_time.generated_at,
    'matter_id', matter_info.id,
    'matter_number', matter_info.matter_number,
    'external_case_number', matter_info.external_case_number,
    'matter_title', matter_info.title,
    'matter_type', matter_info.matter_type,
    'legal_status', matter_info.legal_status,
    'financial_status', summary_obj->>'financial_status',
    'trust_reconciled', (summary_obj->>'trust_reconciled')::boolean,
    'fund_class_summaries', jsonb_build_object(
      'legal_fee', jsonb_build_object(
        'billed', (summary_obj->>'legal_fees_billed')::numeric,
        'received', (summary_obj->>'legal_fees_received')::numeric,
        'expenses', (summary_obj->>'legal_fee_expenses')::numeric,
        'refunds', (summary_obj->>'legal_fee_refunds')::numeric,
        'net_received', (summary_obj->>'legal_fees_net_received')::numeric,
        'outstanding', (summary_obj->>'legal_fees_outstanding')::numeric
      ),
      'client_funds', jsonb_build_object(
        'billed', (summary_obj->>'client_funds_billed')::numeric,
        'received', (summary_obj->>'client_funds_received')::numeric,
        'expenses', (summary_obj->>'client_funds_expenses')::numeric,
        'refunds', (summary_obj->>'client_funds_refunds')::numeric,
        'balance', (summary_obj->>'client_funds_balance')::numeric
      ),
      'third_party_disbursement', jsonb_build_object(
        'billed', (summary_obj->>'third_party_billed')::numeric,
        'received', (summary_obj->>'third_party_received')::numeric,
        'expenses', (summary_obj->>'third_party_expenses')::numeric,
        'refunds', (summary_obj->>'third_party_refunds')::numeric,
        'balance', (summary_obj->>'third_party_balance')::numeric
      )
    ),
    'refund_totals', jsonb_build_object(
      'legal_fee_refunds', (summary_obj->>'legal_fee_refunds')::numeric,
      'client_funds_refunds', (summary_obj->>'client_funds_refunds')::numeric,
      'third_party_refunds', (summary_obj->>'third_party_refunds')::numeric,
      'total_refunds', (summary_obj->>'total_refunds')::numeric
    ),
    'client_name', matter_info.client_name,
    'responsible_lawyer_name', matter_info.responsible_lawyer_name,
    'posting_enabled', posting_enabled_flag,
    'agreements', coalesce(agreements.items, '[]'::jsonb),
    'transactions', coalesce(ledger.transactions, '[]'::jsonb),
    'method_breakdown', coalesce(methods.items, '[]'::jsonb),
    'purpose_breakdown', coalesce(purposes.items, '[]'::jsonb),
    'agreement_totals', jsonb_build_object(
      'total_billed', (summary_obj->>'legal_fees_billed')::numeric,
      'total_received', (summary_obj->>'legal_fees_net_received')::numeric,
      'outstanding_balance', (summary_obj->>'legal_fees_outstanding')::numeric,
      'legal_fees_billed', (summary_obj->>'legal_fees_billed')::numeric,
      'client_funds_billed', (summary_obj->>'client_funds_billed')::numeric,
      'third_party_billed', (summary_obj->>'third_party_billed')::numeric
    ),
    'totals', jsonb_build_object(
      'legal_fees_received', (summary_obj->>'legal_fees_received')::numeric,
      'client_funds_received', (summary_obj->>'client_funds_received')::numeric,
      'third_party_received', (summary_obj->>'third_party_received')::numeric,
      'legal_fee_expenses', (summary_obj->>'legal_fee_expenses')::numeric,
      'client_funds_expenses', (summary_obj->>'client_funds_expenses')::numeric,
      'third_party_expenses', (summary_obj->>'third_party_expenses')::numeric,
      'expenses', (summary_obj->>'expenses')::numeric,
      'pending_cheque_amount', (summary_obj->>'pending_cheque_amount')::numeric
    ),
    'legacy_items_unreconciled', true
  ) INTO statement
  FROM (SELECT now() AS generated_at) statement_time
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
      'id', fa.id, 'category_label', fa.category_label, 'description', fa.description,
      'fund_class', fa.fund_class, 'amount', fa.amount, 'attendance_id', fa.attendance_id,
      'recorded_at', fa.recorded_at, 'is_superseded', fa.is_superseded
    ) ORDER BY fa.recorded_at, fa.id) AS items
    FROM management_private.financial_agreements fa
    WHERE fa.matter_id = _matter_id
      AND NOT fa.is_superseded
  ) agreements
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
      'id', posting.id, 'entry_kind', posting.entry_kind, 'purpose', posting.purpose,
      'fund_class', posting.fund_class, 'amount', posting.amount,
      'method', posting.method, 'method_details', posting.method_details,
      'reference', posting.reference, 'transaction_date', posting.transaction_date,
      'recorded_at', posting.recorded_at, 'actor_id', posting.actor_id,
      'actor_name', actor.full_name, 'evidence_document_id', posting.evidence_document_id,
      'verification', verification.outcome,
      'reverses_posting_id', posting.reverses_posting_id,
      'supersedes_posting_id', posting.supersedes_posting_id,
      'is_reversed', EXISTS (
        SELECT 1 FROM management_private.financial_postings rev
        WHERE rev.reverses_posting_id = posting.id
      )
    ) ORDER BY posting.transaction_date, posting.recorded_at, posting.id) AS transactions
    FROM management_private.financial_postings posting
    LEFT JOIN public.profiles actor ON actor.id = posting.actor_id
    LEFT JOIN LATERAL (
      SELECT event.outcome FROM management_private.financial_verification_events event
      WHERE event.posting_id = posting.id ORDER BY event.occurred_at DESC LIMIT 1
    ) verification ON true
    WHERE posting.matter_id = _matter_id
  ) ledger
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('method', sub.method, 'received', sub.received, 'expenses', sub.expenses)) AS items
    FROM (
      SELECT
        posting.method,
        coalesce(sum(posting.amount) FILTER (
          WHERE posting.entry_kind = 'receipt' AND (posting.method <> 'cheque' OR ver.outcome = 'cleared')
        ), 0) AS received,
        coalesce(sum(posting.amount) FILTER (
          WHERE posting.entry_kind IN ('expense', 'refund') AND coalesce(ver.outcome, '') <> 'rejected'
        ), 0) AS expenses
      FROM management_private.financial_postings posting
      LEFT JOIN LATERAL (
        SELECT ev.outcome FROM management_private.financial_verification_events ev
        WHERE ev.posting_id = posting.id ORDER BY ev.occurred_at DESC LIMIT 1
      ) ver ON true
      WHERE posting.matter_id = _matter_id
        AND posting.entry_kind <> 'reversal'
        AND NOT EXISTS (
          SELECT 1 FROM management_private.financial_postings rev
          WHERE rev.reverses_posting_id = posting.id
        )
      GROUP BY posting.method
    ) sub
  ) methods
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('purpose', sub.purpose, 'received', sub.received, 'expenses', sub.expenses)) AS items
    FROM (
      SELECT
        posting.purpose,
        coalesce(sum(posting.amount) FILTER (
          WHERE posting.entry_kind = 'receipt' AND (posting.method <> 'cheque' OR ver.outcome = 'cleared')
        ), 0) AS received,
        coalesce(sum(posting.amount) FILTER (
          WHERE posting.entry_kind IN ('expense', 'refund') AND coalesce(ver.outcome, '') <> 'rejected'
        ), 0) AS expenses
      FROM management_private.financial_postings posting
      LEFT JOIN LATERAL (
        SELECT ev.outcome FROM management_private.financial_verification_events ev
        WHERE ev.posting_id = posting.id ORDER BY ev.occurred_at DESC LIMIT 1
      ) ver ON true
      WHERE posting.matter_id = _matter_id
        AND posting.entry_kind <> 'reversal'
        AND NOT EXISTS (
          SELECT 1 FROM management_private.financial_postings rev
          WHERE rev.reverses_posting_id = posting.id
        )
      GROUP BY posting.purpose
    ) sub
  ) purposes;

  RETURN statement;
END;
$function$;

-- 4. Authoritative snapshot & amendment helpers
CREATE OR REPLACE FUNCTION management_private.capture_entity_snapshot(
  _matter_id uuid, _entity_type text, _entity_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  snap jsonb;
BEGIN
  IF _entity_type = 'matter_record' THEN
    SELECT jsonb_build_object(
      'title', m.title,
      'opposing_party', coalesce(meta.opposing_party, lit.opposing_party),
      'court_or_registry', coalesce(meta.court_or_registry, lit.court_station),
      'brief_description', coalesce(meta.brief_description, m.notes),
      'external_case_number', lit.case_number
    ) INTO snap
    FROM public.matters m
    LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
    LEFT JOIN public.litigation_matters lit ON lit.matter_id = m.id
    WHERE m.id = _matter_id AND _entity_id = _matter_id;

  ELSIF _entity_type = 'stage_entry' THEN
    SELECT jsonb_build_object(
      'previous_stage', sh.previous_stage,
      'new_stage', sh.new_stage,
      'description', sh.description
    ) INTO snap
    FROM management_private.matter_stage_history sh
    WHERE sh.id = _entity_id AND sh.matter_id = _matter_id;

  ELSIF _entity_type = 'financial_posting' THEN
    SELECT jsonb_build_object(
      'entry_kind', fp.entry_kind,
      'purpose', fp.purpose,
      'fund_class', fp.fund_class,
      'amount', fp.amount,
      'method', fp.method,
      'method_details', fp.method_details,
      'reference', fp.reference,
      'transaction_date', fp.transaction_date
    ) INTO snap
    FROM management_private.financial_postings fp
    WHERE fp.id = _entity_id AND fp.matter_id = _matter_id
      AND fp.entry_kind <> 'reversal'
      AND NOT EXISTS (
        SELECT 1 FROM management_private.financial_postings rev WHERE rev.reverses_posting_id = fp.id
      );

  ELSIF _entity_type = 'financial_agreement' THEN
    SELECT jsonb_build_object(
      'category_label', fa.category_label,
      'description', fa.description,
      'fund_class', fa.fund_class,
      'amount', fa.amount
    ) INTO snap
    FROM management_private.financial_agreements fa
    WHERE fa.id = _entity_id AND fa.matter_id = _matter_id AND NOT fa.is_superseded;

  ELSIF _entity_type = 'court_event' THEN
    SELECT jsonb_build_object(
      'scheduled_at', ca.scheduled_at,
      'court', ca.court,
      'venue', ca.venue,
      'purpose', ca.purpose,
      'expected_stage', d.expected_stage,
      'expected_action', d.expected_action
    ) INTO snap
    FROM public.court_attendances ca
    LEFT JOIN management_private.court_diary_event_details d ON d.attendance_id = ca.id
    WHERE ca.id = _entity_id AND ca.matter_id = _matter_id;

  ELSIF _entity_type = 'court_attendance' THEN
    SELECT jsonb_build_object(
      'outcome', cah.outcome,
      'directions', cah.directions,
      'next_action', cah.next_action,
      'note', cah.note
    ) INTO snap
    FROM management_private.court_attendance_history cah
    JOIN public.court_attendances ca ON ca.id = cah.attendance_id
    WHERE cah.id = _entity_id AND ca.matter_id = _matter_id;
  END IF;

  IF snap IS NULL THEN
    RAISE EXCEPTION 'Target record is unavailable or already superseded.' USING ERRCODE = '42501';
  END IF;
  RETURN snap;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.apply_approved_amendment(
  _matter_id uuid,
  _entity_type text,
  _entity_id uuid,
  _proposed_changes jsonb,
  _change_source text,
  _correction_request_id uuid,
  _reason text,
  _approved_by uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  old_snap jsonb;
  new_snap jsonb;
  next_ver integer;
  version_id uuid;
  orig_fp management_private.financial_postings%ROWTYPE;
  new_fp_amount numeric(14,2);
  new_fp_purpose text;
  new_fp_fund text;
  new_fp_method text;
  new_fp_details jsonb;
  new_fp_ref text;
  new_fp_date date;
  rev_hash text;
  rep_hash text;
  orig_fa management_private.financial_agreements%ROWTYPE;
  new_fa_id uuid;
  latest_sh_id uuid;
  old_scheduled timestamptz;
  new_scheduled timestamptz;
BEGIN
  PERFORM pg_catalog.set_config('management.allow_approved_amendment', 'on', true);

  old_snap := management_private.capture_entity_snapshot(_matter_id, _entity_type, _entity_id);
  SELECT coalesce(max(rv.version_number), 0) + 1 INTO next_ver
  FROM management_private.record_versions rv
  WHERE rv.entity_type = _entity_type AND rv.entity_id = _entity_id;

  IF _entity_type = 'matter_record' THEN
    UPDATE public.matters
    SET title = coalesce(nullif(trim(_proposed_changes->>'title'), ''), title),
        notes = CASE WHEN _proposed_changes ? 'brief_description'
          THEN nullif(trim(_proposed_changes->>'brief_description'), '') ELSE notes END
    WHERE id = _matter_id;

    UPDATE management_private.matter_file_metadata
    SET opposing_party = CASE WHEN _proposed_changes ? 'opposing_party'
          THEN nullif(trim(_proposed_changes->>'opposing_party'), '') ELSE opposing_party END,
        court_or_registry = CASE WHEN _proposed_changes ? 'court_or_registry'
          THEN nullif(trim(_proposed_changes->>'court_or_registry'), '') ELSE court_or_registry END,
        brief_description = CASE WHEN _proposed_changes ? 'brief_description'
          THEN nullif(trim(_proposed_changes->>'brief_description'), '') ELSE brief_description END
    WHERE matter_id = _matter_id;

    IF _proposed_changes ? 'external_case_number' THEN
      UPDATE public.litigation_matters
      SET case_number = nullif(trim(_proposed_changes->>'external_case_number'), '')
      WHERE matter_id = _matter_id;
    END IF;

    new_snap := management_private.capture_entity_snapshot(_matter_id, _entity_type, _entity_id);

  ELSIF _entity_type = 'stage_entry' THEN
    UPDATE management_private.matter_stage_history
    SET new_stage = coalesce(nullif(trim(_proposed_changes->>'new_stage'), ''), new_stage),
        description = coalesce(nullif(trim(_proposed_changes->>'description'), ''), description)
    WHERE id = _entity_id AND matter_id = _matter_id;

    SELECT sh.id INTO latest_sh_id
    FROM management_private.matter_stage_history sh
    WHERE sh.matter_id = _matter_id AND sh.new_stage IS NOT NULL
    ORDER BY sh.occurred_at DESC, sh.id DESC LIMIT 1;

    IF latest_sh_id = _entity_id AND _proposed_changes ? 'new_stage' THEN
      UPDATE management_private.matter_stage_state
      SET current_stage = trim(_proposed_changes->>'new_stage'),
          updated_by = _approved_by,
          updated_at = now()
      WHERE matter_id = _matter_id;
    END IF;

    new_snap := management_private.capture_entity_snapshot(_matter_id, _entity_type, _entity_id);

  ELSIF _entity_type = 'financial_posting' THEN
    SELECT fp.* INTO orig_fp
    FROM management_private.financial_postings fp
    WHERE fp.id = _entity_id AND fp.matter_id = _matter_id FOR UPDATE;

    rev_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(
      'reversal-' || orig_fp.id::text || '-' || now()::text, 'UTF8'
    )), 'hex');

    -- Append-only reversal row preserving original row untouched
    INSERT INTO management_private.financial_postings(
      matter_id, entry_kind, purpose, fund_class, amount, method, method_details,
      reference, evidence_document_id, transaction_date, request_id, request_hash,
      actor_id, reverses_posting_id, correction_request_id
    ) VALUES (
      orig_fp.matter_id, 'reversal',
      left('REVERSAL: ' || orig_fp.purpose, 200),
      orig_fp.fund_class, orig_fp.amount, orig_fp.method, orig_fp.method_details,
      orig_fp.reference, orig_fp.evidence_document_id, orig_fp.transaction_date,
      gen_random_uuid(), rev_hash, _approved_by, orig_fp.id, _correction_request_id
    );

    new_fp_amount := coalesce(nullif(trim(_proposed_changes->>'amount'), '')::numeric(14,2), orig_fp.amount);
    new_fp_purpose := coalesce(nullif(trim(_proposed_changes->>'purpose'), ''), orig_fp.purpose);
    new_fp_fund := coalesce(nullif(trim(_proposed_changes->>'fund_class'), ''), orig_fp.fund_class);
    new_fp_method := coalesce(nullif(trim(_proposed_changes->>'method'), ''), orig_fp.method);
    new_fp_details := CASE WHEN _proposed_changes ? 'method_details'
      THEN _proposed_changes->'method_details' ELSE orig_fp.method_details END;
    new_fp_ref := CASE WHEN _proposed_changes ? 'reference'
      THEN nullif(trim(_proposed_changes->>'reference'), '') ELSE orig_fp.reference END;
    new_fp_date := coalesce(nullif(trim(_proposed_changes->>'transaction_date'), '')::date, orig_fp.transaction_date);

    rep_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(
      'replacement-' || orig_fp.id::text || '-' || now()::text, 'UTF8'
    )), 'hex');

    INSERT INTO management_private.financial_postings(
      matter_id, entry_kind, purpose, fund_class, amount, method, method_details,
      reference, evidence_document_id, transaction_date, request_id, request_hash,
      actor_id, supersedes_posting_id, correction_request_id
    ) VALUES (
      orig_fp.matter_id, orig_fp.entry_kind, new_fp_purpose, new_fp_fund,
      new_fp_amount, new_fp_method, new_fp_details, new_fp_ref,
      orig_fp.evidence_document_id, new_fp_date,
      gen_random_uuid(), rep_hash, _approved_by, orig_fp.id, _correction_request_id
    );

    new_snap := jsonb_build_object(
      'entry_kind', orig_fp.entry_kind,
      'purpose', new_fp_purpose,
      'fund_class', new_fp_fund,
      'amount', new_fp_amount,
      'method', new_fp_method,
      'method_details', new_fp_details,
      'reference', new_fp_ref,
      'transaction_date', new_fp_date
    );

  ELSIF _entity_type = 'financial_agreement' THEN
    SELECT fa.* INTO orig_fa
    FROM management_private.financial_agreements fa
    WHERE fa.id = _entity_id AND fa.matter_id = _matter_id FOR UPDATE;

    INSERT INTO management_private.financial_agreements(
      matter_id, category_label, description, fund_class, amount, attendance_id,
      request_id, actor_id, correction_request_id
    ) VALUES (
      orig_fa.matter_id,
      coalesce(nullif(trim(_proposed_changes->>'category_label'), ''), orig_fa.category_label),
      coalesce(nullif(trim(_proposed_changes->>'description'), ''), orig_fa.description),
      coalesce(nullif(trim(_proposed_changes->>'fund_class'), ''), orig_fa.fund_class),
      coalesce(nullif(trim(_proposed_changes->>'amount'), '')::numeric(14,2), orig_fa.amount),
      orig_fa.attendance_id,
      gen_random_uuid(),
      _approved_by,
      _correction_request_id
    ) RETURNING id INTO new_fa_id;

    UPDATE management_private.financial_agreements
    SET is_superseded = true,
        superseded_by_id = new_fa_id,
        correction_request_id = _correction_request_id
    WHERE id = orig_fa.id;

    new_snap := management_private.capture_entity_snapshot(_matter_id, 'financial_agreement', new_fa_id);

  ELSIF _entity_type = 'court_event' THEN
    SELECT ca.scheduled_at INTO old_scheduled
    FROM public.court_attendances ca WHERE ca.id = _entity_id AND ca.matter_id = _matter_id;

    new_scheduled := coalesce(nullif(trim(_proposed_changes->>'scheduled_at'), '')::timestamptz, old_scheduled);

    UPDATE public.court_attendances
    SET scheduled_at = new_scheduled,
        court = CASE WHEN _proposed_changes ? 'court' THEN nullif(trim(_proposed_changes->>'court'), '') ELSE court END,
        venue = CASE WHEN _proposed_changes ? 'venue' THEN nullif(trim(_proposed_changes->>'venue'), '') ELSE venue END,
        purpose = coalesce(nullif(trim(_proposed_changes->>'purpose'), ''), purpose)
    WHERE id = _entity_id AND matter_id = _matter_id;

    UPDATE management_private.court_diary_event_details
    SET expected_stage = CASE WHEN _proposed_changes ? 'expected_stage'
          THEN nullif(trim(_proposed_changes->>'expected_stage'), '') ELSE expected_stage END,
        expected_action = coalesce(nullif(trim(_proposed_changes->>'expected_action'), ''), expected_action)
    WHERE attendance_id = _entity_id;

    IF new_scheduled IS DISTINCT FROM old_scheduled THEN
      PERFORM management_private.sync_court_event_reminders(_entity_id, _change_source);
    END IF;

    new_snap := management_private.capture_entity_snapshot(_matter_id, _entity_type, _entity_id);

  ELSIF _entity_type = 'court_attendance' THEN
    UPDATE management_private.court_attendance_history
    SET outcome = coalesce(nullif(trim(_proposed_changes->>'outcome'), ''), outcome),
        directions = CASE WHEN _proposed_changes ? 'directions'
          THEN nullif(trim(_proposed_changes->>'directions'), '') ELSE directions END,
        next_action = CASE WHEN _proposed_changes ? 'next_action'
          THEN nullif(trim(_proposed_changes->>'next_action'), '') ELSE next_action END,
        note = coalesce(nullif(trim(_proposed_changes->>'note'), ''), note)
    WHERE id = _entity_id;

    new_snap := management_private.capture_entity_snapshot(_matter_id, _entity_type, _entity_id);
  END IF;

  INSERT INTO management_private.record_versions(
    matter_id, entity_type, entity_id, version_number,
    old_snapshot, new_snapshot, change_source, correction_request_id,
    reason, approved_by
  ) VALUES (
    _matter_id, _entity_type, _entity_id, next_ver,
    old_snap, new_snap, _change_source, _correction_request_id,
    trim(_reason), _approved_by
  ) RETURNING id INTO version_id;

  RETURN version_id;
END;
$function$;

-- 5. Publicly exposed mediated Correction RPCs
CREATE OR REPLACE FUNCTION management_private.get_active_admin_count(
  _actor_id uuid, _aal text, _issued_at bigint
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  admin_cnt integer;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  SELECT count(*)::integer INTO admin_cnt
  FROM public.user_roles ur
  JOIN public.profiles p ON p.id = ur.user_id
  WHERE ur.role::text = 'admin' AND p.is_active AND p.account_status = 'active';
  RETURN coalesce(admin_cnt, 0);
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.submit_correction_request(
  _actor_id uuid, _aal text, _issued_at bigint,
  _matter_id uuid, _entity_type text, _entity_id uuid,
  _reason text, _proposed_changes jsonb, _request_id uuid
)
RETURNS TABLE (id uuid, status text, replayed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  responsible_actor uuid;
  existing_req management_private.correction_requests%ROWTYPE;
  snap jsonb;
  new_id uuid;
  admin_rec record;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF _entity_type NOT IN ('matter_record', 'stage_entry', 'financial_posting', 'financial_agreement', 'court_event', 'court_attendance')
    OR length(trim(coalesce(_reason, ''))) < 5 OR _proposed_changes IS NULL
    OR jsonb_typeof(_proposed_changes) <> 'object' OR _request_id IS NULL THEN
    RAISE EXCEPTION 'Valid record type, correction reason (min 5 chars), proposed changes, and request id are required.' USING ERRCODE = '22023';
  END IF;

  IF 'secretary' = ANY(actor_roles) AND 'admin' <> ALL(actor_roles) AND 'advocate' <> ALL(actor_roles) THEN
    IF _entity_type IN ('financial_posting', 'financial_agreement') THEN
      RAISE EXCEPTION 'Secretaries cannot submit financial correction requests.' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT m.responsible_advocate INTO responsible_actor FROM public.matters m WHERE m.id = _matter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Matter is not available to this actor.' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    'admin' = ANY(actor_roles)
    OR ('advocate' = ANY(actor_roles) AND responsible_actor = _actor_id)
    OR ('secretary' = ANY(actor_roles) AND EXISTS (
      SELECT 1 FROM management_private.secretary_file_access sfa
      WHERE sfa.matter_id = _matter_id AND sfa.secretary_id = _actor_id AND sfa.status = 'active'
    ))
  ) THEN
    RAISE EXCEPTION 'Actor does not have access to request corrections on this file.' USING ERRCODE = '42501';
  END IF;

  SELECT cr.* INTO existing_req
  FROM management_private.correction_requests cr
  WHERE cr.requested_by = _actor_id AND cr.request_id = _request_id;
  IF FOUND THEN
    RETURN QUERY SELECT existing_req.id, existing_req.status, true;
    RETURN;
  END IF;

  snap := management_private.capture_entity_snapshot(_matter_id, _entity_type, _entity_id);

  INSERT INTO management_private.correction_requests(
    matter_id, entity_type, entity_id, reason, original_snapshot,
    proposed_changes, status, requested_by, request_id
  ) VALUES (
    _matter_id, _entity_type, _entity_id, trim(_reason), snap,
    _proposed_changes, 'pending', _actor_id, _request_id
  ) RETURNING management_private.correction_requests.id INTO new_id;

  FOR admin_rec IN
    SELECT p.id FROM public.profiles p
    JOIN public.user_roles ur ON ur.user_id = p.id
    WHERE ur.role::text = 'admin' AND p.is_active AND p.account_status = 'active' AND p.id <> _actor_id
  LOOP
    INSERT INTO management_private.workspace_notifications(
      recipient_id, attendance_history_id, matter_id, notification_type, message
    ) VALUES (
      admin_rec.id, NULL, _matter_id, 'correction_requested',
      format('Correction request (%s) submitted: %s', _entity_type, left(trim(_reason), 140))
    );
  END LOOP;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'correction_requested', _entity_type, _entity_id);

  RETURN QUERY SELECT new_id, 'pending'::text, false;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_correction_requests(
  _actor_id uuid, _aal text, _issued_at bigint,
  _matter_id uuid DEFAULT NULL, _status text DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  matter_id uuid,
  matter_number text,
  matter_title text,
  entity_type text,
  entity_id uuid,
  reason text,
  original_snapshot jsonb,
  proposed_changes jsonb,
  status text,
  requested_by uuid,
  requested_by_name text,
  requested_at timestamptz,
  reviewed_by uuid,
  reviewed_by_name text,
  reviewed_at timestamptz,
  review_notes text,
  applied_version_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  is_sec_only boolean;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  is_sec_only := ('secretary' = ANY(actor_roles) AND 'admin' <> ALL(actor_roles) AND 'advocate' <> ALL(actor_roles));

  RETURN QUERY
    SELECT
      cr.id, cr.matter_id, m.matter_number, m.title,
      cr.entity_type, cr.entity_id, cr.reason,
      cr.original_snapshot, cr.proposed_changes, cr.status,
      cr.requested_by, req_p.full_name, cr.requested_at,
      cr.reviewed_by, rev_p.full_name, cr.reviewed_at,
      cr.review_notes, cr.applied_version_id
    FROM management_private.correction_requests cr
    JOIN public.matters m ON m.id = cr.matter_id
    LEFT JOIN public.profiles req_p ON req_p.id = cr.requested_by
    LEFT JOIN public.profiles rev_p ON rev_p.id = cr.reviewed_by
    WHERE (_matter_id IS NULL OR cr.matter_id = _matter_id)
      AND (_status IS NULL OR cr.status = _status)
      AND (
        'admin' = ANY(actor_roles)
        OR ('advocate' = ANY(actor_roles) AND (m.responsible_advocate = _actor_id OR cr.requested_by = _actor_id))
        OR (is_sec_only AND cr.requested_by = _actor_id AND cr.entity_type NOT IN ('financial_posting', 'financial_agreement'))
      )
    ORDER BY cr.requested_at DESC
    LIMIT 150;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.decide_correction_request(
  _actor_id uuid, _aal text, _issued_at bigint,
  _correction_id uuid, _decision text, _review_notes text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  req management_private.correction_requests%ROWTYPE;
  clean_notes text := nullif(trim(coalesce(_review_notes, '')), '');
  ver_id uuid;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can approve or reject correction requests.' USING ERRCODE = '42501';
  END IF;
  IF _decision NOT IN ('approved', 'rejected') OR clean_notes IS NULL THEN
    RAISE EXCEPTION 'Decision and review notes are required.' USING ERRCODE = '22023';
  END IF;

  SELECT cr.* INTO req
  FROM management_private.correction_requests cr
  WHERE cr.id = _correction_id FOR UPDATE;
  IF NOT FOUND OR req.status <> 'pending' THEN
    RAISE EXCEPTION 'Pending correction request is not available.' USING ERRCODE = '42501';
  END IF;

  IF req.requested_by = _actor_id THEN
    RAISE EXCEPTION 'Users may not approve or reject their own correction request.' USING ERRCODE = '42501';
  END IF;

  IF _decision = 'approved' THEN
    ver_id := management_private.apply_approved_amendment(
      req.matter_id, req.entity_type, req.entity_id,
      req.proposed_changes, 'correction_approved', req.id,
      req.reason || ' — Admin note: ' || clean_notes, _actor_id
    );
  END IF;

  UPDATE management_private.correction_requests
  SET status = _decision,
      reviewed_by = _actor_id,
      reviewed_at = now(),
      review_notes = clean_notes,
      applied_version_id = ver_id
  WHERE id = _correction_id;

  INSERT INTO management_private.workspace_notifications(
    recipient_id, attendance_history_id, matter_id, notification_type, message
  ) VALUES (
    req.requested_by, NULL, req.matter_id, 'correction_decided',
    format('Correction request (%s) %s: %s', req.entity_type, _decision, clean_notes)
  );

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'correction_' || _decision, req.entity_type, req.entity_id);

  RETURN jsonb_build_object(
    'correction_id', _correction_id,
    'decision', _decision,
    'applied_version_id', ver_id,
    'review_notes', clean_notes
  );
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.admin_direct_amendment(
  _actor_id uuid, _aal text, _issued_at bigint,
  _matter_id uuid, _entity_type text, _entity_id uuid,
  _reason text, _proposed_changes jsonb, _request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  admin_cnt integer;
  ver_id uuid;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can perform direct amendments.' USING ERRCODE = '42501';
  END IF;
  IF _entity_type NOT IN ('matter_record', 'stage_entry', 'financial_posting', 'financial_agreement', 'court_event', 'court_attendance')
    OR length(trim(coalesce(_reason, ''))) < 5 OR _proposed_changes IS NULL
    OR jsonb_typeof(_proposed_changes) <> 'object' OR _request_id IS NULL THEN
    RAISE EXCEPTION 'Valid record type, reason (min 5 chars), proposed changes, and request id are required.' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::integer INTO admin_cnt
  FROM public.user_roles ur
  JOIN public.profiles p ON p.id = ur.user_id
  WHERE ur.role::text = 'admin' AND p.is_active AND p.account_status = 'active';

  IF admin_cnt >= 2 THEN
    RAISE EXCEPTION 'Dual-control required when multiple Administrators are active; submit a Correction Request instead.' USING ERRCODE = '42501';
  END IF;

  ver_id := management_private.apply_approved_amendment(
    _matter_id, _entity_type, _entity_id, _proposed_changes,
    'admin_direct_amendment', NULL, trim(_reason), _actor_id
  );

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'admin_direct_amendment_applied', _entity_type, _entity_id);

  RETURN jsonb_build_object(
    'version_id', ver_id,
    'matter_id', _matter_id,
    'entity_type', _entity_type,
    'entity_id', _entity_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_record_versions(
  _actor_id uuid, _aal text, _issued_at bigint,
  _matter_id uuid, _entity_type text DEFAULT NULL, _entity_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  matter_id uuid,
  entity_type text,
  entity_id uuid,
  version_number integer,
  old_snapshot jsonb,
  new_snapshot jsonb,
  change_source text,
  correction_request_id uuid,
  reason text,
  approved_by uuid,
  approved_by_name text,
  approved_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  is_sec_only boolean;
  responsible_actor uuid;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  is_sec_only := ('secretary' = ANY(actor_roles) AND 'admin' <> ALL(actor_roles) AND 'advocate' <> ALL(actor_roles));

  SELECT m.responsible_advocate INTO responsible_actor FROM public.matters m WHERE m.id = _matter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'File is not available to this actor.' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    'admin' = ANY(actor_roles)
    OR ('advocate' = ANY(actor_roles) AND responsible_actor = _actor_id)
    OR (is_sec_only AND EXISTS (
      SELECT 1 FROM management_private.secretary_file_access sfa
      WHERE sfa.matter_id = _matter_id AND sfa.secretary_id = _actor_id AND sfa.status = 'active'
    ))
  ) THEN
    RAISE EXCEPTION 'Version history is not available for this actor.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT
      rv.id, rv.matter_id, rv.entity_type, rv.entity_id, rv.version_number,
      rv.old_snapshot, rv.new_snapshot, rv.change_source, rv.correction_request_id,
      rv.reason, rv.approved_by, p.full_name, rv.approved_at
    FROM management_private.record_versions rv
    LEFT JOIN public.profiles p ON p.id = rv.approved_by
    WHERE rv.matter_id = _matter_id
      AND (_entity_type IS NULL OR rv.entity_type = _entity_type)
      AND (_entity_id IS NULL OR rv.entity_id = _entity_id)
      AND (NOT is_sec_only OR rv.entity_type NOT IN ('financial_posting', 'financial_agreement'))
    ORDER BY rv.approved_at DESC, rv.version_number DESC
    LIMIT 150;
END;
$function$;

-- 6. Update read_workspace_dashboard to populate live pending_correction_requests + reminder counts
CREATE OR REPLACE FUNCTION management_private.read_workspace_dashboard(
  _actor_id uuid, _aal text, _issued_at bigint, _inspect_lawyer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  target_lawyer_id uuid;
  target_lawyer_name text;
  payload jsonb;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);

  IF _inspect_lawyer_id IS NOT NULL THEN
    IF NOT ('admin' = ANY(actor_roles)) THEN
      RAISE EXCEPTION 'Only administrators can inspect another lawyer portal.' USING ERRCODE = '42501';
    END IF;
    SELECT p.id, p.full_name INTO target_lawyer_id, target_lawyer_name
    FROM public.profiles p
    JOIN public.user_roles ur ON ur.user_id = p.id
    WHERE p.id = _inspect_lawyer_id AND p.is_active AND p.account_status = 'active' AND ur.role::text = 'advocate';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected lawyer portal is unavailable.' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF 'admin' = ANY(actor_roles) AND target_lawyer_id IS NULL THEN
    SELECT jsonb_build_object(
      'role', 'admin',
      'indicators', jsonb_build_object(
        'total_lawyers', (
          SELECT count(*)::integer FROM public.profiles p
          JOIN public.user_roles ur ON ur.user_id = p.id
          WHERE p.is_active AND p.account_status = 'active' AND ur.role::text = 'advocate'
        ),
        'active_matters', (
          SELECT count(*)::integer FROM public.matters m
          LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
          WHERE coalesce(meta.legal_status, m.status::text) IN ('active', 'awaiting_court_action', 'pending', 'pending_opening')
        ),
        'civil_cases', (
          SELECT count(*)::integer FROM public.matters m
          LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
          WHERE meta.category_code = 'civil_litigation'
             OR (meta.category_code IS NULL AND m.matter_type::text = 'litigation')
        ),
        'criminal_cases', (
          SELECT count(*)::integer FROM public.matters m
          JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
          WHERE meta.category_code = 'criminal_litigation'
        ),
        'conveyancing_files', (
          SELECT count(*)::integer FROM public.matters m
          LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
          WHERE meta.category_code = 'conveyancing'
             OR (meta.category_code IS NULL AND m.matter_type::text = 'land')
        ),
        'other_matters', (
          SELECT count(*)::integer FROM public.matters m
          LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
          WHERE coalesce(meta.category_code, '') NOT IN ('civil_litigation', 'criminal_litigation', 'conveyancing')
            AND NOT (meta.category_code IS NULL AND m.matter_type::text IN ('litigation', 'land'))
        ),
        'upcoming_court_appearances', (
          SELECT count(*)::integer FROM public.court_attendances ca
          WHERE ca.scheduled_at >= now() AND coalesce(ca.status, 'scheduled') = 'scheduled'
        ),
        'matters_requiring_attention', (
          SELECT count(DISTINCT m.id)::integer
          FROM public.matters m
          LEFT JOIN management_private.secretary_file_access sfa ON sfa.matter_id = m.id
          LEFT JOIN management_private.secretary_access_requests sar ON sar.access_id = sfa.id AND sar.decision IS NULL
          LEFT JOIN management_private.matter_closure_requests mcr ON mcr.matter_id = m.id AND mcr.status = 'pending'
          LEFT JOIN management_private.correction_requests cr ON cr.matter_id = m.id AND cr.status = 'pending'
          WHERE sfa.status = 'pending' OR sar.id IS NOT NULL OR mcr.id IS NOT NULL OR cr.id IS NOT NULL
        ),
        'closed_files', (
          SELECT count(*)::integer FROM public.matters m
          LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
          WHERE coalesce(meta.legal_status, m.status::text) IN ('concluded', 'closed', 'archived')
        ),
        'total_billed_fees', (
          SELECT coalesce(sum(fa.amount) FILTER (WHERE fa.fund_class = 'legal_fee' AND NOT fa.is_superseded), 0)
          FROM management_private.financial_agreements fa
        ),
        'total_payments_received', (
          SELECT coalesce(sum((management_private.compute_matter_financial_summary(m.id)->>'legal_fees_net_received')::numeric), 0)
          FROM public.matters m
        ),
        'outstanding_balances', (
          SELECT coalesce(sum((management_private.compute_matter_financial_summary(m.id)->>'legal_fees_outstanding')::numeric), 0)
          FROM public.matters m
        ),
        'pending_secretary_approvals', (
          SELECT count(*)::integer FROM management_private.secretary_file_access sfa
          LEFT JOIN management_private.secretary_access_requests sar ON sar.access_id = sfa.id AND sar.decision IS NULL
          WHERE sfa.status = 'pending' OR sar.id IS NOT NULL
        ),
        'pending_lawyer_approvals', (
          SELECT count(*)::integer FROM public.lawyer_applications la WHERE la.status = 'pending'
        ),
        'pending_closure_requests', (
          SELECT count(*)::integer FROM management_private.matter_closure_requests mcr WHERE mcr.status = 'pending'
        ),
        'pending_correction_requests', (
          SELECT count(*)::integer FROM management_private.correction_requests cr WHERE cr.status = 'pending'
        ),
        'failed_reminders', (
          SELECT count(*)::integer FROM management_private.email_reminders er WHERE er.status = 'failed'
        ),
        'upcoming_reminders', (
          SELECT count(*)::integer FROM management_private.email_reminders er WHERE er.status IN ('pending', 'retrying')
        )
      ),
      'lawyers', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'lawyer_id', p.id,
          'lawyer_name', p.full_name,
          'total_active_files', (
            SELECT count(*)::integer FROM public.matters m
            LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
            WHERE m.responsible_advocate = p.id
              AND coalesce(meta.legal_status, m.status::text) IN ('active', 'awaiting_court_action', 'pending', 'pending_opening')
          ),
          'upcoming_court_appearances', (
            SELECT count(*)::integer FROM public.court_attendances ca
            JOIN public.matters m ON m.id = ca.matter_id
            WHERE m.responsible_advocate = p.id
              AND ca.scheduled_at >= now()
              AND coalesce(ca.status, 'scheduled') = 'scheduled'
          ),
          'cases_concluded', (
            SELECT count(*)::integer FROM public.matters m
            LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
            WHERE m.responsible_advocate = p.id
              AND coalesce(meta.legal_status, m.status::text) IN ('concluded', 'closed', 'archived')
          ),
          'outstanding_payments', (
            SELECT coalesce(sum((management_private.compute_matter_financial_summary(m.id)->>'legal_fees_outstanding')::numeric), 0)
            FROM public.matters m WHERE m.responsible_advocate = p.id
          ),
          'recent_activity_at', (
            SELECT max(ae.occurred_at) FROM management_private.audit_events ae
            WHERE ae.actor_id = p.id
          )
        ) ORDER BY p.full_name)
        FROM public.profiles p
        JOIN public.user_roles ur ON ur.user_id = p.id
        WHERE p.is_active AND p.account_status = 'active' AND ur.role::text = 'advocate'
      ), '[]'::jsonb)
    ) INTO payload;

  ELSIF 'advocate' = ANY(actor_roles) OR target_lawyer_id IS NOT NULL THEN
    target_lawyer_id := coalesce(target_lawyer_id, _actor_id);
    SELECT jsonb_build_object(
      'role', 'advocate',
      'inspected_lawyer_id', CASE WHEN 'admin' = ANY(actor_roles) THEN target_lawyer_id ELSE NULL END,
      'inspected_lawyer_name', target_lawyer_name,
      'indicators', jsonb_build_object(
        'active_files', (
          SELECT count(*)::integer FROM public.matters m
          LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
          WHERE m.responsible_advocate = target_lawyer_id
            AND coalesce(meta.legal_status, m.status::text) IN ('active', 'awaiting_court_action', 'pending', 'pending_opening')
        ),
        'upcoming_court_appearances', (
          SELECT count(*)::integer FROM public.court_attendances ca
          JOIN public.matters m ON m.id = ca.matter_id
          WHERE m.responsible_advocate = target_lawyer_id
            AND ca.scheduled_at >= now()
            AND coalesce(ca.status, 'scheduled') = 'scheduled'
        ),
        'total_billed_fees', (
          SELECT coalesce(sum(fa.amount) FILTER (WHERE fa.fund_class = 'legal_fee' AND NOT fa.is_superseded), 0)
          FROM management_private.financial_agreements fa
          JOIN public.matters m ON m.id = fa.matter_id
          WHERE m.responsible_advocate = target_lawyer_id
        ),
        'total_payments_received', (
          SELECT coalesce(sum((management_private.compute_matter_financial_summary(m.id)->>'legal_fees_net_received')::numeric), 0)
          FROM public.matters m WHERE m.responsible_advocate = target_lawyer_id
        ),
        'outstanding_balances', (
          SELECT coalesce(sum((management_private.compute_matter_financial_summary(m.id)->>'legal_fees_outstanding')::numeric), 0)
          FROM public.matters m WHERE m.responsible_advocate = target_lawyer_id
        ),
        'unread_notifications', (
          SELECT count(*)::integer FROM management_private.workspace_notifications wn
          WHERE wn.recipient_id = target_lawyer_id AND wn.read_at IS NULL
        ),
        'pending_invitations', (
          SELECT count(*)::integer FROM management_private.secretary_file_access sfa
          JOIN public.matters m ON m.id = sfa.matter_id
          WHERE m.responsible_advocate = target_lawyer_id AND sfa.status = 'pending'
        ),
        'upcoming_reminders', (
          SELECT count(*)::integer FROM management_private.email_reminders er
          JOIN public.matters m ON m.id = er.matter_id
          WHERE m.responsible_advocate = target_lawyer_id AND er.status IN ('pending', 'retrying')
        )
      )
    ) INTO payload;

  ELSE
    SELECT jsonb_build_object(
      'role', 'secretary',
      'indicators', jsonb_build_object(
        'assigned_files', (
          SELECT count(*)::integer FROM management_private.secretary_file_access sfa
          WHERE sfa.secretary_id = _actor_id AND sfa.status = 'active'
        ),
        'upcoming_court_appearances', (
          SELECT count(*)::integer FROM public.court_attendances ca
          WHERE ca.scheduled_at >= now() AND coalesce(ca.status, 'scheduled') = 'scheduled'
        ),
        'pending_attendance_updates', (
          SELECT count(*)::integer FROM public.court_attendances ca
          WHERE ca.scheduled_at <= now() AND coalesce(ca.status, 'scheduled') = 'scheduled'
        ),
        'pending_invitations', (
          SELECT count(*)::integer FROM management_private.secretary_file_access sfa
          WHERE sfa.secretary_id = _actor_id AND sfa.status = 'pending'
        ),
        'unread_notifications', (
          SELECT count(*)::integer FROM management_private.workspace_notifications wn
          WHERE wn.recipient_id = _actor_id AND wn.read_at IS NULL
        )
      )
    ) INTO payload;
  END IF;

  RETURN payload;
END;
$function$;

-- Ownership & Grants
ALTER FUNCTION management_private.compute_matter_financial_summary(uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_financial_statement(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.capture_entity_snapshot(uuid, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.apply_approved_amendment(uuid, text, uuid, jsonb, text, uuid, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.get_active_admin_count(uuid, text, bigint) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.submit_correction_request(uuid, text, bigint, uuid, text, uuid, text, jsonb, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_correction_requests(uuid, text, bigint, uuid, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.decide_correction_request(uuid, text, bigint, uuid, text, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.admin_direct_amendment(uuid, text, bigint, uuid, text, uuid, text, jsonb, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_record_versions(uuid, text, bigint, uuid, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_workspace_dashboard(uuid, text, bigint, uuid) OWNER TO management_identity_owner;

REVOKE ALL ON FUNCTION management_private.capture_entity_snapshot(uuid, text, uuid) FROM PUBLIC, anon, authenticated, management_workspace_executor;
REVOKE ALL ON FUNCTION management_private.apply_approved_amendment(uuid, text, uuid, jsonb, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated, management_workspace_executor;
REVOKE ALL ON FUNCTION management_private.get_active_admin_count(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.submit_correction_request(uuid, text, bigint, uuid, text, uuid, text, jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_correction_requests(uuid, text, bigint, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.decide_correction_request(uuid, text, bigint, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.admin_direct_amendment(uuid, text, bigint, uuid, text, uuid, text, jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_record_versions(uuid, text, bigint, uuid, text, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION management_private.capture_entity_snapshot(uuid, text, uuid) TO management_identity_owner;
GRANT EXECUTE ON FUNCTION management_private.apply_approved_amendment(uuid, text, uuid, jsonb, text, uuid, text, uuid) TO management_identity_owner;
GRANT EXECUTE ON FUNCTION management_private.get_active_admin_count(uuid, text, bigint) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.submit_correction_request(uuid, text, bigint, uuid, text, uuid, text, jsonb, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_correction_requests(uuid, text, bigint, uuid, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.decide_correction_request(uuid, text, bigint, uuid, text, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.admin_direct_amendment(uuid, text, bigint, uuid, text, uuid, text, jsonb, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_record_versions(uuid, text, bigint, uuid, text, uuid) TO management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;

NOTIFY pgrst, 'reload schema';
