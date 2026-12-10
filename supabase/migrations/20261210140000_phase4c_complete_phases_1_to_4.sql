-- Phase 4C: Complete Phases 1-4 alignment with the client architecture PDF
-- Adds all 8 legal categories + configurable templates, category stage catalogs,
-- full file metadata, agreed/billed fees + payment purpose categories + financial status,
-- secretary notifications, role-scoped dashboard overview RPC, and mediated audit feed.

CREATE TABLE management_private.matter_categories (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,48}$'),
  label text NOT NULL CHECK (length(trim(label)) BETWEEN 2 AND 120),
  file_prefix text NOT NULL CHECK (file_prefix ~ '^[A-Z0-9]{2,8}$'),
  base_matter_type public.matter_type NOT NULL,
  is_court_going boolean NOT NULL DEFAULT false,
  is_enabled boolean NOT NULL DEFAULT true,
  display_order integer NOT NULL DEFAULT 100 CHECK (display_order > 0)
);

INSERT INTO management_private.matter_categories (
  code, label, file_prefix, base_matter_type, is_court_going, is_enabled, display_order
) VALUES
  ('civil_litigation', 'Civil Litigation', 'CIV', 'litigation', true, true, 1),
  ('criminal_litigation', 'Criminal Litigation', 'CRM', 'litigation', true, true, 2),
  ('conveyancing', 'Conveyancing', 'CNV', 'land', false, true, 3),
  ('commercial_law', 'Commercial Law', 'COM', 'advisory', false, true, 4),
  ('family_law', 'Family Law', 'FAM', 'family', true, true, 5),
  ('employment_labour', 'Employment & Labour Matters', 'EMP', 'litigation', true, true, 6),
  ('succession_probate', 'Succession & Probate', 'SUC', 'family', true, true, 7),
  ('other_legal_matters', 'Other Legal Matters', 'OTH', 'advisory', false, true, 8)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE management_private.category_stage_templates (
  category_code text NOT NULL REFERENCES management_private.matter_categories(code) ON DELETE RESTRICT,
  stage_code text NOT NULL CHECK (stage_code ~ '^[a-z0-9_]{2,80}$'),
  display_order integer NOT NULL CHECK (display_order > 0),
  label text NOT NULL CHECK (length(trim(label)) BETWEEN 2 AND 140),
  is_enabled boolean NOT NULL DEFAULT true,
  PRIMARY KEY (category_code, stage_code),
  UNIQUE (category_code, display_order)
);

-- Seed Civil Litigation (18 stages from PDF pp. 7-8)
INSERT INTO management_private.category_stage_templates (category_code, stage_code, display_order, label) VALUES
  ('civil_litigation', 'client_consultation', 1, 'Client consultation'),
  ('civil_litigation', 'file_opened', 2, 'File opened'),
  ('civil_litigation', 'instruction_fees_agreed', 3, 'Instruction fees agreed'),
  ('civil_litigation', 'deposit_instruction_fees_paid', 4, 'Deposit on instruction fees paid'),
  ('civil_litigation', 'instructions_received', 5, 'Instructions received'),
  ('civil_litigation', 'pleadings_preparation', 6, 'Pleadings preparation'),
  ('civil_litigation', 'filing_fees_assessed', 7, 'Filing fees assessed'),
  ('civil_litigation', 'filing_deposit_paid', 8, 'Filing deposit paid'),
  ('civil_litigation', 'matter_lodged_in_court', 9, 'Matter lodged in court'),
  ('civil_litigation', 'service_of_documents', 10, 'Service of documents'),
  ('civil_litigation', 'response_or_defence_received', 11, 'Response or defence received'),
  ('civil_litigation', 'pre_trial_directions', 12, 'Pre-trial directions'),
  ('civil_litigation', 'hearing', 13, 'Hearing'),
  ('civil_litigation', 'judgment', 14, 'Judgment'),
  ('civil_litigation', 'decree_or_execution', 15, 'Decree or execution'),
  ('civil_litigation', 'matter_concluded', 16, 'Matter concluded'),
  ('civil_litigation', 'file_closed', 17, 'File closed'),
  ('civil_litigation', 'full_fees_settled_outstanding', 18, 'Full fees settled / outstanding')
ON CONFLICT (category_code, stage_code) DO NOTHING;

-- Seed Criminal Litigation (15 stages from PDF p. 8)
INSERT INTO management_private.category_stage_templates (category_code, stage_code, display_order, label) VALUES
  ('criminal_litigation', 'client_consultation', 1, 'Client consultation'),
  ('criminal_litigation', 'file_opened', 2, 'File opened'),
  ('criminal_litigation', 'instructions_received', 3, 'Instructions received'),
  ('criminal_litigation', 'first_court_appearance', 4, 'First court appearance'),
  ('criminal_litigation', 'plea_taking', 5, 'Plea taking'),
  ('criminal_litigation', 'bond_or_bail_proceedings', 6, 'Bond or bail proceedings'),
  ('criminal_litigation', 'mention', 7, 'Mention'),
  ('criminal_litigation', 'pre_trial', 8, 'Pre-trial'),
  ('criminal_litigation', 'hearing', 9, 'Hearing'),
  ('criminal_litigation', 'defence_proceedings', 10, 'Defence proceedings'),
  ('criminal_litigation', 'judgment', 11, 'Judgment'),
  ('criminal_litigation', 'sentencing', 12, 'Sentencing'),
  ('criminal_litigation', 'appeal', 13, 'Appeal'),
  ('criminal_litigation', 'matter_concluded', 14, 'Matter concluded'),
  ('criminal_litigation', 'file_closed', 15, 'File closed')
ON CONFLICT (category_code, stage_code) DO NOTHING;

-- Seed Conveyancing (16 stages from PDF pp. 8-9)
INSERT INTO management_private.category_stage_templates (category_code, stage_code, display_order, label) VALUES
  ('conveyancing', 'client_instructions_received', 1, 'Client instructions received'),
  ('conveyancing', 'file_opened', 2, 'File opened'),
  ('conveyancing', 'fees_agreed_upon', 3, 'Fees agreed upon'),
  ('conveyancing', 'property_search_requested', 4, 'Property search requested'),
  ('conveyancing', 'search_completed', 5, 'Search completed'),
  ('conveyancing', 'sale_agreement_preparation', 6, 'Sale agreement preparation'),
  ('conveyancing', 'agreement_execution', 7, 'Agreement execution'),
  ('conveyancing', 'stamp_duty_assessment', 8, 'Stamp duty assessment'),
  ('conveyancing', 'stamp_duty_payment', 9, 'Stamp duty payment'),
  ('conveyancing', 'transfer_documentation', 10, 'Transfer documentation'),
  ('conveyancing', 'land_registry_lodgement', 11, 'Land registry lodgement'),
  ('conveyancing', 'registration', 12, 'Registration'),
  ('conveyancing', 'title_processing', 13, 'Title processing'),
  ('conveyancing', 'completion', 14, 'Completion'),
  ('conveyancing', 'file_closed', 15, 'File closed'),
  ('conveyancing', 'fees_settled', 16, 'Fees settled')
ON CONFLICT (category_code, stage_code) DO NOTHING;

