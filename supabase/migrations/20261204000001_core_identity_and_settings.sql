-- ============================================================================
-- 0001: Core Identity, Roles, Settings, Company-Email Auth Hook & Audit Logs
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Domain enums
CREATE TYPE public.app_role AS ENUM ('admin', 'advocate', 'staff');

CREATE TYPE public.matter_type AS ENUM (
  'land',
  'litigation',
  'family',
  'immigration',
  'compliance',
  'advisory'
);

CREATE TYPE public.matter_status AS ENUM (
  'pending',
  'in_progress',
  'completed',
  'cancelled'
);

CREATE TYPE public.charge_status AS ENUM (
  'pending',
  'partially_paid',
  'paid',
  'cancelled'
);

CREATE TYPE public.consultation_status AS ENUM (
  'pending',
  'confirmed',
  'rescheduled',
  'completed',
  'cancelled'
);

CREATE TYPE public.payment_verification_status AS ENUM (
  'pending',
  'verified',
  'rejected'
);

-- Shared updated_at trigger
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Application settings (configurable firm settings, VAT, seat cap, email domain)
CREATE TABLE public.app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER app_settings_touch
  BEFORE UPDATE ON public.app_settings
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

INSERT INTO public.app_settings (key, value) VALUES
  ('firm_name', '"C & E Law LLP Advocates"'::jsonb),
  ('firm_email', '"info@celawllp.com"'::jsonb),
  ('allowed_email_domain', '"celawllp.com"'::jsonb),
  ('default_vat_rate', '16'::jsonb),
  ('max_active_users', '15'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Firm user profiles (enforces @celawllp.com company email at DB layer)
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL DEFAULT '',
  email text NOT NULL UNIQUE CHECK (lower(email) LIKE '%@celawllp.com'),
  phone text,
  title text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER profiles_touch
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- User roles
CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);

CREATE INDEX idx_user_roles_user_id ON public.user_roles(user_id);

-- Immutable audit trail
CREATE TABLE public.audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name text NOT NULL,
  record_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  actor uuid,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_created_at ON public.audit_logs(created_at DESC);
CREATE INDEX idx_audit_logs_table_record ON public.audit_logs(table_name, record_id, created_at DESC);

-- Security-definer role & membership helpers
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = _user_id
      AND ur.role = _role
      AND p.is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_firm_member(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.user_id = _user_id
      AND p.is_active = true
  );
$$;

-- Supabase Auth Hook (Before User Created): enforce company email domain server-side
CREATE OR REPLACE FUNCTION public.hook_restrict_company_email(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text;
  v_domain text;
BEGIN
  v_email := lower(trim(coalesce(event->'user'->>'email', '')));
  SELECT coalesce(trim(both '"' FROM value::text), 'celawllp.com')
    INTO v_domain
    FROM public.app_settings
   WHERE key = 'allowed_email_domain';
  v_domain := lower(coalesce(v_domain, 'celawllp.com'));

  IF v_email = '' OR v_email NOT LIKE ('%@' || v_domain) THEN
    RETURN jsonb_build_object(
      'error',
      jsonb_build_object(
        'http_code', 403,
        'message', format('Only @%s firm email addresses are permitted.', v_domain)
      )
    );
  END IF;

  RETURN '{}'::jsonb;
END;
$$;

GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.hook_restrict_company_email(jsonb) TO supabase_auth_admin;
REVOKE EXECUTE ON FUNCTION public.hook_restrict_company_email(jsonb) FROM authenticated, anon, public;

-- Auto-create profile + default role when auth.users row is created (invite/seed)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_has_users boolean;
  v_email text := lower(trim(NEW.email));
BEGIN
  IF v_email NOT LIKE '%@celawllp.com' THEN
    RAISE EXCEPTION 'Only @celawllp.com email addresses are allowed.';
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.profiles) INTO v_has_users;

  INSERT INTO public.profiles (id, full_name, email, phone, title)
  VALUES (
    NEW.id,
    coalesce(nullif(trim(NEW.raw_user_meta_data->>'full_name'), ''), split_part(v_email, '@', 1)),
    v_email,
    nullif(trim(coalesce(NEW.raw_user_meta_data->>'phone', '')), ''),
    nullif(trim(coalesce(NEW.raw_user_meta_data->>'title', '')), '')
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, CASE WHEN v_has_users THEN 'staff'::public.app_role ELSE 'admin'::public.app_role END)
  ON CONFLICT (user_id, role) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Guard profile updates: non-admins cannot toggle is_active; nobody can deactivate themselves; email locked
