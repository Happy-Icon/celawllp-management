ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS matter_id uuid REFERENCES public.matters(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS evidence_path text,
  ADD COLUMN IF NOT EXISTS evidence_mime text,
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS request_id uuid UNIQUE;

ALTER TABLE public.payments ADD CONSTRAINT payments_verification_check
  CHECK (verification_status IN ('pending','verified','rejected'));

CREATE INDEX IF NOT EXISTS payments_matter_idx ON public.payments(matter_id);

CREATE OR REPLACE FUNCTION public.validate_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
begin
  if new.method in ('cheque','bank') and coalesce(btrim(new.reference),'') = '' then
    raise exception 'A reference number is required for cheque and RTGS/bank transfer payments';
  end if;
  if new.matter_id is not null and not exists (select 1 from public.matters where id=new.matter_id and client_id=new.client_id) then
    raise exception 'The selected matter does not belong to this client';
  end if;
  if new.evidence_path is not null and new.evidence_path not like 'payments/%' then
    raise exception 'Invalid evidence location';
  end if;
  if tg_op = 'INSERT' then
    new.verification_status := 'pending'; new.verified_by := null; new.verified_at := null;
  elsif new.verification_status is distinct from old.verification_status then
    if not (public.has_role(auth.uid(),'admin') or public.has_role(auth.uid(),'advocate')) then
      raise exception 'Only administrators or advocates can verify payments';
    end if;
    new.verified_by := auth.uid(); new.verified_at := now();
  end if;
  return new;
end $$;

CREATE TRIGGER payments_validate BEFORE INSERT OR UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.validate_payment();

-- Records a payment and allocates it to open charges in one transaction (idempotent on request_id).
CREATE OR REPLACE FUNCTION public.record_payment(
  _request_id uuid, _client_id uuid, _matter_id uuid, _amount numeric, _paid_on date,
  _method text, _reference text, _notes text, _evidence_path text, _evidence_mime text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public' AS $$
declare _pid uuid; _rc text; remaining numeric; ch record; take numeric;
begin
  if not public.is_firm_member(auth.uid()) then raise exception 'Not authorised'; end if;
  select id, receipt_number into _pid, _rc from public.payments where request_id=_request_id;
  if _pid is not null then
    return jsonb_build_object('id',_pid,'receipt_number',_rc,'unallocated',
      _amount - coalesce((select sum(amount) from public.payment_allocations where payment_id=_pid),0),'duplicate',true);
  end if;
  insert into public.payments(request_id, client_id, matter_id, amount, paid_on, method, reference, notes, evidence_path, evidence_mime, created_by)
  values (_request_id, _client_id, _matter_id, _amount, _paid_on, _method, nullif(btrim(_reference),''), nullif(btrim(_notes),''), _evidence_path, _evidence_mime, auth.uid())
  returning id, receipt_number into _pid, _rc;
  remaining := _amount;
  for ch in
    select c.id, c.amount - coalesce((select sum(a.amount) from public.payment_allocations a where a.charge_id=c.id),0) as bal
    from public.charges c
    where c.client_id=_client_id and c.status in ('pending','partially_paid')
      and (_matter_id is null or c.matter_id=_matter_id)
    order by c.charge_date, c.created_at
    for update
  loop
    exit when remaining <= 0;
    continue when ch.bal <= 0;
    take := least(remaining, ch.bal);
    insert into public.payment_allocations(payment_id, charge_id, amount) values (_pid, ch.id, take);
    remaining := remaining - take;
  end loop;
  return jsonb_build_object('id',_pid,'receipt_number',_rc,'unallocated',remaining,'duplicate',false);
end $$;

GRANT EXECUTE ON FUNCTION public.record_payment(uuid,uuid,uuid,numeric,date,text,text,text,text,text) TO authenticated;