-- ============================================================================
-- 0003: Billing, 16% Kenya VAT, Payment Evidence, Allocation & Rejection Reversal
-- ============================================================================

CREATE SEQUENCE public.receipt_number_seq START 1;

-- Charges (supports VAT & all 6 practice area billing categories)
CREATE TABLE public.charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  matter_id uuid REFERENCES public.matters(id) ON DELETE SET NULL,
  description text NOT NULL CHECK (length(trim(description)) >= 2),
  subtotal numeric(14,2) NOT NULL CHECK (subtotal > 0),
  vat_applicable boolean NOT NULL DEFAULT false,
  vat_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (vat_rate >= 0 AND vat_rate <= 100),
  vat_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (vat_amount >= 0),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  charge_date date NOT NULL DEFAULT (timezone('Africa/Nairobi', now())::date),
  due_date date,
  status public.charge_status NOT NULL DEFAULT 'pending',
  category text NOT NULL DEFAULT 'general' CHECK (category IN (
    'general',
    'instruction_fee',
    'attendance_fee',
    'filing_fee',
    'disbursement',
    'consultation_fee',
    'other',
    'land_sale',
    'land_purchase',
    'land_transfer',
    'land_charge',
    'land_discharge',
    'land_lease',
    'land_subdivision',
    'land_succession',
    'family_legal_fee',
    'immigration_legal_fee',
    'compliance_legal_fee',
    'advisory_legal_fee'
  )),
  court_attendance_id uuid UNIQUE REFERENCES public.court_attendances(id) ON DELETE RESTRICT,
  court_filing_id uuid UNIQUE REFERENCES public.court_filings(id) ON DELETE RESTRICT,
  notes text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_charges_client_id ON public.charges(client_id);
CREATE INDEX idx_charges_matter_id ON public.charges(matter_id);
CREATE INDEX idx_charges_status_due ON public.charges(status, due_date);
CREATE UNIQUE INDEX charges_one_instruction_fee
  ON public.charges(matter_id)
  WHERE category = 'instruction_fee' AND status <> 'cancelled';

-- Payments
CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number text NOT NULL UNIQUE DEFAULT ('RC-' || lpad(nextval('public.receipt_number_seq')::text, 6, '0')),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  matter_id uuid REFERENCES public.matters(id) ON DELETE RESTRICT,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  paid_on date NOT NULL DEFAULT (timezone('Africa/Nairobi', now())::date),
  method text NOT NULL CHECK (method IN ('mpesa', 'cheque', 'bank', 'cash', 'card', 'other')),
  reference text,
  notes text,
  evidence_path text CHECK (evidence_path IS NULL OR evidence_path LIKE 'payments/%'),
  evidence_mime text,
  verification_status public.payment_verification_status NOT NULL DEFAULT 'pending',
  verification_note text,
  verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at timestamptz,
  request_id uuid UNIQUE,
  recorded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_payments_client_id ON public.payments(client_id);
CREATE INDEX idx_payments_matter_id ON public.payments(matter_id);
CREATE INDEX idx_payments_verification ON public.payments(verification_status, paid_on DESC);

-- Payment allocations
CREATE TABLE public.payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
  charge_id uuid NOT NULL REFERENCES public.charges(id) ON DELETE CASCADE,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payment_id, charge_id)
);

CREATE INDEX idx_alloc_payment_id ON public.payment_allocations(payment_id);
CREATE INDEX idx_alloc_charge_id ON public.payment_allocations(charge_id);

-- Charge validation & VAT auto-computation
CREATE OR REPLACE FUNCTION public.validate_charge()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_matter_type public.matter_type;
  v_matter_client uuid;
  v_internal_sync boolean := coalesce(current_setting('app.internal_charge_sync', true), '') = '1';
