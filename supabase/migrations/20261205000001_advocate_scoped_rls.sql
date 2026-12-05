-- ============================================================================
-- 0006: Strictly Scoped Advocate RLS (Matters, Clients, Court Dates, Intake)
-- ============================================================================
-- Admins and Staff retain firm-wide operational visibility.
-- Advocates strictly see and manage only matters, clients, court attendances,
-- consultations, billing, documents, and reminders assigned to (or created by) them.
-- Because dashboard_stats() is SECURITY INVOKER, KPIs auto-scope per role!

CREATE OR REPLACE FUNCTION public.has_firm_wide_access(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_role(_user_id, 'admin') OR public.has_role(_user_id, 'staff');
$$;

CREATE OR REPLACE FUNCTION public.can_access_matter(_user_id uuid, _matter_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.has_firm_wide_access(_user_id)
    OR (
      public.has_role(_user_id, 'advocate')
      AND (
        EXISTS (
          SELECT 1 FROM public.matters m
          WHERE m.id = _matter_id
            AND (m.responsible_advocate = _user_id OR m.created_by = _user_id)
        )
        OR EXISTS (
          SELECT 1 FROM public.court_attendances ca
          WHERE ca.matter_id = _matter_id
            AND ca.attending_advocate = _user_id
        )
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_access_client(_user_id uuid, _client_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.has_firm_wide_access(_user_id)
    OR (
      public.has_role(_user_id, 'advocate')
      AND (
        EXISTS (
          SELECT 1 FROM public.clients cl
          WHERE cl.id = _client_id AND cl.created_by = _user_id
        )
        OR EXISTS (
          SELECT 1 FROM public.matters m
          WHERE m.client_id = _client_id
            AND (m.responsible_advocate = _user_id OR m.created_by = _user_id)
        )
        OR EXISTS (
          SELECT 1 FROM public.court_attendances ca
          JOIN public.matters m ON m.id = ca.matter_id
          WHERE m.client_id = _client_id AND ca.attending_advocate = _user_id
        )
        OR EXISTS (
          SELECT 1 FROM public.consultations co
          WHERE co.converted_client_id = _client_id AND co.assigned_advocate = _user_id
        )
      )
    );
$$;

-- Helper: auto-assign responsible_advocate to the creating advocate if omitted
CREATE OR REPLACE FUNCTION public.default_advocate_on_matter_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NEW.created_by IS NULL THEN
    NEW.created_by := auth.uid();
  END IF;
  IF auth.uid() IS NOT NULL AND NEW.responsible_advocate IS NULL
     AND public.has_role(auth.uid(), 'advocate')
     AND NOT public.has_firm_wide_access(auth.uid()) THEN
    NEW.responsible_advocate := auth.uid();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS matters_default_advocate ON public.matters;
CREATE TRIGGER matters_default_advocate
  BEFORE INSERT ON public.matters
  FOR EACH ROW EXECUTE FUNCTION public.default_advocate_on_matter_insert();

-- ----------------------------------------------------------------------------
-- Replace broad firm-member RLS policies with role-scoped policies
-- ----------------------------------------------------------------------------

-- 1. Clients
DROP POLICY IF EXISTS clients_select ON public.clients;
DROP POLICY IF EXISTS clients_insert ON public.clients;
DROP POLICY IF EXISTS clients_update ON public.clients;

CREATE POLICY clients_select ON public.clients
  FOR SELECT TO authenticated
  USING (public.can_access_client(auth.uid(), id));

CREATE POLICY clients_insert ON public.clients
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_firm_wide_access(auth.uid())
    OR (public.has_role(auth.uid(), 'advocate') AND (created_by IS NULL OR created_by = auth.uid()))
  );

CREATE POLICY clients_update ON public.clients
  FOR UPDATE TO authenticated
  USING (public.can_access_client(auth.uid(), id))
  WITH CHECK (public.can_access_client(auth.uid(), id));

-- 2. Matters
DROP POLICY IF EXISTS matters_select ON public.matters;
DROP POLICY IF EXISTS matters_insert ON public.matters;
DROP POLICY IF EXISTS matters_update ON public.matters;

CREATE POLICY matters_select ON public.matters
  FOR SELECT TO authenticated
  USING (public.can_access_matter(auth.uid(), id));

CREATE POLICY matters_insert ON public.matters
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_firm_wide_access(auth.uid())
    OR (
      public.has_role(auth.uid(), 'advocate')
      AND (responsible_advocate = auth.uid() OR created_by = auth.uid())
    )
  );

CREATE POLICY matters_update ON public.matters
  FOR UPDATE TO authenticated
  USING (public.can_access_matter(auth.uid(), id))
  WITH CHECK (public.can_access_matter(auth.uid(), id));

-- 3. Matter detail tables & court filings
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['land_transactions', 'litigation_matters', 'matter_details', 'court_filings'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I_select ON public.%I', tbl, tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I_insert ON public.%I', tbl, tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I_update ON public.%I', tbl, tbl);

    EXECUTE format('CREATE POLICY %I_select ON public.%I FOR SELECT TO authenticated USING (public.can_access_matter(auth.uid(), matter_id))', tbl, tbl);
    EXECUTE format('CREATE POLICY %I_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (public.can_access_matter(auth.uid(), matter_id))', tbl, tbl);
    EXECUTE format('CREATE POLICY %I_update ON public.%I FOR UPDATE TO authenticated USING (public.can_access_matter(auth.uid(), matter_id)) WITH CHECK (public.can_access_matter(auth.uid(), matter_id))', tbl, tbl);
  END LOOP;
END $$;

-- 4. Court attendances
DROP POLICY IF EXISTS court_attendances_select ON public.court_attendances;
DROP POLICY IF EXISTS court_attendances_insert ON public.court_attendances;
DROP POLICY IF EXISTS court_attendances_update ON public.court_attendances;

CREATE POLICY court_attendances_select ON public.court_attendances
  FOR SELECT TO authenticated
  USING (attending_advocate = auth.uid() OR public.can_access_matter(auth.uid(), matter_id));

CREATE POLICY court_attendances_insert ON public.court_attendances
  FOR INSERT TO authenticated
  WITH CHECK (attending_advocate = auth.uid() OR public.can_access_matter(auth.uid(), matter_id));

CREATE POLICY court_attendances_update ON public.court_attendances
  FOR UPDATE TO authenticated
  USING (attending_advocate = auth.uid() OR public.can_access_matter(auth.uid(), matter_id))
  WITH CHECK (attending_advocate = auth.uid() OR public.can_access_matter(auth.uid(), matter_id));

-- 5. Consultations (advocates strictly see consultations assigned to them)
DROP POLICY IF EXISTS consultations_select ON public.consultations;
DROP POLICY IF EXISTS consultations_insert ON public.consultations;
DROP POLICY IF EXISTS consultations_update ON public.consultations;

CREATE POLICY consultations_select ON public.consultations
  FOR SELECT TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR (public.has_role(auth.uid(), 'advocate') AND assigned_advocate = auth.uid())
  );

CREATE POLICY consultations_insert ON public.consultations
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_firm_wide_access(auth.uid())
    OR (public.has_role(auth.uid(), 'advocate') AND assigned_advocate = auth.uid())
  );

CREATE POLICY consultations_update ON public.consultations
  FOR UPDATE TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR (public.has_role(auth.uid(), 'advocate') AND assigned_advocate = auth.uid())
  )
  WITH CHECK (
    public.has_firm_wide_access(auth.uid())
    OR (public.has_role(auth.uid(), 'advocate') AND assigned_advocate = auth.uid())
  );

-- 6. Charges & Payments
DROP POLICY IF EXISTS charges_select ON public.charges;
DROP POLICY IF EXISTS charges_insert ON public.charges;
DROP POLICY IF EXISTS charges_update ON public.charges;

CREATE POLICY charges_select ON public.charges
  FOR SELECT TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
    OR (matter_id IS NULL AND public.can_access_client(auth.uid(), client_id))
  );