-- Starter workflows for Commercial, Family, Employment & Labour, Succession & Probate, and Other Legal Matters
INSERT INTO management_private.category_stage_templates (category_code, stage_code, display_order, label)
SELECT cat.code, st.stage_code, st.display_order, st.label
FROM (VALUES
  ('commercial_law'),
  ('family_law'),
  ('employment_labour'),
  ('succession_probate'),
  ('other_legal_matters')
) AS cat(code)
CROSS JOIN (VALUES
  ('instructions_received', 1, 'Client instructions received'),
  ('file_opened', 2, 'File opened'),
  ('fees_agreed', 3, 'Fees agreed'),
  ('drafting_and_filing', 4, 'Drafting / filing / lodgement'),
  ('active_handling', 5, 'Active handling / proceedings'),
  ('matter_concluded', 6, 'Matter concluded'),
  ('file_closed', 7, 'File closed')
) AS st(stage_code, display_order, label)
ON CONFLICT (category_code, stage_code) DO NOTHING;

CREATE TABLE management_private.matter_file_metadata (
  matter_id uuid PRIMARY KEY REFERENCES public.matters(id) ON DELETE CASCADE,
  category_code text NOT NULL REFERENCES management_private.matter_categories(code) ON DELETE RESTRICT,
  opposing_party text,
  court_or_registry text,
  brief_description text,
  legal_status text NOT NULL DEFAULT 'active'
    CHECK (legal_status IN ('pending_opening', 'active', 'awaiting_court_action', 'concluded', 'closed', 'archived'))
);

-- Allow category_stage_templates OR legacy matter_stage_catalog values in matter_stage_state
DO $$
DECLARE
  fk_name text;
BEGIN
  FOR fk_name IN
    SELECT con.conname
    FROM pg_catalog.pg_constraint con
    WHERE con.conrelid = 'management_private.matter_stage_state'::regclass
      AND con.contype = 'f'
      AND con.confrelid = 'management_private.matter_stage_catalog'::regclass
  LOOP
    EXECUTE format('ALTER TABLE management_private.matter_stage_state DROP CONSTRAINT IF EXISTS %I', fk_name);
  END LOOP;
END $$;

-- Phase 3 completion: Payment purpose categories, financial agreements, and transaction date
CREATE TABLE management_private.payment_purpose_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_group text NOT NULL CHECK (practice_group IN ('civil_litigation', 'criminal_litigation', 'conveyancing', 'general')),
  label text NOT NULL CHECK (length(trim(label)) BETWEEN 2 AND 120),
  is_enabled boolean NOT NULL DEFAULT true,
  display_order integer NOT NULL DEFAULT 100 CHECK (display_order > 0),
  UNIQUE (practice_group, label)
);

INSERT INTO management_private.payment_purpose_categories (practice_group, label, display_order) VALUES
  ('civil_litigation', 'Filing fees', 1),
  ('civil_litigation', 'Court fees', 2),
  ('civil_litigation', 'Process server fees', 3),
  ('civil_litigation', 'Legal fees', 4),
  ('civil_litigation', 'Disbursements', 5),
  ('civil_litigation', 'Search fees', 6),
  ('civil_litigation', 'Transport', 7),
  ('civil_litigation', 'Other specified expenses', 8),

  ('criminal_litigation', 'File opening fees', 1),
  ('criminal_litigation', 'Legal fees', 2),
  ('criminal_litigation', 'Court attendance fees', 3),
  ('criminal_litigation', 'Disbursements', 4),
  ('criminal_litigation', 'Transport', 5),
  ('criminal_litigation', 'Other specified expenses', 6),

  ('conveyancing', 'File opening fees', 1),
  ('conveyancing', 'Search fees', 2),
  ('conveyancing', 'Stamp duty', 3),
  ('conveyancing', 'Registration fees', 4),
  ('conveyancing', 'Valuation fees', 5),
  ('conveyancing', 'Legal fees', 6),
  ('conveyancing', 'Consent fees', 7),
  ('conveyancing', 'Other specified expenses', 8),

  ('general', 'File opening fees', 1),
  ('general', 'Legal fees', 2),
  ('general', 'Disbursements', 3),
  ('general', 'Consultation fees', 4),
  ('general', 'Transport', 5),
  ('general', 'Other specified expenses', 6)
ON CONFLICT (practice_group, label) DO NOTHING;

CREATE TABLE management_private.financial_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  category_label text NOT NULL CHECK (length(trim(category_label)) BETWEEN 1 AND 120),
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 300),
  fund_class text NOT NULL CHECK (fund_class IN ('legal_fee', 'client_funds', 'third_party_disbursement')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0 AND amount <> 'NaN'::numeric),
  attendance_id uuid REFERENCES public.court_attendances(id) ON DELETE SET NULL,
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_id, request_id)
);

CREATE INDEX financial_agreements_matter_idx
  ON management_private.financial_agreements(matter_id, recorded_at DESC);

ALTER TABLE management_private.financial_postings
  ADD COLUMN IF NOT EXISTS transaction_date date NOT NULL DEFAULT (timezone('Africa/Nairobi', now())::date);

-- Phase 4 completion: Secretary notifications + attendance fee task completion
ALTER TABLE management_private.workspace_notifications
  ALTER COLUMN attendance_history_id DROP NOT NULL;

ALTER TABLE management_private.workspace_notifications
  ADD COLUMN IF NOT EXISTS message text;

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
    'secretary_access_approved',
    'secretary_access_rejected',
    'secretary_access_revoked'
  ));

-- RLS and grants
ALTER TABLE management_private.matter_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.category_stage_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.matter_file_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.payment_purpose_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.financial_agreements ENABLE ROW LEVEL SECURITY;

CREATE POLICY management_identity_owner_categories_read ON management_private.matter_categories
  FOR SELECT TO management_identity_owner USING (true);
CREATE POLICY management_identity_owner_categories_write ON management_private.matter_categories
  FOR ALL TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin())
  WITH CHECK (management_private.current_actor_is_verified_admin());

CREATE POLICY management_identity_owner_stage_templates_read ON management_private.category_stage_templates
  FOR SELECT TO management_identity_owner USING (true);
CREATE POLICY management_identity_owner_stage_templates_write ON management_private.category_stage_templates
  FOR ALL TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin())
  WITH CHECK (management_private.current_actor_is_verified_admin());

CREATE POLICY management_identity_owner_file_metadata_access ON management_private.matter_file_metadata
  FOR ALL TO management_identity_owner
  USING (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id));

CREATE POLICY management_identity_owner_purpose_categories_read ON management_private.payment_purpose_categories
  FOR SELECT TO management_identity_owner USING (true);
CREATE POLICY management_identity_owner_purpose_categories_write ON management_private.payment_purpose_categories
  FOR ALL TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin())
  WITH CHECK (management_private.current_actor_is_verified_admin());

CREATE POLICY management_identity_owner_financial_agreements_read ON management_private.financial_agreements
  FOR SELECT TO management_identity_owner
  USING (
    management_private.current_actor_is_verified_admin()
    OR EXISTS (
      SELECT 1 FROM public.matters matter
      WHERE matter.id = matter_id
        AND matter.responsible_advocate = management_private.current_actor_id()
    )
  );