BEGIN
  -- Compute subtotal / VAT / total amount consistently
  IF NEW.subtotal IS NULL OR NEW.subtotal <= 0 THEN
    NEW.subtotal := NEW.amount;
  END IF;

  IF NEW.vat_applicable THEN
    IF NEW.vat_rate <= 0 THEN
      NEW.vat_rate := 16;
    END IF;
    NEW.vat_amount := round((NEW.subtotal * NEW.vat_rate) / 100.0, 2);
  ELSE
    NEW.vat_rate := 0;
    NEW.vat_amount := 0;
  END IF;
  NEW.amount := round(NEW.subtotal + NEW.vat_amount, 2);

  -- Ensure matter belongs to client & validate category compatibility
  IF NEW.matter_id IS NOT NULL THEN
    SELECT matter_type, client_id INTO v_matter_type, v_matter_client
    FROM public.matters WHERE id = NEW.matter_id;

    IF v_matter_client IS NULL THEN
      RAISE EXCEPTION 'Matter not found.';
    END IF;
    IF v_matter_client <> NEW.client_id THEN
      RAISE EXCEPTION 'Charge matter does not belong to the selected client.';
    END IF;

    IF NEW.category LIKE 'land_%' AND v_matter_type <> 'land' THEN
      RAISE EXCEPTION 'Land charge categories can only be used on land/conveyancing matters.';
    END IF;
    IF NEW.category IN ('attendance_fee', 'filing_fee') AND v_matter_type <> 'litigation' THEN
      RAISE EXCEPTION 'Court attendance and filing charges can only be used on litigation matters.';
    END IF;
  END IF;

  -- Restrict direct amount edits or cancellations on existing charges to admins
  -- while allowing internal trigger syncs (sync_item_charge) to update attendance/filing fees
  IF TG_OP = 'UPDATE' AND NOT v_internal_sync AND auth.uid() IS NOT NULL THEN
    IF (NEW.amount IS DISTINCT FROM OLD.amount OR NEW.subtotal IS DISTINCT FROM OLD.subtotal OR NEW.vat_applicable IS DISTINCT FROM OLD.vat_applicable)
       AND NOT public.has_role(auth.uid(), 'admin') THEN
      RAISE EXCEPTION 'Only administrators can adjust posted charge amounts or VAT.';
    END IF;
    IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' AND NOT public.has_role(auth.uid(), 'admin') THEN
      RAISE EXCEPTION 'Only administrators can cancel charges.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER charges_validate
  BEFORE INSERT OR UPDATE ON public.charges
  FOR EACH ROW EXECUTE FUNCTION public.validate_charge();

CREATE TRIGGER charges_touch
  BEFORE UPDATE ON public.charges
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_charges
  AFTER INSERT OR UPDATE OR DELETE ON public.charges
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- Auto-sync charges from court attendances & court filings
CREATE OR REPLACE FUNCTION public.sync_item_charge()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_client_id uuid;
  v_desc text;
  v_cat text;
  v_date date;
  v_existing_id uuid;
BEGIN
  PERFORM set_config('app.internal_charge_sync', '1', true);

  SELECT client_id INTO v_client_id FROM public.matters WHERE id = NEW.matter_id;

  IF TG_TABLE_NAME = 'court_attendances' THEN
    v_cat := 'attendance_fee';
    v_desc := 'Court attendance: ' || NEW.purpose;
    v_date := (NEW.scheduled_at AT TIME ZONE 'Africa/Nairobi')::date;
    SELECT id INTO v_existing_id FROM public.charges WHERE court_attendance_id = NEW.id;
  ELSE
    v_cat := 'filing_fee';
    v_desc := 'Court filing: ' || NEW.description;
    v_date := NEW.filed_on;
    SELECT id INTO v_existing_id FROM public.charges WHERE court_filing_id = NEW.id;
  END IF;

  IF NEW.fee > 0 THEN
    IF v_existing_id IS NULL THEN
      INSERT INTO public.charges (
        client_id, matter_id, description, subtotal, vat_applicable, vat_rate, vat_amount, amount,
        charge_date, category, court_attendance_id, court_filing_id, created_by
      ) VALUES (
        v_client_id, NEW.matter_id, v_desc, NEW.fee, false, 0, 0, NEW.fee,
        v_date, v_cat,
        CASE WHEN TG_TABLE_NAME = 'court_attendances' THEN NEW.id ELSE NULL END,
        CASE WHEN TG_TABLE_NAME = 'court_filings' THEN NEW.id ELSE NULL END,
        NEW.created_by
      );
    ELSE
      UPDATE public.charges
      SET description = v_desc,
          subtotal = NEW.fee,
          amount = NEW.fee,
          charge_date = v_date,
          status = CASE WHEN status = 'cancelled' THEN 'pending' ELSE status END
      WHERE id = v_existing_id;
    END IF;
  ELSIF v_existing_id IS NOT NULL THEN
    UPDATE public.charges SET status = 'cancelled' WHERE id = v_existing_id;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER ca_charge
  AFTER INSERT OR UPDATE OF fee, purpose, scheduled_at ON public.court_attendances
  FOR EACH ROW EXECUTE FUNCTION public.sync_item_charge();

