-- Phase 6B: RBAC-Enforced Reporting RPCs for All 10 PDF Section 15 Reports

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

GRANT SELECT ON public.app_settings TO management_identity_owner;

CREATE OR REPLACE FUNCTION management_private.firm_letterhead_details(_actor_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT jsonb_build_object(
    'firm_name', coalesce((SELECT value #>> '{}' FROM public.app_settings WHERE key = 'firm_name'), 'C & E Law LLP Advocates'),
    'firm_email', coalesce((SELECT value #>> '{}' FROM public.app_settings WHERE key = 'firm_email'), 'info@celawllp.com'),
    'firm_address', 'P.O. Box 5597-80401, Diani Beach, Kenya · Tel: +254 757 199 141',
    'generated_at', now(),
    'generated_by', coalesce((SELECT full_name FROM public.profiles WHERE id = _actor_id), 'Authorized User')
  );
$$;

-- 1. Individual Legal File Dossier
CREATE OR REPLACE FUNCTION management_private.read_individual_file_dossier(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  is_sec_only boolean;
  matter_info record;
  fin_summary jsonb := NULL;
  fin_tx jsonb := '[]'::jsonb;
  stages_json jsonb := '[]'::jsonb;
  attendances_json jsonb := '[]'::jsonb;
  docs_json jsonb := '[]'::jsonb;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  is_sec_only := ('secretary' = ANY(actor_roles) AND 'admin' <> ALL(actor_roles) AND 'advocate' <> ALL(actor_roles));

  SELECT
    m.id, m.matter_number, lit.case_number AS external_case_number, m.title,
    coalesce(cat.label, initcap(m.matter_type::text)) AS matter_type,
    coalesce(meta.legal_status, m.status::text) AS legal_status,
    m.opened_on, m.closed_on, m.responsible_advocate,
    adv.full_name AS responsible_lawyer_name,
    c.client_number, c.full_name AS client_name, c.phone AS client_phone, c.email AS client_email,
    coalesce(meta.opposing_party, lit.opposing_party) AS opposing_party,
    coalesce(meta.court_or_registry, lit.court_station) AS court_or_registry,
    coalesce(meta.brief_description, m.notes) AS brief_description,
    st.current_stage
  INTO matter_info
  FROM public.matters m
  JOIN public.clients c ON c.id = m.client_id
  LEFT JOIN public.profiles adv ON adv.id = m.responsible_advocate
  LEFT JOIN public.litigation_matters lit ON lit.matter_id = m.id
  LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
  LEFT JOIN management_private.matter_categories cat ON cat.code = meta.category_code
  LEFT JOIN management_private.matter_stage_state st ON st.matter_id = m.id
  WHERE m.id = _matter_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'File is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'action', sh.action, 'previous_stage', sh.previous_stage, 'new_stage', sh.new_stage,
    'description', sh.description, 'actor_name', p.full_name, 'occurred_at', sh.occurred_at
  ) ORDER BY sh.occurred_at ASC), '[]'::jsonb) INTO stages_json
  FROM management_private.matter_stage_history sh
  LEFT JOIN public.profiles p ON p.id = sh.actor_id
  WHERE sh.matter_id = _matter_id;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'scheduled_at', ca.scheduled_at, 'court', ca.court, 'venue', ca.venue,
    'purpose', ca.purpose, 'status', ca.status,
    'latest_outcome', cah.outcome, 'directions', cah.directions, 'note', cah.note
  ) ORDER BY ca.scheduled_at DESC), '[]'::jsonb) INTO attendances_json
  FROM public.court_attendances ca
  LEFT JOIN LATERAL (
    SELECT h.outcome, h.directions, h.note
    FROM management_private.court_attendance_history h
    WHERE h.attendance_id = ca.id ORDER BY h.occurred_at DESC LIMIT 1
  ) cah ON true
  WHERE ca.matter_id = _matter_id;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'name', d.name, 'category', d.category, 'created_at', d.created_at
  ) ORDER BY d.created_at DESC), '[]'::jsonb) INTO docs_json
  FROM public.documents d
  WHERE d.matter_id = _matter_id
    AND (NOT is_sec_only OR (coalesce(d.category, '') <> 'financial_evidence' AND d.storage_path NOT LIKE 'payments/%'));

  IF NOT is_sec_only THEN
    fin_summary := management_private.compute_matter_financial_summary(_matter_id);
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'transaction_date', fp.transaction_date, 'entry_kind', fp.entry_kind,
      'purpose', fp.purpose, 'fund_class', fp.fund_class, 'method', fp.method,
      'reference', fp.reference, 'amount', fp.amount, 'verification', ver.outcome
    ) ORDER BY fp.transaction_date, fp.recorded_at), '[]'::jsonb) INTO fin_tx
    FROM management_private.financial_postings fp
    LEFT JOIN LATERAL (
      SELECT ev.outcome FROM management_private.financial_verification_events ev
      WHERE ev.posting_id = fp.id ORDER BY ev.occurred_at DESC LIMIT 1
    ) ver ON true
    WHERE fp.matter_id = _matter_id;
  END IF;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'report_generated', 'matter_dossier_pdf', _matter_id);

  RETURN jsonb_build_object(
    'letterhead', management_private.firm_letterhead_details(_actor_id),
    'matter', jsonb_build_object(
      'id', matter_info.id, 'matter_number', matter_info.matter_number,
      'external_case_number', matter_info.external_case_number,
      'title', matter_info.title, 'matter_type', matter_info.matter_type,
      'legal_status', matter_info.legal_status,
      'financial_status', CASE WHEN is_sec_only THEN NULL ELSE fin_summary->>'financial_status' END,
      'opened_on', matter_info.opened_on, 'closed_on', matter_info.closed_on,
      'responsible_lawyer_name', matter_info.responsible_lawyer_name,
      'client_number', matter_info.client_number, 'client_name', matter_info.client_name,
      'client_phone', matter_info.client_phone, 'client_email', matter_info.client_email,
      'opposing_party', matter_info.opposing_party, 'court_or_registry', matter_info.court_or_registry,
      'brief_description', matter_info.brief_description, 'current_stage', matter_info.current_stage
    ),
    'stages', stages_json,
    'attendances', attendances_json,
    'documents', docs_json,
    'financial_summary', fin_summary,
    'transactions', CASE WHEN is_sec_only THEN NULL ELSE fin_tx END
  );
