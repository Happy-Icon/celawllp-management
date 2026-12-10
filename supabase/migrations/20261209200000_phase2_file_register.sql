-- Phase 2 file register and append-only stage history. Stage catalogs are intentionally empty
-- until the firm approves category-specific workflows.
CREATE TABLE management_private.matter_stage_catalog (
  matter_type public.matter_type NOT NULL,
  stage_code text NOT NULL CHECK (length(trim(stage_code)) BETWEEN 1 AND 80),
  display_order integer NOT NULL CHECK (display_order > 0),
  label text NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 120),
  is_enabled boolean NOT NULL DEFAULT true,
  PRIMARY KEY (matter_type, stage_code),
  UNIQUE (matter_type, display_order)
);

CREATE TABLE management_private.secretary_file_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  secretary_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended', 'revoked')),
  invited_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  invited_at timestamptz NOT NULL DEFAULT now(),
  activated_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  activated_at timestamptz,
  revoked_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  revoked_at timestamptz,
  UNIQUE (matter_id, secretary_id),
  CHECK (status <> 'active' OR (activated_at IS NOT NULL AND activated_by IS NOT NULL)),
  CHECK ((status = 'revoked') = (revoked_at IS NOT NULL AND revoked_by IS NOT NULL))
);

CREATE INDEX secretary_file_access_active_idx
  ON management_private.secretary_file_access(secretary_id, matter_id) WHERE status = 'active';

CREATE TABLE management_private.matter_stage_state (
  matter_id uuid PRIMARY KEY REFERENCES public.matters(id) ON DELETE RESTRICT,
  matter_type public.matter_type NOT NULL,
  current_stage text,
  updated_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (matter_type, current_stage)
    REFERENCES management_private.matter_stage_catalog(matter_type, stage_code)
    DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE management_private.matter_stage_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  previous_stage text,
  new_stage text,
  action text NOT NULL CHECK (action IN ('file_opened', 'stage_advanced')),
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 2000),
  document_id uuid REFERENCES public.documents(id) ON DELETE RESTRICT,
  request_id uuid,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (action = 'file_opened' AND previous_stage IS NULL AND new_stage IS NULL)
    OR (action = 'stage_advanced' AND new_stage IS NOT NULL)
  ),
  UNIQUE (actor_id, request_id)
);

CREATE INDEX matter_stage_history_matter_time_idx
  ON management_private.matter_stage_history(matter_id, occurred_at DESC);