CREATE POLICY management_identity_owner_financial_agreements_write ON management_private.financial_agreements
  FOR INSERT TO management_identity_owner
  WITH CHECK (
    actor_id = management_private.current_actor_id()
    AND (
      management_private.current_actor_is_verified_admin()
      OR EXISTS (
        SELECT 1 FROM public.matters matter
        WHERE matter.id = matter_id
          AND matter.responsible_advocate = management_private.current_actor_id()
      )
    )
  );

DROP POLICY IF EXISTS management_identity_owner_workspace_notification_insert ON management_private.workspace_notifications;
CREATE POLICY management_identity_owner_workspace_notification_insert ON management_private.workspace_notifications
  FOR INSERT TO management_identity_owner
  WITH CHECK (
    management_private.current_actor_is_verified_admin()
    OR (
      attendance_history_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM management_private.court_attendance_history history
        WHERE history.id = attendance_history_id
      )
    )
  );

CREATE POLICY management_identity_owner_attendance_fee_task_update ON management_private.attendance_fee_tasks
  FOR UPDATE TO management_identity_owner
  USING (
    responsible_advocate = management_private.current_actor_id()
    OR management_private.current_actor_is_verified_admin()
  )
  WITH CHECK (
    responsible_advocate = management_private.current_actor_id()
    OR management_private.current_actor_is_verified_admin()
  );

DROP POLICY IF EXISTS management_identity_owner_lawyer_applications_admin ON public.lawyer_applications;
CREATE POLICY management_identity_owner_lawyer_applications_admin ON public.lawyer_applications
  FOR SELECT TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin());

DROP POLICY IF EXISTS management_identity_owner_auth_activity_admin ON public.auth_activity_logs;
CREATE POLICY management_identity_owner_auth_activity_admin ON public.auth_activity_logs
  FOR SELECT TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin());

GRANT SELECT, INSERT, UPDATE ON
  management_private.matter_categories,
  management_private.category_stage_templates,
  management_private.matter_file_metadata,
  management_private.payment_purpose_categories
  TO management_identity_owner;
GRANT SELECT, INSERT ON management_private.financial_agreements TO management_identity_owner;
GRANT UPDATE (completed_at) ON management_private.attendance_fee_tasks TO management_identity_owner;
GRANT SELECT ON public.lawyer_applications, public.auth_activity_logs TO management_identity_owner;
GRANT SELECT, INSERT (court_station, opposing_party) ON public.litigation_matters TO management_identity_owner;
GRANT INSERT (counterparty, authority_or_forum, summary) ON public.matter_details TO management_identity_owner;
GRANT INSERT (counterparty) ON public.land_transactions TO management_identity_owner;

REVOKE ALL ON
  management_private.matter_categories,
  management_private.category_stage_templates,
  management_private.matter_file_metadata,
  management_private.payment_purpose_categories,
  management_private.financial_agreements
  FROM PUBLIC, anon, authenticated, management_workspace_executor, management_staging_login, management_local_login;

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