END;
$function$;

-- 2. Case Progress History Report
CREATE OR REPLACE FUNCTION management_private.read_case_progress_report(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  matter_info record;
  stages_json jsonb;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);

  SELECT
    m.id, m.matter_number, lit.case_number AS external_case_number, m.title,
    coalesce(cat.label, initcap(m.matter_type::text)) AS matter_type,
    coalesce(meta.legal_status, m.status::text) AS legal_status,
    c.full_name AS client_name, adv.full_name AS responsible_lawyer_name,
    st.current_stage
  INTO matter_info
  FROM public.matters m
  JOIN public.clients c ON c.id = m.client_id
  LEFT JOIN public.profiles adv ON adv.id = m.responsible_advocate
  LEFT JOIN public.litigation_matters lit ON lit.matter_id = m.id
  LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
  LEFT JOIN management_private.matter_categories cat ON cat.code = meta.category_code
  LEFT JOIN management_private.matter_stage_state st ON st.matter_id = m.id
  WHERE m.id = _matter_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'File is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'action', sh.action, 'previous_stage', sh.previous_stage, 'new_stage', sh.new_stage,
    'description', sh.description, 'actor_name', p.full_name, 'occurred_at', sh.occurred_at
  ) ORDER BY sh.occurred_at ASC), '[]'::jsonb) INTO stages_json
  FROM management_private.matter_stage_history sh
  LEFT JOIN public.profiles p ON p.id = sh.actor_id
  WHERE sh.matter_id = _matter_id;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'report_generated', 'case_progress_pdf', _matter_id);

  RETURN jsonb_build_object(
    'letterhead', management_private.firm_letterhead_details(_actor_id),
    'matter', jsonb_build_object(
      'matter_number', matter_info.matter_number,
      'external_case_number', matter_info.external_case_number,
      'title', matter_info.title,
      'matter_type', matter_info.matter_type,
      'legal_status', matter_info.legal_status,
      'client_name', matter_info.client_name,
      'responsible_lawyer_name', matter_info.responsible_lawyer_name,
      'current_stage', matter_info.current_stage
    ),
    'stages', stages_json
  );