CREATE POLICY charges_insert ON public.charges
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_firm_wide_access(auth.uid())
    OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
    OR (matter_id IS NULL AND public.can_access_client(auth.uid(), client_id))
  );

CREATE POLICY charges_update ON public.charges
  FOR UPDATE TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
    OR (matter_id IS NULL AND public.can_access_client(auth.uid(), client_id))
  )
  WITH CHECK (
    public.has_firm_wide_access(auth.uid())
    OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
    OR (matter_id IS NULL AND public.can_access_client(auth.uid(), client_id))
  );

DROP POLICY IF EXISTS payments_select ON public.payments;
DROP POLICY IF EXISTS payments_insert ON public.payments;
DROP POLICY IF EXISTS payments_update ON public.payments;

CREATE POLICY payments_select ON public.payments
  FOR SELECT TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
    OR (matter_id IS NULL AND public.can_access_client(auth.uid(), client_id))
  );

CREATE POLICY payments_insert ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_firm_wide_access(auth.uid())
    OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
    OR (matter_id IS NULL AND public.can_access_client(auth.uid(), client_id))
  );

CREATE POLICY payments_update ON public.payments
  FOR UPDATE TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
    OR (matter_id IS NULL AND public.can_access_client(auth.uid(), client_id))
  )
  WITH CHECK (
    public.has_firm_wide_access(auth.uid())
    OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
    OR (matter_id IS NULL AND public.can_access_client(auth.uid(), client_id))
  );

