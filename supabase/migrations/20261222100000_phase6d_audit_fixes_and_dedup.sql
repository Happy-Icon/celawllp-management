-- Phase 6D: Deep Audit Fixes & Deduplication
-- 1. Missing column-level SELECT/INSERT grants on public.clients encrypted/masked columns
-- 2. Fix management_private.email_reminders permissive FOR ALL RLS overlap
-- 3. Allow firm_letterhead_details to read firm_name & firm_email from public.app_settings
-- 4. Deduplicate list_payment_purpose_categories across practice_group vs 'general'
-- 5. Unschedule legacy hourly pg_cron job if present

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

-- 1. Add missing column-level grants on public.clients PII columns
GRANT SELECT (id_number_encrypted, id_number_masked, kra_pin_encrypted, kra_pin_masked)
  ON public.clients TO management_identity_owner;
GRANT INSERT (id_number_encrypted, id_number_masked, kra_pin_encrypted, kra_pin_masked)
  ON public.clients TO management_identity_owner;

-- 2. Split email_reminders FOR ALL policy into explicit INSERT/UPDATE so SELECT RLS holds
DROP POLICY IF EXISTS management_identity_owner_email_reminders_write ON management_private.email_reminders;

DROP POLICY IF EXISTS management_identity_owner_email_reminders_insert ON management_private.email_reminders;
CREATE POLICY management_identity_owner_email_reminders_insert
  ON management_private.email_reminders
  FOR INSERT TO management_identity_owner
  WITH CHECK (
    pg_catalog.current_setting('management.reminder_worker', true) = 'on'
    OR management_private.current_actor_id() IS NOT NULL
  );

DROP POLICY IF EXISTS management_identity_owner_email_reminders_update ON management_private.email_reminders;
CREATE POLICY management_identity_owner_email_reminders_update
  ON management_private.email_reminders
  FOR UPDATE TO management_identity_owner
  USING (
    pg_catalog.current_setting('management.reminder_worker', true) = 'on'
    OR management_private.current_actor_is_verified_admin()
    OR recipient_user_id = management_private.current_actor_id()
    OR management_private.is_matter_responsible_advocate(matter_id)
  )
  WITH CHECK (
    pg_catalog.current_setting('management.reminder_worker', true) = 'on'
    OR management_private.current_actor_id() IS NOT NULL
  );

-- 3. Allow management_identity_owner to read firm_name & firm_email for PDF letterheads
DROP POLICY IF EXISTS management_identity_owner_app_settings_read ON public.app_settings;
CREATE POLICY management_identity_owner_app_settings_read ON public.app_settings
  FOR SELECT TO management_identity_owner
  USING (key IN ('require_mfa_firm_wide', 'firm_name', 'firm_email'));

-- 4. Deduplicate list_payment_purpose_categories (prefer practice-specific row over 'general')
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

  IF _practice_group IS NULL THEN
    RETURN QUERY
      SELECT p.id, p.practice_group, p.label, p.is_enabled, p.display_order
      FROM management_private.payment_purpose_categories p
      ORDER BY p.practice_group, p.display_order, p.label;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT dedup.id, dedup.practice_group, dedup.label, dedup.is_enabled, dedup.display_order
    FROM (
      SELECT DISTINCT ON (lower(trim(p.label)))
        p.id, p.practice_group, p.label, p.is_enabled, p.display_order
      FROM management_private.payment_purpose_categories p
      WHERE p.practice_group = _practice_group OR p.practice_group = 'general'
      ORDER BY
        lower(trim(p.label)),
        CASE WHEN p.practice_group = _practice_group THEN 0 ELSE 1 END,
        p.display_order ASC
    ) dedup
    ORDER BY
      CASE WHEN dedup.practice_group = _practice_group THEN 0 ELSE 1 END,
      dedup.display_order ASC,
      dedup.label ASC;
END;
$function$;

ALTER FUNCTION management_private.list_payment_purpose_categories(uuid, text, bigint, text)
  OWNER TO management_identity_owner;
REVOKE ALL ON FUNCTION management_private.list_payment_purpose_categories(uuid, text, bigint, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION management_private.list_payment_purpose_categories(uuid, text, bigint, text)
  TO management_workspace_executor;

-- 5. Unschedule any legacy hourly reminder cron job so only the 15-minute job executes
DO $$
DECLARE
  legacy_job_id bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'cron') THEN
    FOR legacy_job_id IN
      SELECT jobid FROM cron.job WHERE jobname = 'celawllp-send-reminders-hourly'
    LOOP
      PERFORM cron.unschedule(legacy_job_id);
    END LOOP;
  END IF;
EXCEPTION
  WHEN OTHERS THEN NULL;
END $$;

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;

NOTIFY pgrst, 'reload schema';
