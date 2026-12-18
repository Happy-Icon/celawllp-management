-- P0 & P1 Security, Access Revocation, Financial Integrity, and Audit Hardening
-- 1. SEC-01: Close public.court_attendances RLS cross-lawyer IDOR & unapproved-user insert chain
-- 2. SEC-02: Restrict public.verify_payment() to admins and prevent self-verification (unless sole admin)
-- 3. SEC-04: Restrict public.lawyer_availability writes to active admins/advocates
-- 4. SEC-05: Gate public.documents, public.reminder_schedules, public.google_calendar_events with is_firm_member() and explicit WITH CHECK
-- 5. SEC-10: Update list_advocates(), set_user_account_status(), and claim_due_email_reminders() to enforce active status & cancel/log on suspension
-- 6. SEC-14: Replace literal cron_secret in pg_cron schedule with dynamic vault.decrypted_secrets lookup
-- 7. FIN-01: Fix compute_matter_financial_summary (uncleared cheque expenses/refunds), verify_financial_posting (sole-admin hatch), read_expense_statement_report (cleared cheques), and read_firm_financial_report (consistent date filters)
-- 8. Matter reopen & Audit v2 fixes: restrict reopening closed/archived files to admin with reason; fix list_workspace_audit_events_v2 channels & matter_id matching
-- 9. DOC-01 / BKG-01: Restrict public-assets bucket MIME types and add unique confirmed consultation slot index

DO $$
BEGIN
  EXECUTE format('GRANT management_identity_owner TO %I', current_user);
END $$;

-- ============================================================================
-- 1. SEC-01: public.court_attendances RLS
-- ============================================================================
DROP POLICY IF EXISTS court_attendances_select ON public.court_attendances;
DROP POLICY IF EXISTS court_attendances_insert ON public.court_attendances;
DROP POLICY IF EXISTS court_attendances_update ON public.court_attendances;

CREATE POLICY court_attendances_select ON public.court_attendances
  FOR SELECT TO authenticated
  USING (
    public.is_firm_member(auth.uid())
    AND (
      public.has_firm_wide_access(auth.uid())
      OR attending_advocate = auth.uid()
      OR public.can_access_matter(auth.uid(), matter_id)
    )
  );

CREATE POLICY court_attendances_insert ON public.court_attendances
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_firm_member(auth.uid())
    AND public.can_access_matter(auth.uid(), matter_id)
  );

CREATE POLICY court_attendances_update ON public.court_attendances
  FOR UPDATE TO authenticated
  USING (
    public.is_firm_member(auth.uid())
    AND public.can_access_matter(auth.uid(), matter_id)
  )
  WITH CHECK (
    public.is_firm_member(auth.uid())
    AND public.can_access_matter(auth.uid(), matter_id)
  );