END;
$function$;

-- 3. Court Attendance History Report
CREATE OR REPLACE FUNCTION management_private.read_court_attendance_report(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid,
  _from_date date DEFAULT NULL, _to_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  matter_info record;
  rows_json jsonb;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);

  SELECT
    m.id, m.matter_number, lit.case_number AS external_case_number, m.title,
    coalesce(cat.label, initcap(m.matter_type::text)) AS matter_type,
    coalesce(meta.legal_status, m.status::text) AS legal_status,
    c.full_name AS client_name, adv.full_name AS responsible_lawyer_name
  INTO matter_info
  FROM public.matters m
  JOIN public.clients c ON c.id = m.client_id
  LEFT JOIN public.profiles adv ON adv.id = m.responsible_advocate
  LEFT JOIN public.litigation_matters lit ON lit.matter_id = m.id
  LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
  LEFT JOIN management_private.matter_categories cat ON cat.code = meta.category_code
  WHERE m.id = _matter_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'File is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'scheduled_at', ca.scheduled_at, 'court', ca.court, 'venue', ca.venue,
    'purpose', ca.purpose, 'status', ca.status,
    'outcome', cah.outcome, 'directions', cah.directions,
    'next_action', cah.next_action, 'next_scheduled_at', cah.next_scheduled_at,
    'note', cah.note, 'recorded_by', p.full_name, 'occurred_at', cah.occurred_at
  ) ORDER BY ca.scheduled_at DESC, cah.occurred_at DESC), '[]'::jsonb) INTO rows_json
  FROM public.court_attendances ca
  LEFT JOIN management_private.court_attendance_history cah ON cah.attendance_id = ca.id
  LEFT JOIN public.profiles p ON p.id = cah.actor_id
  WHERE ca.matter_id = _matter_id
    AND (_from_date IS NULL OR (ca.scheduled_at AT TIME ZONE 'Africa/Nairobi')::date >= _from_date)
    AND (_to_date IS NULL OR (ca.scheduled_at AT TIME ZONE 'Africa/Nairobi')::date <= _to_date);

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'report_generated', 'court_attendance_pdf', _matter_id);

  RETURN jsonb_build_object(
    'letterhead', management_private.firm_letterhead_details(_actor_id),
    'matter', jsonb_build_object(
      'matter_number', matter_info.matter_number,
      'external_case_number', matter_info.external_case_number,
      'title', matter_info.title,
      'matter_type', matter_info.matter_type,
      'legal_status', matter_info.legal_status,
      'client_name', matter_info.client_name,
      'responsible_lawyer_name', matter_info.responsible_lawyer_name
    ),
    'attendances', rows_json
  );
END;
$function$;

-- 4. Payment Statement Report
CREATE OR REPLACE FUNCTION management_private.read_payment_statement_report(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  stmt jsonb;
BEGIN
  stmt := management_private.read_financial_statement(_actor_id, _aal, _issued_at, _matter_id);
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'report_generated', 'payment_statement_pdf', _matter_id);
  RETURN jsonb_build_object(
    'letterhead', management_private.firm_letterhead_details(_actor_id),
    'statement', stmt
  );
END;
$function$;