CREATE TABLE management_private.audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX management_audit_events_entity_idx
  ON management_private.audit_events(entity_type, entity_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION management_private.current_actor_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT nullif(pg_catalog.current_setting('management.identity_actor_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION management_private.current_actor_is_verified_admin()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT pg_catalog.current_setting('management.identity_actor_is_admin', true) = 'true';
$$;

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

ALTER FUNCTION management_private.current_actor_id() OWNER TO management_identity_owner;
ALTER FUNCTION management_private.current_actor_is_verified_admin() OWNER TO management_identity_owner;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;
REVOKE ALL ON FUNCTION management_private.current_actor_id() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.current_actor_is_verified_admin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION management_private.current_actor_id() TO management_identity_owner;
GRANT EXECUTE ON FUNCTION management_private.current_actor_is_verified_admin() TO management_identity_owner;

CREATE OR REPLACE FUNCTION public.audit_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec_id text;
  v_actor uuid := coalesce(
    auth.uid(),
    nullif(pg_catalog.current_setting('management.identity_actor_id', true), '')::uuid
  );
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_rec_id := coalesce((to_jsonb(OLD)->>'id'), '');
    INSERT INTO public.audit_logs (table_name, record_id, action, actor, old_data, new_data)
    VALUES (TG_TABLE_NAME, v_rec_id, TG_OP, v_actor, to_jsonb(OLD), NULL);
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    v_rec_id := coalesce((to_jsonb(NEW)->>'id'), '');
    INSERT INTO public.audit_logs (table_name, record_id, action, actor, old_data, new_data)
    VALUES (TG_TABLE_NAME, v_rec_id, TG_OP, v_actor, to_jsonb(OLD), to_jsonb(NEW));
    RETURN NEW;
  ELSE
    v_rec_id := coalesce((to_jsonb(NEW)->>'id'), '');
    INSERT INTO public.audit_logs (table_name, record_id, action, actor, old_data, new_data)
    VALUES (TG_TABLE_NAME, v_rec_id, TG_OP, v_actor, NULL, to_jsonb(NEW));
    RETURN NEW;
  END IF;
END;
$$;

ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.land_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.litigation_matters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matter_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.secretary_file_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.matter_stage_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.matter_stage_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.matter_stage_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE management_private.audit_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS management_identity_owner_client_access ON public.clients;
CREATE POLICY management_identity_owner_client_access ON public.clients
  FOR ALL TO management_identity_owner
  USING (
    created_by = management_private.current_actor_id()
    OR management_private.current_actor_is_verified_admin()
    OR EXISTS (
      SELECT 1 FROM public.matters matter
      WHERE matter.client_id = clients.id
        AND (
          matter.responsible_advocate = management_private.current_actor_id()
          OR EXISTS (
            SELECT 1 FROM management_private.secretary_file_access access
            WHERE access.matter_id = matter.id
              AND access.secretary_id = management_private.current_actor_id()
              AND access.status = 'active'
          )
        )
    )
  )
  WITH CHECK (
    created_by = management_private.current_actor_id()
  );

DROP POLICY IF EXISTS management_identity_owner_profile_admin_read ON public.profiles;
CREATE POLICY management_identity_owner_profile_admin_read ON public.profiles
  FOR SELECT TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin());

DROP POLICY IF EXISTS management_identity_owner_profile_directory_read ON public.profiles;
CREATE POLICY management_identity_owner_profile_directory_read ON public.profiles
  FOR SELECT TO management_identity_owner
  USING (
    management_private.current_actor_id() IS NOT NULL
    AND is_active
    AND account_status = 'active'
  );

DROP POLICY IF EXISTS management_identity_owner_role_admin_read ON public.user_roles;
CREATE POLICY management_identity_owner_role_admin_read ON public.user_roles
  FOR SELECT TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin());

DROP POLICY IF EXISTS management_identity_owner_role_directory_read ON public.user_roles;
CREATE POLICY management_identity_owner_role_directory_read ON public.user_roles
  FOR SELECT TO management_identity_owner
  USING (management_private.current_actor_id() IS NOT NULL);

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
      created_by = management_private.current_actor_id()
      OR management_private.current_actor_is_verified_admin()
    )
  );

DROP POLICY IF EXISTS management_identity_owner_secretary_access ON management_private.secretary_file_access;
CREATE POLICY management_identity_owner_secretary_access ON management_private.secretary_file_access
  FOR ALL TO management_identity_owner
  USING (
    secretary_id = management_private.current_actor_id()
    OR invited_by = management_private.current_actor_id()
    OR management_private.current_actor_is_verified_admin()
  )
  WITH CHECK (
    invited_by = management_private.current_actor_id()
    OR management_private.current_actor_is_verified_admin()
  );

DROP POLICY IF EXISTS management_identity_owner_land_details ON public.land_transactions;
CREATE POLICY management_identity_owner_land_details ON public.land_transactions
  FOR ALL TO management_identity_owner
  USING (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id));

DROP POLICY IF EXISTS management_identity_owner_litigation_details ON public.litigation_matters;
CREATE POLICY management_identity_owner_litigation_details ON public.litigation_matters
  FOR ALL TO management_identity_owner
  USING (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id));

DROP POLICY IF EXISTS management_identity_owner_general_details ON public.matter_details;
CREATE POLICY management_identity_owner_general_details ON public.matter_details
  FOR ALL TO management_identity_owner
  USING (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id));