-- ============================================================================
-- 2. SEC-02: public.verify_payment() admin-only + dual-control check
-- ============================================================================
CREATE OR REPLACE FUNCTION public.verify_payment(
  _payment_id uuid,
  _decision public.payment_verification_status,
  _note text DEFAULT NULL
)
RETURNS public.payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pay public.payments;
  v_charge_ids uuid[];
  v_cid uuid;
  v_admin_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only administrators can verify or reject payments.';
  END IF;

  IF _decision NOT IN ('verified', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be verified or rejected.';
  END IF;

  SELECT * INTO v_pay FROM public.payments WHERE id = _payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found.';
  END IF;

  IF v_pay.recorded_by = auth.uid() THEN
    SELECT count(*)::integer INTO v_admin_count
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.role = 'admin' AND p.is_active AND p.account_status = 'active';
    IF coalesce(v_admin_count, 0) <> 1 THEN
      RAISE EXCEPTION 'You cannot verify or reject a payment you recorded.';
    END IF;
  END IF;

  IF _decision = 'rejected' THEN
    SELECT array_agg(charge_id) INTO v_charge_ids
    FROM public.payment_allocations WHERE payment_id = _payment_id;

    DELETE FROM public.payment_allocations WHERE payment_id = _payment_id;
  END IF;

  UPDATE public.payments
  SET verification_status = _decision,
      verification_note = nullif(trim(coalesce(_note, '')), ''),
      verified_by = auth.uid(),
      verified_at = now()
  WHERE id = _payment_id
  RETURNING * INTO v_pay;

  IF v_charge_ids IS NOT NULL THEN
    FOREACH v_cid IN ARRAY v_charge_ids LOOP
      PERFORM public.refresh_charge_status(v_cid);
    END LOOP;
  END IF;

  RETURN v_pay;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_payment(uuid, public.payment_verification_status, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_payment(uuid, public.payment_verification_status, text) TO authenticated;

-- ============================================================================
-- 3. SEC-04: public.lawyer_availability RLS
-- ============================================================================
DROP POLICY IF EXISTS availability_staff_manage ON public.lawyer_availability;
CREATE POLICY availability_staff_manage ON public.lawyer_availability
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR (public.has_role(auth.uid(), 'advocate') AND advocate_id = auth.uid())
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin')
    OR (public.has_role(auth.uid(), 'advocate') AND advocate_id = auth.uid())
  );

-- ============================================================================
-- 4. SEC-05: public.documents, public.reminder_schedules, public.google_calendar_events RLS
-- ============================================================================
DROP POLICY IF EXISTS documents_select ON public.documents;
DROP POLICY IF EXISTS documents_update ON public.documents;

CREATE POLICY documents_select ON public.documents
  FOR SELECT TO authenticated
  USING (
    public.is_firm_member(auth.uid())
    AND (
      public.has_firm_wide_access(auth.uid())
      OR uploaded_by = auth.uid()
      OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
      OR (client_id IS NOT NULL AND public.can_access_client(auth.uid(), client_id))
    )
  );

CREATE POLICY documents_update ON public.documents
  FOR UPDATE TO authenticated
  USING (
    public.is_firm_member(auth.uid())
    AND (
      public.has_firm_wide_access(auth.uid())
      OR uploaded_by = auth.uid()
      OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
    )
  )
  WITH CHECK (
    public.is_firm_member(auth.uid())
    AND (
      public.has_firm_wide_access(auth.uid())
      OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
      OR (matter_id IS NULL AND client_id IS NOT NULL AND public.can_access_client(auth.uid(), client_id))
      OR (matter_id IS NULL AND client_id IS NULL AND uploaded_by = auth.uid())
    )
  );

DROP POLICY IF EXISTS reminder_schedules_select ON public.reminder_schedules;
DROP POLICY IF EXISTS reminder_schedules_update ON public.reminder_schedules;

CREATE POLICY reminder_schedules_select ON public.reminder_schedules
  FOR SELECT TO authenticated
  USING (
    public.is_firm_member(auth.uid())
    AND (
      public.has_firm_wide_access(auth.uid())
      OR assigned_to = auth.uid()
      OR created_by = auth.uid()
      OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
    )
  );

CREATE POLICY reminder_schedules_update ON public.reminder_schedules
  FOR UPDATE TO authenticated
  USING (
    public.is_firm_member(auth.uid())
    AND (
      public.has_firm_wide_access(auth.uid())
      OR assigned_to = auth.uid()
      OR created_by = auth.uid()
      OR (matter_id IS NOT NULL AND public.can_access_matter(auth.uid(), matter_id))
    )
  )
  WITH CHECK (
    public.is_firm_member(auth.uid())
    AND (
      public.has_firm_wide_access(auth.uid())
      OR (
        (matter_id IS NULL OR public.can_access_matter(auth.uid(), matter_id))
        AND (client_id IS NULL OR public.can_access_client(auth.uid(), client_id))
        AND (assigned_to = auth.uid() OR created_by = auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS google_calendar_events_select ON public.google_calendar_events;
CREATE POLICY google_calendar_events_select ON public.google_calendar_events
  FOR SELECT TO authenticated
  USING (
    public.is_firm_member(auth.uid())
    AND (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'))
  );

-- ============================================================================
-- 5. SEC-10: Active-status enforcement in list_advocates, suspension, & reminders
-- ============================================================================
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
    AND p.account_status = 'active'
    AND ur.role IN ('advocate', 'admin')
  ORDER BY p.id, CASE ur.role WHEN 'advocate' THEN 0 ELSE 1 END;
$$;

CREATE OR REPLACE FUNCTION management_private.cancel_user_pending_email_reminders(_target_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  cancelled_count integer := 0;
BEGIN
  PERFORM pg_catalog.set_config('management.reminder_worker', 'on', true);

  UPDATE management_private.email_reminders
  SET status = 'cancelled',
      cancelled_at = now(),
      cancel_reason = 'recipient_suspended',
      updated_at = now()
  WHERE recipient_user_id = _target_user_id
    AND status IN ('pending', 'retrying');

  GET DIAGNOSTICS cancelled_count = ROW_COUNT;
  RETURN cancelled_count;
END;
$function$;

ALTER FUNCTION management_private.cancel_user_pending_email_reminders(uuid) OWNER TO management_identity_owner;
REVOKE ALL ON FUNCTION management_private.cancel_user_pending_email_reminders(uuid)
  FROM PUBLIC, anon, authenticated, management_workspace_executor;

DO $$
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION management_private.cancel_user_pending_email_reminders(uuid) TO %I', current_user);
END $$;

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

  INSERT INTO public.auth_activity_logs(user_id, actor_id, event_type, details)
  VALUES (
    _target_user_id,
    auth.uid(),
    CASE WHEN _account_status = 'suspended' THEN 'account_suspended' ELSE 'account_reactivated' END,
    jsonb_build_object('account_status', _account_status)
  );

  IF _account_status = 'suspended' THEN
    PERFORM management_private.cancel_user_pending_email_reminders(_target_user_id);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_account_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_account_status(uuid, text) TO authenticated;

-- Allow reminder worker to inspect profile active status under RLS
DROP POLICY IF EXISTS management_identity_owner_reminder_worker_profile_read ON public.profiles;
CREATE POLICY management_identity_owner_reminder_worker_profile_read ON public.profiles
  FOR SELECT TO management_identity_owner
  USING (pg_catalog.current_setting('management.reminder_worker', true) = 'on');

CREATE OR REPLACE FUNCTION management_private.claim_due_email_reminders(_batch_size integer DEFAULT 50)
RETURNS TABLE (
  id uuid,
  matter_id uuid,
  attendance_id uuid,
  recipient_user_id uuid,
  recipient_email text,
  recipient_role text,
  reminder_kind text,
  milestone_days integer,
  court_scheduled_at timestamptz,
  scheduled_send_at timestamptz,
  attempt_count integer,
  idempotency_key text,
  payload_snapshot jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  capped_batch integer := least(greatest(coalesce(_batch_size, 50), 1), 200);
BEGIN
  PERFORM pg_catalog.set_config('management.reminder_worker', 'on', true);

  -- Cancel reminders for suspended or deactivated recipients before claiming
  UPDATE management_private.email_reminders er
  SET status = 'cancelled',
      cancelled_at = now(),
      cancel_reason = 'recipient_inactive',
      updated_at = now()
  WHERE er.status IN ('pending', 'retrying')
    AND NOT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = er.recipient_user_id
        AND p.is_active = true
        AND p.account_status = 'active'
    );

  -- Recover stale 'processing' rows older than 15 minutes
  UPDATE management_private.email_reminders er
  SET status = 'retrying',
      next_retry_at = now(),
      last_error = coalesce(er.last_error, 'Worker lease expired'),
      updated_at = now()
  WHERE er.status = 'processing'
    AND er.updated_at < now() - interval '15 minutes';

  RETURN QUERY
    WITH due AS (
      SELECT er.id
      FROM management_private.email_reminders er
      JOIN public.profiles p ON p.id = er.recipient_user_id
      WHERE p.is_active = true
        AND p.account_status = 'active'
        AND (
          (er.status = 'pending' AND er.scheduled_send_at <= now())
          OR (er.status = 'retrying' AND coalesce(er.next_retry_at, now()) <= now() AND er.attempt_count < er.max_attempts)
        )
      ORDER BY er.scheduled_send_at ASC
      FOR UPDATE OF er SKIP LOCKED
      LIMIT capped_batch
    ),
    claimed AS (
      UPDATE management_private.email_reminders er
      SET status = 'processing',
          updated_at = now()
      FROM due
      WHERE er.id = due.id
      RETURNING er.*
    )
    SELECT
      claimed.id, claimed.matter_id, claimed.attendance_id,
      claimed.recipient_user_id, claimed.recipient_email, claimed.recipient_role,
      claimed.reminder_kind, claimed.milestone_days, claimed.court_scheduled_at,
      claimed.scheduled_send_at, claimed.attempt_count, claimed.idempotency_key,
      claimed.payload_snapshot
    FROM claimed;
END;
$function$;

ALTER FUNCTION management_private.claim_due_email_reminders(integer) OWNER TO management_identity_owner;
REVOKE ALL ON FUNCTION management_private.claim_due_email_reminders(integer)
  FROM PUBLIC, anon, authenticated, management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.claim_due_email_reminders(integer)
  TO service_role, management_identity_owner;

-- ============================================================================
-- 6. SEC-14: Replace literal cron_secret in pg_cron schedule with dynamic Vault lookup
-- ============================================================================
DO $$
DECLARE
  v_job_id bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_cron')
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_net')
     AND to_regclass('vault.decrypted_secrets') IS NOT NULL
     AND EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'project_url')
     AND EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'cron_secret') THEN
    SELECT jobid INTO v_job_id FROM cron.job WHERE jobname = 'celawllp-send-reminders-15m' LIMIT 1;
    IF v_job_id IS NOT NULL THEN
      PERFORM cron.unschedule(v_job_id);
    END IF;
    PERFORM cron.schedule(
      'celawllp-send-reminders-15m',
      '*/15 * * * *',
      $cron$
      SELECT net.http_post(
        url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url' LIMIT 1) || '/functions/v1/send-reminders',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret' LIMIT 1)
        ),
        body := '{}'::jsonb
      ) AS request_id;
      $cron$
    );
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN NULL;
END $$;

-- ============================================================================
-- 7. FIN-01: Mediated Financial & Reporting Accuracy Fixes
-- ============================================================================
CREATE OR REPLACE FUNCTION management_private.compute_matter_financial_summary_for_period(
  _matter_id uuid,
  _from_date date DEFAULT NULL,
  _to_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
  WITH agg AS (
    SELECT
      coalesce(sum(fa.amount), 0)::numeric(14,2) AS total_billed,
      coalesce(sum(fa.amount) FILTER (WHERE fa.fund_class = 'legal_fee'), 0)::numeric(14,2) AS legal_fees_billed,
      coalesce(sum(fa.amount) FILTER (WHERE fa.fund_class = 'client_funds'), 0)::numeric(14,2) AS client_funds_billed,
      coalesce(sum(fa.amount) FILTER (WHERE fa.fund_class = 'third_party_disbursement'), 0)::numeric(14,2) AS third_party_billed
    FROM management_private.financial_agreements fa
    WHERE fa.matter_id = _matter_id
      AND NOT fa.is_superseded
      AND (_from_date IS NULL OR fa.recorded_at::date >= _from_date)
      AND (_to_date IS NULL OR fa.recorded_at::date <= _to_date)
  ),
  postings_enriched AS (
    SELECT
      fp.id,
      fp.entry_kind,
      fp.fund_class,
      fp.amount,
      fp.method,
      ver.outcome AS verification_outcome,
      (fp.method <> 'cheque' OR ver.outcome = 'cleared') AS is_cleared,
      (fp.method = 'cheque' AND ver.outcome IS NULL) AS is_pending_cheque,
      (coalesce(ver.outcome, '') = 'rejected') AS is_rejected
    FROM management_private.financial_postings fp
    LEFT JOIN LATERAL (
      SELECT ev.outcome
      FROM management_private.financial_verification_events ev
      WHERE ev.posting_id = fp.id
      ORDER BY ev.occurred_at DESC
      LIMIT 1
    ) ver ON true
    WHERE fp.matter_id = _matter_id
      AND fp.entry_kind <> 'reversal'
      AND NOT EXISTS (
        SELECT 1 FROM management_private.financial_postings rev
        WHERE rev.reverses_posting_id = fp.id
      )
      AND (_from_date IS NULL OR fp.transaction_date >= _from_date)
      AND (_to_date IS NULL OR fp.transaction_date <= _to_date)
  ),
  ledger AS (
    SELECT
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'receipt' AND is_cleared), 0)::numeric(14,2) AS total_received,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'receipt' AND fund_class = 'legal_fee' AND is_cleared), 0)::numeric(14,2) AS legal_fees_received,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'receipt' AND fund_class = 'client_funds' AND is_cleared), 0)::numeric(14,2) AS client_funds_received,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'receipt' AND fund_class = 'third_party_disbursement' AND is_cleared), 0)::numeric(14,2) AS third_party_received,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'expense' AND is_cleared), 0)::numeric(14,2) AS expenses,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'expense' AND fund_class = 'legal_fee' AND is_cleared), 0)::numeric(14,2) AS legal_fee_expenses,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'expense' AND fund_class = 'client_funds' AND is_cleared), 0)::numeric(14,2) AS client_funds_expenses,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'expense' AND fund_class = 'third_party_disbursement' AND is_cleared), 0)::numeric(14,2) AS third_party_expenses,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'refund' AND is_cleared), 0)::numeric(14,2) AS total_refunds,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'refund' AND fund_class = 'legal_fee' AND is_cleared), 0)::numeric(14,2) AS legal_fee_refunds,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'refund' AND fund_class = 'client_funds' AND is_cleared), 0)::numeric(14,2) AS client_funds_refunds,
      coalesce(sum(amount) FILTER (WHERE entry_kind = 'refund' AND fund_class = 'third_party_disbursement' AND is_cleared), 0)::numeric(14,2) AS third_party_refunds,
      coalesce(sum(amount) FILTER (WHERE is_pending_cheque), 0)::numeric(14,2) AS pending_cheque_amount
    FROM postings_enriched
  )
  SELECT jsonb_build_object(
    'financial_status', CASE
      WHEN agg.legal_fees_billed = 0 AND (ledger.legal_fees_received - ledger.legal_fee_refunds) = 0 THEN 'NOT BILLED'
      WHEN (ledger.legal_fees_received - ledger.legal_fee_refunds) > agg.legal_fees_billed THEN 'REFUND PENDING'
      WHEN agg.legal_fees_billed > 0 AND (ledger.legal_fees_received - ledger.legal_fee_refunds) = agg.legal_fees_billed THEN 'PAID IN FULL'
      WHEN (ledger.legal_fees_received - ledger.legal_fee_refunds) > 0 THEN 'PARTIALLY PAID'
      ELSE 'OUTSTANDING'
    END,
    'legal_fees_billed', agg.legal_fees_billed,
    'legal_fees_received', ledger.legal_fees_received,
    'legal_fee_expenses', ledger.legal_fee_expenses,
    'legal_fee_refunds', ledger.legal_fee_refunds,
    'legal_fees_net_received', (ledger.legal_fees_received - ledger.legal_fee_refunds),
    'legal_fees_outstanding', greatest(agg.legal_fees_billed - (ledger.legal_fees_received - ledger.legal_fee_refunds), 0),
    'client_funds_billed', agg.client_funds_billed,
    'client_funds_received', ledger.client_funds_received,
    'client_funds_expenses', ledger.client_funds_expenses,
    'client_funds_refunds', ledger.client_funds_refunds,
    'client_funds_balance', (ledger.client_funds_received - ledger.client_funds_expenses - ledger.client_funds_refunds),
    'third_party_billed', agg.third_party_billed,
    'third_party_received', ledger.third_party_received,
    'third_party_expenses', ledger.third_party_expenses,
    'third_party_refunds', ledger.third_party_refunds,
    'third_party_balance', (ledger.third_party_received - ledger.third_party_expenses - ledger.third_party_refunds),
    'total_billed', agg.total_billed,
    'total_received', ledger.total_received,
    'expenses', ledger.expenses,
    'total_refunds', ledger.total_refunds,
    'pending_cheque_amount', ledger.pending_cheque_amount,
    'trust_reconciled', (
      (ledger.client_funds_received - ledger.client_funds_expenses - ledger.client_funds_refunds) = 0
      AND (ledger.third_party_received - ledger.third_party_expenses - ledger.third_party_refunds) = 0
      AND ledger.pending_cheque_amount = 0
    )
  )
  FROM agg CROSS JOIN ledger;