CREATE OR REPLACE FUNCTION public.guard_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Profile email cannot be changed directly.';
  END IF;

  IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    IF auth.uid() IS NOT NULL AND NOT public.has_role(auth.uid(), 'admin') THEN
      RAISE EXCEPTION 'Only administrators can change user activation status.';
    END IF;
    IF auth.uid() = OLD.id AND NEW.is_active = false THEN
      RAISE EXCEPTION 'You cannot deactivate your own account.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_guard
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_update();

-- Atomic admin role change RPC (fixes non-atomic DELETE + INSERT bug)
CREATE OR REPLACE FUNCTION public.set_user_role(_target_user_id uuid, _new_role public.app_role)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only administrators can change user roles.';
  END IF;

  IF _target_user_id = auth.uid() AND _new_role <> 'admin' THEN
    RAISE EXCEPTION 'You cannot demote your own administrator role.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _target_user_id) THEN
    RAISE EXCEPTION 'User profile not found.';
  END IF;

  DELETE FROM public.user_roles WHERE user_id = _target_user_id;
  INSERT INTO public.user_roles (user_id, role) VALUES (_target_user_id, _new_role);
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, public.app_role) TO authenticated;

-- Deduplicated list of active advocates/admins for matter & consultation assignment
CREATE OR REPLACE FUNCTION public.list_advocates()
RETURNS TABLE (
  id uuid,
  full_name text,
  email text,
  title text,
  role public.app_role
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT ON (p.id)
    p.id,
    p.full_name,
    p.email,
    p.title,
    ur.role
  FROM public.profiles p
  JOIN public.user_roles ur ON ur.user_id = p.id
  WHERE public.is_firm_member(auth.uid())
    AND p.is_active = true
    AND ur.role IN ('advocate', 'admin')
  ORDER BY p.id, CASE ur.role WHEN 'advocate' THEN 0 ELSE 1 END;
$$;

GRANT EXECUTE ON FUNCTION public.list_advocates() TO authenticated;

-- Generic audit trigger
CREATE OR REPLACE FUNCTION public.audit_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec_id text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_rec_id := coalesce((to_jsonb(OLD)->>'id'), '');
    INSERT INTO public.audit_logs (table_name, record_id, action, actor, old_data, new_data)
    VALUES (TG_TABLE_NAME, v_rec_id, TG_OP, auth.uid(), to_jsonb(OLD), NULL);
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    v_rec_id := coalesce((to_jsonb(NEW)->>'id'), '');
    INSERT INTO public.audit_logs (table_name, record_id, action, actor, old_data, new_data)
    VALUES (TG_TABLE_NAME, v_rec_id, TG_OP, auth.uid(), to_jsonb(OLD), to_jsonb(NEW));
    RETURN NEW;
  ELSE
    v_rec_id := coalesce((to_jsonb(NEW)->>'id'), '');
    INSERT INTO public.audit_logs (table_name, record_id, action, actor, old_data, new_data)
    VALUES (TG_TABLE_NAME, v_rec_id, TG_OP, auth.uid(), NULL, to_jsonb(NEW));
    RETURN NEW;
  END IF;
END;
$$;

CREATE TRIGGER audit_profiles
  AFTER INSERT OR UPDATE OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

CREATE TRIGGER audit_user_roles
  AFTER INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- RLS Policies
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_settings TO authenticated;

CREATE POLICY profiles_select ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_firm_member(auth.uid()));

CREATE POLICY profiles_update ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.has_role(auth.uid(), 'admin'))
  WITH CHECK (id = auth.uid() OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY user_roles_select ON public.user_roles
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_firm_member(auth.uid()));

CREATE POLICY user_roles_admin_insert ON public.user_roles
  FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY user_roles_admin_delete ON public.user_roles
  FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin') AND user_id <> auth.uid());

CREATE POLICY app_settings_member_select ON public.app_settings
  FOR SELECT TO authenticated
  USING (public.is_firm_member(auth.uid()));

CREATE POLICY app_settings_admin_all ON public.app_settings
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY audit_logs_admin_select ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
