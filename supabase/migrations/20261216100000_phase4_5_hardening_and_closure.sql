-- Phase 4.5: Hardening — Financial integrity (fund-class separation, cleared-cheque-only receipts,
-- refund entry kind, posting toggle), Case Closure & Archiving 5-point checklist, Court Diary
-- status/fee-task fixes + Reschedule/Cancel RPCs, and Admin Inspect-Lawyer Portal scoping.

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

-- 1. Financial postings: add 'refund' entry_kind + admin policy toggle for financial_settings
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
  CHECK (entry_kind IN ('receipt', 'expense', 'refund'));

GRANT UPDATE (posting_enabled, enabled_at, approved_by)
  ON management_private.financial_settings TO management_identity_owner;

DROP POLICY IF EXISTS management_identity_owner_financial_settings_update ON management_private.financial_settings;
CREATE POLICY management_identity_owner_financial_settings_update
  ON management_private.financial_settings
  FOR UPDATE TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin())
  WITH CHECK (management_private.current_actor_is_verified_admin());

CREATE OR REPLACE FUNCTION management_private.set_financial_posting_enabled(
  _actor_id uuid, _aal text, _issued_at bigint, _enabled boolean, _reason text
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  actor_name text;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can toggle financial posting.' USING ERRCODE = '42501';
  END IF;
  IF _enabled IS NULL OR length(trim(coalesce(_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'A valid decision and reason are required.' USING ERRCODE = '22023';
  END IF;

  SELECT p.full_name INTO actor_name FROM public.profiles p WHERE p.id = _actor_id;

  UPDATE management_private.financial_settings
  SET posting_enabled = _enabled,
      enabled_at = CASE WHEN _enabled THEN now() ELSE NULL END,
      approved_by = CASE WHEN _enabled THEN coalesce(actor_name, _actor_id::text) || ' — ' || trim(_reason) ELSE NULL END
  WHERE singleton = true;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'financial_posting_policy_updated', 'financial_settings', _actor_id);

  RETURN _enabled;
END;
$function$;

-- 2. Shared financial summary helper (excludes uncleared & rejected cheques, separates fund classes, handles refunds)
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

CREATE OR REPLACE FUNCTION management_private.post_financial_transaction_v2(
  _actor_id uuid, _aal text, _issued_at bigint,
  _matter_id uuid, _entry_kind text, _purpose text, _fund_class text,
  _amount numeric, _method text, _method_details jsonb, _reference text,
  _evidence_document_id uuid, _transaction_date date, _request_id uuid
)
RETURNS TABLE (id uuid, matter_id uuid, recorded_at timestamptz, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  responsible_actor uuid;
  existing_row management_private.financial_postings%ROWTYPE;
  effective_reference text;
  payload_hash text;
  posting_enabled boolean;
  eff_date date := coalesce(_transaction_date, (timezone('Africa/Nairobi', now())::date));
  new_id uuid;
  posted_at timestamptz;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot access financial postings.' USING ERRCODE = '42501';
  END IF;
  SELECT matter.responsible_advocate INTO responsible_actor
  FROM public.matters matter WHERE matter.id = _matter_id;
  IF NOT FOUND OR (NOT ('admin' = ANY(actor_roles)) AND responsible_actor <> _actor_id) THEN
    RAISE EXCEPTION 'Financial file is not available to this actor.' USING ERRCODE = '42501';
  END IF;
  IF _request_id IS NULL OR _amount IS NULL OR _amount <= 0 OR _amount = 'NaN'::numeric
    OR _entry_kind NOT IN ('receipt', 'expense', 'refund')
    OR _fund_class NOT IN ('legal_fee', 'client_funds', 'third_party_disbursement')
    OR _method NOT IN ('mpesa', 'bank_transfer', 'cheque', 'other')
    OR length(trim(coalesce(_purpose, ''))) < 1 OR length(trim(_purpose)) > 200 THEN
    RAISE EXCEPTION 'Financial posting details are invalid.' USING ERRCODE = '22023';
  END IF;

  effective_reference := coalesce(
    nullif(trim(_reference), ''),
    nullif(trim(coalesce(_method_details->>'transaction_code', '')), ''),
    nullif(trim(coalesce(_method_details->>'cheque_number', '')), '')
  );

  IF _method = 'bank_transfer' AND effective_reference IS NULL THEN
    RAISE EXCEPTION 'Bank transaction reference number is required for bank transfers.' USING ERRCODE = '22023';
  END IF;
  IF _method = 'mpesa' AND _evidence_document_id IS NULL THEN
    RAISE EXCEPTION 'M-Pesa transactions require an attached screenshot or receipt document.' USING ERRCODE = '22023';
  END IF;

  IF _evidence_document_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.documents document
    WHERE document.id = _evidence_document_id AND document.matter_id = _matter_id
  ) THEN
    RAISE EXCEPTION 'Evidence is not linked to this file.' USING ERRCODE = '42501';
  END IF;

  payload_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(
    jsonb_build_object(
      'matter_id', _matter_id, 'entry_kind', _entry_kind, 'purpose', trim(_purpose),
      'fund_class', _fund_class, 'amount', _amount::text, 'method', _method,
      'method_details', _method_details, 'reference', effective_reference,
      'evidence_document_id', _evidence_document_id, 'transaction_date', eff_date
    )::text,
    'UTF8'
  )), 'hex');

  SELECT posting.* INTO existing_row
  FROM management_private.financial_postings posting
  WHERE posting.actor_id = _actor_id AND posting.request_id = _request_id;
  IF FOUND THEN
    IF existing_row.request_hash <> payload_hash THEN
      RAISE EXCEPTION 'Request id was already used with different transaction details.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT existing_row.id, existing_row.matter_id, existing_row.recorded_at, true;
    RETURN;
  END IF;

  SELECT settings.posting_enabled INTO posting_enabled
  FROM management_private.financial_settings settings WHERE settings.singleton;
  IF NOT coalesce(posting_enabled, false) THEN
    RAISE EXCEPTION 'Financial posting is disabled pending firm and accountant approval.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO management_private.financial_postings(
    matter_id, entry_kind, purpose, fund_class, amount, method, method_details,
    reference, evidence_document_id, transaction_date, request_id, request_hash, actor_id
  ) VALUES (
    _matter_id, _entry_kind, trim(_purpose), _fund_class, _amount, _method,
    _method_details, effective_reference, _evidence_document_id, eff_date,
    _request_id, payload_hash, _actor_id
  ) RETURNING financial_postings.id, financial_postings.recorded_at
    INTO new_id, posted_at;
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'financial_posted', 'financial_posting', new_id);
  RETURN QUERY SELECT new_id, _matter_id, posted_at, false;