CREATE OR REPLACE FUNCTION management_private.list_matter_categories(
  _actor_id uuid, _aal text, _issued_at bigint
)
RETURNS TABLE (
  code text, label text, file_prefix text, base_matter_type text,
  is_court_going boolean, is_enabled boolean, display_order integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  RETURN QUERY
    SELECT cat.code, cat.label, cat.file_prefix, cat.base_matter_type::text,
      cat.is_court_going, cat.is_enabled, cat.display_order
    FROM management_private.matter_categories cat
    ORDER BY cat.display_order, cat.label;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.upsert_matter_category(
  _actor_id uuid, _aal text, _issued_at bigint,
  _code text, _label text, _file_prefix text,
  _base_matter_type public.matter_type, _is_court_going boolean,
  _is_enabled boolean, _display_order integer
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  clean_code text := lower(regexp_replace(trim(coalesce(_code, '')), '[^a-z0-9_]+', '_', 'g'));
  clean_prefix text := upper(trim(coalesce(_file_prefix, '')));
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can manage practice categories.' USING ERRCODE = '42501';
  END IF;
  IF clean_code !~ '^[a-z][a-z0-9_]{1,48}$' OR length(trim(coalesce(_label, ''))) < 2
    OR clean_prefix !~ '^[A-Z0-9]{2,8}$' OR _display_order IS NULL OR _display_order < 1 THEN
    RAISE EXCEPTION 'Invalid practice category details.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO management_private.matter_categories(
    code, label, file_prefix, base_matter_type, is_court_going, is_enabled, display_order
  ) VALUES (
    clean_code, trim(_label), clean_prefix, _base_matter_type,
    coalesce(_is_court_going, false), coalesce(_is_enabled, true), _display_order
  )
  ON CONFLICT (code) DO UPDATE
  SET label = EXCLUDED.label,
      file_prefix = EXCLUDED.file_prefix,
      base_matter_type = EXCLUDED.base_matter_type,
      is_court_going = EXCLUDED.is_court_going,
      is_enabled = EXCLUDED.is_enabled,
      display_order = EXCLUDED.display_order;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'matter_category_updated', 'matter_category', _actor_id);

  RETURN clean_code;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_category_stages(
  _actor_id uuid, _aal text, _issued_at bigint, _category_code text
)
RETURNS TABLE (stage_code text, display_order integer, label text, is_enabled boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  RETURN QUERY
    SELECT tpl.stage_code, tpl.display_order, tpl.label, tpl.is_enabled
    FROM management_private.category_stage_templates tpl
    WHERE tpl.category_code = _category_code
    ORDER BY tpl.display_order;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.upsert_category_stage(
  _actor_id uuid, _aal text, _issued_at bigint,
  _category_code text, _stage_code text, _display_order integer,
  _label text, _is_enabled boolean
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  clean_stage text := lower(regexp_replace(trim(coalesce(_stage_code, '')), '[^a-z0-9_]+', '_', 'g'));
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can manage stage templates.' USING ERRCODE = '42501';
  END IF;
  IF clean_stage !~ '^[a-z0-9_]{2,80}$' OR length(trim(coalesce(_label, ''))) < 2
    OR _display_order IS NULL OR _display_order < 1 THEN
    RAISE EXCEPTION 'Invalid stage template entry.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO management_private.category_stage_templates(
    category_code, stage_code, display_order, label, is_enabled
  ) VALUES (
    _category_code, clean_stage, _display_order, trim(_label), coalesce(_is_enabled, true)
  )
  ON CONFLICT (category_code, stage_code) DO UPDATE
  SET display_order = EXCLUDED.display_order,
      label = EXCLUDED.label,
      is_enabled = EXCLUDED.is_enabled;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'stage_template_updated', 'category_stage_template', _actor_id);

  RETURN clean_stage;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.open_workspace_matter_v2(
  _actor_id uuid, _aal text, _issued_at bigint,
  _client_id uuid, _category_code text, _title text,
  _responsible_advocate uuid, _opposing_party text,
  _court_or_registry text, _brief_description text, _external_case_number text
)
RETURNS TABLE (id uuid, matter_number text, client_id uuid, matter_type text, category_code text, title text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  cat management_private.matter_categories%ROWTYPE;
  opened_id uuid;
  generated_number text;
  initial_stage text;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only lawyers and administrators can open files.' USING ERRCODE = '42501';
  END IF;
  SELECT c.* INTO cat FROM management_private.matter_categories c
  WHERE c.code = _category_code AND c.is_enabled;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected practice category is unavailable.' USING ERRCODE = '22023';
  END IF;
  IF length(trim(coalesce(_title, ''))) < 2 OR _responsible_advocate IS NULL THEN
    RAISE EXCEPTION 'File title and responsible lawyer are required.' USING ERRCODE = '22023';
  END IF;
  IF 'admin' <> ALL(actor_roles) AND _responsible_advocate <> _actor_id THEN
    RAISE EXCEPTION 'Lawyers may assign only their own new files.' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.profiles profile
  JOIN public.user_roles user_role ON user_role.user_id = profile.id
  WHERE profile.id = _responsible_advocate AND profile.is_active
    AND profile.account_status = 'active' AND user_role.role::text = 'advocate';
  IF NOT FOUND THEN RAISE EXCEPTION 'Responsible lawyer is not an active lawyer.' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clients client WHERE client.id = _client_id) THEN
    RAISE EXCEPTION 'Client is not available to this actor.' USING ERRCODE = '42501';
  END IF;
  IF NOT cat.is_court_going AND nullif(trim(_external_case_number), '') IS NOT NULL THEN
    RAISE EXCEPTION 'External court number is supported only for court-going matters.' USING ERRCODE = '22023';
  END IF;

  generated_number := cat.file_prefix || '-' || lpad(nextval('public.matter_number_seq')::text, 5, '0');

  INSERT INTO public.matters(
    matter_number, client_id, matter_type, title, status,
    responsible_advocate, notes, created_by
  ) VALUES (
    generated_number, _client_id, cat.base_matter_type, trim(_title), 'pending',
    _responsible_advocate, nullif(trim(_brief_description), ''), _actor_id
  ) RETURNING matters.id INTO opened_id;

  IF cat.is_court_going OR cat.base_matter_type = 'litigation' THEN
    INSERT INTO public.litigation_matters(matter_id, case_number, court_station, opposing_party)
    VALUES (
      opened_id,
      nullif(trim(_external_case_number), ''),
      nullif(trim(_court_or_registry), ''),
      nullif(trim(_opposing_party), '')
    );
  ELSIF cat.base_matter_type = 'land' THEN
    INSERT INTO public.land_transactions(matter_id, counterparty)
    VALUES (opened_id, nullif(trim(_opposing_party), ''));
  ELSE
    INSERT INTO public.matter_details(matter_id, counterparty, authority_or_forum, summary)
    VALUES (
      opened_id,
      nullif(trim(_opposing_party), ''),
      nullif(trim(_court_or_registry), ''),
      nullif(trim(_brief_description), '')
    );
  END IF;

  INSERT INTO management_private.matter_file_metadata(
    matter_id, category_code, opposing_party, court_or_registry, brief_description, legal_status
  ) VALUES (
    opened_id, cat.code, nullif(trim(_opposing_party), ''),
    nullif(trim(_court_or_registry), ''), nullif(trim(_brief_description), ''), 'active'
  );

  SELECT tpl.stage_code INTO initial_stage
  FROM management_private.category_stage_templates tpl
  WHERE tpl.category_code = cat.code AND tpl.is_enabled
  ORDER BY tpl.display_order LIMIT 1;

  INSERT INTO management_private.matter_stage_state(matter_id, matter_type, current_stage, updated_by)
  VALUES (opened_id, cat.base_matter_type, initial_stage, _actor_id);

  INSERT INTO management_private.matter_stage_history(
    matter_id, action, description, actor_id
  ) VALUES (opened_id, 'file_opened', 'File opened under ' || cat.label, _actor_id);

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'file_opened', 'matter', opened_id);

  RETURN QUERY
    SELECT matter.id, matter.matter_number, matter.client_id, matter.matter_type::text, cat.code, matter.title
    FROM public.matters matter WHERE matter.id = opened_id;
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
        ELSE (
          SELECT CASE
            WHEN coalesce(agg.billed, 0) = 0 AND coalesce(pay.received, 0) = 0 THEN 'NOT BILLED'
            WHEN coalesce(agg.billed, 0) > 0 AND coalesce(pay.received, 0) > coalesce(agg.billed, 0) THEN 'REFUND PENDING'
            WHEN coalesce(agg.billed, 0) > 0 AND coalesce(pay.received, 0) = coalesce(agg.billed, 0) THEN 'PAID IN FULL'
            WHEN coalesce(pay.received, 0) > 0 THEN 'PARTIALLY PAID'
            ELSE 'OUTSTANDING'
          END
          FROM (
            SELECT coalesce(sum(fa.amount), 0) AS billed
            FROM management_private.financial_agreements fa
            WHERE fa.matter_id = matter.id
          ) agg
          CROSS JOIN (
            SELECT coalesce(sum(fp.amount) FILTER (
              WHERE fp.entry_kind = 'receipt' AND coalesce(ver.outcome, '') <> 'rejected'
            ), 0) AS received
            FROM management_private.financial_postings fp
            LEFT JOIN LATERAL (
              SELECT ev.outcome FROM management_private.financial_verification_events ev
              WHERE ev.posting_id = fp.id ORDER BY ev.occurred_at DESC LIMIT 1
            ) ver ON true
            WHERE fp.matter_id = matter.id
          ) pay
        )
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