-- 5. Expense Statement Report
CREATE OR REPLACE FUNCTION management_private.read_expense_statement_report(
  _actor_id uuid, _aal text, _issued_at bigint,
  _matter_id uuid DEFAULT NULL, _from_date date DEFAULT NULL, _to_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  rows_json jsonb;
  total_exp numeric(14,2) := 0;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot access expense statements.' USING ERRCODE = '42501';
  END IF;

  SELECT
    coalesce(jsonb_agg(jsonb_build_object(
      'matter_number', m.matter_number, 'matter_title', m.title,
      'client_name', c.full_name, 'transaction_date', fp.transaction_date,
      'entry_kind', fp.entry_kind, 'purpose', fp.purpose, 'fund_class', fp.fund_class,
      'method', fp.method, 'reference', fp.reference, 'amount', fp.amount,
      'actor_name', p.full_name
    ) ORDER BY fp.transaction_date DESC, fp.recorded_at DESC), '[]'::jsonb),
    coalesce(sum(fp.amount), 0)
  INTO rows_json, total_exp
  FROM management_private.financial_postings fp
  JOIN public.matters m ON m.id = fp.matter_id
  JOIN public.clients c ON c.id = m.client_id
  LEFT JOIN public.profiles p ON p.id = fp.actor_id
  WHERE fp.entry_kind IN ('expense', 'refund')
    AND (_matter_id IS NULL OR fp.matter_id = _matter_id)
    AND (_from_date IS NULL OR fp.transaction_date >= _from_date)
    AND (_to_date IS NULL OR fp.transaction_date <= _to_date)
    AND ('admin' = ANY(actor_roles) OR m.responsible_advocate = _actor_id)
    AND NOT EXISTS (
      SELECT 1 FROM management_private.financial_postings rev WHERE rev.reverses_posting_id = fp.id
    );

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'report_generated', 'expense_statement_pdf', coalesce(_matter_id, _actor_id));

  RETURN jsonb_build_object(
    'letterhead', management_private.firm_letterhead_details(_actor_id),
    'matter_id', _matter_id,
    'total_expenses', total_exp,
    'items', rows_json
  );
END;
$function$;

-- 6. Client Account Summary Report
CREATE OR REPLACE FUNCTION management_private.read_client_account_summary_report(
  _actor_id uuid, _aal text, _issued_at bigint, _client_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  client_rec record;
  matters_json jsonb;
  total_billed numeric(14,2) := 0;
  total_received numeric(14,2) := 0;
  total_outstanding numeric(14,2) := 0;
  total_client_funds numeric(14,2) := 0;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot access client account summaries.' USING ERRCODE = '42501';
  END IF;

  SELECT c.id, c.client_number, c.full_name, c.client_type, c.phone, c.email
  INTO client_rec FROM public.clients c WHERE c.id = _client_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  WITH matter_rows AS (
    SELECT
      m.matter_number,
      m.title,
      coalesce(cat.label, initcap(m.matter_type::text)) AS matter_type,
      coalesce(meta.legal_status, m.status::text) AS legal_status,
      adv.full_name AS responsible_lawyer_name,
      management_private.compute_matter_financial_summary(m.id) AS summary
    FROM public.matters m
    LEFT JOIN public.profiles adv ON adv.id = m.responsible_advocate
    LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
    LEFT JOIN management_private.matter_categories cat ON cat.code = meta.category_code
    WHERE m.client_id = _client_id
      AND ('admin' = ANY(actor_roles) OR m.responsible_advocate = _actor_id)
  )
  SELECT
    coalesce(jsonb_agg(jsonb_build_object(
      'matter_number', mr.matter_number,
      'title', mr.title,
      'matter_type', mr.matter_type,
      'legal_status', mr.legal_status,
      'financial_status', mr.summary->>'financial_status',
      'responsible_lawyer_name', mr.responsible_lawyer_name,
      'legal_fees_billed', (mr.summary->>'legal_fees_billed')::numeric,
      'legal_fees_net_received', (mr.summary->>'legal_fees_net_received')::numeric,
      'legal_fees_outstanding', (mr.summary->>'legal_fees_outstanding')::numeric,
      'client_funds_balance', (mr.summary->>'client_funds_balance')::numeric,
      'third_party_balance', (mr.summary->>'third_party_balance')::numeric
    )), '[]'::jsonb),
    coalesce(sum((mr.summary->>'legal_fees_billed')::numeric), 0),
    coalesce(sum((mr.summary->>'legal_fees_net_received')::numeric), 0),
    coalesce(sum((mr.summary->>'legal_fees_outstanding')::numeric), 0),
    coalesce(sum((mr.summary->>'client_funds_balance')::numeric), 0)
  INTO matters_json, total_billed, total_received, total_outstanding, total_client_funds
  FROM matter_rows mr;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'report_generated', 'client_account_summary_pdf', _client_id);

  RETURN jsonb_build_object(
    'letterhead', management_private.firm_letterhead_details(_actor_id),
    'client', jsonb_build_object(
      'id', client_rec.id, 'client_number', client_rec.client_number,
      'full_name', client_rec.full_name, 'client_type', client_rec.client_type,
      'phone', client_rec.phone, 'email', client_rec.email
    ),
    'totals', jsonb_build_object(
      'legal_fees_billed', total_billed,
      'legal_fees_received', total_received,
      'legal_fees_outstanding', total_outstanding,
      'client_funds_balance', total_client_funds
    ),
    'matters', matters_json
  );
