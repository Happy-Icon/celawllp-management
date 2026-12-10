ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_email_check;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS account_status text NOT NULL DEFAULT 'active';

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS admin_mfa_recovery_pending boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS admin_mfa_verified_after timestamptz NOT NULL DEFAULT 'epoch'::timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'profiles_account_status_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_account_status_check
      CHECK (account_status IN ('pending', 'active', 'rejected', 'suspended'));
  END IF;
END $$;

CREATE TABLE public.lawyer_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  applicant_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  full_name text NOT NULL CHECK (length(trim(full_name)) BETWEEN 2 AND 120),
  phone text CHECK (phone IS NULL OR length(trim(phone)) <= 40),
  application_statement text NOT NULL CHECK (length(trim(application_statement)) BETWEEN 20 AND 4000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX lawyer_applications_one_pending_per_applicant
  ON public.lawyer_applications(applicant_id)
  WHERE status = 'pending';

CREATE INDEX lawyer_applications_status_submitted
  ON public.lawyer_applications(status, submitted_at DESC);

CREATE TABLE public.auth_activity_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'session_started',
    'session_refreshed',
    'mfa_verified',
    'mfa_recovery_completed',
    'lawyer_application_submitted',
    'lawyer_application_approved',
    'lawyer_application_rejected',
    'role_changed'
  )),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX auth_activity_logs_user_created
  ON public.auth_activity_logs(user_id, created_at DESC);

CREATE INDEX auth_activity_logs_type_created
  ON public.auth_activity_logs(event_type, created_at DESC);

ALTER TABLE public.auth_activity_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auth_activity_logs FROM anon, authenticated;
GRANT SELECT ON public.auth_activity_logs TO authenticated;

ALTER TABLE public.lawyer_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lawyer_applications FROM anon, authenticated;
GRANT SELECT ON public.lawyer_applications TO authenticated;

CREATE POLICY lawyer_applications_admin_select
  ON public.lawyer_applications
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.hook_restrict_company_email(event jsonb)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT '{}'::jsonb;
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text := lower(trim(coalesce(NEW.email, '')));
BEGIN
  IF v_email = '' THEN
    RAISE EXCEPTION 'An email address is required for a firm account.';
  END IF;

  INSERT INTO public.profiles (id, full_name, email, phone, title, account_status)
  VALUES (
    NEW.id,
    coalesce(nullif(trim(NEW.raw_user_meta_data->>'full_name'), ''), split_part(v_email, '@', 1)),
    v_email,
    nullif(trim(coalesce(NEW.raw_user_meta_data->>'phone', '')), ''),
    nullif(trim(coalesce(NEW.raw_user_meta_data->>'title', '')), ''),
    'pending'
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.profiles p ON p.id = ur.user_id
      WHERE ur.user_id = _user_id
        AND ur.role = _role
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          _role <> 'admin'
          OR (
            auth.jwt()->>'aal' = 'aal2'
            AND p.admin_mfa_recovery_pending = false
            AND coalesce(nullif(auth.jwt()->>'iat', '')::bigint, 0)
              > floor(extract(epoch FROM p.admin_mfa_verified_after))::bigint
          )
        )
    );
$$;

CREATE POLICY auth_activity_logs_admin_select
  ON public.auth_activity_logs
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.record_auth_activity(_event_type text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication is required to record session activity.';
  END IF;

  IF _event_type IS NULL OR _event_type NOT IN ('session_started', 'session_refreshed', 'mfa_verified') THEN
    RAISE EXCEPTION 'Unsupported authentication activity event.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.auth_activity_logs
    WHERE user_id = auth.uid()
      AND event_type = _event_type
      AND created_at > now() - interval '1 minute'
  ) THEN
    RETURN;
  END IF;

  INSERT INTO public.auth_activity_logs(user_id, actor_id, event_type)
  VALUES (auth.uid(), auth.uid(), _event_type);
END;
$$;

