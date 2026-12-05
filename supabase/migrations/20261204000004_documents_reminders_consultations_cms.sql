-- ============================================================================
-- 0004: Documents, Reminders (with Recurrence), Consultations, CMS & Storage
-- ============================================================================

-- Documents (private storage metadata; linked to client and/or matter)
CREATE TABLE public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  matter_id uuid REFERENCES public.matters(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (length(trim(name)) >= 1),
  category text NOT NULL DEFAULT 'general',
  storage_path text NOT NULL UNIQUE,
  mime_type text,
  size_bytes bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_documents_client_id ON public.documents(client_id);
CREATE INDEX idx_documents_matter_id ON public.documents(matter_id);

CREATE TRIGGER audit_documents
  AFTER INSERT OR UPDATE OR DELETE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- Reminder Schedules & History (lawyer diary)
CREATE TABLE public.reminder_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(trim(title)) >= 2),
  details text,
  matter_id uuid REFERENCES public.matters(id) ON DELETE SET NULL,
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  due_at timestamptz NOT NULL,
  recurrence text NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none', 'daily', 'weekly', 'monthly')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'cancelled')),
  reminder_sent_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_reminders_status_due ON public.reminder_schedules(status, due_at);
CREATE INDEX idx_reminders_matter ON public.reminder_schedules(matter_id);

CREATE TRIGGER reminder_schedules_touch
  BEFORE UPDATE ON public.reminder_schedules
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_reminder_schedules
  AFTER INSERT OR UPDATE OR DELETE ON public.reminder_schedules
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

CREATE TABLE public.reminder_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reminder_id uuid NOT NULL REFERENCES public.reminder_schedules(id) ON DELETE CASCADE,
  action text NOT NULL,
  note text,
  performed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_reminder_history_rem ON public.reminder_history(reminder_id, created_at DESC);