$function$;

ALTER FUNCTION management_private.compute_matter_financial_summary_for_period(uuid, date, date) OWNER TO management_identity_owner;
REVOKE ALL ON FUNCTION management_private.compute_matter_financial_summary_for_period(uuid, date, date)
  FROM PUBLIC, anon, authenticated, management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.compute_matter_financial_summary_for_period(uuid, date, date)
  TO management_identity_owner;

CREATE OR REPLACE FUNCTION management_private.compute_matter_financial_summary(_matter_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
  SELECT management_private.compute_matter_financial_summary_for_period(_matter_id, NULL::date, NULL::date);
$function$;

ALTER FUNCTION management_private.compute_matter_financial_summary(uuid) OWNER TO management_identity_owner;
REVOKE ALL ON FUNCTION management_private.compute_matter_financial_summary(uuid)
  FROM PUBLIC, anon, authenticated, management_workspace_executor;
GRANT EXECUTE ON FUNCTION management_private.compute_matter_financial_summary(uuid)
  TO management_identity_owner;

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
  active_admin_count integer := 0;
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
    SELECT count(*)::integer INTO active_admin_count
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.role::text = 'admin' AND p.is_active AND p.account_status = 'active';
    IF coalesce(active_admin_count, 0) <> 1 THEN
      RAISE EXCEPTION 'The posting actor cannot verify their own transaction.' USING ERRCODE = '42501';
    END IF;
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

ALTER FUNCTION management_private.verify_financial_posting(uuid, text, bigint, uuid, text, text, uuid) OWNER TO management_identity_owner;
REVOKE ALL ON FUNCTION management_private.verify_financial_posting(uuid, text, bigint, uuid, text, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION management_private.verify_financial_posting(uuid, text, bigint, uuid, text, text, uuid)
  TO management_workspace_executor;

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
  LEFT JOIN LATERAL (
    SELECT ev.outcome
    FROM management_private.financial_verification_events ev
    WHERE ev.posting_id = fp.id
    ORDER BY ev.occurred_at DESC
    LIMIT 1
  ) ver ON true
  WHERE fp.entry_kind IN ('expense', 'refund')
    AND (fp.method <> 'cheque' OR ver.outcome = 'cleared')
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

ALTER FUNCTION management_private.read_expense_statement_report(uuid, text, bigint, uuid, date, date) OWNER TO management_identity_owner;
REVOKE ALL ON FUNCTION management_private.read_expense_statement_report(uuid, text, bigint, uuid, date, date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION management_private.read_expense_statement_report(uuid, text, bigint, uuid, date, date)
  TO management_workspace_executor;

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

  WITH matter_summaries AS (
    SELECT
      m.id AS matter_id,
      m.responsible_advocate,
      management_private.compute_matter_financial_summary_for_period(m.id, _from_date, _to_date) AS s
    FROM public.matters m
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'lawyer_name', p.full_name,
    'files_count', coalesce(stats.files_count, 0),
    'legal_fees_billed', coalesce(stats.legal_fees_billed, 0),
    'legal_fees_received', coalesce(stats.legal_fees_received, 0),
    'legal_fees_outstanding', coalesce(stats.legal_fees_outstanding, 0),
    'client_funds_balance', coalesce(stats.client_funds_balance, 0)
  ) ORDER BY p.full_name), '[]'::jsonb) INTO by_lawyer
  FROM public.profiles p
  JOIN public.user_roles ur ON ur.user_id = p.id
  LEFT JOIN (
    SELECT
      ms.responsible_advocate,
      count(*)::integer AS files_count,
      coalesce(sum((ms.s->>'legal_fees_billed')::numeric), 0) AS legal_fees_billed,
      coalesce(sum((ms.s->>'legal_fees_net_received')::numeric), 0) AS legal_fees_received,
      coalesce(sum((ms.s->>'legal_fees_outstanding')::numeric), 0) AS legal_fees_outstanding,
      coalesce(sum((ms.s->>'client_funds_balance')::numeric), 0) AS client_funds_balance
    FROM matter_summaries ms
    GROUP BY ms.responsible_advocate
  ) stats ON stats.responsible_advocate = p.id
  WHERE ur.role::text = 'advocate' AND p.is_active AND p.account_status = 'active';

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'method', sub.method, 'received', sub.received, 'expenses', sub.expenses
  )), '[]'::jsonb) INTO method_totals
  FROM (
    SELECT
      fp.method,
      coalesce(sum(fp.amount) FILTER (WHERE fp.entry_kind = 'receipt' AND (fp.method <> 'cheque' OR ver.outcome = 'cleared')), 0) AS received,
      coalesce(sum(fp.amount) FILTER (WHERE fp.entry_kind IN ('expense', 'refund') AND (fp.method <> 'cheque' OR ver.outcome = 'cleared')), 0) AS expenses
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
    'legal_fees_billed', coalesce(sum((ms.s->>'legal_fees_billed')::numeric), 0),
    'legal_fees_received', coalesce(sum((ms.s->>'legal_fees_net_received')::numeric), 0),
    'legal_fees_outstanding', coalesce(sum((ms.s->>'legal_fees_outstanding')::numeric), 0),
    'client_funds_balance', coalesce(sum((ms.s->>'client_funds_balance')::numeric), 0),
    'third_party_balance', coalesce(sum((ms.s->>'third_party_balance')::numeric), 0),
    'expenses', coalesce(sum((ms.s->>'expenses')::numeric), 0),
    'pending_cheque_amount', coalesce(sum((ms.s->>'pending_cheque_amount')::numeric), 0)
  ) INTO summary_totals
  FROM (
    SELECT management_private.compute_matter_financial_summary_for_period(m.id, _from_date, _to_date) AS s
    FROM public.matters m
  ) ms;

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

