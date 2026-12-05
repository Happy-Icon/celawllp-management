-- ============================================================================
-- 0002: Clients, All 6 Practice Area Matters, Unified Court Calendar & Filings
-- ============================================================================

CREATE SEQUENCE public.client_number_seq START 1;
CREATE SEQUENCE public.matter_number_seq START 1;

-- Clients
CREATE TABLE public.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_number text NOT NULL UNIQUE DEFAULT ('CL-' || lpad(nextval('public.client_number_seq')::text, 5, '0')),
  full_name text NOT NULL CHECK (length(trim(full_name)) >= 2),
  client_type text NOT NULL DEFAULT 'individual' CHECK (client_type IN ('individual', 'company')),
  id_number text,
  kra_pin text,
  phone text,
  email text,
  postal_address text,
  physical_address text,
  notes text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_clients_full_name ON public.clients(full_name);
CREATE INDEX idx_clients_email ON public.clients(lower(email));

CREATE TRIGGER clients_touch
  BEFORE UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_clients
  AFTER INSERT OR UPDATE OR DELETE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- Matters (all 6 advertised firm practice areas)
CREATE OR REPLACE FUNCTION public.generate_matter_number(_type public.matter_type)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_prefix text;
BEGIN
  v_prefix := CASE _type
    WHEN 'land' THEN 'LT'
    WHEN 'litigation' THEN 'LIT'
    WHEN 'family' THEN 'FAM'
    WHEN 'immigration' THEN 'IMM'
    WHEN 'compliance' THEN 'REG'
    WHEN 'advisory' THEN 'ADV'
  END;
  RETURN v_prefix || '-' || lpad(nextval('public.matter_number_seq')::text, 5, '0');
END;
$$;

CREATE TABLE public.matters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_number text NOT NULL UNIQUE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  matter_type public.matter_type NOT NULL,
  title text NOT NULL CHECK (length(trim(title)) >= 2),
  status public.matter_status NOT NULL DEFAULT 'pending',
  responsible_advocate uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  opened_on date NOT NULL DEFAULT (timezone('Africa/Nairobi', now())::date),
  closed_on date,
  notes text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.matters_before_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.matter_number IS NULL OR trim(NEW.matter_number) = '' THEN
    NEW.matter_number := public.generate_matter_number(NEW.matter_type);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER matters_set_number
  BEFORE INSERT ON public.matters
  FOR EACH ROW EXECUTE FUNCTION public.matters_before_insert();

CREATE TRIGGER matters_touch
  BEFORE UPDATE ON public.matters
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_matters
  AFTER INSERT OR UPDATE OR DELETE ON public.matters
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

CREATE INDEX idx_matters_client_id ON public.matters(client_id);
CREATE INDEX idx_matters_type_status ON public.matters(matter_type, status);
CREATE INDEX idx_matters_advocate ON public.matters(responsible_advocate);

-- 1:1 Conveyancing / Land transaction details
CREATE TABLE public.land_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL UNIQUE REFERENCES public.matters(id) ON DELETE CASCADE,
  transaction_type text NOT NULL DEFAULT 'sale',
  parcel_number text,
  location text,
  county text,
  acreage text,
  consideration numeric(14,2) CHECK (consideration IS NULL OR consideration >= 0),
  counterparty text,
  title_status text NOT NULL DEFAULT 'pending'
    CHECK (title_status IN ('pending', 'lodged', 'registered', 'issued', 'collected')),
  title_issued_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_land_title_status ON public.land_transactions(title_status);

CREATE TRIGGER land_transactions_touch
  BEFORE UPDATE ON public.land_transactions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_land_transactions
  AFTER INSERT OR UPDATE OR DELETE ON public.land_transactions
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- 1:1 Litigation matter details
CREATE TABLE public.litigation_matters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL UNIQUE REFERENCES public.matters(id) ON DELETE CASCADE,
  case_number text,
  court text,
  court_station text,
  case_category text,
  client_role text,
  opposing_party text,
  opposing_advocate text,
  judge text,
  filed_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER litigation_matters_touch
  BEFORE UPDATE ON public.litigation_matters
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_litigation_matters
  AFTER INSERT OR UPDATE OR DELETE ON public.litigation_matters
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- 1:1 Structured details for Family, Immigration, Regulatory Compliance & Advisory matters
CREATE TABLE public.matter_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL UNIQUE REFERENCES public.matters(id) ON DELETE CASCADE,
  sub_category text,
  counterparty text,
  reference_number text,
  authority_or_forum text,
  target_completion_date date,
  summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER matter_details_touch
  BEFORE UPDATE ON public.matter_details
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_matter_details
  AFTER INSERT OR UPDATE OR DELETE ON public.matter_details
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- Unified Court Attendances / Court Dates (single source of truth for court calendar & reminders)
CREATE TABLE public.court_attendances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  scheduled_at timestamptz NOT NULL,
  court text,
  venue text,
  purpose text NOT NULL,
  attending_advocate uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  outcome text,
  next_date date,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'attended', 'adjourned', 'cancelled')),
  fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (fee >= 0),
  reminder_lead_hours integer NOT NULL DEFAULT 24 CHECK (reminder_lead_hours BETWEEN 1 AND 336),
  reminder_sent_at timestamptz,
  notes text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_court_attendances_matter ON public.court_attendances(matter_id);
CREATE INDEX idx_court_attendances_scheduled ON public.court_attendances(scheduled_at);

-- Reset reminder_sent_at automatically whenever scheduled_at changes
CREATE OR REPLACE FUNCTION public.reset_attendance_reminder()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at THEN
    NEW.reminder_sent_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER court_attendances_reset_reminder
  BEFORE UPDATE ON public.court_attendances
  FOR EACH ROW EXECUTE FUNCTION public.reset_attendance_reminder();