CREATE OR REPLACE FUNCTION management_private.advance_matter_stage(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid,
  _expected_stage text, _new_stage text, _description text,
  _document_id uuid, _request_id uuid
)
RETURNS TABLE (matter_id uuid, previous_stage text, new_stage text, occurred_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  matter_type_value public.matter_type;
  category_code_value text;
  prior_stage text;
  changed_at timestamptz;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only lawyers and administrators can advance legal stages.' USING ERRCODE = '42501';
  END IF;
  IF _request_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM management_private.matter_stage_history history
      WHERE history.actor_id = _actor_id AND history.request_id = _request_id
        AND history.matter_id <> _matter_id
    ) THEN
      RAISE EXCEPTION 'Request id was already used for another file.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY
      SELECT history.matter_id, history.previous_stage, history.new_stage, history.occurred_at
      FROM management_private.matter_stage_history history
      WHERE history.actor_id = _actor_id AND history.request_id = _request_id
        AND history.matter_id = _matter_id;
    IF FOUND THEN RETURN; END IF;
  END IF;
  SELECT matter.matter_type, meta.category_code
  INTO matter_type_value, category_code_value
  FROM public.matters matter
  LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = matter.id
  WHERE matter.id = _matter_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Matter is not available to this actor.' USING ERRCODE = '42501'; END IF;
  SELECT state.current_stage INTO prior_stage FROM management_private.matter_stage_state state
  WHERE state.matter_id = _matter_id FOR UPDATE;
  IF NOT FOUND OR prior_stage IS DISTINCT FROM _expected_stage THEN
    RAISE EXCEPTION 'Matter stage changed; refresh before retrying.' USING ERRCODE = '40001';
  END IF;
  IF NOT (
    (category_code_value IS NOT NULL AND EXISTS (
      SELECT 1 FROM management_private.category_stage_templates tpl
      WHERE tpl.category_code = category_code_value AND tpl.stage_code = _new_stage AND tpl.is_enabled
    ))
    OR EXISTS (
      SELECT 1 FROM management_private.matter_stage_catalog catalog
      WHERE catalog.matter_type = matter_type_value AND catalog.stage_code = _new_stage AND catalog.is_enabled
    )
  ) THEN
    RAISE EXCEPTION 'No approved workflow stage is configured for this matter.' USING ERRCODE = '42501';
  END IF;
  IF length(trim(coalesce(_description, ''))) < 1 OR _request_id IS NULL THEN
    RAISE EXCEPTION 'Stage description and request id are required.' USING ERRCODE = '22023';
  END IF;
  IF _document_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.documents document
    WHERE document.id = _document_id AND document.matter_id = _matter_id
  ) THEN
    RAISE EXCEPTION 'Supporting document is not linked to this file.' USING ERRCODE = '42501';
  END IF;
  UPDATE management_private.matter_stage_state state
  SET current_stage = _new_stage, updated_by = _actor_id, updated_at = now()
  WHERE state.matter_id = _matter_id;
  INSERT INTO management_private.matter_stage_history(
    matter_id, previous_stage, new_stage, action, description,
    document_id, request_id, actor_id
  ) VALUES (
    _matter_id, prior_stage, _new_stage, 'stage_advanced', trim(_description),
    _document_id, _request_id, _actor_id
  ) RETURNING management_private.matter_stage_history.occurred_at INTO changed_at;
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'matter_stage_advanced', 'matter', _matter_id);
  RETURN QUERY SELECT _matter_id, prior_stage, _new_stage, changed_at;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_payment_purpose_categories(
  _actor_id uuid, _aal text, _issued_at bigint, _practice_group text DEFAULT NULL
)
RETURNS TABLE (id uuid, practice_group text, label text, is_enabled boolean, display_order integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot access payment purpose categories.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT p.id, p.practice_group, p.label, p.is_enabled, p.display_order
    FROM management_private.payment_purpose_categories p
    WHERE (_practice_group IS NULL OR p.practice_group = _practice_group OR p.practice_group = 'general')
    ORDER BY p.practice_group, p.display_order, p.label;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.upsert_payment_purpose_category(
  _actor_id uuid, _aal text, _issued_at bigint,
  _practice_group text, _label text, _is_enabled boolean, _display_order integer
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  saved_id uuid;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can manage payment purpose categories.' USING ERRCODE = '42501';
  END IF;
  IF _practice_group NOT IN ('civil_litigation', 'criminal_litigation', 'conveyancing', 'general')
    OR length(trim(coalesce(_label, ''))) < 2 OR _display_order IS NULL OR _display_order < 1 THEN
    RAISE EXCEPTION 'Invalid payment purpose category.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO management_private.payment_purpose_categories(practice_group, label, is_enabled, display_order)
  VALUES (_practice_group, trim(_label), coalesce(_is_enabled, true), _display_order)
  ON CONFLICT (practice_group, label) DO UPDATE
  SET is_enabled = EXCLUDED.is_enabled,
      display_order = EXCLUDED.display_order
  RETURNING management_private.payment_purpose_categories.id INTO saved_id;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'payment_purpose_category_updated', 'payment_purpose_category', saved_id);

  RETURN saved_id;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.record_financial_agreement(
  _actor_id uuid, _aal text, _issued_at bigint,
  _matter_id uuid, _category_label text, _description text,
  _fund_class text, _amount numeric, _attendance_id uuid, _request_id uuid
)
RETURNS TABLE (id uuid, matter_id uuid, recorded_at timestamptz, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  responsible_actor uuid;
  existing_row management_private.financial_agreements%ROWTYPE;
  new_id uuid;
  posted_at timestamptz;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot record fee agreements.' USING ERRCODE = '42501';
  END IF;
  SELECT matter.responsible_advocate INTO responsible_actor
  FROM public.matters matter WHERE matter.id = _matter_id;
  IF NOT FOUND OR (NOT ('admin' = ANY(actor_roles)) AND responsible_actor <> _actor_id) THEN
    RAISE EXCEPTION 'Financial file is not available to this actor.' USING ERRCODE = '42501';
  END IF;
  IF _request_id IS NULL OR _amount IS NULL OR _amount <= 0 OR _amount = 'NaN'::numeric
    OR _fund_class NOT IN ('legal_fee', 'client_funds', 'third_party_disbursement')
    OR length(trim(coalesce(_category_label, ''))) < 1
    OR length(trim(coalesce(_description, ''))) < 1 THEN
    RAISE EXCEPTION 'Fee agreement details are invalid.' USING ERRCODE = '22023';
  END IF;

  SELECT fa.* INTO existing_row
  FROM management_private.financial_agreements fa
  WHERE fa.actor_id = _actor_id AND fa.request_id = _request_id;
  IF FOUND THEN
    IF existing_row.matter_id <> _matter_id OR existing_row.amount <> _amount THEN
      RAISE EXCEPTION 'Request id was already used with different agreement details.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT existing_row.id, existing_row.matter_id, existing_row.recorded_at, true;
    RETURN;
  END IF;

  INSERT INTO management_private.financial_agreements(
    matter_id, category_label, description, fund_class, amount, attendance_id, request_id, actor_id
  ) VALUES (
    _matter_id, trim(_category_label), trim(_description), _fund_class, _amount,
    _attendance_id, _request_id, _actor_id
  ) RETURNING financial_agreements.id, financial_agreements.recorded_at INTO new_id, posted_at;

  IF _attendance_id IS NOT NULL THEN
    UPDATE management_private.attendance_fee_tasks
    SET completed_at = coalesce(completed_at, now())
    WHERE attendance_id = _attendance_id AND matter_id = _matter_id;
  END IF;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
  VALUES (_actor_id, 'financial_agreement_recorded', 'financial_agreement', new_id);

  RETURN QUERY SELECT new_id, _matter_id, posted_at, false;
END;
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

  SELECT jsonb_build_object(
    'firm_name', 'C & E Law LLP Advocates',
    'generated_at', statement_time.generated_at,
    'matter_id', matter_info.id,
    'matter_number', matter_info.matter_number,
    'external_case_number', matter_info.external_case_number,
    'matter_title', matter_info.title,
    'matter_type', matter_info.matter_type,
    'legal_status', matter_info.legal_status,
    'financial_status', CASE
      WHEN coalesce(agreements.total_billed, 0) = 0 AND coalesce(ledger.total_received, 0) = 0 THEN 'NOT BILLED'
      WHEN coalesce(agreements.total_billed, 0) > 0 AND coalesce(ledger.total_received, 0) > coalesce(agreements.total_billed, 0) THEN 'REFUND PENDING'
      WHEN coalesce(agreements.total_billed, 0) > 0 AND coalesce(ledger.total_received, 0) = coalesce(agreements.total_billed, 0) THEN 'PAID IN FULL'
      WHEN coalesce(ledger.total_received, 0) > 0 THEN 'PARTIALLY PAID'
      ELSE 'OUTSTANDING'
    END,
    'client_name', matter_info.client_name,
    'responsible_lawyer_name', matter_info.responsible_lawyer_name,
    'posting_enabled', posting_enabled_flag,
    'agreements', coalesce(agreements.items, '[]'::jsonb),
    'transactions', coalesce(ledger.transactions, '[]'::jsonb),
    'method_breakdown', coalesce(methods.items, '[]'::jsonb),
    'purpose_breakdown', coalesce(purposes.items, '[]'::jsonb),
    'agreement_totals', jsonb_build_object(
      'total_billed', coalesce(agreements.total_billed, 0),
      'total_received', coalesce(ledger.total_received, 0),
      'outstanding_balance', greatest(coalesce(agreements.total_billed, 0) - coalesce(ledger.total_received, 0), 0),
      'legal_fees_billed', coalesce(agreements.legal_fees_billed, 0),
      'client_funds_billed', coalesce(agreements.client_funds_billed, 0),
      'third_party_billed', coalesce(agreements.third_party_billed, 0)
    ),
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
        'id', fa.id, 'category_label', fa.category_label, 'description', fa.description,
        'fund_class', fa.fund_class, 'amount', fa.amount, 'attendance_id', fa.attendance_id,
        'recorded_at', fa.recorded_at
      ) ORDER BY fa.recorded_at, fa.id) AS items,
      sum(fa.amount) AS total_billed,
      sum(fa.amount) FILTER (WHERE fa.fund_class = 'legal_fee') AS legal_fees_billed,
      sum(fa.amount) FILTER (WHERE fa.fund_class = 'client_funds') AS client_funds_billed,
      sum(fa.amount) FILTER (WHERE fa.fund_class = 'third_party_disbursement') AS third_party_billed
    FROM management_private.financial_agreements fa
    WHERE fa.matter_id = _matter_id
  ) agreements
  CROSS JOIN LATERAL (
    SELECT
      jsonb_agg(jsonb_build_object(
        'id', posting.id, 'entry_kind', posting.entry_kind, 'purpose', posting.purpose,
        'fund_class', posting.fund_class, 'amount', posting.amount,
        'method', posting.method, 'method_details', posting.method_details,
        'reference', posting.reference, 'transaction_date', posting.transaction_date,
        'recorded_at', posting.recorded_at, 'actor_id', posting.actor_id,
        'actor_name', actor.full_name, 'evidence_document_id', posting.evidence_document_id,
        'verification', verification.outcome
      ) ORDER BY posting.transaction_date, posting.recorded_at, posting.id) AS transactions,
      sum(posting.amount) FILTER (
        WHERE posting.entry_kind = 'receipt' AND coalesce(verification.outcome, '') <> 'rejected'
      ) AS total_received,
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
  ) ledger
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('method', sub.method, 'received', sub.received, 'expenses', sub.expenses)) AS items
    FROM (
      SELECT
        posting.method,
        coalesce(sum(posting.amount) FILTER (WHERE posting.entry_kind = 'receipt' AND coalesce(ver.outcome, '') <> 'rejected'), 0) AS received,
        coalesce(sum(posting.amount) FILTER (WHERE posting.entry_kind = 'expense' AND coalesce(ver.outcome, '') <> 'rejected'), 0) AS expenses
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
        coalesce(sum(posting.amount) FILTER (WHERE posting.entry_kind = 'receipt' AND coalesce(ver.outcome, '') <> 'rejected'), 0) AS received,
        coalesce(sum(posting.amount) FILTER (WHERE posting.entry_kind = 'expense' AND coalesce(ver.outcome, '') <> 'rejected'), 0) AS expenses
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

CREATE OR REPLACE FUNCTION management_private.decide_secretary_file_invite(
  _actor_id uuid, _aal text, _issued_at bigint, _access_id uuid,
  _approve boolean, _request_id uuid
)
RETURNS TABLE (access_id uuid, status text, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  existing_access management_private.secretary_file_access%ROWTYPE;
  decision_hash_value text;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) OR _request_id IS NULL THEN
    RAISE EXCEPTION 'Administrator approval and request id are required.' USING ERRCODE = '42501';
  END IF;
  decision_hash_value := encode(pg_catalog.sha256(pg_catalog.convert_to(
    jsonb_build_object('access_id', _access_id, 'approve', _approve)::text, 'UTF8'
  )), 'hex');
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(_access_id::text, 0));
  SELECT access.* INTO existing_access FROM management_private.secretary_file_access access
  WHERE access.id = _access_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invitation is not available.' USING ERRCODE = '42501'; END IF;
  IF existing_access.decision_request_id IS NOT NULL THEN
    IF existing_access.decision_request_id <> _request_id OR existing_access.decision_hash <> decision_hash_value THEN
      RAISE EXCEPTION 'Invitation has already received a different administrator decision.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT existing_access.id, existing_access.status, true;
    RETURN;
  END IF;
  IF existing_access.status <> 'pending' THEN
    RAISE EXCEPTION 'Only pending file invitations can be decided.' USING ERRCODE = '23505';
  END IF;
  UPDATE management_private.secretary_file_access access
  SET status = CASE WHEN _approve THEN 'active' ELSE 'rejected' END,
      activated_by = CASE WHEN _approve THEN _actor_id ELSE NULL END,
      activated_at = CASE WHEN _approve THEN now() ELSE NULL END,
      decision_request_id = _request_id,
      decision_hash = decision_hash_value,
      decision_by = _actor_id,
      decision_at = now()
  WHERE access.id = _access_id
  RETURNING access.id, access.status INTO existing_access.id, existing_access.status;

  INSERT INTO management_private.workspace_notifications(
    recipient_id, attendance_history_id, matter_id, notification_type, message
  ) VALUES (
    existing_access.secretary_id,
    NULL,
    existing_access.matter_id,
    CASE WHEN _approve THEN 'secretary_access_approved' ELSE 'secretary_access_rejected' END,
    CASE
      WHEN _approve THEN 'Administrator approved your file assignment. You can now inspect the file and manage its court diary.'
      ELSE 'Administrator declined a pending file assignment request.'
    END
  );

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, CASE WHEN _approve THEN 'secretary_file_access_activated' ELSE 'secretary_file_access_rejected' END,
      'matter', existing_access.matter_id);
  RETURN QUERY SELECT existing_access.id, existing_access.status, false;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.decide_secretary_access_revocation(
  _actor_id uuid, _aal text, _issued_at bigint, _request_row_id uuid,
  _approve boolean, _request_id uuid
)
RETURNS TABLE (access_request_id uuid, decision text, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  access_request management_private.secretary_access_requests%ROWTYPE;
  access_row management_private.secretary_file_access%ROWTYPE;
  decision_hash_value text;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) OR _request_id IS NULL THEN
    RAISE EXCEPTION 'Administrator decision and request id are required.' USING ERRCODE = '42501';
  END IF;
  decision_hash_value := encode(pg_catalog.sha256(pg_catalog.convert_to(jsonb_build_object(
    'access_request_id', _request_row_id, 'approve', _approve
  )::text, 'UTF8')), 'hex');
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(_request_row_id::text, 0));
  SELECT request_row.* INTO access_request FROM management_private.secretary_access_requests request_row
  WHERE request_row.id = _request_row_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Revocation request is not available.' USING ERRCODE = '42501'; END IF;
  IF access_request.decision IS NOT NULL THEN
    IF access_request.decision_request_id <> _request_id OR access_request.decision_hash <> decision_hash_value THEN
      RAISE EXCEPTION 'Revocation request already received a different decision.' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT access_request.id, access_request.decision, true;
    RETURN;
  END IF;
  SELECT access.* INTO access_row FROM management_private.secretary_file_access access
  WHERE access.id = access_request.access_id FOR UPDATE;
  IF NOT FOUND OR access_row.status <> 'active' THEN
    RAISE EXCEPTION 'File access is no longer active.' USING ERRCODE = '42501';
  END IF;
  UPDATE management_private.secretary_access_requests request_row
  SET decision = CASE WHEN _approve THEN 'approved' ELSE 'rejected' END,
      decided_by = _actor_id,
      decided_at = now(),
      decision_request_id = _request_id,
      decision_hash = decision_hash_value
  WHERE request_row.id = _request_row_id
  RETURNING request_row.decision INTO access_request.decision;
  IF _approve THEN
    UPDATE management_private.secretary_file_access access
    SET status = 'revoked', revoked_by = _actor_id, revoked_at = now()
    WHERE access.id = access_row.id;

    INSERT INTO management_private.workspace_notifications(
      recipient_id, attendance_history_id, matter_id, notification_type, message
    ) VALUES (
      access_row.secretary_id,
      NULL,
      access_row.matter_id,
      'secretary_access_revoked',
      'Your file access assignment has been revoked by Administrator approval.'
    );
  END IF;
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, CASE WHEN _approve THEN 'secretary_file_access_revoked' ELSE 'secretary_access_revocation_denied' END,
      'matter', access_row.matter_id);
  RETURN QUERY SELECT access_request.id, access_request.decision, false;