ALTER FUNCTION management_private.read_firm_financial_report(uuid, text, bigint, date, date) OWNER TO management_identity_owner;
REVOKE ALL ON FUNCTION management_private.read_firm_financial_report(uuid, text, bigint, date, date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION management_private.read_firm_financial_report(uuid, text, bigint, date, date)
  TO management_workspace_executor;

-- ============================================================================
-- 8. Matter Reopen Restriction & Audit v2 Channel/Matter Filter Fixes
-- ============================================================================
CREATE OR REPLACE FUNCTION management_private.update_matter_legal_status(
  _actor_id uuid, _aal text, _issued_at bigint,
  _matter_id uuid, _new_status text, _notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  matter_row record;
  fin_status text;
  clean_notes text := nullif(trim(coalesce(_notes, '')), '');
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles) OR 'advocate' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Secretaries cannot change matter legal status.' USING ERRCODE = '42501';
  END IF;
  IF _new_status NOT IN ('active', 'awaiting_court_action', 'concluded', 'archived') THEN
    RAISE EXCEPTION 'Use closure request workflow to mark a file as closed.' USING ERRCODE = '22023';
  END IF;

  SELECT m.id, m.responsible_advocate, coalesce(meta.legal_status, 'active') AS legal_status
  INTO matter_row
  FROM public.matters m
  LEFT JOIN management_private.matter_file_metadata meta ON meta.matter_id = m.id
  WHERE m.id = _matter_id
  FOR UPDATE OF m;

  IF NOT FOUND OR (NOT ('admin' = ANY(actor_roles)) AND matter_row.responsible_advocate <> _actor_id) THEN
    RAISE EXCEPTION 'File is not available to this actor.' USING ERRCODE = '42501';
  END IF;

  IF matter_row.legal_status IN ('closed', 'archived') AND _new_status IN ('active', 'awaiting_court_action') THEN
    IF NOT ('admin' = ANY(actor_roles)) THEN
      RAISE EXCEPTION 'Only administrators can reopen closed or archived files.' USING ERRCODE = '42501';
    END IF;
    IF clean_notes IS NULL OR length(clean_notes) < 5 THEN
      RAISE EXCEPTION 'A reopening reason (at least 5 characters) is required.' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF _new_status = 'archived' THEN
    IF NOT ('admin' = ANY(actor_roles)) THEN
      RAISE EXCEPTION 'Only administrators can archive closed files.' USING ERRCODE = '42501';
    END IF;
    IF matter_row.legal_status NOT IN ('closed', 'concluded') THEN
      RAISE EXCEPTION 'Only closed or concluded files may be archived.' USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO management_private.matter_file_metadata (matter_id, category_code, legal_status)
  VALUES (_matter_id, 'other_legal_matters', _new_status)
  ON CONFLICT (matter_id) DO UPDATE SET legal_status = EXCLUDED.legal_status;

  UPDATE public.matters
  SET status = CASE
      WHEN _new_status IN ('concluded', 'archived') THEN 'completed'::public.matter_status
      ELSE 'in_progress'::public.matter_status
    END,
    closed_on = CASE WHEN _new_status IN ('active', 'awaiting_court_action') THEN NULL ELSE closed_on END
  WHERE id = _matter_id;

  fin_status := management_private.compute_matter_financial_summary(_matter_id)->>'financial_status';

  INSERT INTO management_private.audit_events(actor_id, action, entity_type, entity_id, matter_id, metadata)
  VALUES (
    _actor_id,
    'matter_legal_status_updated',
    'matter',
    _matter_id,
    _matter_id,
    jsonb_strip_nulls(jsonb_build_object(
      'previous_status', matter_row.legal_status,
      'new_status', _new_status,
      'notes', clean_notes
    ))
  );

  RETURN jsonb_build_object(
    'matter_id', _matter_id,
    'legal_status', _new_status,
    'financial_status', fin_status,
    'notes', clean_notes
  );
END;
$function$;

ALTER FUNCTION management_private.update_matter_legal_status(uuid, text, bigint, uuid, text, text) OWNER TO management_identity_owner;
REVOKE ALL ON FUNCTION management_private.update_matter_legal_status(uuid, text, bigint, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION management_private.update_matter_legal_status(uuid, text, bigint, uuid, text, text)
  TO management_workspace_executor;

CREATE OR REPLACE FUNCTION management_private.list_workspace_audit_events_v2(
  _actor_id uuid,
  _aal text,
  _issued_at bigint,
  _channel text DEFAULT NULL,
  _action text DEFAULT NULL,
  _actor_filter uuid DEFAULT NULL,
  _matter_id uuid DEFAULT NULL,
  _from_ts timestamptz DEFAULT NULL,
  _to_ts timestamptz DEFAULT NULL,
  _limit integer DEFAULT 50,
  _offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, management_private
SET row_security = on
AS $function$
DECLARE
  actor_roles text[];
  capped_limit integer := least(greatest(coalesce(_limit, 50), 1), 200);
  safe_offset integer := greatest(coalesce(_offset, 0), 0);
  total_count bigint := 0;
  rows_json jsonb := '[]'::jsonb;
BEGIN
  actor_roles := management_private.assert_workspace_actor(_actor_id, _aal, _issued_at);
  IF NOT ('admin' = ANY(actor_roles)) THEN
    RAISE EXCEPTION 'Only administrators can inspect unified audit logs.' USING ERRCODE = '42501';
  END IF;

  WITH unified AS (
    SELECT
      ('ws-' || ae.id::text) AS id,
      CASE
        WHEN ae.action IN ('matter_viewed', 'statement_viewed', 'document_downloaded', 'document_accessed', 'report_generated', 'client_pii_accessed')
          THEN 'file_access'::text
        WHEN ae.entity_type IN ('correction_request', 'record_version')
          OR ae.action IN ('correction_requested', 'correction_approved', 'correction_rejected', 'admin_direct_amendment', 'admin_direct_amendment_applied')
          THEN 'corrections'::text
        ELSE 'workspace'::text
      END AS source,
      ae.action,
      ae.entity_type,
      ae.entity_id::text AS entity_id,
      ae.matter_id,
      ae.actor_id,
      p.full_name AS actor_name,
      ae.occurred_at,
      ae.metadata
    FROM management_private.audit_events ae
    LEFT JOIN public.profiles p ON p.id = ae.actor_id

    UNION ALL

    SELECT
      ('auth-' || al.id::text) AS id,
      'auth'::text AS source,
      al.event_type AS action,
      'auth_activity'::text AS entity_type,
      coalesce(al.user_id::text, al.target_email_hash, 'anonymous') AS entity_id,
      NULL::uuid AS matter_id,
      coalesce(al.actor_id, al.user_id) AS actor_id,
      p.full_name AS actor_name,
      al.created_at AS occurred_at,
      jsonb_strip_nulls(
        coalesce(al.details, '{}'::jsonb) || jsonb_build_object(
          'target_email_hash', al.target_email_hash,
          'ip_hash', al.ip_hash,
          'user_agent', al.user_agent
        )
      ) AS metadata
    FROM public.auth_activity_logs al
    LEFT JOIN public.profiles p ON p.id = coalesce(al.actor_id, al.user_id)

    UNION ALL

    SELECT
      ('tbl-' || t.id::text) AS id,
      'table'::text AS source,
      lower(t.action) AS action,
      t.table_name AS entity_type,
      t.record_id AS entity_id,
      NULL::uuid AS matter_id,
      t.actor AS actor_id,
      p.full_name AS actor_name,
      t.created_at AS occurred_at,
      jsonb_strip_nulls(jsonb_build_object('old_data', t.old_data, 'new_data', t.new_data)) AS metadata
    FROM public.audit_logs t
    LEFT JOIN public.profiles p ON p.id = t.actor
  ),
  filtered AS (
    SELECT *
    FROM unified u
    WHERE (_channel IS NULL OR _channel = '' OR _channel = 'all' OR u.source = _channel)
      AND (
        nullif(trim(coalesce(_action, '')), '') IS NULL
        OR u.action ILIKE '%' || trim(_action) || '%'
        OR u.entity_type ILIKE '%' || trim(_action) || '%'
        OR coalesce(u.actor_name, '') ILIKE '%' || trim(_action) || '%'
      )
      AND (_actor_filter IS NULL OR u.actor_id = _actor_filter)
      AND (
        _matter_id IS NULL
        OR u.matter_id = _matter_id
        OR (u.entity_type = 'matter' AND u.entity_id = _matter_id::text)
      )
      AND (_from_ts IS NULL OR u.occurred_at >= _from_ts)
      AND (_to_ts IS NULL OR u.occurred_at <= _to_ts)
  )
  SELECT
    (SELECT count(*) FROM filtered),
    coalesce(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', f.id,
            'source', f.source,
            'action', f.action,
            'entity_type', f.entity_type,
            'entity_id', f.entity_id,
            'matter_id', f.matter_id,
            'actor_id', f.actor_id,
            'actor_name', f.actor_name,
            'occurred_at', f.occurred_at,
            'metadata', f.metadata
          )
          ORDER BY f.occurred_at DESC
        )
        FROM (
          SELECT * FROM filtered
          ORDER BY occurred_at DESC
          LIMIT capped_limit OFFSET safe_offset
        ) f
      ),
      '[]'::jsonb
    )
  INTO total_count, rows_json;

  RETURN jsonb_build_object(
    'total', total_count,
    'rows', rows_json
  );