CREATE TRIGGER court_attendances_touch
  BEFORE UPDATE ON public.court_attendances
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_court_attendances
  AFTER INSERT OR UPDATE OR DELETE ON public.court_attendances
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- Court Filings (with receipt storage path validation)
CREATE TABLE public.court_filings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  filed_on date NOT NULL DEFAULT (timezone('Africa/Nairobi', now())::date),
  description text NOT NULL CHECK (length(trim(description)) >= 2),
  fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (fee >= 0),
  receipt_path text CHECK (receipt_path IS NULL OR receipt_path LIKE 'filings/%'),
  receipt_mime text,
  notes text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_court_filings_matter ON public.court_filings(matter_id);

CREATE TRIGGER court_filings_touch
  BEFORE UPDATE ON public.court_filings
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_court_filings
  AFTER INSERT OR UPDATE OR DELETE ON public.court_filings
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- Atomic matter creation RPC (prevents orphaned matters rows)
CREATE OR REPLACE FUNCTION public.create_matter_with_details(
  _client_id uuid,
  _matter_type public.matter_type,
  _title text,
  _status public.matter_status DEFAULT 'pending',
  _responsible_advocate uuid DEFAULT NULL,
  _notes text DEFAULT NULL,
  _details jsonb DEFAULT '{}'::jsonb
)
RETURNS public.matters
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_matter public.matters;
BEGIN
  INSERT INTO public.matters (client_id, matter_type, title, status, responsible_advocate, notes, created_by)
  VALUES (_client_id, _matter_type, trim(_title), _status, _responsible_advocate, nullif(trim(coalesce(_notes, '')), ''), auth.uid())
  RETURNING * INTO v_matter;

  IF _matter_type = 'land' THEN
    INSERT INTO public.land_transactions (
      matter_id, transaction_type, parcel_number, location, county, acreage, consideration, counterparty, title_status
    ) VALUES (
      v_matter.id,
      coalesce(nullif(trim(_details->>'transaction_type'), ''), 'sale'),
      nullif(trim(coalesce(_details->>'parcel_number', '')), ''),
      nullif(trim(coalesce(_details->>'location', '')), ''),
      nullif(trim(coalesce(_details->>'county', '')), ''),
      nullif(trim(coalesce(_details->>'acreage', '')), ''),
      CASE WHEN coalesce(_details->>'consideration', '') <> '' THEN (_details->>'consideration')::numeric ELSE NULL END,
      nullif(trim(coalesce(_details->>'counterparty', '')), ''),
      coalesce(nullif(trim(_details->>'title_status'), ''), 'pending')
    );
  ELSIF _matter_type = 'litigation' THEN
    INSERT INTO public.litigation_matters (
      matter_id, case_number, court, court_station, case_category, client_role, opposing_party, opposing_advocate, judge, filed_on
    ) VALUES (
      v_matter.id,
      nullif(trim(coalesce(_details->>'case_number', '')), ''),
      nullif(trim(coalesce(_details->>'court', '')), ''),
      nullif(trim(coalesce(_details->>'court_station', '')), ''),
      nullif(trim(coalesce(_details->>'case_category', '')), ''),
      nullif(trim(coalesce(_details->>'client_role', '')), ''),
      nullif(trim(coalesce(_details->>'opposing_party', '')), ''),
      nullif(trim(coalesce(_details->>'opposing_advocate', '')), ''),
      nullif(trim(coalesce(_details->>'judge', '')), ''),
      CASE WHEN coalesce(_details->>'filed_on', '') <> '' THEN (_details->>'filed_on')::date ELSE NULL END
    );
  ELSE
    INSERT INTO public.matter_details (
      matter_id, sub_category, counterparty, reference_number, authority_or_forum, target_completion_date, summary
    ) VALUES (
      v_matter.id,
      nullif(trim(coalesce(_details->>'sub_category', '')), ''),
      nullif(trim(coalesce(_details->>'counterparty', '')), ''),
      nullif(trim(coalesce(_details->>'reference_number', '')), ''),
      nullif(trim(coalesce(_details->>'authority_or_forum', '')), ''),
      CASE WHEN coalesce(_details->>'target_completion_date', '') <> '' THEN (_details->>'target_completion_date')::date ELSE NULL END,
      nullif(trim(coalesce(_details->>'summary', '')), '')
    );
  END IF;

  RETURN v_matter;
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_matter_with_details(uuid, public.matter_type, text, public.matter_status, uuid, text, jsonb) TO authenticated;

-- RLS Policies
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.land_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.litigation_matters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matter_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.court_attendances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.court_filings ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'clients', 'matters', 'land_transactions', 'litigation_matters',
    'matter_details', 'court_attendances', 'court_filings'
  ] LOOP
    EXECUTE format('CREATE POLICY %I_select ON public.%I FOR SELECT TO authenticated USING (public.is_firm_member(auth.uid()))', tbl, tbl);
    EXECUTE format('CREATE POLICY %I_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_firm_member(auth.uid()))', tbl, tbl);
    EXECUTE format('CREATE POLICY %I_update ON public.%I FOR UPDATE TO authenticated USING (public.is_firm_member(auth.uid())) WITH CHECK (public.is_firm_member(auth.uid()))', tbl, tbl);
    EXECUTE format('CREATE POLICY %I_delete ON public.%I FOR DELETE TO authenticated USING (public.has_role(auth.uid(), ''admin''))', tbl, tbl);
  END LOOP;
END $$;