CREATE TRIGGER cf_charge
  AFTER INSERT OR UPDATE OF fee, description, filed_on ON public.court_filings
  FOR EACH ROW EXECUTE FUNCTION public.sync_item_charge();

-- Payment validation trigger (enforces M-Pesa evidence & matter ownership in SQL)
CREATE OR REPLACE FUNCTION public.validate_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_matter_client uuid;
BEGIN
  IF NEW.matter_id IS NOT NULL THEN
    SELECT client_id INTO v_matter_client FROM public.matters WHERE id = NEW.matter_id;
    IF v_matter_client IS NULL OR v_matter_client <> NEW.client_id THEN
      RAISE EXCEPTION 'Payment matter does not belong to the selected client.';
    END IF;
  END IF;

  IF NEW.method = 'mpesa' AND (NEW.evidence_path IS NULL OR trim(NEW.evidence_path) = '') THEN
    RAISE EXCEPTION 'M-Pesa payments require uploaded screenshot/receipt evidence.';
  END IF;

  IF NEW.method IN ('bank', 'cheque') AND (NEW.reference IS NULL OR trim(NEW.reference) = '') THEN
    RAISE EXCEPTION 'Bank transfer and cheque payments require a reference number.';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.verification_status IS DISTINCT FROM OLD.verification_status THEN
    IF auth.uid() IS NOT NULL AND NOT (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'advocate')) THEN
      RAISE EXCEPTION 'Only administrators or advocates can verify or reject payments.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER payments_validate
  BEFORE INSERT OR UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.validate_payment();

CREATE TRIGGER payments_touch
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER audit_payments
  AFTER INSERT OR UPDATE OR DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- Refresh charge status from non-rejected payment allocations
