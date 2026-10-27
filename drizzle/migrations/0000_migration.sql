
create type public.app_role as enum ('admin','advocate','staff');
create type public.matter_type as enum ('land','litigation');
create type public.matter_status as enum ('pending','in_progress','completed','cancelled');
create type public.charge_status as enum ('pending','partially_paid','paid','cancelled');

create or replace function public.set_updated_at() returns trigger language plpgsql set search_path=public as $$
begin new.updated_at = now(); return new; end $$;

-- profiles
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null default '',
  phone text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, update on public.profiles to authenticated;
grant all on public.profiles to service_role;
alter table public.profiles enable row level security;

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);
grant select, insert, delete on public.user_roles to authenticated;
grant all on public.user_roles to service_role;
alter table public.user_roles enable row level security;

create or replace function public.has_role(_user_id uuid, _role public.app_role) returns boolean
language sql stable security definer set search_path=public as $$
  select exists (select 1 from public.user_roles where user_id=_user_id and role=_role)
$$;
create or replace function public.is_firm_member(_user_id uuid) returns boolean
language sql stable security definer set search_path=public as $$
  select exists (select 1 from public.user_roles r join public.profiles p on p.id=r.user_id
                 where r.user_id=_user_id and p.is_active)
$$;

create policy "members read profiles" on public.profiles for select to authenticated using (public.is_firm_member(auth.uid()) or id = auth.uid());
create policy "self or admin update profile" on public.profiles for update to authenticated
  using (id = auth.uid() or public.has_role(auth.uid(),'admin')) with check (id = auth.uid() or public.has_role(auth.uid(),'admin'));
create policy "members read roles" on public.user_roles for select to authenticated using (public.is_firm_member(auth.uid()) or user_id = auth.uid());
create policy "admin insert roles" on public.user_roles for insert to authenticated with check (public.has_role(auth.uid(),'admin'));
create policy "admin delete roles" on public.user_roles for delete to authenticated using (public.has_role(auth.uid(),'admin') and user_id <> auth.uid());

-- prevent non-admins toggling is_active on themselves
create or replace function public.guard_profile_update() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.is_active is distinct from old.is_active and not public.has_role(auth.uid(),'admin') then
    raise exception 'Only administrators can change account status';
  end if;
  if new.id = auth.uid() and new.is_active = false then
    raise exception 'You cannot deactivate your own account';
  end if;
  new.updated_at = now();
  return new;
end $$;
create trigger profiles_guard before update on public.profiles for each row execute function public.guard_profile_update();

-- new user: profile + role (first user becomes admin; others get role from server-side admin creation, default staff)
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
declare _role public.app_role;
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)), coalesce(new.email,''));
  if not exists (select 1 from public.user_roles where role='admin') then
    _role := 'admin';
  else
    _role := 'staff';
  end if;
  insert into public.user_roles (user_id, role) values (new.id, _role);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- clients
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  client_number text unique,
  full_name text not null check (length(trim(full_name)) between 1 and 200),
  client_type text not null default 'individual' check (client_type in ('individual','company')),
  id_number text,
  kra_pin text,
  email text,
  phone text,
  postal_address text,
  physical_address text,
  notes text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create sequence public.client_number_seq;
create or replace function public.set_client_number() returns trigger language plpgsql set search_path=public as $$
begin if new.client_number is null then new.client_number := 'CL-' || lpad(nextval('public.client_number_seq')::text,5,'0'); end if; return new; end $$;
create trigger clients_number before insert on public.clients for each row execute function public.set_client_number();
create trigger clients_updated before update on public.clients for each row execute function public.set_updated_at();