DROP POLICY IF EXISTS management_identity_owner_document_metadata ON public.documents;
CREATE POLICY management_identity_owner_document_metadata ON public.documents
  FOR SELECT TO management_identity_owner
  USING (
    matter_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = documents.matter_id)
    AND (
      management_private.current_actor_is_verified_admin()
      OR EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = management_private.current_actor_id()
          AND ur.role = 'advocate'
      )
      OR (
        coalesce(documents.category, '') <> 'financial_evidence'
        AND documents.storage_path NOT LIKE 'payments/%'
      )
    )
  );

DROP POLICY IF EXISTS management_identity_owner_document_insert ON public.documents;
CREATE POLICY management_identity_owner_document_insert ON public.documents
  FOR INSERT TO management_identity_owner
  WITH CHECK (
    matter_id IS NOT NULL
    AND uploaded_by = management_private.current_actor_id()
    AND EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = documents.matter_id)
    AND (
      management_private.current_actor_is_verified_admin()
      OR EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = management_private.current_actor_id()
          AND ur.role = 'advocate'
      )
      OR (
        coalesce(documents.category, '') <> 'financial_evidence'
        AND documents.storage_path NOT LIKE 'payments/%'
      )
    )
  );

CREATE POLICY management_identity_owner_stage_catalog_read ON management_private.matter_stage_catalog
  FOR SELECT TO management_identity_owner USING (true);
CREATE POLICY management_identity_owner_stage_state_access ON management_private.matter_stage_state
  FOR ALL TO management_identity_owner
  USING (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id));
CREATE POLICY management_identity_owner_stage_history_access ON management_private.matter_stage_history
  FOR SELECT TO management_identity_owner
  USING (EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id));
CREATE POLICY management_identity_owner_stage_history_insert ON management_private.matter_stage_history
  FOR INSERT TO management_identity_owner
  WITH CHECK (
    actor_id = management_private.current_actor_id()
    AND EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = matter_id)
  );
CREATE POLICY management_identity_owner_audit_insert ON management_private.audit_events
  FOR INSERT TO management_identity_owner
  WITH CHECK (actor_id = management_private.current_actor_id());
CREATE POLICY management_identity_owner_audit_read ON management_private.audit_events
  FOR SELECT TO management_identity_owner
  USING (management_private.current_actor_is_verified_admin());

GRANT SELECT (id, full_name, account_status, is_active, admin_mfa_recovery_pending, admin_mfa_verified_after)
  ON public.profiles TO management_identity_owner;
GRANT SELECT (user_id, role) ON public.user_roles TO management_identity_owner;
GRANT SELECT, INSERT ON management_private.secretary_file_access TO management_identity_owner;
GRANT SELECT (id, client_number, full_name, client_type, id_number, kra_pin, phone, email, postal_address, physical_address, notes, created_by, created_at)
  ON public.clients TO management_identity_owner;
GRANT INSERT (full_name, client_type, id_number, kra_pin, phone, email, postal_address, physical_address, notes, created_by)
  ON public.clients TO management_identity_owner;
GRANT SELECT (id, client_id, matter_type, title, status, responsible_advocate, matter_number, opened_on, closed_on, notes, created_by, created_at)
  ON public.matters TO management_identity_owner;
GRANT INSERT (id, client_id, matter_type, title, status, responsible_advocate, matter_number, opened_on, notes, created_by)
  ON public.matters TO management_identity_owner;
GRANT SELECT, INSERT ON public.land_transactions, public.litigation_matters, public.matter_details
  TO management_identity_owner;
GRANT SELECT (id, client_id, matter_id, name, storage_path, mime_type, size_bytes, category, uploaded_by, created_at)
  ON public.documents TO management_identity_owner;
GRANT INSERT (id, client_id, matter_id, name, storage_path, mime_type, size_bytes, category, uploaded_by)
  ON public.documents TO management_identity_owner;
GRANT USAGE, SELECT ON SEQUENCE public.matter_number_seq, public.client_number_seq TO management_identity_owner;
GRANT USAGE ON TYPE public.matter_type, public.matter_status TO management_identity_owner;
GRANT USAGE ON SCHEMA public, management_private TO management_identity_owner;
GRANT EXECUTE ON FUNCTION
  public.generate_matter_number(public.matter_type),
  public.matters_before_insert(),
  public.touch_updated_at(),
  public.reset_attendance_reminder()
  TO management_identity_owner;