END;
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
      'recorded_at', fa.recorded_at
    ) ORDER BY fa.recorded_at, fa.id) AS items
    FROM management_private.financial_agreements fa
    WHERE fa.matter_id = _matter_id
  ) agreements
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
      'id', posting.id, 'entry_kind', posting.entry_kind, 'purpose', posting.purpose,
      'fund_class', posting.fund_class, 'amount', posting.amount,
      'method', posting.method, 'method_details', posting.method_details,
      'reference', posting.reference, 'transaction_date', posting.transaction_date,
      'recorded_at', posting.recorded_at, 'actor_id', posting.actor_id,
      'actor_name', actor.full_name, 'evidence_document_id', posting.evidence_document_id,
      'verification', verification.outcome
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
      GROUP BY posting.purpose
    ) sub
  ) purposes;

  RETURN statement;
END;
$function$;

DROP FUNCTION IF EXISTS management_private.list_matter_register(uuid, text, bigint, text, uuid);

CREATE OR REPLACE FUNCTION management_private.list_matter_register(
  _actor_id uuid, _aal text, _issued_at bigint, _search text DEFAULT NULL,
  _responsible_advocate uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid, matter_number text, external_case_number text, client_id uuid,
  client_name text, matter_type text, title text, status text,
  responsible_advocate uuid, responsible_lawyer_name text, opened_on date, current_stage text,
  category_code text, category_label text, opposing_party text,
  court_or_registry text, brief_description text, legal_status text, financial_status text
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  can_view_finance boolean;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  can_view_finance := ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles));
  IF _responsible_advocate IS NOT NULL AND NOT ('admin' = ANY(actor_roles))
    AND _responsible_advocate <> _actor_id THEN
    RAISE EXCEPTION 'Only administrators can filter another lawyer workspace.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT
      matter.id,
      matter.matter_number,
      litigation.case_number,
      matter.client_id,
      client.full_name,
      matter.matter_type::text,
      matter.title,
      matter.status::text,
      matter.responsible_advocate,
      advocate.full_name,
      matter.opened_on,
      stage.current_stage,
      meta.category_code,
      coalesce(cat.label, initcap(matter.matter_type::text)),
      coalesce(meta.opposing_party, litigation.opposing_party),
      coalesce(meta.court_or_registry, litigation.court_station),
      coalesce(meta.brief_description, matter.notes),
      coalesce(meta.legal_status, matter.status::text),
      CASE
        WHEN NOT can_view_finance THEN NULL::text
        ELSE management_private.compute_matter_financial_summary(matter.id)->>'financial_status'
      END
    FROM public.matters matter
    JOIN public.clients client ON client.id = matter.client_id
    LEFT JOIN public.profiles advocate ON advocate.id = matter.responsible_advocate
    LEFT JOIN public.litigation_matters litigation ON litigation.matter_id = matter.id
    LEFT JOIN management_private.matter_stage_state stage ON stage.matter_id = matter.id
    LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = matter.id
    LEFT JOIN management_private.matter_categories cat ON cat.code = meta.category_code
    WHERE (_responsible_advocate IS NULL OR matter.responsible_advocate = _responsible_advocate)
      AND (
        nullif(trim(coalesce(_search, '')), '') IS NULL
        OR matter.matter_number ILIKE '%' || trim(_search) || '%'
        OR coalesce(litigation.case_number, '') ILIKE '%' || trim(_search) || '%'
        OR client.full_name ILIKE '%' || trim(_search) || '%'
        OR matter.title ILIKE '%' || trim(_search) || '%'
        OR coalesce(meta.opposing_party, '') ILIKE '%' || trim(_search) || '%'
      )
    ORDER BY matter.created_at DESC
    LIMIT 200;
END;
$function$;

-- 3. Case Closure & Archiving Workflow (PDF Section 10)
CREATE TABLE management_private.matter_closure_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  requested_status text NOT NULL DEFAULT 'closed' CHECK (requested_status IN ('concluded', 'closed', 'archived')),
  checklist_snapshot jsonb NOT NULL,
  notes text,
  override_reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  decided_at timestamptz,
  decision_notes text,
  CHECK ((status = 'pending' AND decided_by IS NULL AND decided_at IS NULL) OR (status IN ('approved', 'rejected') AND decided_by IS NOT NULL AND decided_at IS NOT NULL))
);

CREATE INDEX matter_closure_requests_matter_idx
  ON management_private.matter_closure_requests(matter_id, requested_at DESC);

ALTER TABLE management_private.matter_closure_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY management_identity_owner_closure_requests_read
  ON management_private.matter_closure_requests
  FOR SELECT TO management_identity_owner
  USING (
    management_private.current_actor_is_verified_admin()
    OR requested_by = management_private.current_actor_id()
    OR management_private.is_matter_responsible_advocate(matter_id)
  );

CREATE POLICY management_identity_owner_closure_requests_insert
  ON management_private.matter_closure_requests
  FOR INSERT TO management_identity_owner
  WITH CHECK (
    requested_by = management_private.current_actor_id()
    AND (
      management_private.current_actor_is_verified_admin()
      OR management_private.is_matter_responsible_advocate(matter_id)
    )
  );

CREATE POLICY management_identity_owner_closure_requests_update
  ON management_private.matter_closure_requests
  FOR UPDATE TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin())
  WITH CHECK (management_private.current_actor_is_verified_admin());

GRANT SELECT, INSERT, UPDATE ON management_private.matter_closure_requests TO management_identity_owner;
GRANT UPDATE (status, closed_on) ON public.matters TO management_identity_owner;

-- Allow responsible advocates to update status/closed_on on matters assigned to them
DROP POLICY IF EXISTS management_identity_owner_matter_access ON public.matters;
CREATE POLICY management_identity_owner_matter_access ON public.matters
  FOR ALL TO management_identity_owner
  USING (
    responsible_advocate = management_private.current_actor_id()
    OR created_by = management_private.current_actor_id()
    OR management_private.current_actor_is_verified_admin()
    OR EXISTS (
      SELECT 1 FROM management_private.secretary_file_access access
      WHERE access.matter_id = matters.id
        AND access.secretary_id = management_private.current_actor_id()
        AND access.status = 'active'
    )
  )
  WITH CHECK (
    responsible_advocate IS NOT NULL
    AND (
      responsible_advocate = management_private.current_actor_id()
      OR created_by = management_private.current_actor_id()
      OR management_private.current_actor_is_verified_admin()
    )
  );