CREATE OR REPLACE FUNCTION public.refresh_charge_status(_charge_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_amount numeric(14,2);
  v_status public.charge_status;
  v_paid numeric(14,2);
  v_next public.charge_status;
BEGIN
  SELECT amount, status INTO v_amount, v_status
  FROM public.charges WHERE id = _charge_id;

  IF v_amount IS NULL OR v_status = 'cancelled' THEN
    RETURN;
  END IF;

  SELECT coalesce(sum(pa.amount), 0) INTO v_paid
  FROM public.payment_allocations pa
  JOIN public.payments p ON p.id = pa.payment_id
  WHERE pa.charge_id = _charge_id
    AND p.verification_status <> 'rejected';

  IF v_paid >= v_amount THEN
    v_next := 'paid';
  ELSIF v_paid > 0 THEN
    v_next := 'partially_paid';
  ELSE
    v_next := 'pending';
  END IF;

  IF v_next IS DISTINCT FROM v_status THEN
    PERFORM set_config('app.internal_charge_sync', '1', true);
    UPDATE public.charges SET status = v_next WHERE id = _charge_id;
  END IF;
END;
$$;

-- Allocation validation & auto-refresh triggers
CREATE OR REPLACE FUNCTION public.validate_allocation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pay_client uuid;
  v_pay_amount numeric(14,2);
  v_pay_status public.payment_verification_status;
  v_charge_client uuid;
  v_charge_amount numeric(14,2);
  v_charge_status public.charge_status;
  v_pay_used numeric(14,2);
  v_charge_used numeric(14,2);
BEGIN
  SELECT client_id, amount, verification_status INTO v_pay_client, v_pay_amount, v_pay_status
  FROM public.payments WHERE id = NEW.payment_id;

  IF v_pay_status = 'rejected' THEN
    RAISE EXCEPTION 'Cannot allocate a rejected payment.';
  END IF;

  SELECT client_id, amount, status INTO v_charge_client, v_charge_amount, v_charge_status
  FROM public.charges WHERE id = NEW.charge_id;

  IF v_charge_status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot allocate payment to a cancelled charge.';
  END IF;

  IF v_pay_client <> v_charge_client THEN
    RAISE EXCEPTION 'Payment and charge belong to different clients.';
  END IF;

  SELECT coalesce(sum(amount), 0) INTO v_pay_used
  FROM public.payment_allocations
  WHERE payment_id = NEW.payment_id AND id <> coalesce(NEW.id, gen_random_uuid());

  IF v_pay_used + NEW.amount > v_pay_amount THEN
    RAISE EXCEPTION 'Allocation exceeds payment amount.';
  END IF;

  SELECT coalesce(sum(pa.amount), 0) INTO v_charge_used
  FROM public.payment_allocations pa
  JOIN public.payments p ON p.id = pa.payment_id
  WHERE pa.charge_id = NEW.charge_id
    AND pa.id <> coalesce(NEW.id, gen_random_uuid())
    AND p.verification_status <> 'rejected';

  IF v_charge_used + NEW.amount > v_charge_amount THEN
    RAISE EXCEPTION 'Allocation exceeds remaining charge balance.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER alloc_validate
  BEFORE INSERT OR UPDATE ON public.payment_allocations
  FOR EACH ROW EXECUTE FUNCTION public.validate_allocation();

CREATE OR REPLACE FUNCTION public.alloc_after_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.refresh_charge_status(OLD.charge_id);
    RETURN OLD;
  ELSE
    PERFORM public.refresh_charge_status(NEW.charge_id);
    RETURN NEW;
  END IF;
END;
$$;

CREATE TRIGGER alloc_after
  AFTER INSERT OR UPDATE OR DELETE ON public.payment_allocations
  FOR EACH ROW EXECUTE FUNCTION public.alloc_after_change();

CREATE TRIGGER audit_payment_allocations
  AFTER INSERT OR UPDATE OR DELETE ON public.payment_allocations
  FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

-- Charge balances view (cancelled charges always show balance = 0; rejected payments excluded)
CREATE OR REPLACE VIEW public.charge_balances
WITH (security_invoker = true)
AS
SELECT
  c.id,
  c.client_id,
  c.matter_id,
  c.description,
  c.subtotal,
  c.vat_applicable,
  c.vat_rate,
  c.vat_amount,
  c.amount,
  c.charge_date,
  c.due_date,
  c.status,
  c.category,
  c.court_attendance_id,
  c.court_filing_id,
  c.notes,
  c.created_at,
  coalesce(a.paid, 0)::numeric(14,2) AS amount_paid,
  CASE
    WHEN c.status = 'cancelled' THEN 0::numeric(14,2)
    ELSE greatest(c.amount - coalesce(a.paid, 0), 0)::numeric(14,2)
  END AS balance,
  (
    c.status IN ('pending', 'partially_paid')
    AND c.due_date IS NOT NULL
    AND c.due_date < (timezone('Africa/Nairobi', now())::date)
  ) AS is_overdue
FROM public.charges c
LEFT JOIN (
  SELECT pa.charge_id, sum(pa.amount) AS paid
  FROM public.payment_allocations pa
  JOIN public.payments p ON p.id = pa.payment_id
  WHERE p.verification_status <> 'rejected'
  GROUP BY pa.charge_id
) a ON a.charge_id = c.id;

-- Hardened transactional payment recording RPC (idempotent on request_id, validates charge-matter match)
CREATE OR REPLACE FUNCTION public.record_charge_payment(
  _client_id uuid,
  _matter_id uuid DEFAULT NULL,
  _amount numeric DEFAULT 0,
  _method text DEFAULT 'mpesa',
  _paid_on date DEFAULT (timezone('Africa/Nairobi', now())::date),
  _reference text DEFAULT NULL,
  _notes text DEFAULT NULL,
  _evidence_path text DEFAULT NULL,
  _evidence_mime text DEFAULT NULL,
  _request_id uuid DEFAULT NULL,
  _charge_id uuid DEFAULT NULL
)
RETURNS TABLE (
  payment_id uuid,
  receipt_number text,
  allocated numeric,
  unallocated numeric
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_existing public.payments;
  v_pay public.payments;
  v_remaining numeric(14,2);
  v_alloc numeric(14,2) := 0;
  v_take numeric(14,2);
  v_charge record;
BEGIN
  IF _request_id IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.payments WHERE request_id = _request_id;
    IF FOUND THEN
      SELECT coalesce(sum(pa.amount), 0) INTO v_alloc
      FROM public.payment_allocations pa WHERE pa.payment_id = v_existing.id;
      RETURN QUERY SELECT v_existing.id, v_existing.receipt_number, v_alloc, greatest(v_existing.amount - v_alloc, 0);
      RETURN;
    END IF;
  END IF;

  IF _charge_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.charges
      WHERE id = _charge_id
        AND client_id = _client_id
        AND (matter_id IS NULL OR matter_id = _matter_id)
        AND status IN ('pending', 'partially_paid')
    ) THEN
      RAISE EXCEPTION 'Target charge does not belong to this client/matter or is not open.';
    END IF;
  END IF;

  INSERT INTO public.payments (
    client_id, matter_id, amount, paid_on, method, reference, notes,
    evidence_path, evidence_mime, request_id, recorded_by
  ) VALUES (
    _client_id, _matter_id, _amount, coalesce(_paid_on, timezone('Africa/Nairobi', now())::date),
    _method, nullif(trim(coalesce(_reference, '')), ''), nullif(trim(coalesce(_notes, '')), ''),
    nullif(trim(coalesce(_evidence_path, '')), ''), nullif(trim(coalesce(_evidence_mime, '')), ''),
    _request_id, auth.uid()
  )
  RETURNING * INTO v_pay;

  v_remaining := v_pay.amount;

  FOR v_charge IN
    SELECT c.id, c.amount - coalesce((
      SELECT sum(pa.amount)
      FROM public.payment_allocations pa
      JOIN public.payments p ON p.id = pa.payment_id
      WHERE pa.charge_id = c.id AND p.verification_status <> 'rejected'
    ), 0) AS bal
    FROM public.charges c
    WHERE c.client_id = _client_id
      AND c.status IN ('pending', 'partially_paid')
      AND (_matter_id IS NULL OR c.matter_id = _matter_id OR (_charge_id IS NOT NULL AND c.id = _charge_id))
    ORDER BY
      CASE WHEN _charge_id IS NOT NULL AND c.id = _charge_id THEN 0 ELSE 1 END,
      c.charge_date ASC,
      c.created_at ASC
    FOR UPDATE OF c
  LOOP
    EXIT WHEN v_remaining <= 0;
    IF v_charge.bal > 0 THEN
      v_take := least(v_remaining, v_charge.bal);
      INSERT INTO public.payment_allocations (payment_id, charge_id, amount)
      VALUES (v_pay.id, v_charge.id, v_take);
      v_remaining := v_remaining - v_take;
      v_alloc := v_alloc + v_take;
    END IF;
  END LOOP;

  RETURN QUERY SELECT v_pay.id, v_pay.receipt_number, v_alloc, v_remaining;
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_charge_payment(uuid, uuid, numeric, text, date, text, text, text, text, uuid, uuid) TO authenticated;

-- Transactional payment verification / rejection RPC (reverses allocations on rejection!)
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
BEGIN
  IF auth.uid() IS NULL OR NOT (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'advocate')) THEN
    RAISE EXCEPTION 'Only administrators or advocates can verify or reject payments.';
  END IF;

  IF _decision NOT IN ('verified', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be verified or rejected.';
  END IF;

  SELECT * INTO v_pay FROM public.payments WHERE id = _payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found.';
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

GRANT EXECUTE ON FUNCTION public.verify_payment(uuid, public.payment_verification_status, text) TO authenticated;

-- RLS Policies
ALTER TABLE public.charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_allocations ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['charges', 'payments', 'payment_allocations'] LOOP
    EXECUTE format('CREATE POLICY %I_select ON public.%I FOR SELECT TO authenticated USING (public.is_firm_member(auth.uid()))', tbl, tbl);
    EXECUTE format('CREATE POLICY %I_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_firm_member(auth.uid()))', tbl, tbl);
    EXECUTE format('CREATE POLICY %I_update ON public.%I FOR UPDATE TO authenticated USING (public.is_firm_member(auth.uid())) WITH CHECK (public.is_firm_member(auth.uid()))', tbl, tbl);
    EXECUTE format('CREATE POLICY %I_delete ON public.%I FOR DELETE TO authenticated USING (public.has_role(auth.uid(), ''admin''))', tbl, tbl);
  END LOOP;
END $$;