END;
$function$;

-- 7. Court Diary / Cause List Report (all roles scoped to authorized files)
CREATE OR REPLACE FUNCTION management_private.read_court_diary_report(
  _actor_id uuid, _aal text, _issued_at bigint,
  _from_date date DEFAULT NULL, _to_date date DEFAULT NULL, _lawyer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  events_json jsonb;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF _lawyer_id IS NOT NULL AND NOT ('admin' = ANY(actor_roles)) AND _lawyer_id <> _actor_id THEN
    RAISE EXCEPTION 'Only administrators can generate another lawyer diary report.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'matter_number', d.matter_number,
    'external_case_number', d.external_case_number,
    'client_name', d.client_name,
    'lawyer_name', d.lawyer_name,
    'assigned_secretaries', d.assigned_secretaries,
    'court', d.court,
    'venue', d.venue,
    'purpose', d.purpose,
    'scheduled_at', d.scheduled_at,
    'expected_stage', d.expected_stage,
    'expected_action', d.expected_action,
    'status', d.status,
    'outcome', d.outcome
  ) ORDER BY d.scheduled_at ASC), '[]'::jsonb) INTO events_json
  FROM management_private.list_court_diary(_actor_id, _aal, _issued_at, NULL, _lawyer_id) d
  WHERE (_from_date IS NULL OR (d.scheduled_at AT TIME ZONE 'Africa/Nairobi')::date >= _from_date)
    AND (_to_date IS NULL OR (d.scheduled_at AT TIME ZONE 'Africa/Nairobi')::date <= _to_date);

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'report_generated', 'court_diary_pdf', coalesce(_lawyer_id, _actor_id));

  RETURN jsonb_build_object(
    'letterhead', management_private.firm_letterhead_details(_actor_id),
    'events', events_json
  );
END;
$function$;