REVOKE ALL ON management_private.matter_closure_requests FROM PUBLIC, anon, authenticated,
  management_workspace_executor, management_staging_login, management_local_login;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'management_prod_login') THEN
    REVOKE ALL ON management_private.matter_closure_requests FROM management_prod_login;
  END IF;
END $$;

-- Extend workspace_notifications for closure & court diary events
DO $$
DECLARE
  chk_name text;
BEGIN
  FOR chk_name IN
    SELECT con.conname
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = 'management_private.workspace_notifications'::regclass
      AND con.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(con.oid) ILIKE '%notification_type%'
  LOOP
    EXECUTE format('ALTER TABLE management_private.workspace_notifications DROP CONSTRAINT IF EXISTS %I', chk_name);
  END LOOP;
END $$;

ALTER TABLE management_private.workspace_notifications
  ADD CONSTRAINT workspace_notifications_type_check
  CHECK (notification_type IN (
    'court_attendance_updated',
    'court_event_scheduled',
    'court_event_rescheduled',
    'court_event_cancelled',
    'secretary_access_approved',
    'secretary_access_rejected',
    'secretary_access_revoked',
    'closure_requested',
    'closure_decided'
  ));

DROP POLICY IF EXISTS management_identity_owner_workspace_notification_insert ON management_private.workspace_notifications;
CREATE POLICY management_identity_owner_workspace_notification_insert ON management_private.workspace_notifications
  FOR INSERT TO management_identity_owner
  WITH CHECK (management_private.current_actor_id() IS NOT NULL);