REVOKE ALL ON FUNCTION public.record_auth_activity(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_auth_activity(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.complete_admin_mfa_recovery()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_iat bigint := coalesce(nullif(auth.jwt()->>'iat', '')::bigint, 0);
BEGIN
  IF v_user_id IS NULL OR auth.jwt()->>'aal' IS DISTINCT FROM 'aal2' THEN
    RAISE EXCEPTION 'A verified AAL2 administrator session is required.';
  END IF;

  UPDATE public.profiles p
  SET admin_mfa_recovery_pending = false
  FROM public.user_roles ur
  WHERE p.id = v_user_id
    AND ur.user_id = p.id
    AND ur.role = 'admin'
    AND p.is_active = true
    AND p.account_status = 'active'
    AND p.admin_mfa_recovery_pending = true
    AND v_iat > floor(extract(epoch FROM p.admin_mfa_verified_after))::bigint;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'A fresh AAL2 session issued after recovery began is required.';
  END IF;

  INSERT INTO public.auth_activity_logs(user_id, actor_id, event_type)
  VALUES (v_user_id, v_user_id, 'mfa_recovery_completed');
END;
$$;

REVOKE ALL ON FUNCTION public.complete_admin_mfa_recovery() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_admin_mfa_recovery() TO authenticated;

CREATE OR REPLACE FUNCTION public.is_firm_member(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_role(_user_id, 'admin')
      OR public.has_role(_user_id, 'advocate');
$$;

CREATE OR REPLACE FUNCTION public.has_firm_wide_access(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_role(_user_id, 'admin');
$$;

CREATE OR REPLACE FUNCTION public.can_access_matter(_user_id uuid, _matter_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id = auth.uid()
    AND (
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
  SELECT _user_id = auth.uid()
    AND (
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
      )
    );
$$;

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

  IF NEW.account_status IS DISTINCT FROM OLD.account_status THEN
    IF auth.uid() = OLD.id AND NEW.account_status <> 'active' THEN
      RAISE EXCEPTION 'You cannot suspend your own account.';
    END IF;
    IF auth.uid() IS NOT NULL AND NOT public.has_role(auth.uid(), 'admin') THEN
      RAISE EXCEPTION 'Only administrators can change account approval status.';
    END IF;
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

CREATE OR REPLACE FUNCTION public.guard_private_object_path_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_path text;
  v_old_path text;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'payments' THEN
      v_new_path := NEW.evidence_path;
      IF TG_OP = 'UPDATE' THEN v_old_path := OLD.evidence_path; END IF;
    WHEN 'documents' THEN
      v_new_path := NEW.storage_path;
      IF TG_OP = 'UPDATE' THEN v_old_path := OLD.storage_path; END IF;
    WHEN 'court_filings' THEN
      v_new_path := NEW.receipt_path;
      IF TG_OP = 'UPDATE' THEN v_old_path := OLD.receipt_path; END IF;
    ELSE
      RAISE EXCEPTION 'Unsupported private-object metadata table.';
  END CASE;

  IF v_new_path IS NOT NULL
     AND (TG_OP = 'INSERT' OR v_new_path IS DISTINCT FROM v_old_path)
     AND auth.uid() IS NOT NULL
     AND NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Private object paths can only be written by administrators with verified MFA.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER payments_private_object_path_guard
  BEFORE INSERT OR UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.guard_private_object_path_writes();

CREATE TRIGGER documents_private_object_path_guard
  BEFORE INSERT OR UPDATE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.guard_private_object_path_writes();

CREATE TRIGGER court_filings_private_object_path_guard
  BEFORE INSERT OR UPDATE ON public.court_filings
  FOR EACH ROW EXECUTE FUNCTION public.guard_private_object_path_writes();

CREATE OR REPLACE FUNCTION public.set_user_role(_target_user_id uuid, _new_role public.app_role)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only administrators with verified MFA can change user roles.';
  END IF;

  IF _new_role IS NULL THEN
    RAISE EXCEPTION 'A role is required.';
  END IF;

  IF _target_user_id = auth.uid() AND _new_role <> 'admin' THEN
    RAISE EXCEPTION 'You cannot demote your own administrator role.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _target_user_id) THEN
    RAISE EXCEPTION 'User profile not found.';
  END IF;

  DELETE FROM public.user_roles WHERE user_id = _target_user_id;
  INSERT INTO public.user_roles (user_id, role) VALUES (_target_user_id, _new_role);

  INSERT INTO public.auth_activity_logs(user_id, actor_id, event_type)
  VALUES (_target_user_id, auth.uid(), 'role_changed');
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, public.app_role) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_user_account_status(_target_user_id uuid, _account_status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only administrators with verified MFA can change account status.';
  END IF;

  IF _account_status IS NULL OR _account_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'Account status must be active or suspended.';
  END IF;

  IF _target_user_id = auth.uid() AND _account_status <> 'active' THEN
    RAISE EXCEPTION 'You cannot suspend your own account.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _target_user_id) THEN
    RAISE EXCEPTION 'User profile not found.';
  END IF;

  IF _account_status = 'active'
     AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _target_user_id) THEN
    RAISE EXCEPTION 'An account cannot be activated without an assigned firm role.';
  END IF;

  UPDATE public.profiles
  SET account_status = _account_status, is_active = (_account_status = 'active')
  WHERE id = _target_user_id;

END;
$$;

REVOKE ALL ON FUNCTION public.set_user_account_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_account_status(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_lawyer_application(
  _full_name text,
  _phone text,
  _application_statement text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_email text;
  v_application_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in with a verified email before applying.';
  END IF;

  SELECT lower(u.email)
    INTO v_email
    FROM auth.users u
   WHERE u.id = v_user_id
     AND u.email_confirmed_at IS NOT NULL;
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'Verify your email address before applying.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_user_id) THEN
    RAISE EXCEPTION 'An application is only available to accounts without an assigned firm role.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = v_user_id AND account_status IN ('pending', 'rejected')
  ) THEN
    RAISE EXCEPTION 'This account is not eligible to apply.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.lawyer_applications
    WHERE applicant_id = v_user_id AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'A lawyer application is already pending review.';
  END IF;

  INSERT INTO public.lawyer_applications (
    applicant_id, email, full_name, phone, application_statement
  )
  VALUES (
    v_user_id,
    v_email,
    trim(_full_name),
    nullif(trim(coalesce(_phone, '')), ''),
    trim(_application_statement)
  )
  RETURNING id INTO v_application_id;

  INSERT INTO public.auth_activity_logs(user_id, actor_id, event_type)
  VALUES (v_user_id, v_user_id, 'lawyer_application_submitted');

  RETURN v_application_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_lawyer_application(
  _application_id uuid,
  _decision text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_application public.lawyer_applications;
  v_email_confirmed timestamptz;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only administrators with verified MFA can review applications.';
  END IF;

  IF _decision IS NULL OR _decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be approved or rejected.';
  END IF;

  SELECT * INTO v_application
  FROM public.lawyer_applications
  WHERE id = _application_id
  FOR UPDATE;

  IF NOT FOUND OR v_application.status <> 'pending' THEN
    RAISE EXCEPTION 'Pending lawyer application not found.';
  END IF;

  SELECT email_confirmed_at INTO v_email_confirmed
  FROM auth.users
  WHERE id = v_application.applicant_id AND lower(email) = v_application.email;
  IF v_email_confirmed IS NULL THEN
    RAISE EXCEPTION 'Applicant email is no longer verified.';
  END IF;

  IF _decision = 'approved' THEN
    IF EXISTS (
      SELECT 1 FROM public.user_roles WHERE user_id = v_application.applicant_id
    ) THEN
      RAISE EXCEPTION 'Applicant already has an assigned firm role; review that account separately.';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = v_application.applicant_id
        AND account_status IN ('pending', 'rejected')
    ) THEN
      RAISE EXCEPTION 'Applicant account is not eligible for activation.';
    END IF;
  END IF;

  UPDATE public.lawyer_applications
  SET status = _decision, reviewed_at = now(), reviewed_by = auth.uid()
  WHERE id = v_application.id;

  IF _decision = 'approved' THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (v_application.applicant_id, 'advocate')
    ON CONFLICT (user_id, role) DO NOTHING;
    UPDATE public.profiles
    SET full_name = v_application.full_name, account_status = 'active', is_active = true
    WHERE id = v_application.applicant_id;
  ELSE
    UPDATE public.profiles
    SET account_status = 'rejected', is_active = false
    WHERE id = v_application.applicant_id
      AND NOT EXISTS (
        SELECT 1 FROM public.user_roles WHERE user_id = v_application.applicant_id
      );
  END IF;

  INSERT INTO public.audit_logs (table_name, record_id, action, actor, old_data, new_data)
  VALUES (
    'lawyer_applications',
    v_application.id::text,
    'UPDATE',
    auth.uid(),
    jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', _decision)
  );

  INSERT INTO public.auth_activity_logs(user_id, actor_id, event_type)
  VALUES (
    v_application.applicant_id,
    auth.uid(),
    CASE WHEN _decision = 'approved' THEN 'lawyer_application_approved' ELSE 'lawyer_application_rejected' END
  );

  RETURN jsonb_build_object(
    'id', v_application.id,
    'applicantId', v_application.applicant_id,
    'email', v_application.email,
    'fullName', v_application.full_name,
    'status', _decision
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_lawyer_application(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_lawyer_application(text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.review_lawyer_application(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_lawyer_application(uuid, text) TO authenticated;

DROP POLICY IF EXISTS storage_documents_member_read ON storage.objects;
DROP POLICY IF EXISTS storage_documents_member_upload ON storage.objects;
DROP POLICY IF EXISTS storage_documents_admin_delete ON storage.objects;

CREATE POLICY storage_documents_admin_read
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'documents' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY storage_documents_admin_upload
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'documents' AND public.has_role(auth.uid(), 'admin'));

CREATE POLICY storage_documents_admin_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'documents' AND public.has_role(auth.uid(), 'admin'));

REVOKE UPDATE ON public.profiles FROM anon, authenticated;
GRANT UPDATE (full_name, phone, title) ON public.profiles TO authenticated;