END;
$function$;

DROP FUNCTION IF EXISTS management_private.list_workspace_notifications(uuid, text, bigint);

CREATE OR REPLACE FUNCTION management_private.list_workspace_notifications(
  _actor_id uuid, _aal text, _issued_at bigint
)
RETURNS TABLE (
  id uuid, matter_id uuid, matter_number text, matter_title text,
  attendance_history_id uuid, outcome text, note text,
  next_scheduled_at timestamptz, notification_type text,
  message text, created_at timestamptz, read_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  RETURN QUERY
    SELECT
      notification.id,
      notification.matter_id,
      coalesce(matter.matter_number, 'Assigned File'),
      coalesce(matter.title, 'Access Update'),
      notification.attendance_history_id,
      history.outcome,
      coalesce(history.note, notification.message, 'Workspace update'),
      history.next_scheduled_at,
      notification.notification_type,
      coalesce(notification.message, history.note),
      notification.created_at,
      notification.read_at
    FROM management_private.workspace_notifications notification
    LEFT JOIN public.matters matter ON matter.id = notification.matter_id
    LEFT JOIN management_private.court_attendance_history history
      ON history.id = notification.attendance_history_id
    WHERE notification.recipient_id = _actor_id
    ORDER BY notification.created_at DESC
    LIMIT 100;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.read_workspace_dashboard(
  _actor_id uuid, _aal text, _issued_at bigint
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  payload jsonb;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);

  IF 'admin' = ANY(actor_roles) THEN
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
          SELECT count(DISTINCT sfa.matter_id)::integer
          FROM management_private.secretary_file_access sfa
          LEFT JOIN management_private.secretary_access_requests sar ON sar.access_id = sfa.id AND sar.decision IS NULL
          WHERE sfa.status = 'pending' OR sar.id IS NOT NULL
        ),
        'closed_files', (
          SELECT count(*)::integer FROM public.matters m
          LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
          WHERE coalesce(meta.legal_status, m.status::text) IN ('concluded', 'closed', 'archived')
        ),
        'total_billed_fees', (
          SELECT coalesce(sum(fa.amount), 0) FROM management_private.financial_agreements fa
        ),
        'total_payments_received', (
          SELECT coalesce(sum(fp.amount) FILTER (
            WHERE fp.entry_kind = 'receipt' AND coalesce(ver.outcome, '') <> 'rejected'
          ), 0)
          FROM management_private.financial_postings fp
          LEFT JOIN LATERAL (
            SELECT ev.outcome FROM management_private.financial_verification_events ev
            WHERE ev.posting_id = fp.id ORDER BY ev.occurred_at DESC LIMIT 1
          ) ver ON true
        ),
        'outstanding_balances', (
          SELECT greatest(
            coalesce((SELECT sum(fa.amount) FROM management_private.financial_agreements fa), 0) -
            coalesce((
              SELECT sum(fp.amount) FILTER (
                WHERE fp.entry_kind = 'receipt' AND coalesce(ver.outcome, '') <> 'rejected'
              )
              FROM management_private.financial_postings fp
              LEFT JOIN LATERAL (
                SELECT ev.outcome FROM management_private.financial_verification_events ev
                WHERE ev.posting_id = fp.id ORDER BY ev.occurred_at DESC LIMIT 1
              ) ver ON true
            ), 0),
            0
          )
        ),
        'pending_secretary_approvals', (
          SELECT count(*)::integer FROM management_private.secretary_file_access sfa
          LEFT JOIN management_private.secretary_access_requests sar ON sar.access_id = sfa.id AND sar.decision IS NULL
          WHERE sfa.status = 'pending' OR sar.id IS NOT NULL
        ),
        'pending_lawyer_approvals', (
          SELECT count(*)::integer FROM public.lawyer_applications la WHERE la.status = 'pending'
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
            SELECT greatest(
              coalesce((
                SELECT sum(fa.amount) FROM management_private.financial_agreements fa
                JOIN public.matters m ON m.id = fa.matter_id
                WHERE m.responsible_advocate = p.id
              ), 0) -
              coalesce((
                SELECT sum(fp.amount) FILTER (
                  WHERE fp.entry_kind = 'receipt' AND coalesce(ver.outcome, '') <> 'rejected'
                )
                FROM management_private.financial_postings fp
                JOIN public.matters m ON m.id = fp.matter_id
                LEFT JOIN LATERAL (
                  SELECT ev.outcome FROM management_private.financial_verification_events ev
                  WHERE ev.posting_id = fp.id ORDER BY ev.occurred_at DESC LIMIT 1
                ) ver ON true
                WHERE m.responsible_advocate = p.id
              ), 0),
              0
            )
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

  ELSIF 'advocate' = ANY(actor_roles) THEN
    SELECT jsonb_build_object(
      'role', 'advocate',
      'indicators', jsonb_build_object(
        'active_files', (
          SELECT count(*)::integer FROM public.matters m
          LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
          WHERE m.responsible_advocate = _actor_id
            AND coalesce(meta.legal_status, m.status::text) IN ('active', 'awaiting_court_action', 'pending', 'pending_opening')
        ),
        'upcoming_court_appearances', (
          SELECT count(*)::integer FROM public.court_attendances ca
          JOIN public.matters m ON m.id = ca.matter_id
          WHERE m.responsible_advocate = _actor_id
            AND ca.scheduled_at >= now()
            AND coalesce(ca.status, 'scheduled') = 'scheduled'
        ),
        'total_billed_fees', (
          SELECT coalesce(sum(fa.amount), 0)
          FROM management_private.financial_agreements fa
          JOIN public.matters m ON m.id = fa.matter_id
          WHERE m.responsible_advocate = _actor_id
        ),
        'total_payments_received', (
          SELECT coalesce(sum(fp.amount) FILTER (
            WHERE fp.entry_kind = 'receipt' AND coalesce(ver.outcome, '') <> 'rejected'
          ), 0)
          FROM management_private.financial_postings fp
          JOIN public.matters m ON m.id = fp.matter_id
          LEFT JOIN LATERAL (
            SELECT ev.outcome FROM management_private.financial_verification_events ev
            WHERE ev.posting_id = fp.id ORDER BY ev.occurred_at DESC LIMIT 1
          ) ver ON true
          WHERE m.responsible_advocate = _actor_id
        ),
        'outstanding_balances', (
          SELECT greatest(
            coalesce((
              SELECT sum(fa.amount) FROM management_private.financial_agreements fa
              JOIN public.matters m ON m.id = fa.matter_id
              WHERE m.responsible_advocate = _actor_id
            ), 0) -
            coalesce((
              SELECT sum(fp.amount) FILTER (
                WHERE fp.entry_kind = 'receipt' AND coalesce(ver.outcome, '') <> 'rejected'
              )
              FROM management_private.financial_postings fp
              JOIN public.matters m ON m.id = fp.matter_id
              LEFT JOIN LATERAL (
                SELECT ev.outcome FROM management_private.financial_verification_events ev
                WHERE ev.posting_id = fp.id ORDER BY ev.occurred_at DESC LIMIT 1
              ) ver ON true
              WHERE m.responsible_advocate = _actor_id
            ), 0),
            0
          )
        ),
        'unread_notifications', (
          SELECT count(*)::integer FROM management_private.workspace_notifications wn
          WHERE wn.recipient_id = _actor_id AND wn.read_at IS NULL
        ),
        'pending_invitations', (
          SELECT count(*)::integer FROM management_private.secretary_file_access sfa
          JOIN public.matters m ON m.id = sfa.matter_id
          WHERE m.responsible_advocate = _actor_id AND sfa.status = 'pending'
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

CREATE OR REPLACE FUNCTION management_private.list_workspace_audit_events(
  _actor_id uuid, _aal text, _issued_at bigint, _limit integer DEFAULT 100
)
RETURNS TABLE (
  source text,
  action text,
  entity_type text,
  entity_id text,
  actor_id uuid,
  actor_name text,
  occurred_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  capped_limit integer := least(greatest(coalesce(_limit, 100), 1), 200);
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can inspect firm audit logs.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT * FROM (
      SELECT
        'workspace'::text AS source,
        ae.action,
        ae.entity_type,
        ae.entity_id::text,
        ae.actor_id,
        p.full_name AS actor_name,
        ae.occurred_at
      FROM management_private.audit_events ae
      LEFT JOIN public.profiles p ON p.id = ae.actor_id

      UNION ALL

      SELECT
        'auth'::text AS source,
        al.event_type AS action,
        'auth_activity'::text AS entity_type,
        al.user_id::text AS entity_id,
        coalesce(al.actor_id, al.user_id) AS actor_id,
        p.full_name AS actor_name,
        al.created_at AS occurred_at
      FROM public.auth_activity_logs al
      LEFT JOIN public.profiles p ON p.id = coalesce(al.actor_id, al.user_id)
    ) combined
    ORDER BY combined.occurred_at DESC
    LIMIT capped_limit;
END;
$function$;

ALTER FUNCTION management_private.list_matter_categories(uuid, text, bigint) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.upsert_matter_category(uuid, text, bigint, text, text, text, public.matter_type, boolean, boolean, integer) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_category_stages(uuid, text, bigint, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.upsert_category_stage(uuid, text, bigint, text, text, integer, text, boolean) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.open_workspace_matter_v2(uuid, text, bigint, uuid, text, text, uuid, text, text, text, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_matter_register(uuid, text, bigint, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.advance_matter_stage(uuid, text, bigint, uuid, text, text, text, uuid, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_payment_purpose_categories(uuid, text, bigint, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.upsert_payment_purpose_category(uuid, text, bigint, text, text, boolean, integer) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.record_financial_agreement(uuid, text, bigint, uuid, text, text, text, numeric, uuid, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.post_financial_transaction_v2(uuid, text, bigint, uuid, text, text, text, numeric, text, jsonb, text, uuid, date, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_financial_statement(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.decide_secretary_file_invite(uuid, text, bigint, uuid, boolean, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.decide_secretary_access_revocation(uuid, text, bigint, uuid, boolean, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_workspace_notifications(uuid, text, bigint) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.read_workspace_dashboard(uuid, text, bigint) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_workspace_audit_events(uuid, text, bigint, integer) OWNER TO management_identity_owner;

REVOKE ALL ON FUNCTION management_private.list_matter_categories(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.upsert_matter_category(uuid, text, bigint, text, text, text, public.matter_type, boolean, boolean, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_category_stages(uuid, text, bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.upsert_category_stage(uuid, text, bigint, text, text, integer, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.open_workspace_matter_v2(uuid, text, bigint, uuid, text, text, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_matter_register(uuid, text, bigint, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.advance_matter_stage(uuid, text, bigint, uuid, text, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_payment_purpose_categories(uuid, text, bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.upsert_payment_purpose_category(uuid, text, bigint, text, text, boolean, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.record_financial_agreement(uuid, text, bigint, uuid, text, text, text, numeric, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.post_financial_transaction_v2(uuid, text, bigint, uuid, text, text, text, numeric, text, jsonb, text, uuid, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_financial_statement(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.decide_secretary_file_invite(uuid, text, bigint, uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.decide_secretary_access_revocation(uuid, text, bigint, uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_workspace_notifications(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.read_workspace_dashboard(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_workspace_audit_events(uuid, text, bigint, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION management_private.list_matter_categories(uuid, text, bigint) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.upsert_matter_category(uuid, text, bigint, text, text, text, public.matter_type, boolean, boolean, integer) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_category_stages(uuid, text, bigint, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.upsert_category_stage(uuid, text, bigint, text, text, integer, text, boolean) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.open_workspace_matter_v2(uuid, text, bigint, uuid, text, text, uuid, text, text, text, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_matter_register(uuid, text, bigint, text, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.advance_matter_stage(uuid, text, bigint, uuid, text, text, text, uuid, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_payment_purpose_categories(uuid, text, bigint, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.upsert_payment_purpose_category(uuid, text, bigint, text, text, boolean, integer) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.record_financial_agreement(uuid, text, bigint, uuid, text, text, text, numeric, uuid, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.post_financial_transaction_v2(uuid, text, bigint, uuid, text, text, text, numeric, text, jsonb, text, uuid, date, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_financial_statement(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.decide_secretary_file_invite(uuid, text, bigint, uuid, boolean, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.decide_secretary_access_revocation(uuid, text, bigint, uuid, boolean, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_workspace_notifications(uuid, text, bigint) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.read_workspace_dashboard(uuid, text, bigint) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_workspace_audit_events(uuid, text, bigint, integer) TO management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;