CREATE OR REPLACE FUNCTION management_private.evaluate_matter_closure_checklist(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  matter_row record;
  summary_obj jsonb;
  doc_count integer := 0;
  open_fee_tasks integer := 0;
  pending_events integer := 0;
  legally_concluded boolean := false;
  has_outstanding_fees boolean := false;
  trust_reconciled boolean := false;
  has_docs boolean := false;
  has_outstanding_obligations boolean := false;
  fin_status text;
  can_close_direct boolean := false;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot evaluate file closure.' USING ERRCODE = '42501';
  END IF;

  SELECT
    m.id,
    m.responsible_advocate,
    coalesce(meta.legal_status, 'active') AS legal_status,
    stage.current_stage
  INTO matter_row
  FROM public.matters m
  LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
  LEFT JOIN management_private.matter_stage_state stage ON stage.matter_id = m.id
  WHERE m.id = _matter_id;

  IF NOT FOUND OR (NOT ('admin' = ANY(actor_roles)) AND matter_row.responsible_advocate <> _actor_id) THEN
    RAISE EXCEPTION 'File is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  summary_obj := management_private.compute_matter_financial_summary(_matter_id);
  fin_status := summary_obj->>'financial_status';

  SELECT count(*)::integer INTO doc_count
  FROM public.documents d WHERE d.matter_id = _matter_id;

  SELECT count(*)::integer INTO open_fee_tasks
  FROM management_private.attendance_fee_tasks t
  WHERE t.matter_id = _matter_id AND t.completed_at IS NULL;

  SELECT count(*)::integer INTO pending_events
  FROM public.court_attendances ca
  WHERE ca.matter_id = _matter_id AND coalesce(ca.status, 'scheduled') = 'scheduled' AND ca.scheduled_at >= now();

  legally_concluded := (
    matter_row.legal_status IN ('concluded', 'closed', 'archived')
    OR coalesce(matter_row.current_stage, '') IN ('matter_concluded', 'file_closed', 'completion', 'fees_settled', 'full_fees_settled_outstanding')
  );
  has_outstanding_fees := ((summary_obj->>'legal_fees_outstanding')::numeric > 0) OR fin_status IN ('OUTSTANDING', 'PARTIALLY PAID');
  trust_reconciled := coalesce((summary_obj->>'trust_reconciled')::boolean, false);
  has_docs := doc_count > 0;
  has_outstanding_obligations := has_outstanding_fees
    OR (NOT trust_reconciled)
    OR fin_status = 'REFUND PENDING'
    OR open_fee_tasks > 0;

  can_close_direct := legally_concluded
    AND (NOT has_outstanding_obligations)
    AND fin_status IN ('PAID IN FULL', 'NOT BILLED')
    AND has_docs;

  RETURN jsonb_build_object(
    'matter_id', _matter_id,
    'legal_status', matter_row.legal_status,
    'financial_status', fin_status,
    'current_stage', matter_row.current_stage,
    'is_legally_concluded', legally_concluded,
    'has_outstanding_legal_fees', has_outstanding_fees,
    'legal_fees_outstanding', (summary_obj->>'legal_fees_outstanding')::numeric,
    'client_funds_balance', (summary_obj->>'client_funds_balance')::numeric,
    'third_party_balance', (summary_obj->>'third_party_balance')::numeric,
    'pending_cheque_amount', (summary_obj->>'pending_cheque_amount')::numeric,
    'client_funds_and_disbursements_reconciled', trust_reconciled,
    'has_required_documents', has_docs,
    'document_count', doc_count,
    'open_attendance_fee_tasks', open_fee_tasks,
    'pending_court_events', pending_events,
    'has_outstanding_financial_obligations', has_outstanding_obligations,
    'can_mark_concluded', true,
    'can_mark_closed_directly', can_close_direct,
    'requires_admin_override', NOT can_close_direct
  );
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.update_matter_legal_status(
  _actor_id uuid, _aal text, _issued_at bigint,
  _matter_id uuid, _new_status text, _notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  matter_row record;
  fin_status text;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot change matter legal status.' USING ERRCODE = '42501';
  END IF;
  IF _new_status NOT IN ('active', 'awaiting_court_action', 'concluded', 'archived') THEN
    RAISE EXCEPTION 'Use closure request workflow to mark a file as closed.' USING ERRCODE = '22023';
  END IF;

  SELECT m.id, m.responsible_advocate, coalesce(meta.legal_status, 'active') AS legal_status
  INTO matter_row
  FROM public.matters m
  LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
  WHERE m.id = _matter_id
  FOR UPDATE OF m;

  IF NOT FOUND OR (NOT ('admin' = ANY(actor_roles)) AND matter_row.responsible_advocate <> _actor_id) THEN
    RAISE EXCEPTION 'File is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  IF _new_status = 'archived' THEN
    IF NOT ('admin' = ANY(actor_roles)) THEN
      RAISE EXCEPTION 'Only administrators can archive closed files.' USING ERRCODE = '42501';
    END IF;
    IF matter_row.legal_status NOT IN ('closed', 'concluded') THEN
      RAISE EXCEPTION 'Only closed or concluded files may be archived.' USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO management_private.matter_file_metadata (matter_id, category_code, legal_status)
  VALUES (_matter_id, 'other_legal_matters', _new_status)
  ON CONFLICT (matter_id) DO UPDATE SET legal_status = EXCLUDED.legal_status;

  UPDATE public.matters
  SET status = CASE
      WHEN _new_status IN ('concluded', 'archived') THEN 'completed'::public.matter_status
      ELSE 'in_progress'::public.matter_status
    END,
    closed_on = CASE WHEN _new_status IN ('active', 'awaiting_court_action') THEN NULL ELSE closed_on END
  WHERE id = _matter_id;

  fin_status := management_private.compute_matter_financial_summary(_matter_id)->>'financial_status';

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'matter_legal_status_updated', 'matter', _matter_id);

  RETURN jsonb_build_object(
    'matter_id', _matter_id,
    'legal_status', _new_status,
    'financial_status', fin_status,
    'notes', nullif(trim(coalesce(_notes, '')), '')
  );
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.request_matter_closure(
  _actor_id uuid, _aal text, _issued_at bigint,
  _matter_id uuid, _notes text, _override_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  responsible_actor uuid;
  checklist jsonb;
  can_direct boolean;
  clean_override text := nullif(trim(coalesce(_override_reason, '')), '');
  clean_notes text := nullif(trim(coalesce(_notes, '')), '');
  req_id uuid;
  admin_rec record;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot submit closure requests.' USING ERRCODE = '42501';
  END IF;

  SELECT m.responsible_advocate INTO responsible_actor
  FROM public.matters m WHERE m.id = _matter_id FOR UPDATE;
  IF NOT FOUND OR (NOT ('admin' = ANY(actor_roles)) AND responsible_actor <> _actor_id) THEN
    RAISE EXCEPTION 'File is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  checklist := management_private.evaluate_matter_closure_checklist(_actor_id, _aal, _issued_at, _matter_id);
  can_direct := coalesce((checklist->>'can_mark_closed_directly')::boolean, false);

  IF can_direct OR ('admin' = ANY(actor_roles) AND clean_override IS NOT NULL) THEN
    INSERT INTO management_private.matter_file_metadata (matter_id, category_code, legal_status)
    VALUES (_matter_id, 'other_legal_matters', 'closed')
    ON CONFLICT (matter_id) DO UPDATE SET legal_status = 'closed';

    UPDATE public.matters
    SET status = 'completed'::public.matter_status,
        closed_on = coalesce(closed_on, (timezone('Africa/Nairobi', now())::date))
    WHERE id = _matter_id;

    INSERT INTO management_private.matter_closure_requests (
      matter_id, requested_status, checklist_snapshot, notes, override_reason,
      status, requested_by, decided_by, decided_at, decision_notes
    ) VALUES (
      _matter_id, 'closed', checklist, clean_notes, clean_override,
      'approved', _actor_id, _actor_id, now(),
      coalesce(clean_override, 'All closure checks passed')
    ) RETURNING id INTO req_id;

    INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'matter_closed', 'matter', _matter_id);

    RETURN jsonb_build_object(
      'outcome', 'closed',
      'request_id', req_id,
      'legal_status', 'closed',
      'financial_status', checklist->>'financial_status',
      'checklist', checklist
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM management_private.matter_closure_requests r
    WHERE r.matter_id = _matter_id AND r.status = 'pending'
  ) THEN
    RAISE EXCEPTION 'A closure request is already pending administrator review for this file.' USING ERRCODE = '23505';
  END IF;

  INSERT INTO management_private.matter_closure_requests (
    matter_id, requested_status, checklist_snapshot, notes, override_reason, status, requested_by
  ) VALUES (
    _matter_id, 'closed', checklist, clean_notes, clean_override, 'pending', _actor_id
  ) RETURNING id INTO req_id;

  FOR admin_rec IN
    SELECT p.id
    FROM public.profiles p
    JOIN public.user_roles ur ON ur.user_id = p.id
    WHERE ur.role::text = 'admin' AND p.is_active AND p.account_status = 'active'
  LOOP
    INSERT INTO management_private.workspace_notifications(
      recipient_id, attendance_history_id, matter_id, notification_type, message
    ) VALUES (
      admin_rec.id, NULL, _matter_id, 'closure_requested',
      'A file closure request requires administrator review because financial or document checks remain open.'
    );
  END LOOP;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'matter_closure_requested', 'matter', _matter_id);

  RETURN jsonb_build_object(
    'outcome', 'pending_approval',
    'request_id', req_id,
    'legal_status', checklist->>'legal_status',
    'financial_status', checklist->>'financial_status',
    'checklist', checklist
  );
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_matter_closure_requests(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid, matter_id uuid, matter_number text, matter_title text,
  requested_status text, checklist_snapshot jsonb, notes text, override_reason text,
  status text, requested_by uuid, requested_by_name text, requested_at timestamptz,
  decided_by uuid, decided_at timestamptz, decision_notes text
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot inspect closure requests.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT
      r.id, r.matter_id, m.matter_number, m.title,
      r.requested_status, r.checklist_snapshot, r.notes, r.override_reason,
      r.status, r.requested_by, req_p.full_name, r.requested_at,
      r.decided_by, r.decided_at, r.decision_notes
    FROM management_private.matter_closure_requests r
    JOIN public.matters m ON m.id = r.matter_id
    LEFT JOIN public.profiles req_p ON req_p.id = r.requested_by
    WHERE (_matter_id IS NULL OR r.matter_id = _matter_id)
      AND ('admin' = ANY(actor_roles) OR m.responsible_advocate = _actor_id)
    ORDER BY r.requested_at DESC
    LIMIT 100;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.decide_matter_closure(
  _actor_id uuid, _aal text, _issued_at bigint,
  _request_id uuid, _decision text, _decision_notes text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  req_row management_private.matter_closure_requests%ROWTYPE;
  clean_notes text := nullif(trim(coalesce(_decision_notes, '')), '');
  new_legal_status text;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can decide closure requests.' USING ERRCODE = '42501';
  END IF;
  IF _decision NOT IN ('approved', 'rejected') OR clean_notes IS NULL THEN
    RAISE EXCEPTION 'Decision and decision notes are required.' USING ERRCODE = '22023';
  END IF;

  SELECT r.* INTO req_row
  FROM management_private.matter_closure_requests r
  WHERE r.id = _request_id FOR UPDATE;
  IF NOT FOUND OR req_row.status <> 'pending' THEN
    RAISE EXCEPTION 'Pending closure request is not available.' USING ERRCODE = '42501';
  END IF;

  UPDATE management_private.matter_closure_requests
  SET status = _decision,
      decided_by = _actor_id,
      decided_at = now(),
      decision_notes = clean_notes
  WHERE id = _request_id;

  IF _decision = 'approved' THEN
    new_legal_status := req_row.requested_status;
    INSERT INTO management_private.matter_file_metadata (matter_id, category_code, legal_status)
    VALUES (req_row.matter_id, 'other_legal_matters', new_legal_status)
    ON CONFLICT (matter_id) DO UPDATE SET legal_status = EXCLUDED.legal_status;

    UPDATE public.matters
    SET status = 'completed'::public.matter_status,
        closed_on = coalesce(closed_on, (timezone('Africa/Nairobi', now())::date))
    WHERE id = req_row.matter_id;
  END IF;

  INSERT INTO management_private.workspace_notifications(
    recipient_id, attendance_history_id, matter_id, notification_type, message
  ) VALUES (
    req_row.requested_by, NULL, req_row.matter_id, 'closure_decided',
    CASE WHEN _decision = 'approved'
      THEN 'Administrator approved file closure: ' || clean_notes
      ELSE 'Administrator declined file closure: ' || clean_notes
    END
  );

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'matter_closure_' || _decision, 'matter', req_row.matter_id);

  RETURN jsonb_build_object(
    'request_id', _request_id,
    'matter_id', req_row.matter_id,
    'decision', _decision,
    'decision_notes', clean_notes
  );
END;
$function$;

-- 4. Court Diary Bug Fixes + Reschedule / Cancel RPCs
GRANT UPDATE (status) ON public.court_attendances TO management_identity_owner;

CREATE OR REPLACE FUNCTION management_private.record_court_attendance(
  _actor_id uuid, _aal text, _issued_at bigint, _attendance_id uuid,
  _outcome text, _directions text, _next_action text, _next_scheduled_at timestamptz,
  _note text, _request_id uuid
)
RETURNS TABLE (history_id uuid, follow_up_attendance_id uuid, occurred_at timestamptz, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  matter_id_value uuid;
  responsible_actor uuid;
  matter_type_value public.matter_type;
  old_scheduled_at timestamptz;
  event_court text;
  event_venue text;
  prior_stage text;
  existing_history management_private.court_attendance_history%ROWTYPE;
  request_hash_value text;
  follow_up_id uuid;
  history_id_value uuid;
  occurred_at_value timestamptz;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  SELECT attendance.matter_id, matter.responsible_advocate, matter.matter_type,
    attendance.scheduled_at, attendance.court, attendance.venue
  INTO matter_id_value, responsible_actor, matter_type_value, old_scheduled_at, event_court, event_venue
  FROM public.court_attendances attendance
  JOIN public.matters matter ON matter.id = attendance.matter_id
  WHERE attendance.id = _attendance_id
  FOR UPDATE OF attendance;
  IF NOT FOUND THEN RAISE EXCEPTION 'Court event is not available.' USING ERRCODE = '42501'; END IF;
  IF NOT (
    'admin' = ANY(actor_roles)
    OR ('advocate' = ANY(actor_roles) AND responsible_actor = _actor_id)
    OR ('secretary' = ANY(actor_roles) AND EXISTS (
      SELECT 1 FROM management_private.secretary_file_access access
      WHERE access.matter_id = matter_id_value AND access.secretary_id = _actor_id AND access.status = 'active'
    ))
  ) THEN RAISE EXCEPTION 'Active file assignment is required.' USING ERRCODE = '42501'; END IF;
  IF _outcome NOT IN ('proceeded', 'adjourned', 'mentioned')
    OR length(trim(coalesce(_note, ''))) < 1 OR _request_id IS NULL
    OR (_next_scheduled_at IS NOT NULL AND length(trim(coalesce(_next_action, ''))) < 1)
    OR (_next_scheduled_at IS NOT NULL AND _next_scheduled_at <= old_scheduled_at) THEN
    RAISE EXCEPTION 'Attendance outcome, note and valid next-action schedule are required.' USING ERRCODE = '22023';
  END IF;
  request_hash_value := encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'attendance_id', _attendance_id, 'outcome', _outcome, 'directions', _directions,
    'next_action', _next_action, 'next_scheduled_at', _next_scheduled_at, 'note', trim(_note)
  )::text, 'UTF8')), 'hex');
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(_actor_id::text || _request_id::text, 0));
  SELECT history.* INTO existing_history FROM management_private.court_attendance_history history
  WHERE history.actor_id = _actor_id AND history.request_id = _request_id;
  IF FOUND THEN
    IF existing_history.request_hash <> request_hash_value OR existing_history.attendance_id <> _attendance_id THEN
      RAISE EXCEPTION 'Attendance request id was reused with different details.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT existing_history.id, existing_history.follow_up_attendance_id,
      existing_history.occurred_at, true;
    RETURN;
  END IF;

  IF _next_scheduled_at IS NOT NULL THEN
    SELECT state.current_stage INTO prior_stage FROM management_private.matter_stage_state state
    WHERE state.matter_id = matter_id_value;
    INSERT INTO public.court_attendances(
      matter_id, scheduled_at, court, venue, purpose, attending_advocate, created_by
    ) VALUES (
      matter_id_value, _next_scheduled_at, event_court, event_venue,
      trim(_next_action), responsible_actor, _actor_id
    ) RETURNING public.court_attendances.id INTO follow_up_id;
    INSERT INTO management_private.court_diary_event_details(
      attendance_id, expected_stage, expected_action, parent_attendance_id
    ) VALUES (follow_up_id, prior_stage, trim(_next_action), _attendance_id);
    INSERT INTO management_private.court_diary_schedule_history(
      attendance_id, version, scheduled_at, court, venue, purpose,
      expected_stage, expected_action, request_id, request_hash, actor_id
    ) VALUES (
      follow_up_id, 1, _next_scheduled_at, event_court, event_venue,
      trim(_next_action), prior_stage, trim(_next_action), _request_id, request_hash_value, _actor_id
    );
    INSERT INTO management_private.attendance_fee_tasks(attendance_id, matter_id, responsible_advocate)
      VALUES (follow_up_id, matter_id_value, responsible_actor);
  END IF;

  INSERT INTO management_private.court_attendance_history(
    attendance_id, outcome, directions, next_action, next_scheduled_at,
    note, follow_up_attendance_id, request_id, request_hash, actor_id
  ) VALUES (
    _attendance_id, _outcome, nullif(trim(_directions), ''), nullif(trim(_next_action), ''),
    _next_scheduled_at, trim(_note), follow_up_id, _request_id, request_hash_value, _actor_id
  ) RETURNING id, management_private.court_attendance_history.occurred_at
    INTO history_id_value, occurred_at_value;

  UPDATE public.court_attendances
  SET status = CASE WHEN _outcome = 'adjourned' THEN 'adjourned' ELSE 'attended' END
  WHERE id = _attendance_id;

  INSERT INTO management_private.workspace_notifications(
    recipient_id, attendance_history_id, matter_id, notification_type
  ) VALUES (responsible_actor, history_id_value, matter_id_value, 'court_attendance_updated');
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'court_attendance_recorded', 'court_attendance', _attendance_id);
  RETURN QUERY SELECT history_id_value, follow_up_id, occurred_at_value, false;