-- 8. Lawyer-Specific Performance & Workload Report
CREATE OR REPLACE FUNCTION management_private.read_lawyer_report(
  _actor_id uuid, _aal text, _issued_at bigint,
  _lawyer_id uuid DEFAULT NULL, _from_date date DEFAULT NULL, _to_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  target_id uuid;
  lawyer_name text;
  matters_json jsonb;
  total_billed numeric(14,2) := 0;
  total_received numeric(14,2) := 0;
  total_outstanding numeric(14,2) := 0;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot access lawyer-specific reports.' USING ERRCODE = '42501';
  END IF;
  target_id := coalesce(_lawyer_id, _actor_id);
  IF NOT ('admin' = ANY(actor_roles)) AND target_id <> _actor_id THEN
    RAISE EXCEPTION 'Lawyers can only generate their own report.' USING ERRCODE = '42501';
  END IF;

  SELECT p.full_name INTO lawyer_name FROM public.profiles p WHERE p.id = target_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lawyer profile not found.' USING ERRCODE = '22023'; END IF;

  WITH matter_rows AS (
    SELECT
      m.matter_number,
      lit.case_number AS external_case_number,
      c.full_name AS client_name,
      m.title,
      coalesce(cat.label, initcap(m.matter_type::text)) AS matter_type,
      coalesce(meta.legal_status, m.status::text) AS legal_status,
      st.current_stage,
      m.opened_on,
      management_private.compute_matter_financial_summary(m.id) AS summary
    FROM public.matters m
    JOIN public.clients c ON c.id = m.client_id
    LEFT JOIN public.litigation_matters lit ON lit.matter_id = m.id
    LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
    LEFT JOIN management_private.matter_categories cat ON cat.code = meta.category_code
    LEFT JOIN management_private.matter_stage_state st ON st.matter_id = m.id
    WHERE m.responsible_advocate = target_id
      AND (_from_date IS NULL OR m.opened_on >= _from_date)
      AND (_to_date IS NULL OR m.opened_on <= _to_date)
  )
  SELECT
    coalesce(jsonb_agg(jsonb_build_object(
      'matter_number', mr.matter_number,
      'external_case_number', mr.external_case_number,
      'client_name', mr.client_name,
      'title', mr.title,
      'matter_type', mr.matter_type,
      'current_stage', mr.current_stage,
      'legal_status', mr.legal_status,
      'financial_status', mr.summary->>'financial_status',
      'legal_fees_billed', (mr.summary->>'legal_fees_billed')::numeric,
      'legal_fees_received', (mr.summary->>'legal_fees_net_received')::numeric,
      'legal_fees_outstanding', (mr.summary->>'legal_fees_outstanding')::numeric
    ) ORDER BY mr.opened_on DESC), '[]'::jsonb),
    coalesce(sum((mr.summary->>'legal_fees_billed')::numeric), 0),
    coalesce(sum((mr.summary->>'legal_fees_net_received')::numeric), 0),
    coalesce(sum((mr.summary->>'legal_fees_outstanding')::numeric), 0)
  INTO matters_json, total_billed, total_received, total_outstanding
  FROM matter_rows mr;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'report_generated', 'lawyer_report_pdf', target_id);

  RETURN jsonb_build_object(
    'letterhead', management_private.firm_letterhead_details(_actor_id),
    'lawyer_name', lawyer_name,
    'totals', jsonb_build_object(
      'legal_fees_billed', total_billed,
      'legal_fees_received', total_received,
      'legal_fees_outstanding', total_outstanding
    ),
    'matters', matters_json
  );
END;
$function$;