GRANT SELECT, INSERT, UPDATE ON management_private.matter_stage_state TO management_identity_owner;
GRANT SELECT, INSERT ON management_private.matter_stage_history, management_private.audit_events TO management_identity_owner;
GRANT SELECT ON management_private.matter_stage_catalog TO management_identity_owner;
GRANT USAGE, SELECT ON SEQUENCE management_private.audit_events_id_seq TO management_identity_owner;
REVOKE ALL ON management_private.matter_stage_catalog, management_private.matter_stage_state,
  management_private.matter_stage_history, management_private.audit_events,
  management_private.secretary_file_access FROM PUBLIC, anon, authenticated,
  management_workspace_executor, management_staging_login, management_local_login;

CREATE OR REPLACE FUNCTION management_private.assert_workspace_actor(
  _actor_id uuid,
  _aal text,
  _issued_at bigint
)
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  caller_role text := coalesce(nullif(nullif(pg_catalog.current_setting('role', true), ''), 'none'), session_user);
  actor_roles text[];
  actor_status text;
  actor_active boolean;
  recovery_pending boolean;
  mfa_verified_after timestamptz;
  is_verified_admin boolean := false;
BEGIN
  PERFORM pg_catalog.set_config('management.identity_actor_id', '', true);
  PERFORM pg_catalog.set_config('management.identity_actor_is_admin', 'false', true);

  IF caller_role NOT IN ('management_staging_login', 'management_local_login')
    OR NOT pg_catalog.pg_has_role(caller_role, 'management_workspace_executor', 'USAGE') THEN
    RAISE EXCEPTION 'Restricted management workspace role is required.' USING ERRCODE = '42501';
  END IF;
  IF _actor_id IS NULL OR _issued_at IS NULL THEN
    RAISE EXCEPTION 'Verified workspace actor is required.' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.set_config('management.identity_actor_id', _actor_id::text, true);
  SELECT profile.account_status, profile.is_active, profile.admin_mfa_recovery_pending,
    profile.admin_mfa_verified_after
  INTO actor_status, actor_active, recovery_pending, mfa_verified_after
  FROM public.profiles profile WHERE profile.id = _actor_id;

  IF NOT FOUND OR actor_status <> 'active' OR NOT actor_active THEN
    PERFORM pg_catalog.set_config('management.identity_actor_id', '', true);
    RAISE EXCEPTION 'Active management account is required.' USING ERRCODE = '42501';
  END IF;

  SELECT array_agg(user_role.role::text ORDER BY user_role.role::text)
  INTO actor_roles
  FROM public.user_roles user_role
  WHERE user_role.user_id = _actor_id
    AND user_role.role::text IN ('admin', 'advocate', 'secretary');

  IF coalesce(cardinality(actor_roles), 0) = 0 THEN
    PERFORM pg_catalog.set_config('management.identity_actor_id', '', true);
    RAISE EXCEPTION 'Authorized management role is required.' USING ERRCODE = '42501';
  END IF;

  IF 'admin' = ANY(actor_roles) THEN
    IF _aal <> 'aal2' OR recovery_pending OR mfa_verified_after IS NULL
      OR _issued_at <= floor(extract(epoch FROM mfa_verified_after))::bigint THEN
      PERFORM pg_catalog.set_config('management.identity_actor_id', '', true);
      RAISE EXCEPTION 'Fresh administrator MFA is required.' USING ERRCODE = '42501';
    END IF;
    is_verified_admin := true;
  END IF;

  PERFORM pg_catalog.set_config(
    'management.identity_actor_is_admin',
    CASE WHEN is_verified_admin THEN 'true' ELSE 'false' END,
    true
  );
  RETURN actor_roles;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.register_client(
  _actor_id uuid, _aal text, _issued_at bigint,
  _full_name text, _client_type text, _id_number text, _kra_pin text,
  _phone text, _email text, _postal_address text, _physical_address text, _notes text
)
RETURNS TABLE (id uuid, client_number text, full_name text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  client_id_value uuid;
  client_number_value text;
  client_full_name_value text;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only lawyers and administrators can register clients.' USING ERRCODE = '42501';
  END IF;
  IF length(trim(coalesce(_full_name, ''))) < 2 OR _client_type NOT IN ('individual', 'company') THEN
    RAISE EXCEPTION 'Client details are invalid.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.clients (
      full_name, client_type, id_number, kra_pin, phone, email, postal_address,
      physical_address, notes, created_by
    ) VALUES (
      trim(_full_name), _client_type, nullif(trim(_id_number), ''), nullif(trim(_kra_pin), ''),
      nullif(trim(_phone), ''), nullif(trim(_email), ''), nullif(trim(_postal_address), ''),
      nullif(trim(_physical_address), ''), nullif(trim(_notes), ''), _actor_id
    ) RETURNING clients.id, clients.client_number, clients.full_name
    INTO client_id_value, client_number_value, client_full_name_value;
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'client_registered', 'client', client_id_value);
  RETURN QUERY SELECT client_id_value, client_number_value, client_full_name_value;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.open_matter_file(
  _actor_id uuid, _aal text, _issued_at bigint,
  _client_id uuid, _matter_type public.matter_type, _title text,
  _responsible_advocate uuid, _notes text, _external_case_number text
)
RETURNS TABLE (id uuid, matter_number text, client_id uuid, matter_type text, title text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  opened_id uuid;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only lawyers and administrators can open files.' USING ERRCODE = '42501';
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
  IF _matter_type <> 'litigation' AND nullif(trim(_external_case_number), '') IS NOT NULL THEN
    RAISE EXCEPTION 'External court number is supported only for litigation files.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.matters(
    matter_number, client_id, matter_type, title, status,
    responsible_advocate, notes, created_by
  ) VALUES (
    NULL, _client_id, _matter_type, trim(_title), 'pending',
    _responsible_advocate, nullif(trim(_notes), ''), _actor_id
  ) RETURNING matters.id INTO opened_id;

  IF _matter_type = 'land' THEN
    INSERT INTO public.land_transactions(matter_id) VALUES (opened_id);
  ELSIF _matter_type = 'litigation' THEN
    INSERT INTO public.litigation_matters(matter_id, case_number)
    VALUES (opened_id, nullif(trim(_external_case_number), ''));
  ELSE
    INSERT INTO public.matter_details(matter_id) VALUES (opened_id);
  END IF;

  INSERT INTO management_private.matter_stage_state(matter_id, matter_type, current_stage, updated_by)
    VALUES (opened_id, _matter_type, NULL, _actor_id);
  INSERT INTO management_private.matter_stage_history(
    matter_id, action, description, actor_id
  ) VALUES (opened_id, 'file_opened', 'File opened', _actor_id);
  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'file_opened', 'matter', opened_id);

  RETURN QUERY
    SELECT matter.id, matter.matter_number, matter.client_id, matter.matter_type::text, matter.title
    FROM public.matters matter WHERE matter.id = opened_id;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_matter_register(
  _actor_id uuid, _aal text, _issued_at bigint, _search text DEFAULT NULL,
  _responsible_advocate uuid DEFAULT NULL
)
RETURNS TABLE (
  id uuid, matter_number text, external_case_number text, client_id uuid,
  client_name text, matter_type text, title text, status text,
  responsible_advocate uuid, responsible_lawyer_name text, opened_on date, current_stage text
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF _responsible_advocate IS NOT NULL AND NOT ('admin' = ANY(actor_roles))
    AND _responsible_advocate <> _actor_id THEN
    RAISE EXCEPTION 'Only administrators can filter another lawyer workspace.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT matter.id, matter.matter_number, litigation.case_number, matter.client_id,
      client.full_name, matter.matter_type::text, matter.title, matter.status::text,
      matter.responsible_advocate, advocate.full_name, matter.opened_on, stage.current_stage
    FROM public.matters matter
    JOIN public.clients client ON client.id = matter.client_id
    LEFT JOIN public.profiles advocate ON advocate.id = matter.responsible_advocate
    LEFT JOIN public.litigation_matters litigation ON litigation.matter_id = matter.id
    LEFT JOIN management_private.matter_stage_state stage ON stage.matter_id = matter.id
    WHERE (_responsible_advocate IS NULL OR matter.responsible_advocate = _responsible_advocate)
      AND (
        nullif(trim(coalesce(_search, '')), '') IS NULL
        OR matter.matter_number ILIKE '%' || trim(_search) || '%'
        OR coalesce(litigation.case_number, '') ILIKE '%' || trim(_search) || '%'
        OR client.full_name ILIKE '%' || trim(_search) || '%'
        OR matter.title ILIKE '%' || trim(_search) || '%'
      )
    ORDER BY matter.created_at DESC
    LIMIT 200;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_workspace_clients(
  _actor_id uuid, _aal text, _issued_at bigint, _search text DEFAULT NULL
)
RETURNS TABLE (id uuid, client_number text, full_name text, client_type text, email text, phone text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  RETURN QUERY
    SELECT client.id, client.client_number, client.full_name, client.client_type,
      client.email, client.phone
    FROM public.clients client
    WHERE nullif(trim(coalesce(_search, '')), '') IS NULL
      OR client.client_number ILIKE '%' || trim(_search) || '%'
      OR client.full_name ILIKE '%' || trim(_search) || '%'
      OR coalesce(client.email, '') ILIKE '%' || trim(_search) || '%'
    ORDER BY client.created_at DESC
    LIMIT 200;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_active_lawyers(
  _actor_id uuid, _aal text, _issued_at bigint
)
RETURNS TABLE (user_id uuid, full_name text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can list lawyer assignments.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT profile.id, profile.full_name
    FROM public.profiles profile
    JOIN public.user_roles role ON role.user_id = profile.id
    WHERE profile.is_active AND profile.account_status = 'active'
      AND role.role::text = 'advocate'
    ORDER BY profile.full_name;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_matter_stages(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_type public.matter_type
)
RETURNS TABLE (stage_code text, display_order integer, label text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  RETURN QUERY
    SELECT catalog.stage_code, catalog.display_order, catalog.label
    FROM management_private.matter_stage_catalog catalog
    WHERE catalog.matter_type = _matter_type
      AND catalog.is_enabled
    ORDER BY catalog.display_order;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.list_matter_stage_history(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid
)
RETURNS TABLE (
  id uuid, previous_stage text, new_stage text, action text, description text,
  document_id uuid, document_name text, actor_id uuid, actor_name text, occurred_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = _matter_id) THEN
    RAISE EXCEPTION 'Matter is not available to this actor.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT history.id, history.previous_stage, history.new_stage, history.action,
      history.description, history.document_id, document.name, history.actor_id,
      actor.full_name, history.occurred_at
    FROM management_private.matter_stage_history history
    LEFT JOIN public.documents document ON document.id = history.document_id
    LEFT JOIN public.profiles actor ON actor.id = history.actor_id
    WHERE history.matter_id = _matter_id
    ORDER BY history.occurred_at DESC, history.id DESC;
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
  SELECT matter.matter_type INTO matter_type_value FROM public.matters matter
  WHERE matter.id = _matter_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Matter is not available to this actor.' USING ERRCODE = '42501'; END IF;
  SELECT state.current_stage INTO prior_stage FROM management_private.matter_stage_state state
  WHERE state.matter_id = _matter_id FOR UPDATE;
  IF NOT FOUND OR prior_stage IS DISTINCT FROM _expected_stage THEN
    RAISE EXCEPTION 'Matter stage changed; refresh before retrying.' USING ERRCODE = '40001';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM management_private.matter_stage_catalog catalog
    WHERE catalog.matter_type = matter_type_value AND catalog.stage_code = _new_stage
      AND catalog.is_enabled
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

CREATE OR REPLACE FUNCTION management_private.list_matter_documents(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid
)
RETURNS TABLE (
  id uuid, matter_id uuid, name text, category text, mime_type text,
  size_bytes bigint, uploaded_by uuid, uploader_name text, created_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE actor_roles text[];
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT EXISTS (SELECT 1 FROM public.matters matter WHERE matter.id = _matter_id) THEN
    RAISE EXCEPTION 'Matter is not available to this actor.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT document.id, document.matter_id, document.name, document.category,
      document.mime_type, document.size_bytes, document.uploaded_by,
      uploader.full_name, document.created_at
    FROM public.documents document
    LEFT JOIN public.profiles uploader ON uploader.id = document.uploaded_by
    WHERE document.matter_id = _matter_id
      AND (
        ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles))
        OR (
          coalesce(document.category, '') <> 'financial_evidence'
          AND document.storage_path NOT LIKE 'payments/%'
        )
      )
    ORDER BY document.created_at DESC, document.id DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.authorize_matter_document_upload(
  _actor_id uuid, _aal text, _issued_at bigint, _matter_id uuid, _category text
)
RETURNS TABLE (matter_id uuid, client_id uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  matter_client_id uuid;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF _category NOT IN ('pleading', 'correspondence', 'evidence', 'contract', 'financial_evidence', 'general') THEN
    RAISE EXCEPTION 'Document category is not supported.' USING ERRCODE = '22023';
  END IF;
  IF _category = 'financial_evidence' AND NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot upload financial evidence documents.' USING ERRCODE = '42501';
  END IF;
  SELECT matter.client_id INTO matter_client_id
  FROM public.matters matter
  WHERE matter.id = _matter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Matter is not available to this actor.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT _matter_id, matter_client_id;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.record_matter_document(
  _actor_id uuid, _aal text, _issued_at bigint, _document_id uuid,
  _matter_id uuid, _name text, _storage_path text, _category text,
  _mime_type text, _size_bytes bigint
)
RETURNS TABLE (
  id uuid, matter_id uuid, name text, category text, mime_type text,
  size_bytes bigint, created_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  matter_client_id uuid;
  expected_prefix text;
  created_doc_at timestamptz;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF _document_id IS NULL OR length(trim(coalesce(_name, ''))) < 1 OR length(trim(_name)) > 255 THEN
    RAISE EXCEPTION 'Document metadata is invalid.' USING ERRCODE = '22023';
  END IF;
  IF _category NOT IN ('pleading', 'correspondence', 'evidence', 'contract', 'financial_evidence', 'general') THEN
    RAISE EXCEPTION 'Document category is not supported.' USING ERRCODE = '22023';
  END IF;
  IF _category = 'financial_evidence' AND NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot record financial evidence documents.' USING ERRCODE = '42501';
  END IF;
  IF _size_bytes IS NULL OR _size_bytes < 1 OR _size_bytes > 26214400 THEN
    RAISE EXCEPTION 'Document size must be between 1 byte and 25 MB.' USING ERRCODE = '22023';
  END IF;
  expected_prefix := CASE
    WHEN _category = 'financial_evidence' THEN 'payments/' || _matter_id::text || '/' || _document_id::text
    ELSE 'matters/' || _matter_id::text || '/' || _document_id::text
  END;
  IF _storage_path IS NULL OR (_storage_path <> expected_prefix AND _storage_path NOT LIKE expected_prefix || '.%') THEN
    RAISE EXCEPTION 'Document storage path does not match authorized location.' USING ERRCODE = '22023';
  END IF;

  SELECT matter.client_id INTO matter_client_id
  FROM public.matters matter
  WHERE matter.id = _matter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Matter is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.documents(
    id, client_id, matter_id, name, category, storage_path, mime_type, size_bytes, uploaded_by
  ) VALUES (
    _document_id, matter_client_id, _matter_id, trim(_name), _category,
    _storage_path, nullif(trim(coalesce(_mime_type, '')), ''), _size_bytes, _actor_id
  ) RETURNING documents.created_at INTO created_doc_at;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'document_uploaded', 'document', _document_id);

  RETURN QUERY
    SELECT _document_id, _matter_id, trim(_name), _category,
      nullif(trim(coalesce(_mime_type, '')), ''), _size_bytes, created_doc_at;
END;
$function$;

CREATE OR REPLACE FUNCTION management_private.authorize_matter_document_read(
  _actor_id uuid, _aal text, _issued_at bigint, _document_id uuid
)
RETURNS TABLE (
  id uuid, matter_id uuid, name text, storage_path text, mime_type text, size_bytes bigint
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  doc_row public.documents%ROWTYPE;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  SELECT document.* INTO doc_row
  FROM public.documents document
  WHERE document.id = _document_id;
  IF NOT FOUND OR doc_row.matter_id IS NULL THEN
    RAISE EXCEPTION 'Document is not available to this actor.' USING ERRCODE = '42501';
  END IF;
  IF (coalesce(doc_row.category, '') = 'financial_evidence' OR doc_row.storage_path LIKE 'payments/%')
    AND NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot access financial evidence documents.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id)
    VALUES (_actor_id, 'document_accessed', 'document', doc_row.id);

  RETURN QUERY
    SELECT doc_row.id, doc_row.matter_id, doc_row.name, doc_row.storage_path,
      doc_row.mime_type, doc_row.size_bytes;
END;
$function$;

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

ALTER FUNCTION management_private.assert_workspace_actor(uuid, text, bigint) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.register_client(uuid, text, bigint, text, text, text, text, text, text, text, text, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.open_matter_file(uuid, text, bigint, uuid, public.matter_type, text, uuid, text, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_matter_register(uuid, text, bigint, text, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_workspace_clients(uuid, text, bigint, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_active_lawyers(uuid, text, bigint) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_matter_stages(uuid, text, bigint, public.matter_type) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_matter_stage_history(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.advance_matter_stage(uuid, text, bigint, uuid, text, text, text, uuid, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.list_matter_documents(uuid, text, bigint, uuid) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.authorize_matter_document_upload(uuid, text, bigint, uuid, text) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.record_matter_document(uuid, text, bigint, uuid, uuid, text, text, text, text, bigint) OWNER TO management_identity_owner;
ALTER FUNCTION management_private.authorize_matter_document_read(uuid, text, bigint, uuid) OWNER TO management_identity_owner;

REVOKE ALL ON FUNCTION management_private.assert_workspace_actor(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.register_client(uuid, text, bigint, text, text, text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.open_matter_file(uuid, text, bigint, uuid, public.matter_type, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_matter_register(uuid, text, bigint, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_workspace_clients(uuid, text, bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_active_lawyers(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_matter_stages(uuid, text, bigint, public.matter_type) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_matter_stage_history(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.advance_matter_stage(uuid, text, bigint, uuid, text, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.list_matter_documents(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.authorize_matter_document_upload(uuid, text, bigint, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.record_matter_document(uuid, text, bigint, uuid, uuid, text, text, text, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION management_private.authorize_matter_document_read(uuid, text, bigint, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION management_private.assert_workspace_actor(uuid, text, bigint) TO management_identity_owner;
GRANT EXECUTE ON FUNCTION management_private.register_client(uuid, text, bigint, text, text, text, text, text, text, text, text, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.open_matter_file(uuid, text, bigint, uuid, public.matter_type, text, uuid, text, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_matter_register(uuid, text, bigint, text, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_workspace_clients(uuid, text, bigint, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_active_lawyers(uuid, text, bigint) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_matter_stages(uuid, text, bigint, public.matter_type) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_matter_stage_history(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.advance_matter_stage(uuid, text, bigint, uuid, text, text, text, uuid, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.list_matter_documents(uuid, text, bigint, uuid) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.authorize_matter_document_upload(uuid, text, bigint, uuid, text) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.record_matter_document(uuid, text, bigint, uuid, uuid, text, text, text, text, bigint) TO management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.authorize_matter_document_read(uuid, text, bigint, uuid) TO management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;