END;
$function$;

DROP FUNCTION IF EXISTS management_private.list_attendance_fee_tasks(uuid, text, bigint);

CREATE OR REPLACE FUNCTION management_private.list_attendance_fee_tasks(
  _actor_id uuid, _aal text, _issued_at bigint, _responsible_advocate uuid DEFAULT NULL
)
RETURNS TABLE (
  attendance_id uuid, matter_id uuid, matter_number text, matter_title text,
  matter_type text, category_code text, is_criminal_attendance_fee boolean,
  scheduled_at timestamptz, court text, purpose text, created_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot access attendance fee tasks.' USING ERRCODE = '42501';
  END IF;
  IF _responsible_advocate IS NOT NULL AND NOT ('admin' = ANY(actor_roles)) AND _responsible_advocate <> _actor_id THEN
    RAISE EXCEPTION 'Only administrators can filter another lawyer fee tasks.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT
      task.attendance_id,
      task.matter_id,
      matter.matter_number,
      matter.title,
      matter.matter_type::text,
      meta.category_code,
      (coalesce(meta.category_code, '') = 'criminal_litigation') AS is_criminal_attendance_fee,
      attendance.scheduled_at,
      attendance.court,
      attendance.purpose,
      task.created_at
    FROM management_private.attendance_fee_tasks task
    JOIN public.matters matter ON matter.id = task.matter_id
    JOIN public.court_attendances attendance ON attendance.id = task.attendance_id
    LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = task.matter_id
    WHERE task.completed_at IS NULL
      AND coalesce(attendance.status, 'scheduled') <> 'cancelled'
      AND ('admin' = ANY(actor_roles) OR task.responsible_advocate = _actor_id)
      AND (_responsible_advocate IS NULL OR task.responsible_advocate = _responsible_advocate)
    ORDER BY (coalesce(meta.category_code, '') = 'criminal_litigation') DESC, task.created_at DESC
    LIMIT 100;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.reschedule_court_diary_event(
  _actor_id uuid, _aal text, _issued_at bigint, _attendance_id uuid,
  _new_scheduled_at timestamptz, _court text, _venue text, _purpose text,
  _expected_stage text, _expected_action text, _reason text, _request_id uuid
)
RETURNS TABLE (attendance_id uuid, scheduled_at timestamptz, version integer, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  att_row record;
  next_version integer;
  expected_hash text;
  existing_cmd management_private.court_diary_commands%ROWTYPE;
  sec_rec record;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  SELECT
    ca.id, ca.matter_id, ca.status, ca.scheduled_at,
    m.responsible_advocate, m.matter_number, m.title
  INTO att_row
  FROM public.court_attendances ca
  JOIN public.matters m ON m.id = ca.matter_id
  WHERE ca.id = _attendance_id
  FOR UPDATE OF ca;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Court event is not available.' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    'admin' = ANY(actor_roles)
    OR ('advocate' = ANY(actor_roles) AND att_row.responsible_advocate = _actor_id)
    OR ('secretary' = ANY(actor_roles) AND EXISTS (
      SELECT 1 FROM management_private.secretary_file_access sfa
      WHERE sfa.matter_id = att_row.matter_id AND sfa.secretary_id = _actor_id AND sfa.status = 'active'
    ))
  ) THEN
    RAISE EXCEPTION 'Active file assignment is required.' USING ERRCODE = '42501';
  END IF;
  IF att_row.status <> 'scheduled' THEN
    RAISE EXCEPTION 'Only scheduled court events can be rescheduled.' USING ERRCODE = '22023';
  END IF;
  IF _new_scheduled_at IS NULL OR length(trim(coalesce(_purpose, ''))) < 1
    OR length(trim(coalesce(_expected_action, ''))) < 1 OR length(trim(coalesce(_reason, ''))) < 3
    OR _request_id IS NULL THEN
    RAISE EXCEPTION 'New schedule, purpose, expected action, reason, and request id are required.' USING ERRCODE = '22023';
  END IF;

  expected_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'action', 'reschedule', 'attendance_id', _attendance_id, 'scheduled_at', _new_scheduled_at,
    'court', _court, 'venue', _venue, 'purpose', trim(_purpose),
    'expected_stage', _expected_stage, 'expected_action', trim(_expected_action), 'reason', trim(_reason)
  )::text, 'UTF8')), 'hex');

  SELECT cmd.* INTO existing_cmd
  FROM management_private.court_diary_commands cmd
  WHERE cmd.actor_id = _actor_id AND cmd.request_id = _request_id;
  IF FOUND THEN
    IF existing_cmd.request_hash <> expected_hash OR existing_cmd.attendance_id <> _attendance_id THEN
      RAISE EXCEPTION 'Request id was reused with different reschedule details.' USING ERRCODE = '23505';
    END IF;
    SELECT coalesce(max(h.version), 1) INTO next_version
    FROM management_private.court_diary_schedule_history h WHERE h.attendance_id = _attendance_id;
    RETURN QUERY SELECT _attendance_id, att_row.scheduled_at, next_version, true;
    RETURN;
  END IF;

  SELECT coalesce(max(h.version), 0) + 1 INTO next_version
  FROM management_private.court_diary_schedule_history h
  WHERE h.attendance_id = _attendance_id;

  UPDATE public.court_attendances
  SET scheduled_at = _new_scheduled_at,
      court = nullif(trim(_court), ''),
      venue = nullif(trim(_venue), ''),
      purpose = trim(_purpose)
  WHERE id = _attendance_id;

  UPDATE management_private.court_diary_event_details
  SET expected_stage = nullif(trim(_expected_stage), ''),
      expected_action = trim(_expected_action)
  WHERE management_private.court_diary_event_details.attendance_id = _attendance_id;

  INSERT INTO management_private.court_diary_schedule_history(
    attendance_id, version, scheduled_at, court, venue, purpose,
    expected_stage, expected_action, request_id, request_hash, actor_id
  ) VALUES (
    _attendance_id, next_version, _new_scheduled_at, nullif(trim(_court), ''),
    nullif(trim(_venue), ''), trim(_purpose), nullif(trim(_expected_stage), ''),
    trim(_expected_action), _request_id, expected_hash, _actor_id
  );

  INSERT INTO management_private.court_diary_commands(attendance_id, actor_id, request_id, request_hash)
  VALUES (_attendance_id, _actor_id, _request_id, expected_hash);

  IF att_row.responsible_advocate <> _actor_id THEN
    INSERT INTO management_private.workspace_notifications(
      recipient_id, attendance_history_id, matter_id, notification_type, message
    ) VALUES (
      att_row.responsible_advocate, NULL, att_row.matter_id, 'court_event_rescheduled',
      format('Court date rescheduled for %s (%s): %s', att_row.matter_number, trim(_purpose), trim(_reason))
    );
  END IF;

  FOR sec_rec IN
    SELECT sfa.secretary_id
    FROM management_private.secretary_file_access sfa
    WHERE sfa.matter_id = att_row.matter_id AND sfa.status = 'active' AND sfa.secretary_id <> _actor_id
  LOOP
    INSERT INTO management_private.workspace_notifications(
      recipient_id, attendance_history_id, matter_id, notification_type, message
    ) VALUES (
      sec_rec.secretary_id, NULL, att_row.matter_id, 'court_event_rescheduled',
      format('Court date rescheduled for %s (%s): %s', att_row.matter_number, trim(_purpose), trim(_reason))
    );
  END LOOP;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'court_event_rescheduled', 'court_attendance', _attendance_id);

  RETURN QUERY SELECT _attendance_id, _new_scheduled_at, next_version, false;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.cancel_court_diary_event(
  _actor_id uuid, _aal text, _issued_at bigint, _attendance_id uuid,
  _reason text, _request_id uuid
)
RETURNS TABLE (attendance_id uuid, status text, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  att_row record;
  expected_hash text;
  existing_cmd management_private.court_diary_commands%ROWTYPE;
  sec_rec record;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  SELECT ca.id, ca.matter_id, ca.status, ca.purpose, m.responsible_advocate, m.matter_number
  INTO att_row
  FROM public.court_attendances ca
  JOIN public.matters m ON m.id = ca.matter_id
  WHERE ca.id = _attendance_id
  FOR UPDATE OF ca;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Court event is not available.' USING ERRCODE = '42501';
  END IF;
  IF NOT (
    'admin' = ANY(actor_roles)
    OR ('advocate' = ANY(actor_roles) AND att_row.responsible_advocate = _actor_id)
    OR ('secretary' = ANY(actor_roles) AND EXISTS (
      SELECT 1 FROM management_private.secretary_file_access sfa
      WHERE sfa.matter_id = att_row.matter_id AND sfa.secretary_id = _actor_id AND sfa.status = 'active'
    ))
  ) THEN
    RAISE EXCEPTION 'Active file assignment is required.' USING ERRCODE = '42501';
  END IF;
  IF length(trim(coalesce(_reason, ''))) < 3 OR _request_id IS NULL THEN
    RAISE EXCEPTION 'Cancellation reason and request id are required.' USING ERRCODE = '22023';
  END IF;

  expected_hash := encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'action', 'cancel', 'attendance_id', _attendance_id, 'reason', trim(_reason)
  )::text, 'UTF8')), 'hex');

  SELECT cmd.* INTO existing_cmd
  FROM management_private.court_diary_commands cmd
  WHERE cmd.actor_id = _actor_id AND cmd.request_id = _request_id;
  IF FOUND THEN
    IF existing_cmd.request_hash <> expected_hash OR existing_cmd.attendance_id <> _attendance_id THEN
      RAISE EXCEPTION 'Request id was reused with different cancellation details.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT _attendance_id, att_row.status, true;
    RETURN;
  END IF;

  IF att_row.status = 'cancelled' THEN
    RETURN QUERY SELECT _attendance_id, 'cancelled'::text, true;
    RETURN;
  END IF;
  IF att_row.status <> 'scheduled' THEN
    RAISE EXCEPTION 'Only scheduled court events can be cancelled.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.court_attendances
  SET status = 'cancelled'
  WHERE id = _attendance_id;

  INSERT INTO management_private.court_diary_commands(attendance_id, actor_id, request_id, request_hash)
  VALUES (_attendance_id, _actor_id, _request_id, expected_hash);

  IF att_row.responsible_advocate <> _actor_id THEN
    INSERT INTO management_private.workspace_notifications(
      recipient_id, attendance_history_id, matter_id, notification_type, message
    ) VALUES (
      att_row.responsible_advocate, NULL, att_row.matter_id, 'court_event_cancelled',
      format('Court date cancelled for %s (%s): %s', att_row.matter_number, att_row.purpose, trim(_reason))
    );
  END IF;

  FOR sec_rec IN
    SELECT sfa.secretary_id
    FROM management_private.secretary_file_access sfa
    WHERE sfa.matter_id = att_row.matter_id AND sfa.status = 'active' AND sfa.secretary_id <> _actor_id
  LOOP
    INSERT INTO management_private.workspace_notifications(
      recipient_id, attendance_history_id, matter_id, notification_type, message
    ) VALUES (
      sec_rec.secretary_id, NULL, att_row.matter_id, 'court_event_cancelled',
      format('Court date cancelled for %s (%s): %s', att_row.matter_number, att_row.purpose, trim(_reason))
    );
  END LOOP;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'court_event_cancelled', 'court_attendance', _attendance_id);

  RETURN QUERY SELECT _attendance_id, 'cancelled'::text, false;