-- matters
create table public.matters (
  id uuid primary key default gen_random_uuid(),
  matter_number text unique,
  client_id uuid not null references public.clients(id) on delete restrict,
  matter_type public.matter_type not null,
  title text not null check (length(trim(title)) between 1 and 300),
  description text,
  status public.matter_status not null default 'pending',
  responsible_advocate uuid references public.profiles(id) on delete set null,
  opened_on date not null default (now() at time zone 'Africa/Nairobi')::date,
  closed_on date,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create sequence public.matter_number_seq;
create or replace function public.set_matter_number() returns trigger language plpgsql set search_path=public as $$
begin if new.matter_number is null then
  new.matter_number := case when new.matter_type='land' then 'LT-' else 'LIT-' end || lpad(nextval('public.matter_number_seq')::text,5,'0');
end if; return new; end $$;
create trigger matters_number before insert on public.matters for each row execute function public.set_matter_number();
create trigger matters_updated before update on public.matters for each row execute function public.set_updated_at();
create index on public.matters(client_id);

create table public.land_transactions (
  id uuid primary key default gen_random_uuid(),
  matter_id uuid not null unique references public.matters(id) on delete cascade,
  transaction_type text not null default 'sale' check (transaction_type in ('sale','purchase','transfer','charge','discharge','lease','subdivision','succession','other')),
  parcel_number text,
  location text,
  county text,
  acreage numeric(12,4),
  consideration numeric(14,2) check (consideration is null or consideration >= 0),
  counterparty text,
  title_status text not null default 'pending' check (title_status in ('pending','lodged','registered','issued','collected')),
  title_issued_on date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger land_updated before update on public.land_transactions for each row execute function public.set_updated_at();

create table public.litigation_matters (
  id uuid primary key default gen_random_uuid(),
  matter_id uuid not null unique references public.matters(id) on delete cascade,
  case_number text,
  court text,
  court_station text,
  case_category text,
  client_role text check (client_role in ('plaintiff','defendant','petitioner','respondent','appellant','applicant','other')),
  opposing_party text,
  opposing_advocate text,
  judge text,
  filed_on date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger lit_updated before update on public.litigation_matters for each row execute function public.set_updated_at();

create table public.court_attendances (
  id uuid primary key default gen_random_uuid(),
  matter_id uuid not null references public.matters(id) on delete cascade,
  scheduled_at timestamptz not null,
  court text,
  purpose text not null default 'mention',
  attending_advocate uuid references public.profiles(id) on delete set null,
  outcome text,
  next_date timestamptz,
  status text not null default 'scheduled' check (status in ('scheduled','attended','adjourned','cancelled')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger ca_updated before update on public.court_attendances for each row execute function public.set_updated_at();
create index on public.court_attendances(scheduled_at);

-- billing
create table public.charges (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete restrict,
  matter_id uuid references public.matters(id) on delete set null,
  description text not null check (length(trim(description)) between 1 and 500),
  amount numeric(14,2) not null check (amount > 0),
  charge_date date not null default (now() at time zone 'Africa/Nairobi')::date,
  due_date date,
  status public.charge_status not null default 'pending',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger charges_updated before update on public.charges for each row execute function public.set_updated_at();
create index on public.charges(client_id);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  receipt_number text unique,
  client_id uuid not null references public.clients(id) on delete restrict,
  amount numeric(14,2) not null check (amount > 0),
  paid_on date not null default (now() at time zone 'Africa/Nairobi')::date,
  method text not null default 'mpesa' check (method in ('mpesa','bank','cash','cheque','card','other')),
  reference text,
  notes text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create sequence public.receipt_number_seq;
create or replace function public.set_receipt_number() returns trigger language plpgsql set search_path=public as $$
begin if new.receipt_number is null then new.receipt_number := 'RC-' || lpad(nextval('public.receipt_number_seq')::text,6,'0'); end if; return new; end $$;
create trigger payments_number before insert on public.payments for each row execute function public.set_receipt_number();
create trigger payments_updated before update on public.payments for each row execute function public.set_updated_at();

create table public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id) on delete cascade,
  charge_id uuid not null references public.charges(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  unique (payment_id, charge_id)
);

create or replace function public.validate_allocation() returns trigger language plpgsql security definer set search_path=public as $$
declare p_total numeric; c_total numeric; p_alloc numeric; c_alloc numeric; p_client uuid; c_client uuid;
begin
  select amount, client_id into p_total, p_client from public.payments where id=new.payment_id;
  select amount, client_id into c_total, c_client from public.charges where id=new.charge_id;
  if p_client <> c_client then raise exception 'Payment and charge belong to different clients'; end if;
  select coalesce(sum(amount),0) into p_alloc from public.payment_allocations where payment_id=new.payment_id and id <> new.id;
  select coalesce(sum(amount),0) into c_alloc from public.payment_allocations where charge_id=new.charge_id and id <> new.id;
  if p_alloc + new.amount > p_total then raise exception 'Allocation exceeds payment amount'; end if;
  if c_alloc + new.amount > c_total then raise exception 'Allocation exceeds charge balance'; end if;
  return new;
end $$;
create trigger alloc_validate before insert or update on public.payment_allocations for each row execute function public.validate_allocation();

create or replace function public.refresh_charge_status(_charge uuid) returns void language plpgsql security definer set search_path=public as $$
declare tot numeric; paid numeric; st public.charge_status;
begin
  select amount, status into tot, st from public.charges where id=_charge;
  if st = 'cancelled' or tot is null then return; end if;
  select coalesce(sum(amount),0) into paid from public.payment_allocations where charge_id=_charge;
  update public.charges set status = case when paid >= tot then 'paid'::public.charge_status when paid > 0 then 'partially_paid'::public.charge_status else 'pending'::public.charge_status end
  where id=_charge;
end $$;
create or replace function public.alloc_after() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_op in ('INSERT','UPDATE') then perform public.refresh_charge_status(new.charge_id); end if;
  if tg_op in ('DELETE','UPDATE') then perform public.refresh_charge_status(old.charge_id); end if;
  return null;
end $$;
create trigger alloc_after after insert or update or delete on public.payment_allocations for each row execute function public.alloc_after();

-- documents
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients(id) on delete cascade,
  matter_id uuid references public.matters(id) on delete cascade,
  name text not null,
  category text not null default 'general',
  storage_path text not null unique,
  mime_type text,
  size_bytes bigint,
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- reminders
create table public.reminder_schedules (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 300),
  details text,
  matter_id uuid references public.matters(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  assigned_to uuid references public.profiles(id) on delete set null,
  due_at timestamptz not null,
  recurrence text not null default 'none' check (recurrence in ('none','daily','weekly','monthly')),
  status text not null default 'open' check (status in ('open','done','cancelled')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger rem_updated before update on public.reminder_schedules for each row execute function public.set_updated_at();

create table public.reminder_history (
  id uuid primary key default gen_random_uuid(),
  reminder_id uuid not null references public.reminder_schedules(id) on delete cascade,
  action text not null,
  note text,
  performed_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- audit
create table public.audit_logs (
  id bigint generated always as identity primary key,
  table_name text not null,
  record_id text,
  action text not null,
  actor uuid,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);
create or replace function public.audit_trigger() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into public.audit_logs(table_name, record_id, action, actor, old_data, new_data)
  values (tg_table_name, coalesce((to_jsonb(new)->>'id'),(to_jsonb(old)->>'id')), tg_op, auth.uid(),
          case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

-- grants + RLS for firm tables
do $$
declare t text;
begin
  foreach t in array array['clients','matters','land_transactions','litigation_matters','court_attendances','charges','payments','payment_allocations','documents','reminder_schedules','reminder_history'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "members read" on public.%I for select to authenticated using (public.is_firm_member(auth.uid()))', t);
    execute format('create policy "members insert" on public.%I for insert to authenticated with check (public.is_firm_member(auth.uid()))', t);
    execute format('create policy "members update" on public.%I for update to authenticated using (public.is_firm_member(auth.uid())) with check (public.is_firm_member(auth.uid()))', t);
    execute format('create policy "admins delete" on public.%I for delete to authenticated using (public.has_role(auth.uid(),''admin''))', t);
    execute format('create trigger audit_%s after insert or update or delete on public.%I for each row execute function public.audit_trigger()', t, t);
  end loop;
end $$;

grant select on public.audit_logs to authenticated;
grant all on public.audit_logs to service_role;
alter table public.audit_logs enable row level security;
create policy "admins read audit" on public.audit_logs for select to authenticated using (public.has_role(auth.uid(),'admin'));

create trigger audit_user_roles after insert or update or delete on public.user_roles for each row execute function public.audit_trigger();

-- views for balances
create view public.charge_balances with (security_invoker = true) as
select c.*, coalesce(a.paid,0)::numeric(14,2) as amount_paid, (c.amount - coalesce(a.paid,0))::numeric(14,2) as balance,
  (c.status in ('pending','partially_paid') and c.due_date is not null and c.due_date < (now() at time zone 'Africa/Nairobi')::date) as is_overdue
from public.charges c left join (select charge_id, sum(amount) paid from public.payment_allocations group by charge_id) a on a.charge_id=c.id;
grant select on public.charge_balances to authenticated;

create or replace function public.dashboard_stats() returns jsonb language sql stable security invoker set search_path=public as $$
  select jsonb_build_object(
    'clients', (select count(*) from public.clients),
    'active_land', (select count(*) from public.matters where matter_type='land' and status in ('pending','in_progress')),
    'active_litigation', (select count(*) from public.matters where matter_type='litigation' and status in ('pending','in_progress')),
    'outstanding', (select coalesce(sum(balance),0) from public.charge_balances where status in ('pending','partially_paid')),
    'overdue', (select count(*) from public.charge_balances where is_overdue),
    'titles_pending', (select count(*) from public.land_transactions l join public.matters m on m.id=l.matter_id where l.title_status not in ('issued','collected') and m.status <> 'cancelled'),
    'upcoming_court', (select count(*) from public.court_attendances where status='scheduled' and scheduled_at between now() and now() + interval '14 days'),
    'reminders_due', (select count(*) from public.reminder_schedules where status='open' and due_at <= now() + interval '1 day')
  )
$$;
grant execute on function public.dashboard_stats() to authenticated;