-- 9. Firm-Wide Financial Report (Admin-only)
CREATE OR REPLACE FUNCTION management_private.read_firm_financial_report(
  _actor_id uuid, _aal text, _issued_at bigint,
  _from_date date DEFAULT NULL, _to_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  by_lawyer jsonb;
  method_totals jsonb;
  summary_totals jsonb;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can generate firm-wide financial reports.' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'lawyer_name', p.full_name,
    'files_count', (SELECT count(*)::integer FROM public.matters m WHERE m.responsible_advocate = p.id),
    'legal_fees_billed', coalesce((
      SELECT sum((management_private.compute_matter_financial_summary(m.id)->>'legal_fees_billed')::numeric)
      FROM public.matters m WHERE m.responsible_advocate = p.id
    ), 0),
    'legal_fees_received', coalesce((
      SELECT sum((management_private.compute_matter_financial_summary(m.id)->>'legal_fees_net_received')::numeric)
      FROM public.matters m WHERE m.responsible_advocate = p.id
    ), 0),
    'legal_fees_outstanding', coalesce((
      SELECT sum((management_private.compute_matter_financial_summary(m.id)->>'legal_fees_outstanding')::numeric)
      FROM public.matters m WHERE m.responsible_advocate = p.id
    ), 0),
    'client_funds_balance', coalesce((
      SELECT sum((management_private.compute_matter_financial_summary(m.id)->>'client_funds_balance')::numeric)
      FROM public.matters m WHERE m.responsible_advocate = p.id
    ), 0)
  ) ORDER BY p.full_name), '[]'::jsonb) INTO by_lawyer
  FROM public.profiles p
  JOIN public.user_roles ur ON ur.user_id = p.id
  WHERE ur.role::text = 'advocate' AND p.is_active AND p.account_status = 'active';

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'method', sub.method, 'received', sub.received, 'expenses', sub.expenses
  )), '[]'::jsonb) INTO method_totals
  FROM (
    SELECT
      fp.method,
      coalesce(sum(fp.amount) FILTER (WHERE fp.entry_kind = 'receipt' AND (fp.method <> 'cheque' OR ver.outcome = 'cleared')), 0) AS received,
      coalesce(sum(fp.amount) FILTER (WHERE fp.entry_kind IN ('expense', 'refund') AND coalesce(ver.outcome, '') <> 'rejected'), 0) AS expenses
    FROM management_private.financial_postings fp
    LEFT JOIN LATERAL (
      SELECT ev.outcome FROM management_private.financial_verification_events ev
      WHERE ev.posting_id = fp.id ORDER BY ev.occurred_at DESC LIMIT 1
    ) ver ON true
    WHERE fp.entry_kind <> 'reversal'
      AND NOT EXISTS (SELECT 1 FROM management_private.financial_postings rev WHERE rev.reverses_posting_id = fp.id)
      AND (_from_date IS NULL OR fp.transaction_date >= _from_date)
      AND (_to_date IS NULL OR fp.transaction_date <= _to_date)
    GROUP BY fp.method
  ) sub;

  SELECT jsonb_build_object(
    'legal_fees_billed', coalesce(sum((management_private.compute_matter_financial_summary(m.id)->>'legal_fees_billed')::numeric), 0),
    'legal_fees_received', coalesce(sum((management_private.compute_matter_financial_summary(m.id)->>'legal_fees_net_received')::numeric), 0),
    'legal_fees_outstanding', coalesce(sum((management_private.compute_matter_financial_summary(m.id)->>'legal_fees_outstanding')::numeric), 0),
    'client_funds_balance', coalesce(sum((management_private.compute_matter_financial_summary(m.id)->>'client_funds_balance')::numeric), 0),
    'third_party_balance', coalesce(sum((management_private.compute_matter_financial_summary(m.id)->>'third_party_balance')::numeric), 0),
    'expenses', coalesce(sum((management_private.compute_matter_financial_summary(m.id)->>'expenses')::numeric), 0),
    'pending_cheque_amount', coalesce(sum((management_private.compute_matter_financial_summary(m.id)->>'pending_cheque_amount')::numeric), 0)
  ) INTO summary_totals
  FROM public.matters m;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'report_generated', 'firm_financial_pdf', _actor_id);

  RETURN jsonb_build_object(
    'letterhead', management_private.firm_letterhead_details(_actor_id),
    'totals', summary_totals,
    'by_lawyer', by_lawyer,
    'method_breakdown', method_totals
  );
END;
$function$;