END;
$function$;

-- 5. Admin Inspect-Lawyer Portal Scoping (Dashboard + Clients)
DROP FUNCTION IF EXISTS management_private.list_workspace_clients(uuid, text, bigint, text);

CREATE OR REPLACE FUNCTION management_private.list_workspace_clients(
  _actor_id uuid, _aal text, _issued_at bigint,
  _search text DEFAULT NULL, _responsible_advocate uuid DEFAULT NULL
)
RETURNS TABLE (id uuid, client_number text, full_name text, client_type text, email text, phone text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF _responsible_advocate IS NOT NULL AND NOT ('admin' = ANY(actor_roles)) AND _responsible_advocate <> _actor_id THEN
    RAISE EXCEPTION 'Only administrators can filter another lawyer clients.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT client.id, client.client_number, client.full_name, client.client_type,
      client.email, client.phone
    FROM public.clients client
    WHERE (
      _responsible_advocate IS NULL
      OR client.created_by = _responsible_advocate
      OR EXISTS (
        SELECT 1 FROM public.matters m
        WHERE m.client_id = client.id AND m.responsible_advocate = _responsible_advocate
      )
    )
    AND (
      nullif(trim(coalesce(_search, '')), '') IS NULL
      OR client.client_number ILIKE '%' || trim(_search) || '%'
      OR client.full_name ILIKE '%' || trim(_search) || '%'
      OR coalesce(client.email, '') ILIKE '%' || trim(_search) || '%'
    )
    ORDER BY client.created_at DESC
    LIMIT 200;
END;
$function$;

DROP FUNCTION IF EXISTS management_private.read_workspace_dashboard(uuid, text, bigint);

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
          WHERE sfa.status = 'pending' OR sar.id IS NOT NULL OR mcr.id IS NOT NULL
        ),
        'closed_files', (
          SELECT count(*)::integer FROM public.matters m
          LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
          WHERE coalesce(meta.legal_status, m.status::text) IN ('concluded', 'closed', 'archived')
        ),
        'total_billed_fees', (
          SELECT coalesce(sum(fa.amount) FILTER (WHERE fa.fund_class = 'legal_fee'), 0)
          FROM management_private.financial_agreements fa
        ),
        'total_payments_received', (
          SELECT coalesce(sum(
            CASE WHEN fp.entry_kind = 'receipt' THEN fp.amount WHEN fp.entry_kind = 'refund' THEN -fp.amount ELSE 0 END
          ) FILTER (
            WHERE fp.fund_class = 'legal_fee'
              AND (fp.method <> 'cheque' OR ver.outcome = 'cleared')
              AND coalesce(ver.outcome, '') <> 'rejected'
          ), 0)
          FROM management_private.financial_postings fp
          LEFT JOIN LATERAL (
            SELECT ev.outcome FROM management_private.financial_verification_events ev
            WHERE ev.posting_id = fp.id ORDER BY ev.occurred_at DESC LIMIT 1
          ) ver ON true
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
        'pending_correction_requests', 0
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
          SELECT coalesce(sum(fa.amount) FILTER (WHERE fa.fund_class = 'legal_fee'), 0)
          FROM management_private.financial_agreements fa
          JOIN public.matters m ON m.id = fa.matter_id
          WHERE m.responsible_advocate = target_lawyer_id
        ),
        'total_payments_received', (
          SELECT coalesce(sum(
            CASE WHEN fp.entry_kind = 'receipt' THEN fp.amount WHEN fp.entry_kind = 'refund' THEN -fp.amount ELSE 0 END
          ) FILTER (
            WHERE fp.fund_class = 'legal_fee'
              AND (fp.method <> 'cheque' OR ver.outcome = 'cleared')
              AND coalesce(ver.outcome, '') <> 'rejected'
          ), 0)
          FROM management_private.financial_postings fp
          JOIN public.matters m ON m.id = fp.matter_id
          LEFT JOIN LATERAL (
            SELECT ev.outcome FROM management_private.financial_verification_events ev
            WHERE ev.posting_id = fp.id ORDER BY ev.occurred_at DESC LIMIT 1
          ) ver ON true
          WHERE m.responsible_advocate = target_lawyer_id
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
        )
      )
    ) INTO payload;

  ELSE
    -- Restricted Secretary operational dashboard (strictly zero financial keys)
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