DROP POLICY IF EXISTS payment_allocations_select ON public.payment_allocations;
DROP POLICY IF EXISTS payment_allocations_insert ON public.payment_allocations;
DROP POLICY IF EXISTS payment_allocations_update ON public.payment_allocations;

CREATE POLICY payment_allocations_select ON public.payment_allocations
  FOR SELECT TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.payments p
      WHERE p.id = payment_id
        AND ((p.matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), p.matter_id))
          OR (p.matter_id IS NULL AND public.can_access_client(auth.uid(), p.client_id)))
    )
  );

CREATE POLICY payment_allocations_insert ON public.payment_allocations
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_firm_wide_access(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.payments p
      WHERE p.id = payment_id
        AND ((p.matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), p.matter_id))
          OR (p.matter_id IS NULL AND public.can_access_client(auth.uid(), p.client_id)))
    )
  );

CREATE POLICY payment_allocations_update ON public.payment_allocations
  FOR UPDATE TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.payments p
      WHERE p.id = payment_id
        AND ((p.matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), p.matter_id))
          OR (p.matter_id IS NULL AND public.can_access_client(auth.uid(), p.client_id)))
    )
  );

-- 7. Documents
DROP POLICY IF EXISTS documents_select ON public.documents;
DROP POLICY IF EXISTS documents_insert ON public.documents;
DROP POLICY IF EXISTS documents_update ON public.documents;

CREATE POLICY documents_select ON public.documents
  FOR SELECT TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR uploaded_by = auth.uid()
    OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
    OR (client_id IS NOT NULL AND public.can_access_client(auth.uid(), client_id))
  );

CREATE POLICY documents_insert ON public.documents
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_firm_wide_access(auth.uid())
    OR (
      public.has_role(auth.uid(), 'advocate')
      AND (matter_id IS NULL OR public.can_access_matter(auth.uid(), matter_id))
      AND (client_id IS NULL OR public.can_access_client(auth.uid(), client_id))
    )
  );

CREATE POLICY documents_update ON public.documents
  FOR UPDATE TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR uploaded_by = auth.uid()
    OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
  );

-- 8. Reminders & History
DROP POLICY IF EXISTS reminder_schedules_select ON public.reminder_schedules;
DROP POLICY IF EXISTS reminder_schedules_insert ON public.reminder_schedules;
DROP POLICY IF EXISTS reminder_schedules_update ON public.reminder_schedules;

CREATE POLICY reminder_schedules_select ON public.reminder_schedules
  FOR SELECT TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR assigned_to = auth.uid()
    OR created_by = auth.uid()
    OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
  );

CREATE POLICY reminder_schedules_insert ON public.reminder_schedules
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_firm_wide_access(auth.uid())
    OR (
      public.has_role(auth.uid(), 'advocate')
      AND (assigned_to = auth.uid() OR created_by = auth.uid())
    )
  );

CREATE POLICY reminder_schedules_update ON public.reminder_schedules
  FOR UPDATE TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR assigned_to = auth.uid()
    OR created_by = auth.uid()
    OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
  );

DROP POLICY IF EXISTS reminder_history_select ON public.reminder_history;
DROP POLICY IF EXISTS reminder_history_insert ON public.reminder_history;

CREATE POLICY reminder_history_select ON public.reminder_history
  FOR SELECT TO authenticated
  USING (
    public.has_firm_wide_access(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.reminder_schedules rs
      WHERE rs.id = reminder_id
        AND (rs.assigned_to = auth.uid() OR rs.created_by = auth.uid() OR (rs.matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), rs.matter_id)))
    )
  );

CREATE POLICY reminder_history_insert ON public.reminder_history
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_firm_wide_access(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.reminder_schedules rs
      WHERE rs.id = reminder_id
        AND (rs.assigned_to = auth.uid() OR rs.created_by = auth.uid() OR (rs.matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), rs.matter_id)))
    )
  );