-- Complete reminder RPC: marks done, records history, and spawns next recurring occurrence!
CREATE OR REPLACE FUNCTION public.complete_reminder(_reminder_id uuid, _note text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_rem public.reminder_schedules;
  v_next_due timestamptz;
  v_next_id uuid;
BEGIN
  SELECT * INTO v_rem FROM public.reminder_schedules WHERE id = _reminder_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reminder not found.';
  END IF;

  UPDATE public.reminder_schedules
  SET status = 'done'
  WHERE id = _reminder_id;

  INSERT INTO public.reminder_history (reminder_id, action, note, performed_by)
  VALUES (_reminder_id, 'completed', nullif(trim(coalesce(_note, '')), ''), auth.uid());

  IF v_rem.recurrence IN ('daily', 'weekly', 'monthly') THEN
    v_next_due := CASE v_rem.recurrence
      WHEN 'daily' THEN v_rem.due_at + interval '1 day'
      WHEN 'weekly' THEN v_rem.due_at + interval '7 days'
      WHEN 'monthly' THEN v_rem.due_at + interval '1 month'
    END;

    INSERT INTO public.reminder_schedules (
      title, details, matter_id, client_id, assigned_to, due_at, recurrence, status, created_by
    ) VALUES (
      v_rem.title, v_rem.details, v_rem.matter_id, v_rem.client_id, v_rem.assigned_to,
      v_next_due, v_rem.recurrence, 'pending', coalesce(auth.uid(), v_rem.created_by)
    )
    RETURNING id INTO v_next_id;

    INSERT INTO public.reminder_history (reminder_id, action, note, performed_by)
    VALUES (v_next_id, 'recurrence_created', 'Auto-scheduled from previous occurrence', auth.uid());
  END IF;

  RETURN v_next_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.complete_reminder(uuid, text) TO authenticated;

-- Public Consultation Bookings (migrated & hardened from law-suite-gems)
CREATE TABLE public.consultations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_name text NOT NULL CHECK (length(trim(client_name)) BETWEEN 2 AND 120),
  client_email text NOT NULL CHECK (length(trim(client_email)) BETWEEN 5 AND 255),
  client_phone text NOT NULL CHECK (length(trim(client_phone)) BETWEEN 7 AND 30),
  practice_area public.matter_type NOT NULL DEFAULT 'advisory',
  preferred_date date NOT NULL,
  preferred_time text NOT NULL CHECK (length(trim(preferred_time)) BETWEEN 3 AND 40),
  notes text,
  status public.consultation_status NOT NULL DEFAULT 'pending',
  assigned_advocate uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  converted_client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  converted_matter_id uuid REFERENCES public.matters(id) ON DELETE SET NULL,
  confirmed_at timestamptz,
  confirmation_sent_at timestamptz,
  reminder_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_consultations_status_date ON public.consultations(status, preferred_date);
CREATE INDEX idx_consultations_rate_limit ON public.consultations(lower(client_email), created_at DESC);
CREATE INDEX idx_consultations_slot_guard
  ON public.consultations(assigned_advocate, preferred_date, preferred_time)
  WHERE status IN ('confirmed', 'rescheduled');

CREATE OR REPLACE FUNCTION public.validate_consultation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_recent_count integer;
  v_nairobi_today date := (timezone('Africa/Nairobi', now())::date);
BEGIN
  NEW.client_name := trim(NEW.client_name);
  NEW.client_email := lower(trim(NEW.client_email));
  NEW.client_phone := trim(NEW.client_phone);
  NEW.preferred_time := trim(NEW.preferred_time);

  IF NEW.client_email !~* '^[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}$' THEN
    RAISE EXCEPTION 'Please enter a valid email address.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.preferred_date < v_nairobi_today THEN
      RAISE EXCEPTION 'Preferred consultation date cannot be in the past.';
    END IF;

    SELECT count(*) INTO v_recent_count
    FROM public.consultations
    WHERE lower(client_email) = NEW.client_email
      AND status = 'pending'
      AND created_at >= now() - interval '24 hours';

    IF v_recent_count >= 5 THEN
      RAISE EXCEPTION 'Too many pending consultation requests from this email. Please call our office directly.';
    END IF;
  END IF;

  -- Reset reminder_sent_at if date or time is rescheduled
  IF TG_OP = 'UPDATE' AND (NEW.preferred_date IS DISTINCT FROM OLD.preferred_date OR NEW.preferred_time IS DISTINCT FROM OLD.preferred_time) THEN
    NEW.reminder_sent_at := NULL;
  END IF;

  -- Slot collision guard for confirmed / rescheduled consultations
  IF NEW.assigned_advocate IS NOT NULL AND NEW.status IN ('confirmed', 'rescheduled') THEN
    IF EXISTS (
      SELECT 1 FROM public.consultations c
      WHERE c.id <> coalesce(NEW.id, gen_random_uuid())
        AND c.assigned_advocate = NEW.assigned_advocate
        AND c.preferred_date = NEW.preferred_date
        AND c.preferred_time = NEW.preferred_time
        AND c.status IN ('confirmed', 'rescheduled')
    ) THEN
      RAISE EXCEPTION 'The selected advocate already has a confirmed consultation at this date and time.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER consultations_validate
  BEFORE INSERT OR UPDATE ON public.consultations
  FOR EACH ROW EXECUTE FUNCTION public.validate_consultation();

CREATE TRIGGER consultations_touch
  BEFORE UPDATE ON public.consultations
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_consultations
  AFTER INSERT OR UPDATE OR DELETE ON public.consultations
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- 1-Click Convert Consultation -> Client + Matter RPC
CREATE OR REPLACE FUNCTION public.convert_consultation_to_matter(
  _consultation_id uuid,
  _matter_title text,
  _client_type text DEFAULT 'individual',
  _existing_client_id uuid DEFAULT NULL,
  _responsible_advocate uuid DEFAULT NULL,
  _details jsonb DEFAULT '{}'::jsonb
)
RETURNS TABLE (
  client_id uuid,
  matter_id uuid,
  matter_number text
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_cons public.consultations;
  v_client_id uuid;
  v_matter public.matters;
BEGIN
  SELECT * INTO v_cons FROM public.consultations WHERE id = _consultation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Consultation not found.';
  END IF;

  IF v_cons.converted_matter_id IS NOT NULL THEN
    RAISE EXCEPTION 'This consultation has already been converted to a matter.';
  END IF;

  IF _existing_client_id IS NOT NULL THEN
    v_client_id := _existing_client_id;
  ELSE
    SELECT id INTO v_client_id
    FROM public.clients
    WHERE lower(email) = lower(v_cons.client_email)
    LIMIT 1;

    IF v_client_id IS NULL THEN
      INSERT INTO public.clients (full_name, client_type, phone, email, notes, created_by)
      VALUES (
        v_cons.client_name,
        coalesce(nullif(_client_type, ''), 'individual'),
        v_cons.client_phone,
        v_cons.client_email,
        'Created from consultation request on ' || to_char(v_cons.created_at, 'YYYY-MM-DD'),
        auth.uid()
      )
      RETURNING id INTO v_client_id;
    END IF;
  END IF;

  SELECT * INTO v_matter
  FROM public.create_matter_with_details(
    v_client_id,
    v_cons.practice_area,
    coalesce(nullif(trim(_matter_title), ''), v_cons.client_name || ' — ' || initcap(v_cons.practice_area::text)),
    'in_progress'::public.matter_status,
    coalesce(_responsible_advocate, v_cons.assigned_advocate),
    v_cons.notes,
    _details
  );

  UPDATE public.consultations
  SET converted_client_id = v_client_id,
      converted_matter_id = v_matter.id,
      status = 'completed'
  WHERE id = _consultation_id;

  RETURN QUERY SELECT v_client_id, v_matter.id, v_matter.matter_number;
END;
$$;

GRANT EXECUTE ON FUNCTION public.convert_consultation_to_matter(uuid, text, text, uuid, uuid, jsonb) TO authenticated;

-- Advocate Weekly Consultation Availability
CREATE TABLE public.lawyer_availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  advocate_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  day_of_week integer NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time time NOT NULL,
  end_time time NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (start_time < end_time),
  UNIQUE (advocate_id, day_of_week, start_time)
);

CREATE TRIGGER lawyer_availability_touch
  BEFORE UPDATE ON public.lawyer_availability
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Public Website CMS: Attorneys
CREATE TABLE public.cms_attorneys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  full_name text NOT NULL CHECK (length(trim(full_name)) >= 2),
  role_title text NOT NULL,
  short_bio text NOT NULL DEFAULT '',
  full_bio text NOT NULL DEFAULT '',
  specializations text[] NOT NULL DEFAULT '{}',
  education text[] NOT NULL DEFAULT '{}',
  admissions text[] NOT NULL DEFAULT '{}',
  email text NOT NULL,
  phone text,
  photo_path text,
  cv_path text,
  display_order integer NOT NULL DEFAULT 0,
  is_published boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER cms_attorneys_touch
  BEFORE UPDATE ON public.cms_attorneys
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_cms_attorneys
  AFTER INSERT OR UPDATE OR DELETE ON public.cms_attorneys
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- Public Website CMS: Blog / Legal Insights
CREATE TABLE public.cms_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL CHECK (length(trim(title)) >= 3),
  excerpt text NOT NULL DEFAULT '',
  content_md text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'Legal Updates',
  cover_image_path text,
  author_id uuid REFERENCES public.cms_attorneys(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_cms_posts_status_pub ON public.cms_posts(status, published_at DESC);

CREATE TRIGGER cms_posts_touch
  BEFORE UPDATE ON public.cms_posts
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_cms_posts
  AFTER INSERT OR UPDATE OR DELETE ON public.cms_posts
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- Dashboard KPI Summary RPC
CREATE OR REPLACE FUNCTION public.dashboard_stats()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'total_clients', (SELECT count(*) FROM public.clients),
    'active_land_matters', (SELECT count(*) FROM public.matters WHERE matter_type = 'land' AND status IN ('pending', 'in_progress')),
    'land_titles_pending', (
      SELECT count(*) FROM public.land_transactions lt
      JOIN public.matters m ON m.id = lt.matter_id
      WHERE m.status <> 'cancelled' AND lt.title_status IN ('pending', 'lodged')
    ),
    'active_litigation_matters', (SELECT count(*) FROM public.matters WHERE matter_type = 'litigation' AND status IN ('pending', 'in_progress')),
    'active_other_matters', (SELECT count(*) FROM public.matters WHERE matter_type NOT IN ('land', 'litigation') AND status IN ('pending', 'in_progress')),
    'upcoming_court_dates', (
      SELECT count(*) FROM public.court_attendances
      WHERE status = 'scheduled' AND scheduled_at >= now() AND scheduled_at <= now() + interval '14 days'
    ),
    'pending_consultations', (SELECT count(*) FROM public.consultations WHERE status = 'pending'),
    'outstanding_balance', (SELECT coalesce(sum(balance), 0) FROM public.charge_balances WHERE status IN ('pending', 'partially_paid')),
    'overdue_charges', (SELECT count(*) FROM public.charge_balances WHERE is_overdue = true),
    'pending_payment_verifications', (SELECT count(*) FROM public.payments WHERE verification_status = 'pending'),
    'reminders_due', (
      SELECT count(*) FROM public.reminder_schedules
      WHERE status = 'pending' AND due_at <= now() + interval '7 days'
    )
  );
$$;

GRANT EXECUTE ON FUNCTION public.dashboard_stats() TO authenticated;

-- RLS Policies
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminder_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminder_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consultations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lawyer_availability ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cms_attorneys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cms_posts ENABLE ROW LEVEL SECURITY;

-- Firm operational tables
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['documents', 'reminder_schedules', 'reminder_history', 'consultations'] LOOP
    EXECUTE format('CREATE POLICY %I_select ON public.%I FOR SELECT TO authenticated USING (public.is_firm_member(auth.uid()))', tbl, tbl);
    EXECUTE format('CREATE POLICY %I_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_firm_member(auth.uid()))', tbl, tbl);
    EXECUTE format('CREATE POLICY %I_update ON public.%I FOR UPDATE TO authenticated USING (public.is_firm_member(auth.uid())) WITH CHECK (public.is_firm_member(auth.uid()))', tbl, tbl);
    EXECUTE format('CREATE POLICY %I_delete ON public.%I FOR DELETE TO authenticated USING (public.has_role(auth.uid(), ''admin''))', tbl, tbl);
  END LOOP;
END $$;

-- Availability: public read active slots; firm members read all; admin/advocate manage
CREATE POLICY availability_public_read ON public.lawyer_availability
  FOR SELECT TO anon, authenticated
  USING (is_active = true OR public.is_firm_member(auth.uid()));

CREATE POLICY availability_staff_manage ON public.lawyer_availability
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR advocate_id = auth.uid())
  WITH CHECK (public.has_role(auth.uid(), 'admin') OR advocate_id = auth.uid());