-- Ownership & Execution Grants
ALTER FUNCTION management_private.set_financial_posting_enabled(uuid, text, bigint, boolean, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.compute_matter_financial_summary(uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.post_financial_transaction_v2(uuid, text, bigint, uuid, text, text, text, numeric, text, jsonb, text, uuid, date, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_financial_statement(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_matter_register(uuid, text, bigint, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.evaluate_matter_closure_checklist(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.update_matter_legal_status(uuid, text, bigint, uuid, text, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.request_matter_closure(uuid, text, bigint, uuid, text, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_matter_closure_requests(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.decide_matter_closure(uuid, text, bigint, uuid, text, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.record_court_attendance(uuid, text, bigint, uuid, text, text, text, timestamptz, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_attendance_fee_tasks(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.reschedule_court_diary_event(uuid, text, bigint, uuid, timestamptz, text, text, text, text, text, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.cancel_court_diary_event(uuid, text, bigint, uuid, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_workspace_clients(uuid, text, bigint, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_workspace_dashboard(uuid, text, bigint, uuid) OWNER TO management_identity_owner;

REVOKE ALL ON FUNCTION management_private.set_financial_posting_enabled(uuid, text, bigint, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.compute_matter_financial_summary(uuid) FROM PUBLIC, anon, authenticated, management_workspace_executor;
REVOKE ALL ON FUNCTION management_private.post_financial_transaction_v2(uuid, text, bigint, uuid, text, text, text, numeric, text, jsonb, text, uuid, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_financial_statement(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_matter_register(uuid, text, bigint, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.evaluate_matter_closure_checklist(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.update_matter_legal_status(uuid, text, bigint, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.request_matter_closure(uuid, text, bigint, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_matter_closure_requests(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.decide_matter_closure(uuid, text, bigint, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.record_court_attendance(uuid, text, bigint, uuid, text, text, text, timestamptz, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_attendance_fee_tasks(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.reschedule_court_diary_event(uuid, text, bigint, uuid, timestamptz, text, text, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.cancel_court_diary_event(uuid, text, bigint, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_workspace_clients(uuid, text, bigint, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_workspace_dashboard(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION management_private.set_financial_posting_enabled(uuid, text, bigint, boolean, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.compute_matter_financial_summary(uuid) TO management_identity_owner;
GRANT EXECUTE ON FUNCTION management_private.post_financial_transaction_v2(uuid, text, bigint, uuid, text, text, text, numeric, text, jsonb, text, uuid, date, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_financial_statement(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_matter_register(uuid, text, bigint, text, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.evaluate_matter_closure_checklist(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.update_matter_legal_status(uuid, text, bigint, uuid, text, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.request_matter_closure(uuid, text, bigint, uuid, text, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_matter_closure_requests(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.decide_matter_closure(uuid, text, bigint, uuid, text, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.record_court_attendance(uuid, text, bigint, uuid, text, text, text, timestamptz, text, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_attendance_fee_tasks(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.reschedule_court_diary_event(uuid, text, bigint, uuid, timestamptz, text, text, text, text, text, text, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.cancel_court_diary_event(uuid, text, bigint, uuid, text, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_workspace_clients(uuid, text, bigint, text, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_workspace_dashboard(uuid, text, bigint, uuid) TO management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;

NOTIFY pgrst, 'reload schema';
