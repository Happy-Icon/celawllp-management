ALTER TABLE public.court_attendances ADD COLUMN fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (fee >= 0);
ALTER TABLE public.court_attendances ADD COLUMN notes text;

CREATE TABLE public.court_filings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matter_id uuid NOT NULL REFERENCES public.matters(id) ON DELETE RESTRICT,
  filed_on date NOT NULL DEFAULT ((now() AT TIME ZONE 'Africa/Nairobi')::date),
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 500),
  fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (fee >= 0),
  receipt_path text,
  receipt_mime text,
  notes text,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.court_filings TO authenticated;
GRANT ALL ON public.court_filings TO service_role;
ALTER TABLE public.court_filings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read" ON public.court_filings FOR SELECT TO authenticated USING (public.is_firm_member(auth.uid()));
CREATE POLICY "members insert" ON public.court_filings FOR INSERT TO authenticated WITH CHECK (public.is_firm_member(auth.uid()));
CREATE POLICY "members update" ON public.court_filings FOR UPDATE TO authenticated USING (public.is_firm_member(auth.uid())) WITH CHECK (public.is_firm_member(auth.uid()));
CREATE POLICY "admins delete" ON public.court_filings FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE TRIGGER cf_updated BEFORE UPDATE ON public.court_filings FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER audit_court_filings AFTER INSERT OR UPDATE OR DELETE ON public.court_filings FOR EACH ROW EXECUTE FUNCTION public.audit_trigger();

ALTER TABLE public.charges ADD COLUMN category text NOT NULL DEFAULT 'general'
  CHECK (category IN ('general','instruction_fee','attendance_fee','filing_fee','other'));
ALTER TABLE public.charges ADD COLUMN court_attendance_id uuid UNIQUE REFERENCES public.court_attendances(id) ON DELETE RESTRICT;
ALTER TABLE public.charges ADD COLUMN court_filing_id uuid UNIQUE REFERENCES public.court_filings(id) ON DELETE RESTRICT;
ALTER TABLE public.charges ADD COLUMN notes text;
CREATE UNIQUE INDEX charges_one_instruction_fee ON public.charges(matter_id) WHERE category = 'instruction_fee' AND status <> 'cancelled';

CREATE OR REPLACE FUNCTION public.validate_charge() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare m record; allocated numeric;
begin
  if new.matter_id is not null then
    select client_id, matter_type into m from public.matters where id = new.matter_id;
    if m.client_id is distinct from new.client_id then raise exception 'Charge client must match the matter''s client'; end if;
  end if;
  if new.category in ('instruction_fee','attendance_fee','filing_fee') and (new.matter_id is null or m.matter_type <> 'litigation') then
    raise exception 'This fee type must be linked to a litigation matter';
  end if;
  if new.category = 'other' and new.matter_id is null then raise exception 'Other expense must be linked to a matter'; end if;
  if new.category = 'attendance_fee' and new.court_attendance_id is null then raise exception 'Attendance fee must reference a court attendance'; end if;
  if new.category = 'filing_fee' and new.court_filing_id is null then raise exception 'Filing fee must reference a court filing'; end if;
  if tg_op = 'UPDATE' then
    select coalesce(sum(amount),0) into allocated from public.payment_allocations where charge_id = new.id;
    if new.amount <> old.amount then
      if not public.has_role(auth.uid(), 'admin') then raise exception 'Only an administrator can adjust a posted charge amount'; end if;
      if new.amount < allocated then raise exception 'Amount cannot be below what has already been paid (%)', allocated; end if;
    end if;
    if allocated > 0 and (new.client_id <> old.client_id or new.matter_id is distinct from old.matter_id or new.category <> old.category) then
      raise exception 'Cannot move a charge that already has payments';
    end if;
    if new.status = 'cancelled' and old.status <> 'cancelled' then
      if allocated > 0 then raise exception 'Cannot cancel a charge that already has payments'; end if;
      if not public.has_role(auth.uid(), 'admin') and auth.uid() is not null then raise exception 'Only an administrator can cancel a charge'; end if;
    end if;
  end if;
  return new;