-- 10. Closed & Concluded Files Report (Legal Status vs Independent Financial Status)
CREATE OR REPLACE FUNCTION management_private.read_closed_files_report(
  _actor_id uuid, _aal text, _issued_at bigint,
  _from_date date DEFAULT NULL, _to_date date DEFAULT NULL, _lawyer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  rows_json jsonb;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot access closed-file financial reports.' USING ERRCODE = '42501';
  END IF;
  IF _lawyer_id IS NOT NULL AND NOT ('admin' = ANY(actor_roles)) AND _lawyer_id <> _actor_id THEN
    RAISE EXCEPTION 'Only administrators can filter another lawyer closed files.' USING ERRCODE = '42501';
  END IF;

  WITH closed_rows AS (
    SELECT
      m.matter_number,
      lit.case_number AS external_case_number,
      c.full_name AS client_name,
      m.title,
      coalesce(cat.label, initcap(m.matter_type::text)) AS matter_type,
      adv.full_name AS responsible_lawyer_name,
      coalesce(meta.legal_status, m.status::text) AS legal_status,
      m.opened_on,
      m.closed_on,
      management_private.compute_matter_financial_summary(m.id) AS summary
    FROM public.matters m
    JOIN public.clients c ON c.id = m.client_id
    LEFT JOIN public.profiles adv ON adv.id = m.responsible_advocate
    LEFT JOIN public.litigation_matters lit ON lit.matter_id = m.id
    LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
    LEFT JOIN management_private.matter_categories cat ON cat.code = meta.category_code
    WHERE coalesce(meta.legal_status, m.status::text) IN ('concluded', 'closed', 'archived')
      AND ('admin' = ANY(actor_roles) OR m.responsible_advocate = _actor_id)
      AND (_lawyer_id IS NULL OR m.responsible_advocate = _lawyer_id)
      AND (_from_date IS NULL OR coalesce(m.closed_on, m.opened_on) >= _from_date)
      AND (_to_date IS NULL OR coalesce(m.closed_on, m.opened_on) <= _to_date)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'matter_number', cr.matter_number,
    'external_case_number', cr.external_case_number,
    'client_name', cr.client_name,
    'title', cr.title,
    'matter_type', cr.matter_type,
    'responsible_lawyer_name', cr.responsible_lawyer_name,
    'legal_status', cr.legal_status,
    'financial_status', cr.summary->>'financial_status',
    'legal_fees_outstanding', (cr.summary->>'legal_fees_outstanding')::numeric,
    'opened_on', cr.opened_on,
    'closed_on', cr.closed_on
  ) ORDER BY coalesce(cr.closed_on, cr.opened_on) DESC), '[]'::jsonb) INTO rows_json
  FROM closed_rows cr;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'report_generated', 'closed_files_pdf', coalesce(_lawyer_id, _actor_id));

  RETURN jsonb_build_object(
    'letterhead', management_private.firm_letterhead_details(_actor_id),
    'files', rows_json
  );
END;
$function$;

-- Ownership & Execution Grants
ALTER FUNCTION management_private.firm_letterhead_details(uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_individual_file_dossier(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_case_progress_report(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_court_attendance_report(uuid, text, bigint, uuid, date, date) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_payment_statement_report(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_expense_statement_report(uuid, text, bigint, uuid, date, date) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_client_account_summary_report(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_court_diary_report(uuid, text, bigint, date, date, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_lawyer_report(uuid, text, bigint, uuid, date, date) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_firm_financial_report(uuid, text, bigint, date, date) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_closed_files_report(uuid, text, bigint, date, date, uuid) OWNER TO management_identity_owner;

REVOKE ALL ON FUNCTION management_private.firm_letterhead_details(uuid) FROM PUBLIC, anon, authenticated, management_workspace_executor;
REVOKE ALL ON FUNCTION management_private.read_individual_file_dossier(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_case_progress_report(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_court_attendance_report(uuid, text, bigint, uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_payment_statement_report(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_expense_statement_report(uuid, text, bigint, uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_client_account_summary_report(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_court_diary_report(uuid, text, bigint, date, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_lawyer_report(uuid, text, bigint, uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_firm_financial_report(uuid, text, bigint, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_closed_files_report(uuid, text, bigint, date, date, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION management_private.firm_letterhead_details(uuid) TO management_identity_owner;
GRANT EXECUTE ON FUNCTION management_private.read_individual_file_dossier(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_case_progress_report(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_court_attendance_report(uuid, text, bigint, uuid, date, date) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_payment_statement_report(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_expense_statement_report(uuid, text, bigint, uuid, date, date) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_client_account_summary_report(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_court_diary_report(uuid, text, bigint, date, date, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_lawyer_report(uuid, text, bigint, uuid, date, date) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_firm_financial_report(uuid, text, bigint, date, date) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_closed_files_report(uuid, text, bigint, date, date, uuid) TO management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;

NOTIFY pgrst, 'reload schema';
