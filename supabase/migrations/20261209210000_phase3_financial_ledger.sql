-- New-ledger foundation. Posting remains disabled until the firm and accountant approve
-- allocation, evidence, reference, cheque, VAT, reversal and status policies.
CREATE TABLE management_private.financial_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  posting_enabled boolean NOT NULL DEFAULT false,
  enabled_at timestamptz,
  approved_by text,
  CHECK ((posting_enabled = false) OR (enabled_at IS NOT NULL AND approved_by IS NOT NULL))
);

INSERT INTO management_private.financial_settings(singleton, posting_enabled)
VALUES (true, false)
ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE management_private.financial_postings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  entry_kind text NOT NULL CHECK (entry_kind IN ('receipt', 'expense')),
  purpose text NOT NULL CHECK (length(trim(purpose)) BETWEEN 1 AND 200),
  fund_class text NOT NULL CHECK (fund_class IN ('legal_fee', 'client_funds', 'third_party_disbursement')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0 AND amount <> 'NaN'::numeric),
  method text NOT NULL CHECK (method IN ('mpesa', 'bank_transfer', 'cheque', 'other')),
  method_details jsonb NOT NULL,
  reference text,
  evidence_document_id uuid REFERENCES public.documents(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_id, request_id),
  CHECK (
    (method = 'mpesa'
      AND method_details ?& ARRAY['transaction_code', 'payer_name']
      AND length(trim(method_details->>'transaction_code')) BETWEEN 1 AND 80
      AND length(trim(method_details->>'payer_name')) BETWEEN 1 AND 200
      AND jsonb_typeof(method_details) = 'object'
      AND method_details - ARRAY['transaction_code', 'payer_name']::text[] = '{}'::jsonb)
    OR (method = 'bank_transfer'
      AND method_details ?& ARRAY['bank_name', 'payer_name']
      AND length(trim(method_details->>'bank_name')) BETWEEN 1 AND 120
      AND length(trim(method_details->>'payer_name')) BETWEEN 1 AND 200
      AND jsonb_typeof(method_details) = 'object'
      AND method_details - ARRAY['bank_name', 'payer_name']::text[] = '{}'::jsonb)
    OR (method = 'cheque'
      AND method_details ?& ARRAY['cheque_number', 'bank_name']
      AND length(trim(method_details->>'cheque_number')) BETWEEN 1 AND 80
      AND length(trim(method_details->>'bank_name')) BETWEEN 1 AND 120
      AND jsonb_typeof(method_details) = 'object'
      AND method_details - ARRAY['cheque_number', 'bank_name']::text[] = '{}'::jsonb)
    OR (method = 'other'
      AND method_details ? 'description'
      AND length(trim(method_details->>'description')) BETWEEN 1 AND 200
      AND jsonb_typeof(method_details) = 'object'
      AND method_details - ARRAY['description']::text[] = '{}'::jsonb)
  )
);

CREATE INDEX financial_postings_matter_time_idx
  ON management_private.financial_postings(matter_id, recorded_at DESC);

CREATE TABLE management_private.financial_verification_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  posting_id uuid NOT NULL REFERENCES management_private.financial_postings(id) ON DELETE RESTRICT,
  outcome text NOT NULL CHECK (outcome IN ('cleared', 'rejected')),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 1000),
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_id, request_id)
);

CREATE INDEX financial_verification_posting_time_idx
  ON management_private.financial_verification_events(posting_id, occurred_at DESC);

ALTER TABLE management_private.financial_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.financial_postings ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.financial_verification_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY management_identity_owner_financial_settings_read
  ON management_private.financial_settings FOR SELECT TO management_identity_owner USING (true);
CREATE POLICY management_identity_owner_financial_postings_access
  ON management_private.financial_postings FOR ALL TO management_identity_owner
  USING (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id))
  WITH CHECK (
    actor_id = management_private.current_actor_id()
    AND EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id)
  );
CREATE POLICY management_identity_owner_financial_verification_access
  ON management_private.financial_verification_events FOR ALL TO management_identity_owner
  USING (EXISTS (
    SELECT 1 FROM management_private.financial_postings posting
    WHERE posting.id = posting_id
  ))
  WITH CHECK (
    actor_id = management_private.current_actor_id()
    AND EXISTS (
      SELECT 1 FROM management_private.financial_postings posting
      WHERE posting.id = posting_id
    )
  );

GRANT SELECT ON management_private.financial_settings TO management_identity_owner;
GRANT SELECT, INSERT ON management_private.financial_postings TO management_identity_owner;
GRANT SELECT, INSERT ON management_private.financial_verification_events TO management_identity_owner;
GRANT USAGE ON TYPE public.app_role TO management_identity_owner;
REVOKE ALL ON management_private.financial_settings, management_private.financial_postings,
  management_private.financial_verification_events FROM PUBLIC, anon, authenticated,
  management_workspace_executor, management_staging_login, management_local_login;