end $$;
CREATE TRIGGER charges_validate BEFORE INSERT OR UPDATE ON public.charges FOR EACH ROW EXECUTE FUNCTION public.validate_charge();

CREATE OR REPLACE FUNCTION public.sync_item_charge() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare _client uuid; _cid uuid; _alloc numeric; _desc text; _date date; _cat text;
begin
  select client_id into _client from public.matters where id = new.matter_id;
  if tg_table_name = 'court_attendances' then
    _cat := 'attendance_fee';
    _date := (new.scheduled_at AT TIME ZONE 'Africa/Nairobi')::date;
    _desc := left('Court attendance ' || to_char(_date,'DD Mon YYYY') || ' — ' || new.purpose || coalesce(' at ' || nullif(btrim(new.court),''), ''), 500);
    select id into _cid from public.charges where court_attendance_id = new.id;
  else
    _cat := 'filing_fee';
    _date := new.filed_on;
    _desc := left('Court filing ' || to_char(_date,'DD Mon YYYY') || ' — ' || new.description, 500);
    select id into _cid from public.charges where court_filing_id = new.id;
  end if;
  if _cid is null then
    if new.fee > 0 then
      insert into public.charges(client_id, matter_id, description, amount, charge_date, category, court_attendance_id, court_filing_id, notes, created_by)
      values (_client, new.matter_id, _desc, new.fee, _date, _cat,
        case when _cat='attendance_fee' then new.id end, case when _cat='filing_fee' then new.id end, new.notes, coalesce(auth.uid(), new.created_by));
    end if;
  elsif tg_op = 'UPDATE' and new.fee is distinct from old.fee then
    if new.fee = 0 then
      update public.charges set status = 'cancelled' where id = _cid;
    else
      update public.charges set amount = new.fee, status = case when status='cancelled' then 'pending' else status end where id = _cid;
      perform public.refresh_charge_status(_cid);
    end if;
  end if;
  return null;
end $$;
CREATE TRIGGER ca_charge AFTER INSERT OR UPDATE ON public.court_attendances FOR EACH ROW EXECUTE FUNCTION public.sync_item_charge();
CREATE TRIGGER cf_charge AFTER INSERT OR UPDATE ON public.court_filings FOR EACH ROW EXECUTE FUNCTION public.sync_item_charge();

CREATE OR REPLACE VIEW public.charge_balances WITH (security_invoker = true) AS
SELECT c.id, c.client_id, c.matter_id, c.description, c.amount, c.charge_date, c.due_date, c.status, c.created_by, c.created_at, c.updated_at,
  (COALESCE(a.paid, 0))::numeric(14,2) AS amount_paid,
  ((c.amount - COALESCE(a.paid, 0)))::numeric(14,2) AS balance,
  ((c.status = ANY (ARRAY['pending'::charge_status, 'partially_paid'::charge_status])) AND c.due_date IS NOT NULL AND c.due_date < ((now() AT TIME ZONE 'Africa/Nairobi'))::date) AS is_overdue,
  c.category, c.court_attendance_id, c.court_filing_id, c.notes
FROM public.charges c
LEFT JOIN (SELECT charge_id, sum(amount) AS paid FROM public.payment_allocations GROUP BY charge_id) a ON a.charge_id = c.id;

CREATE OR REPLACE FUNCTION public.record_charge_payment(_request_id uuid, _client_id uuid, _matter_id uuid, _charge_id uuid, _amount numeric, _paid_on date, _method text, _reference text, _notes text, _evidence_path text, _evidence_mime text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
declare _pid uuid; _rc text; remaining numeric; ch record; take numeric;
begin
  if not public.is_firm_member(auth.uid()) then raise exception 'Not authorised'; end if;
  if _charge_id is not null and not exists (select 1 from public.charges where id=_charge_id and client_id=_client_id and status in ('pending','partially_paid')) then
    raise exception 'Selected charge is not open for this client';
  end if;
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
      and (_matter_id is null or c.matter_id=_matter_id or c.id=_charge_id)
    order by (c.id = _charge_id) desc nulls last, c.charge_date, c.created_at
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
GRANT EXECUTE ON FUNCTION public.record_charge_payment(uuid,uuid,uuid,uuid,numeric,date,text,text,text,text,text) TO authenticated;