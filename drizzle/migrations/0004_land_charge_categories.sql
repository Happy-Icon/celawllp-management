alter table public.charges drop constraint charges_category_check;
alter table public.charges add constraint charges_category_check check (category = any (array['general','instruction_fee','attendance_fee','filing_fee','land_sale','land_purchase','land_transfer','land_charge','land_discharge','land_lease','land_subdivision','land_succession','other']));

create or replace function public.validate_charge()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare m record; allocated numeric;
begin
  if new.matter_id is not null then
    select client_id, matter_type into m from public.matters where id = new.matter_id;
    if m.client_id is distinct from new.client_id then raise exception 'Charge client must match the matter''s client'; end if;
  end if;
  if new.category in ('instruction_fee','attendance_fee','filing_fee') and (new.matter_id is null or m.matter_type <> 'litigation') then
    raise exception 'This fee type must be linked to a litigation matter';
  end if;
  if new.category in ('land_sale','land_purchase','land_transfer','land_charge','land_discharge','land_lease','land_subdivision','land_succession') and (new.matter_id is null or m.matter_type <> 'land') then
    raise exception 'Land service charges must be linked to a land transaction matter';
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