END;
$function$;

ALTER FUNCTION management_private.list_workspace_audit_events_v2(uuid, text, bigint, text, text, uuid, uuid, timestamptz, timestamptz, integer, integer) OWNER TO management_identity_owner;
REVOKE ALL ON FUNCTION management_private.list_workspace_audit_events_v2(uuid, text, bigint, text, text, uuid, uuid, timestamptz, timestamptz, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION management_private.list_workspace_audit_events_v2(uuid, text, bigint, text, text, uuid, uuid, timestamptz, timestamptz, integer, integer)
  TO management_workspace_executor;

-- ============================================================================
-- 9. DOC-01 & BKG-01: Bucket MIME restrictions & unique confirmed slot guard
-- ============================================================================
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
WHERE id = 'public-assets';

DROP INDEX IF EXISTS public.idx_consultations_slot_guard;
CREATE UNIQUE INDEX IF NOT EXISTS idx_consultations_confirmed_slot_unique
  ON public.consultations (assigned_advocate, preferred_date, upper(trim(preferred_time)))
  WHERE assigned_advocate IS NOT NULL AND status IN ('confirmed', 'rescheduled');

DO $$
BEGIN
  EXECUTE format('REVOKE management_identity_owner FROM %I', current_user);
END $$;

NOTIFY pgrst, 'reload schema';
