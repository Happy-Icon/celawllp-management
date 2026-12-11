-- Allow advocates (not just AAL2 administrators) to attach M-Pesa/payment
-- evidence to payments they record.
--
-- Previously guard_private_object_path_writes() required an administrator for
-- every evidence_path write. Combined with the payment form requiring a
-- screenshot for M-Pesa payments, advocates could never record an M-Pesa
-- payment: the upload UI was disabled for them and the RPC insert would have
-- raised this trigger's exception even if the file had uploaded.
--
-- Evidence files are now uploaded through a server function (service role,
-- after an is_firm_member check and file-signature validation), and this
-- guard permits a firm member to reference a `payments/...` evidence path.
-- Reading evidence remains administrator-only (storage admin-read policy),
-- and documents/court-filing paths stay administrator-only.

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
     AND NOT public.has_role(auth.uid(), 'admin')
     AND NOT (
       TG_TABLE_NAME = 'payments'
       AND v_new_path LIKE 'payments/%'
       AND public.is_firm_member(auth.uid())
     ) THEN
    RAISE EXCEPTION 'Private object paths can only be written by administrators with verified MFA.';
  END IF;

  RETURN NEW;
END;
$$;