CREATE OR REPLACE FUNCTION management_private.post_financial_transaction(
  _actor_id uuid, _aal text, _issued_at bigint,
  _matter_id uuid, _entry_kind text, _purpose text, _fund_class text,
  _amount numeric, _method text, _method_details jsonb, _reference text,
  _evidence_document_id uuid, _request_id uuid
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
    OR _entry_kind NOT IN ('receipt', 'expense')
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
      'evidence_document_id', _evidence_document_id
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
    reference, evidence_document_id, request_id, request_hash, actor_id
  ) VALUES (
    _matter_id, _entry_kind, trim(_purpose), _fund_class, _amount, _method,
    _method_details, effective_reference, _evidence_document_id,
    _request_id, payload_hash, _actor_id
  ) RETURNING financial_postings.id, financial_postings.recorded_at
    INTO new_id, posted_at;
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'financial_posted', 'financial_posting', new_id);
  RETURN QUERY SELECT new_id, _matter_id, posted_at, false;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.verify_financial_posting(
  _actor_id uuid, _aal text, _issued_at bigint,
  _posting_id uuid, _outcome text, _reason text, _request_id uuid
)
RETURNS TABLE (id uuid, outcome text, occurred_at timestamptz, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  original_actor uuid;
  posting_method text;
  prior_event management_private.financial_verification_events%ROWTYPE;
  event_id uuid;
  event_time timestamptz;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can verify financial postings.' USING ERRCODE = '42501';
  END IF;
  SELECT posting.actor_id, posting.method INTO original_actor, posting_method
  FROM management_private.financial_postings posting WHERE posting.id = _posting_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Financial posting is not available.' USING ERRCODE = '42501'; END IF;
  IF posting_method <> 'cheque' THEN
    RAISE EXCEPTION 'Only cheque postings require clearance verification.' USING ERRCODE = '22023';
  END IF;
  IF original_actor = _actor_id THEN
    RAISE EXCEPTION 'The posting actor cannot verify their own transaction.' USING ERRCODE = '42501';
  END IF;
  IF _outcome NOT IN ('cleared', 'rejected') OR length(trim(coalesce(_reason, ''))) < 1
    OR _request_id IS NULL THEN
    RAISE EXCEPTION 'Verification outcome, reason and request id are required.' USING ERRCODE = '22023';
  END IF;
  SELECT event.* INTO prior_event FROM management_private.financial_verification_events event
  WHERE event.actor_id = _actor_id AND event.request_id = _request_id;
  IF FOUND THEN
    IF prior_event.posting_id <> _posting_id OR prior_event.outcome <> _outcome THEN
      RAISE EXCEPTION 'Request id was already used for a different verification.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT prior_event.id, prior_event.outcome, prior_event.occurred_at, true;
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM management_private.financial_verification_events event
    WHERE event.posting_id = _posting_id
  ) THEN
    RAISE EXCEPTION 'This posting already has a final verification event.' USING ERRCODE = '23505';
  END IF;
  INSERT INTO management_private.financial_verification_events(
    posting_id, outcome, reason, request_id, actor_id
  ) VALUES (_posting_id, _outcome, trim(_reason), _request_id, _actor_id)
  RETURNING financial_verification_events.id, financial_verification_events.occurred_at
    INTO event_id, event_time;
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'financial_posting_verified', 'financial_posting', _posting_id);
  RETURN QUERY SELECT event_id, _outcome, event_time, false;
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
    matter.matter_type::text AS matter_type,
    matter.status::text AS legal_status,
    matter.responsible_advocate,
    client.full_name AS client_name,
    advocate.full_name AS responsible_lawyer_name
  INTO matter_info
  FROM public.matters matter
  JOIN public.clients client ON client.id = matter.client_id
  LEFT JOIN public.litigation_matters litigation ON litigation.matter_id = matter.id
  LEFT JOIN public.profiles advocate ON advocate.id = matter.responsible_advocate
  WHERE matter.id = _matter_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Financial file is not available to this actor.' USING ERRCODE = '42501';
  END IF;
  IF NOT ('admin' = ANY(actor_roles)) AND matter_info.responsible_advocate <> _actor_id THEN
    RAISE EXCEPTION 'Financial file is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(settings.posting_enabled, false) INTO posting_enabled_flag
  FROM management_private.financial_settings settings WHERE settings.singleton;

  SELECT jsonb_build_object(
    'firm_name', 'C & E Law LLP Advocates',
    'generated_at', statement_time.generated_at,
    'matter_id', matter_info.id,
    'matter_number', matter_info.matter_number,
    'external_case_number', matter_info.external_case_number,
    'matter_title', matter_info.title,
    'matter_type', matter_info.matter_type,
    'legal_status', matter_info.legal_status,
    'client_name', matter_info.client_name,
    'responsible_lawyer_name', matter_info.responsible_lawyer_name,
    'posting_enabled', posting_enabled_flag,
    'transactions', coalesce(ledger.transactions, '[]'::jsonb),
    'totals', jsonb_build_object(
      'legal_fees_received', coalesce(ledger.legal_fees_received, 0),
      'client_funds_received', coalesce(ledger.client_funds_received, 0),
      'third_party_received', coalesce(ledger.third_party_received, 0),
      'legal_fee_expenses', coalesce(ledger.legal_fee_expenses, 0),
      'client_funds_expenses', coalesce(ledger.client_funds_expenses, 0),
      'third_party_expenses', coalesce(ledger.third_party_expenses, 0),
      'expenses', coalesce(ledger.expenses, 0),
      'pending_cheque_amount', coalesce(ledger.pending_cheque_amount, 0)
    ),
    'legacy_items_unreconciled', true
  ) INTO statement
  FROM (SELECT now() AS generated_at) statement_time
  CROSS JOIN LATERAL (
    SELECT
      jsonb_agg(jsonb_build_object(
        'id', posting.id, 'entry_kind', posting.entry_kind, 'purpose', posting.purpose,
        'fund_class', posting.fund_class, 'amount', posting.amount,
        'method', posting.method, 'method_details', posting.method_details,
        'reference', posting.reference, 'recorded_at', posting.recorded_at,
        'actor_id', posting.actor_id, 'actor_name', actor.full_name,
        'evidence_document_id', posting.evidence_document_id,
        'verification', verification.outcome
      ) ORDER BY posting.recorded_at, posting.id) AS transactions,
      sum(posting.amount) FILTER (
        WHERE posting.entry_kind = 'receipt' AND posting.fund_class = 'legal_fee'
          AND coalesce(verification.outcome, '') <> 'rejected'
      ) AS legal_fees_received,
      sum(posting.amount) FILTER (
        WHERE posting.entry_kind = 'receipt' AND posting.fund_class = 'client_funds'
          AND coalesce(verification.outcome, '') <> 'rejected'
      ) AS client_funds_received,
      sum(posting.amount) FILTER (
        WHERE posting.entry_kind = 'receipt' AND posting.fund_class = 'third_party_disbursement'
          AND coalesce(verification.outcome, '') <> 'rejected'
      ) AS third_party_received,
      sum(posting.amount) FILTER (
        WHERE posting.entry_kind = 'expense' AND posting.fund_class = 'legal_fee'
          AND coalesce(verification.outcome, '') <> 'rejected'
      ) AS legal_fee_expenses,
      sum(posting.amount) FILTER (
        WHERE posting.entry_kind = 'expense' AND posting.fund_class = 'client_funds'
          AND coalesce(verification.outcome, '') <> 'rejected'
      ) AS client_funds_expenses,
      sum(posting.amount) FILTER (
        WHERE posting.entry_kind = 'expense' AND posting.fund_class = 'third_party_disbursement'
          AND coalesce(verification.outcome, '') <> 'rejected'
      ) AS third_party_expenses,
      sum(posting.amount) FILTER (
        WHERE posting.entry_kind = 'expense'
          AND coalesce(verification.outcome, '') <> 'rejected'
      ) AS expenses,
      sum(posting.amount) FILTER (
        WHERE posting.method = 'cheque' AND verification.outcome IS NULL
      ) AS pending_cheque_amount
    FROM management_private.financial_postings posting
    LEFT JOIN public.profiles actor ON actor.id = posting.actor_id
    LEFT JOIN LATERAL (
      SELECT event.outcome FROM management_private.financial_verification_events event
      WHERE event.posting_id = posting.id ORDER BY event.occurred_at DESC LIMIT 1
    ) verification ON true
    WHERE posting.matter_id = _matter_id
  ) ledger;
  RETURN statement;
END;
$function$;

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

ALTER FUNCTION management_private.post_financial_transaction(uuid, text, bigint, uuid, text, text, text, numeric, text, jsonb, text, uuid, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.verify_financial_posting(uuid, text, bigint, uuid, text, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_financial_statement(uuid, text, bigint, uuid) OWNER TO management_identity_owner;

REVOKE ALL ON FUNCTION management_private.post_financial_transaction(uuid, text, bigint, uuid, text, text, text, numeric, text, jsonb, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.verify_financial_posting(uuid, text, bigint, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_financial_statement(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION management_private.post_financial_transaction(uuid, text, bigint, uuid, text, text, text, numeric, text, jsonb, text, uuid, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.verify_financial_posting(uuid, text, bigint, uuid, text, text, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_financial_statement(uuid, text, bigint, uuid) TO management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;