-- CMS Attorneys: public read published; admins full manage
CREATE POLICY cms_attorneys_public_read ON public.cms_attorneys
  FOR SELECT TO anon, authenticated
  USING (is_published = true OR public.is_firm_member(auth.uid()));

CREATE POLICY cms_attorneys_admin_all ON public.cms_attorneys
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- CMS Posts: public read published; admins full manage
CREATE POLICY cms_posts_public_read ON public.cms_posts
  FOR SELECT TO anon, authenticated
  USING (status = 'published' OR public.is_firm_member(auth.uid()));

CREATE POLICY cms_posts_admin_all ON public.cms_posts
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- Storage Buckets & Object Policies
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES
  ('documents', 'documents', false, 26214400),
  ('public-assets', 'public-assets', true, 10485760)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY storage_documents_member_read ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'documents' AND public.is_firm_member(auth.uid()));

CREATE POLICY storage_documents_member_upload ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'documents' AND public.is_firm_member(auth.uid()));

CREATE POLICY storage_documents_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'documents' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY storage_public_assets_read ON storage.objects
  FOR SELECT TO anon, authenticated
  USING (bucket_id = 'public-assets');

CREATE POLICY storage_public_assets_admin_write ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'public-assets' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY storage_public_assets_admin_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'public-assets' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY storage_public_assets_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'public-assets' AND public.has_role(auth.uid(), 'admin'));
