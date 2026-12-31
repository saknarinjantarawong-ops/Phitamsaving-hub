-- ============================================================================
-- Phitamsaving Hub (กลุ่มออมทรัพย์เพื่อการผลิต บ้านพิตำ)
-- Complete PostgreSQL Schema, RLS Policies, No-Hard-Delete Triggers,
-- Audit Log Triggers, and Atomic Business Logic RPCs
-- ============================================================================
-- IMPORTANT: Run this script ONCE in Supabase SQL Editor.
-- Also disable "Allow new users to sign up" in Supabase Auth > Providers / Settings.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. ENUMS
-- ----------------------------------------------------------------------------
do $$ begin
  create type public.app_role as enum (
    'president',           -- ประธาน
    'vice_president',      -- รองประธาน
    'secretary',           -- เลขา
    'treasurer',           -- เหรัญญิก
    'accountant',          -- บัญชี
    'dev_manager',         -- DevManager (ผู้ดูแลสูงสุด)
    'loan_general',        -- ฝ่ายเงินกู้สามัญ
    'loan_emergency',      -- ฝ่ายเงินกู้ฉุกเฉิน
    'loan_rubber_durian',  -- ฝ่ายเงินกู้ไม้ยางพารา-ทุเรียน
    'savings',             -- ฝ่ายสัจจะ
    'credit'               -- ฝ่ายสินเชื่อ
  );
exception when duplicate_object then null; end $$;

-- ----------------------------------------------------------------------------
-- 2. CORE TABLES
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  email text not null,
  prefix text default '',
  full_name text not null default '',
  nickname text default '',
  phone text default '',
  avatar_url text default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_roles (
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.app_role not null,
  assigned_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);

create table if not exists public.loan_types (
  code text primary key,
  name_th text not null,
  interest_rate_percent numeric(6,3) not null check (interest_rate_percent >= 0),
  required_role public.app_role not null,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id)
);

insert into public.loan_types (code, name_th, interest_rate_percent, required_role) values
  ('general',       'เงินกู้สามัญ',            1.000, 'loan_general'),
  ('emergency',     'เงินกู้ฉุกเฉิน',          1.200, 'loan_emergency'),
  ('rubber_durian', 'เงินกู้ไม้ยางพารา-ทุเรียน', 1.000, 'loan_rubber_durian')
on conflict (code) do nothing;

create table if not exists public.system_settings (
  key text primary key,
  value jsonb not null,
  description text default '',
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id)
);

insert into public.system_settings (key, value, description) values
  ('group_name', '"กลุ่มออมทรัพย์เพื่อการผลิต บ้านพิตำ"', 'ชื่อกลุ่มออมทรัพย์'),
  ('share_unit_baht', '10', 'มูลค่าหุ้นละกี่บาท (10 บาท = 1 หุ้น)'),
  ('cremation_fee_per_death', '50', 'ค่าสวัสดิการฌาปนกิจต่อศพ (บาท)'),
  ('interest_rounding', '"ceil"', 'วิธีปัดเศษดอกเบี้ย: ปัดขึ้นเป็นบาทเต็ม'),
  ('contract_prefix', '"LN"', 'คำนำหน้าเลขที่สัญญา')
on conflict (key) do nothing;

create table if not exists public.business_days (
  id uuid primary key default gen_random_uuid(),
  year_be int not null check (year_be >= 2500 and year_be <= 2700),
  month int not null check (month between 1 and 12),
  business_date date not null,
  cremation_deaths int not null default 0 check (cremation_deaths >= 0),
  cremation_fee_per_death numeric(10,2) not null default 50,
  status text not null default 'open' check (status in ('open', 'closed')),
  interest_accrued_at timestamptz,
  notes text default '',
  opened_by uuid references public.profiles(id),
  closed_by uuid references public.profiles(id),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (year_be, month)
);

create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  member_no text not null unique check (length(trim(member_no)) > 0),
  prefix text default '',
  full_name text not null,
  nickname text default '',
  phone text default '',
  address text default '',
  national_id text default '',
  savings_officer_id uuid references public.profiles(id),
  monthly_savings_pledge numeric(12,2) not null default 0 check (monthly_savings_pledge >= 0 and mod(monthly_savings_pledge, 10) = 0),
  savings_balance numeric(14,2) not null default 0 check (savings_balance >= 0),
  shares int generated always as (floor(savings_balance / 10)::int) stored,
  cremation_status text not null default 'active' check (cremation_status in ('active', 'forfeited', 'exempt')),
  cremation_forfeited_at timestamptz,
  cremation_forfeit_reason text default '',
  status text not null default 'active' check (status in ('active', 'resigned')),
  joined_date date not null default current_date,
  resigned_at timestamptz,
  notes text default '',
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.contracts (
  id uuid primary key default gen_random_uuid(),
  contract_no text not null unique,
  member_id uuid not null references public.members(id) on delete restrict,
  loan_type_code text not null references public.loan_types(code),
  principal_amount numeric(14,2) not null check (principal_amount > 0),
  remaining_principal numeric(14,2) not null check (remaining_principal >= 0),
  interest_rate_percent numeric(6,3) not null check (interest_rate_percent >= 0),
  officer_id uuid not null references public.profiles(id),
  origin_business_day_id uuid references public.business_days(id),
  start_date date not null default current_date,
  status text not null default 'active' check (status in ('active', 'paid_off', 'voided')),
  source text not null default 'request' check (source in ('request', 'csv_import', 'manual')),
  notes text default '',
  void_reason text default '',
  voided_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.contract_guarantors (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete restrict,
  guarantor_member_id uuid not null references public.members(id) on delete restrict,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (contract_id, guarantor_member_id)
);

create table if not exists public.contract_transfers (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete restrict,
  from_officer_id uuid references public.profiles(id),
  to_officer_id uuid not null references public.profiles(id),
  reason text not null,
  transferred_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.loan_requests (
  id uuid primary key default gen_random_uuid(),
  request_no text not null unique,
  member_id uuid not null references public.members(id) on delete restrict,
  loan_type_code text not null references public.loan_types(code),
  requested_amount numeric(14,2) not null check (requested_amount > 0),
  assigned_officer_id uuid not null references public.profiles(id),
  guarantor_member_ids uuid[] not null default '{}',
  purpose text default '',
  snapshot_savings numeric(14,2) not null default 0,
  snapshot_active_debt numeric(14,2) not null default 0,
  snapshot_active_contracts int not null default 0,
  snapshot_guarantee_liability numeric(14,2) not null default 0,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'returned')),
  created_by uuid not null references public.profiles(id),
  reviewed_by uuid references public.profiles(id),
  review_note text default '',
  reviewed_at timestamptz,
  created_contract_id uuid references public.contracts(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.loan_interest_dues (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete restrict,
  business_day_id uuid not null references public.business_days(id) on delete restrict,
  period_year_be int not null,
  period_month int not null check (period_month between 1 and 12),
  principal_snapshot numeric(14,2) not null,
  rate_percent numeric(6,3) not null,
  amount_due numeric(14,2) not null check (amount_due >= 0),
  status text not null default 'unpaid' check (status in ('unpaid', 'paid', 'settled', 'voided')),
  paid_payment_id uuid,
  created_at timestamptz not null default now(),
  unique (contract_id, business_day_id)
);

create table if not exists public.loan_payments (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete restrict,
  member_id uuid not null references public.members(id) on delete restrict,
  business_day_id uuid not null references public.business_days(id) on delete restrict,
  officer_id uuid not null references public.profiles(id),
  interest_paid numeric(14,2) not null default 0 check (interest_paid >= 0),
  interest_months_paid int not null default 0 check (interest_months_paid >= 0),
  principal_paid numeric(14,2) not null default 0 check (principal_paid >= 0),
  total_paid numeric(14,2) generated always as (interest_paid + principal_paid) stored,
  paid_due_ids uuid[] not null default '{}',
  payment_date date not null default current_date,
  status text not null default 'active' check (status in ('active', 'voided')),
  notes text default '',
  void_reason text default '',
  voided_at timestamptz,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.savings_transactions (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete restrict,
  business_day_id uuid references public.business_days(id) on delete restrict,
  officer_id uuid references public.profiles(id),
  tx_type text not null check (tx_type in ('deposit', 'partial_withdrawal', 'resignation_settlement', 'opening_balance')),
  amount numeric(14,2) not null check (amount <> 0),
  tx_date date not null default current_date,
  status text not null default 'active' check (status in ('active', 'voided')),
  notes text default '',
  void_reason text default '',
  voided_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.cremation_payments (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete restrict,
  business_day_id uuid not null references public.business_days(id) on delete restrict,
  officer_id uuid references public.profiles(id),
  deaths_count int not null check (deaths_count >= 0),
  amount numeric(14,2) not null check (amount >= 0),
  payment_date date not null default current_date,
  status text not null default 'active' check (status in ('active', 'voided')),
  notes text default '',
  void_reason text default '',
  voided_at timestamptz,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create unique index if not exists uq_cremation_active_member_day
  on public.cremation_payments (member_id, business_day_id)
  where status = 'active';

create table if not exists public.partial_withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete restrict,
  requested_amount numeric(14,2) not null check (requested_amount > 0),
  request_year_be int not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'paid_out', 'cancelled')),
  check_savings_at_request numeric(14,2) not null default 0,
  check_debt_at_request numeric(14,2) not null default 0,
  check_guarantee_at_request numeric(14,2) not null default 0,
  note text default '',
  review_note text default '',
  requested_by uuid not null references public.profiles(id),
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  paid_out_by uuid references public.profiles(id),
  paid_out_at timestamptz,
  payout_business_day_id uuid references public.business_days(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.resignation_settlements (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete restrict,
  business_day_id uuid references public.business_days(id),
  savings_before numeric(14,2) not null,
  debt_deducted numeric(14,2) not null,
  interest_deducted numeric(14,2) not null default 0,
  refund_amount numeric(14,2) not null,
  note text default '',
  settled_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.void_requests (
  id uuid primary key default gen_random_uuid(),
  target_table text not null check (target_table in ('loan_payments', 'savings_transactions', 'contracts', 'cremation_payments')),
  target_id uuid not null,
  reason text not null check (length(trim(reason)) >= 3),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_by uuid not null references public.profiles(id),
  reviewed_by uuid references public.profiles(id),
  review_note text default '',
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id bigserial primary key,
  actor_id uuid,
  actor_email text,
  action text not null,
  table_name text not null,
  record_id text,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_contracts_officer on public.contracts(officer_id);
create index if not exists idx_contracts_member on public.contracts(member_id);
create index if not exists idx_members_savings_officer on public.members(savings_officer_id);
create index if not exists idx_dues_contract_status on public.loan_interest_dues(contract_id, status);
create index if not exists idx_payments_contract on public.loan_payments(contract_id);
create index if not exists idx_payments_bday on public.loan_payments(business_day_id);
create index if not exists idx_savings_member on public.savings_transactions(member_id);
create index if not exists idx_savings_bday on public.savings_transactions(business_day_id);
create index if not exists idx_audit_created on public.audit_logs(created_at desc);

-- ----------------------------------------------------------------------------
-- 3. SECURITY DEFINER ROLE HELPERS
-- ----------------------------------------------------------------------------
create or replace function public.has_role(p_role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = p_role
  );
$$;

create or replace function public.has_any_role(p_roles public.app_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = any(p_roles)
  );
$$;

create or replace function public.is_dev_manager()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('dev_manager');
$$;

create or replace function public.is_executive()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_any_role(array[
    'president','vice_president','secretary','treasurer','accountant','dev_manager'
  ]::public.app_role[]);
$$;

create or replace function public.is_loan_officer()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_any_role(array[
    'loan_general','loan_emergency','loan_rubber_durian','dev_manager'
  ]::public.app_role[]);
$$;

create or replace function public.is_member_manager()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_any_role(array[
    'credit','treasurer','president','dev_manager'
  ]::public.app_role[]);
$$;

-- ----------------------------------------------------------------------------
-- 4. AUTO PROFILE ON AUTH USER CREATION (admin-created only; signup disabled)
-- ----------------------------------------------------------------------------
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, prefix, nickname, phone)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email,''), '@', 1)),
    coalesce(new.raw_user_meta_data->>'prefix', ''),
    coalesce(new.raw_user_meta_data->>'nickname', ''),
    coalesce(new.raw_user_meta_data->>'phone', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

do $$
begin
  drop trigger if exists on_auth_user_created on auth.users;
  create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_auth_user();
exception when others then
  raise notice 'Skipped auth.users trigger: %', sqlerrm;
end $$;

-- ----------------------------------------------------------------------------
-- 5. NO HARD DELETE TRIGGERS ON FINANCIAL TABLES
-- ----------------------------------------------------------------------------
create or replace function public.prevent_hard_delete()
returns trigger language plpgsql as $$
begin
  raise exception 'ไม่อนุญาตให้ลบข้อมูลทางการเงินถาวร (No Hard Delete) กรุณาใช้ระบบขอยกเลิก (Void Request)';
end;
$$;

drop trigger if exists trg_no_delete_loan_payments on public.loan_payments;
create trigger trg_no_delete_loan_payments before delete on public.loan_payments
  for each row execute function public.prevent_hard_delete();

drop trigger if exists trg_no_delete_savings_tx on public.savings_transactions;
create trigger trg_no_delete_savings_tx before delete on public.savings_transactions
  for each row execute function public.prevent_hard_delete();

drop trigger if exists trg_no_delete_contracts on public.contracts;
create trigger trg_no_delete_contracts before delete on public.contracts
  for each row execute function public.prevent_hard_delete();

drop trigger if exists trg_no_delete_cremation_payments on public.cremation_payments;
create trigger trg_no_delete_cremation_payments before delete on public.cremation_payments
  for each row execute function public.prevent_hard_delete();

drop trigger if exists trg_no_delete_audit_logs on public.audit_logs;
create trigger trg_no_delete_audit_logs before delete or update on public.audit_logs
  for each row execute function public.prevent_hard_delete();

-- ----------------------------------------------------------------------------
-- 6. AUDIT LOG TRIGGER (Automatic on every important table)
-- ----------------------------------------------------------------------------
create or replace function public.log_audit_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_email text;
  v_record_id text;
begin
  select email into v_email from auth.users where id = auth.uid();
  if (tg_op = 'INSERT') then
    v_record_id := to_jsonb(new)->>'id';
    insert into public.audit_logs (actor_id, actor_email, action, table_name, record_id, old_data, new_data)
    values (auth.uid(), v_email, 'INSERT', tg_table_name, v_record_id, null, to_jsonb(new));
    return new;
  elsif (tg_op = 'UPDATE') then
    v_record_id := to_jsonb(new)->>'id';
    insert into public.audit_logs (actor_id, actor_email, action, table_name, record_id, old_data, new_data)
    values (auth.uid(), v_email, 'UPDATE', tg_table_name, v_record_id, to_jsonb(old), to_jsonb(new));
    return new;
  elsif (tg_op = 'DELETE') then
    v_record_id := to_jsonb(old)->>'id';
    insert into public.audit_logs (actor_id, actor_email, action, table_name, record_id, old_data, new_data)
    values (auth.uid(), v_email, 'DELETE', tg_table_name, v_record_id, to_jsonb(old), null);
    return old;
  end if;
  return null;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'profiles','user_roles','loan_types','system_settings','business_days',
    'members','contracts','contract_guarantors','contract_transfers',
    'loan_requests','loan_interest_dues','loan_payments','savings_transactions',
    'cremation_payments','partial_withdrawal_requests','resignation_settlements','void_requests'
  ] loop
    execute format('drop trigger if exists trg_audit_%s on public.%I;', t, t);
    execute format(
      'create trigger trg_audit_%s after insert or update or delete on public.%I for each row execute function public.log_audit_event();',
      t, t
    );
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 7. COMPUTED VIEWS FOR GUARANTORS & MEMBER SUMMARIES
-- ----------------------------------------------------------------------------
-- Rule:
--   - Multiple guarantors: FULL remaining balance counts against EACH guarantor.
--   - Released automatically when borrower's savings_balance >= total remaining debt across ALL active contracts.
create or replace view public.v_member_debt_summary with (security_invoker = true) as
select
  m.id as member_id,
  m.member_no,
  m.full_name,
  m.savings_balance,
  m.shares,
  m.status,
  m.cremation_status,
  coalesce(sum(c.remaining_principal) filter (where c.status = 'active'), 0)::numeric(14,2) as total_active_debt,
  count(c.id) filter (where c.status = 'active')::int as active_contract_count,
  (m.savings_balance >= coalesce(sum(c.remaining_principal) filter (where c.status = 'active'), 0)) as is_self_covered
from public.members m
left join public.contracts c on c.member_id = m.id
group by m.id;

create or replace view public.v_guarantor_liabilities with (security_invoker = true) as
select
  cg.id as guarantee_id,
  cg.guarantor_member_id,
  gm.member_no as guarantor_member_no,
  gm.full_name as guarantor_name,
  c.id as contract_id,
  c.contract_no,
  c.loan_type_code,
  c.member_id as borrower_member_id,
  bm.member_no as borrower_member_no,
  bm.full_name as borrower_name,
  c.remaining_principal,
  bds.savings_balance as borrower_savings_balance,
  bds.total_active_debt as borrower_total_debt,
  bds.is_self_covered as is_released_by_savings,
  case
    when c.status = 'active' and cg.is_active and not bds.is_self_covered then c.remaining_principal
    else 0::numeric(14,2)
  end as effective_liability
from public.contract_guarantors cg
join public.contracts c on c.id = cg.contract_id
join public.members gm on gm.id = cg.guarantor_member_id
join public.members bm on bm.id = c.member_id
join public.v_member_debt_summary bds on bds.member_id = bm.id
where c.status = 'active' and cg.is_active;

-- ----------------------------------------------------------------------------
-- 8. HELPER FUNCTION: GENERATE CONTRACT NUMBER (LN-2569-001)
-- ----------------------------------------------------------------------------
create or replace function public.next_contract_no(p_year_be int)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_seq int;
  v_prefix text;
begin
  select trim(both '"' from value::text) into v_prefix from public.system_settings where key = 'contract_prefix';
  v_prefix := coalesce(nullif(v_prefix, ''), 'LN');
  select coalesce(max(
    nullif(regexp_replace(contract_no, '^.*-(\d+)$', '\1'), '')::int
  ), 0) + 1
  into v_seq
  from public.contracts
  where contract_no like v_prefix || '-' || p_year_be || '-%';
  return v_prefix || '-' || p_year_be || '-' || lpad(v_seq::text, 3, '0');
end;
$$;

create or replace function public.next_request_no(p_year_be int)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_seq int;
begin
  select coalesce(max(
    nullif(regexp_replace(request_no, '^.*-(\d+)$', '\1'), '')::int
  ), 0) + 1
  into v_seq
  from public.loan_requests
  where request_no like 'REQ-' || p_year_be || '-%';
  return 'REQ-' || p_year_be || '-' || lpad(v_seq::text, 3, '0');
end;
$$;

-- ----------------------------------------------------------------------------
-- 9. CORE BUSINESS RPC FUNCTIONS
-- ----------------------------------------------------------------------------

-- 9.1 Open new business day -> automatically accrue 1 month interest (CEIL)
create or replace function public.open_business_day(
  p_year_be int,
  p_month int,
  p_business_date date,
  p_cremation_deaths int default 0,
  p_notes text default ''
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_bday_id uuid;
  v_fee numeric(10,2);
  v_accrued_count int := 0;
begin
  if not public.is_dev_manager() then
    raise exception 'เฉพาะ DevManager เท่านั้นที่เปิดรอบวันทำการได้';
  end if;

  if exists (select 1 from public.business_days where status = 'open') then
    raise exception 'ยังมีรอบวันทำการที่เปิดอยู่ กรุณาปิดรอบเดิมก่อนเปิดรอบใหม่';
  end if;

  select (value::text)::numeric into v_fee from public.system_settings where key = 'cremation_fee_per_death';
  v_fee := coalesce(v_fee, 50);

  insert into public.business_days (year_be, month, business_date, cremation_deaths, cremation_fee_per_death, status, notes, opened_by, interest_accrued_at)
  values (p_year_be, p_month, p_business_date, coalesce(p_cremation_deaths, 0), v_fee, 'open', coalesce(p_notes, ''), auth.uid(), now())
  returning id into v_bday_id;

  -- Accrue 1 month interest (round UP to whole baht) for every active loan
  -- that was created BEFORE this business day.
  insert into public.loan_interest_dues (
    contract_id, business_day_id, period_year_be, period_month,
    principal_snapshot, rate_percent, amount_due, status
  )
  select
    c.id,
    v_bday_id,
    p_year_be,
    p_month,
    c.remaining_principal,
    c.interest_rate_percent,
    ceil((c.remaining_principal * c.interest_rate_percent) / 100.0),
    'unpaid'
  from public.contracts c
  where c.status = 'active'
    and c.remaining_principal > 0
    and (c.origin_business_day_id is null or c.origin_business_day_id <> v_bday_id)
  on conflict (contract_id, business_day_id) do nothing;

  get diagnostics v_accrued_count = row_count;
  return v_bday_id;
end;
$$;

-- 9.2 Close business day -> lock cycle + forfeit cremation for unpaid active members
create or replace function public.close_business_day(p_business_day_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_bday public.business_days%rowtype;
  v_forfeited_count int := 0;
begin
  if not public.is_dev_manager() then
    raise exception 'เฉพาะ DevManager เท่านั้นที่ปิดรอบวันทำการได้';
  end if;

  select * into v_bday from public.business_days where id = p_business_day_id for update;
  if not found then raise exception 'ไม่พบรอบวันทำการ'; end if;
  if v_bday.status = 'closed' then raise exception 'รอบวันทำการนี้ถูกปิดไปแล้ว'; end if;

  -- If there were cremation deaths this month, any active cremation member
  -- who did not pay on time is IMMEDIATELY forfeited (no carry-over!).
  if v_bday.cremation_deaths > 0 then
    update public.members m
    set
      cremation_status = 'forfeited',
      cremation_forfeited_at = now(),
      cremation_forfeit_reason = format('ขาดส่งฌาปนกิจรอบ %s/%s (%s ศพ)', v_bday.month, v_bday.year_be, v_bday.cremation_deaths),
      updated_at = now()
    where m.status = 'active'
      and m.cremation_status = 'active'
      and not exists (
        select 1 from public.cremation_payments cp
        where cp.member_id = m.id
          and cp.business_day_id = p_business_day_id
          and cp.status = 'active'
      );
    get diagnostics v_forfeited_count = row_count;
  end if;

  update public.business_days
  set status = 'closed', closed_by = auth.uid(), closed_at = now()
  where id = p_business_day_id;

  return jsonb_build_object('closed_id', p_business_day_id, 'forfeited_cremation_count', v_forfeited_count);
end;
$$;

-- 9.3 Credit officer creates loan request (captures live member snapshot)
create or replace function public.create_loan_request(
  p_member_id uuid,
  p_loan_type_code text,
  p_requested_amount numeric,
  p_assigned_officer_id uuid,
  p_guarantor_member_ids uuid[],
  p_purpose text default ''
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_req_id uuid;
  v_year_be int;
  v_req_no text;
  v_savings numeric(14,2);
  v_debt numeric(14,2);
  v_cnt int;
  v_guarantee numeric(14,2);
begin
  if not public.has_any_role(array['credit', 'dev_manager']::public.app_role[]) then
    raise exception 'เฉพาะฝ่ายสินเชื่อ หรือ DevManager เท่านั้นที่สร้างคำขอสินเชื่อได้';
  end if;

  select year_be into v_year_be from public.business_days where status = 'open' order by business_date desc limit 1;
  v_year_be := coalesce(v_year_be, extract(year from current_date)::int + 543);
  v_req_no := public.next_request_no(v_year_be);

  select savings_balance, total_active_debt, active_contract_count
  into v_savings, v_debt, v_cnt
  from public.v_member_debt_summary where member_id = p_member_id;

  select coalesce(sum(effective_liability), 0)
  into v_guarantee
  from public.v_guarantor_liabilities where guarantor_member_id = p_member_id;

  insert into public.loan_requests (
    request_no, member_id, loan_type_code, requested_amount, assigned_officer_id,
    guarantor_member_ids, purpose, snapshot_savings, snapshot_active_debt,
    snapshot_active_contracts, snapshot_guarantee_liability, status, created_by
  ) values (
    v_req_no, p_member_id, p_loan_type_code, p_requested_amount, p_assigned_officer_id,
    coalesce(p_guarantor_member_ids, '{}'), coalesce(p_purpose, ''),
    coalesce(v_savings, 0), coalesce(v_debt, 0), coalesce(v_cnt, 0), coalesce(v_guarantee, 0),
    'pending', auth.uid()
  ) returning id into v_req_id;

  return v_req_id;
end;
$$;

-- 9.4 President reviews loan request -> auto-create contract on approve!
create or replace function public.review_loan_request(
  p_request_id uuid,
  p_decision text, -- 'approved' | 'rejected' | 'returned'
  p_note text default ''
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_req public.loan_requests%rowtype;
  v_rate numeric(6,3);
  v_bday public.business_days%rowtype;
  v_year_be int;
  v_contract_no text;
  v_contract_id uuid;
  v_gid uuid;
begin
  if not public.has_role('president') then
    raise exception 'เฉพาะประธานเท่านั้นที่มีสิทธิ์อนุมัติ/ปฏิเสธคำขอสินเชื่อ';
  end if;

  select * into v_req from public.loan_requests where id = p_request_id for update;
  if not found then raise exception 'ไม่พบคำขอสินเชื่อ'; end if;
  if v_req.status <> 'pending' then raise exception 'คำขอนี้ถูกดำเนินการไปแล้ว'; end if;
  if p_decision not in ('approved', 'rejected', 'returned') then
    raise exception 'สถานะการตัดสินไม่ถูกต้อง';
  end if;

  if p_decision = 'approved' then
    select interest_rate_percent into v_rate from public.loan_types where code = v_req.loan_type_code;
    select * into v_bday from public.business_days where status = 'open' order by business_date desc limit 1;
    v_year_be := coalesce(v_bday.year_be, extract(year from current_date)::int + 543);
    v_contract_no := public.next_contract_no(v_year_be);

    insert into public.contracts (
      contract_no, member_id, loan_type_code, principal_amount, remaining_principal,
      interest_rate_percent, officer_id, origin_business_day_id, start_date,
      status, source, notes, created_by
    ) values (
      v_contract_no, v_req.member_id, v_req.loan_type_code, v_req.requested_amount, v_req.requested_amount,
      coalesce(v_rate, 1.0), v_req.assigned_officer_id, v_bday.id, coalesce(v_bday.business_date, current_date),
      'active', 'request', v_req.purpose, auth.uid()
    ) returning id into v_contract_id;

    if array_length(v_req.guarantor_member_ids, 1) > 0 then
      foreach v_gid in array v_req.guarantor_member_ids loop
        if v_gid <> v_req.member_id then
          insert into public.contract_guarantors (contract_id, guarantor_member_id)
          values (v_contract_id, v_gid)
          on conflict do nothing;
        end if;
      end loop;
    end if;
  end if;

  update public.loan_requests
  set
    status = p_decision,
    reviewed_by = auth.uid(),
    review_note = coalesce(p_note, ''),
    reviewed_at = now(),
    created_contract_id = v_contract_id,
    updated_at = now()
  where id = p_request_id;

  return jsonb_build_object('request_id', p_request_id, 'decision', p_decision, 'contract_id', v_contract_id, 'contract_no', v_contract_no);
end;
$$;

-- 9.5 Record loan payment (FIFO whole-month interest before ANY principal)
create or replace function public.record_loan_payment(
  p_contract_id uuid,
  p_interest_months int,
  p_principal_paid numeric default 0,
  p_notes text default ''
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_contract public.contracts%rowtype;
  v_bday public.business_days%rowtype;
  v_unpaid_ids uuid[];
  v_unpaid_count int;
  v_selected_ids uuid[] := '{}';
  v_interest_sum numeric(14,2) := 0;
  v_payment_id uuid;
  v_new_principal numeric(14,2);
begin
  select * into v_bday from public.business_days where status = 'open' order by business_date desc limit 1;
  if not found then
    raise exception 'ยังไม่มีรอบวันทำการที่เปิดอยู่ กรุณาติดต่อ DevManager';
  end if;

  select * into v_contract from public.contracts where id = p_contract_id for update;
  if not found then raise exception 'ไม่พบสัญญาเงินกู้'; end if;
  if v_contract.status <> 'active' then raise exception 'สัญญานี้ไม่ได้อยู่ในสถานะปกติ'; end if;

  if v_contract.officer_id <> auth.uid() and not public.is_dev_manager() then
    raise exception 'สมาชิกต้องชำระกับเจ้าหน้าที่ผู้ดูแลสัญญาคนเดิมเท่านั้น';
  end if;

  if p_interest_months < 0 or p_principal_paid < 0 then
    raise exception 'จำนวนเงินหรือจำนวนเดือนต้องไม่ติดลบ';
  end if;

  -- Fetch unpaid interest dues FIFO (oldest first)
  select coalesce(array_agg(id order by period_year_be asc, period_month asc), '{}')
  into v_unpaid_ids
  from public.loan_interest_dues
  where contract_id = p_contract_id and status = 'unpaid';

  v_unpaid_count := coalesce(array_length(v_unpaid_ids, 1), 0);

  if p_interest_months > v_unpaid_count then
    raise exception 'จำนวนเดือนดอกเบี้ยที่เลือก (%) มากกว่าจำนวนเดือนที่ค้างอยู่ (%)', p_interest_months, v_unpaid_count;
  end if;

  -- CRITICAL RULE: Must clear ALL overdue/current interest months before paying ANY principal
  if p_principal_paid > 0 and p_interest_months < v_unpaid_count then
    raise exception 'ต้องชำระดอกเบี้ยที่ค้างทั้งหมด (% เดือน) ก่อน จึงจะสามารถชำระเงินต้นได้', v_unpaid_count;
  end if;

  if p_principal_paid > v_contract.remaining_principal then
    raise exception 'ยอดชำระเงินต้น (%) เกินหนี้คงเหลือ (%)', p_principal_paid, v_contract.remaining_principal;
  end if;

  if p_interest_months = 0 and p_principal_paid = 0 then
    raise exception 'กรุณาระบุการชำระดอกเบี้ยหรือเงินต้นอย่างน้อย 1 รายการ';
  end if;

  if p_interest_months > 0 then
    v_selected_ids := v_unpaid_ids[1:p_interest_months];
    select coalesce(sum(amount_due), 0) into v_interest_sum
    from public.loan_interest_dues where id = any(v_selected_ids);
  end if;

  insert into public.loan_payments (
    contract_id, member_id, business_day_id, officer_id,
    interest_paid, interest_months_paid, principal_paid, paid_due_ids,
    payment_date, status, notes, created_by
  ) values (
    p_contract_id, v_contract.member_id, v_bday.id, v_contract.officer_id,
    v_interest_sum, p_interest_months, p_principal_paid, v_selected_ids,
    v_bday.business_date, 'active', coalesce(p_notes, ''), auth.uid()
  ) returning id into v_payment_id;

  if array_length(v_selected_ids, 1) > 0 then
    update public.loan_interest_dues
    set status = 'paid', paid_payment_id = v_payment_id
    where id = any(v_selected_ids);
  end if;

  v_new_principal := v_contract.remaining_principal - p_principal_paid;
  update public.contracts
  set
    remaining_principal = v_new_principal,
    status = case when v_new_principal = 0 then 'paid_off' else 'active' end,
    updated_at = now()
  where id = p_contract_id;

  return v_payment_id;
end;
$$;

-- 9.6 Record monthly savings deposit (10 baht = 1 share)
create or replace function public.record_savings_deposit(
  p_member_id uuid,
  p_amount numeric,
  p_notes text default ''
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member public.members%rowtype;
  v_bday public.business_days%rowtype;
  v_tx_id uuid;
begin
  select * into v_bday from public.business_days where status = 'open' order by business_date desc limit 1;
  if not found then
    raise exception 'ยังไม่มีรอบวันทำการที่เปิดอยู่';
  end if;

  select * into v_member from public.members where id = p_member_id for update;
  if not found then raise exception 'ไม่พบสมาชิก'; end if;
  if v_member.status <> 'active' then raise exception 'สมาชิกไม่ได้อยู่ในสถานะปกติ'; end if;

  if v_member.savings_officer_id <> auth.uid() and not public.is_dev_manager() then
    raise exception 'เฉพาะเจ้าหน้าที่สัจจะผู้ดูแลสมาชิกคนเดิมเท่านั้นที่รับฝากได้';
  end if;

  if p_amount <= 0 or mod(p_amount, 10) <> 0 then
    raise exception 'ยอดฝากสัจจะต้องมากกว่า 0 และเป็นพหุคูณของ 10 บาท (10 บาท = 1 หุ้น)';
  end if;

  insert into public.savings_transactions (
    member_id, business_day_id, officer_id, tx_type, amount, tx_date, status, notes, created_by
  ) values (
    p_member_id, v_bday.id, v_member.savings_officer_id, 'deposit', p_amount, v_bday.business_date, 'active', coalesce(p_notes, ''), auth.uid()
  ) returning id into v_tx_id;

  update public.members
  set savings_balance = savings_balance + p_amount, updated_at = now()
  where id = p_member_id;

  return v_tx_id;
end;
$$;

-- 9.7 Update monthly savings pledge (ONLY in January business day!)
create or replace function public.update_monthly_pledge(
  p_member_id uuid,
  p_new_pledge numeric
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_member public.members%rowtype;
  v_bday public.business_days%rowtype;
begin
  select * into v_bday from public.business_days where status = 'open' order by business_date desc limit 1;
  if not found then raise exception 'ยังไม่มีรอบวันทำการที่เปิดอยู่'; end if;

  if v_bday.month <> 1 and not public.is_dev_manager() then
    raise exception 'สามารถเพิ่ม/ลดยอดเงินฝากสัจจะประจำเดือนได้เฉพาะวันทำการเดือนมกราคมเท่านั้น';
  end if;

  if p_new_pledge < 0 or mod(p_new_pledge, 10) <> 0 then
    raise exception 'ยอดฝากประจำเดือนต้องเป็นพหุคูณของ 10 บาท';
  end if;

  select * into v_member from public.members where id = p_member_id for update;
  if not found then raise exception 'ไม่พบสมาชิก'; end if;
  if v_member.savings_officer_id <> auth.uid() and not public.is_dev_manager() then
    raise exception 'ไม่มีสิทธิ์แก้ไขสมาชิกของเจ้าหน้าที่คนอื่น';
  end if;

  update public.members set monthly_savings_pledge = p_new_pledge, updated_at = now() where id = p_member_id;
end;
$$;

-- 9.8 Record cremation welfare payment (50 baht per death, must pay on time!)
create or replace function public.record_cremation_payment(
  p_member_id uuid,
  p_notes text default ''
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_member public.members%rowtype;
  v_bday public.business_days%rowtype;
  v_amount numeric(14,2);
  v_cp_id uuid;
begin
  select * into v_bday from public.business_days where status = 'open' order by business_date desc limit 1;
  if not found then raise exception 'ยังไม่มีรอบวันทำการที่เปิดอยู่'; end if;
  if v_bday.cremation_deaths <= 0 then raise exception 'รอบนี้ไม่มีรายการฌาปนกิจที่ต้องเรียกเก็บ'; end if;

  select * into v_member from public.members where id = p_member_id;
  if not found then raise exception 'ไม่พบสมาชิก'; end if;
  if v_member.status <> 'active' then raise exception 'สมาชิกไม่ได้อยู่ในสถานะปกติ'; end if;
  if v_member.cremation_status <> 'active' then raise exception 'สมาชิกคนนี้พ้นสิทธิ์สวัสดิการฌาปนกิจไปแล้ว'; end if;

  if v_member.savings_officer_id <> auth.uid() and not public.is_dev_manager() then
    raise exception 'เฉพาะเจ้าหน้าที่สัจจะผู้ดูแลสมาชิกคนเดิมเท่านั้นที่รับชำระได้';
  end if;

  v_amount := v_bday.cremation_deaths * v_bday.cremation_fee_per_death;

  insert into public.cremation_payments (
    member_id, business_day_id, officer_id, deaths_count, amount, payment_date, status, notes, created_by
  ) values (
    p_member_id, v_bday.id, v_member.savings_officer_id, v_bday.cremation_deaths, v_amount, v_bday.business_date, 'active', coalesce(p_notes, ''), auth.uid()
  ) returning id into v_cp_id;

  return v_cp_id;
end;
$$;

-- 9.9 Partial withdrawal workflow (Dec request -> President/DevManager approve -> Jan payout)
-- Condition: remaining_savings >= (own_total_debt + total_guarantee_liability)
create or replace function public.create_partial_withdrawal_request(
  p_member_id uuid,
  p_amount numeric,
  p_note text default ''
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_bday public.business_days%rowtype;
  v_savings numeric(14,2);
  v_debt numeric(14,2);
  v_guarantee numeric(14,2);
  v_req_id uuid;
begin
  select * into v_bday from public.business_days where status = 'open' order by business_date desc limit 1;
  if not found then raise exception 'ยังไม่มีรอบวันทำการที่เปิดอยู่'; end if;
  if v_bday.month <> 12 and not public.is_dev_manager() then
    raise exception 'แจ้งถอนเงินสัจจะบางส่วนได้ในรอบเดือนธันวาคมเท่านั้น';
  end if;

  if p_amount <= 0 or mod(p_amount, 10) <> 0 then
    raise exception 'ยอดถอนต้องมากกว่า 0 และเป็นพหุคูณของ 10 บาท';
  end if;

  select savings_balance, total_active_debt into v_savings, v_debt
  from public.v_member_debt_summary where member_id = p_member_id;

  select coalesce(sum(effective_liability), 0) into v_guarantee
  from public.v_guarantor_liabilities where guarantor_member_id = p_member_id;

  if (v_savings - p_amount) < (v_debt + v_guarantee) then
    raise exception 'ยอดสัจจะคงเหลือหลังถอน (%) ต้องไม่น้อยกว่า (หนี้ตัวเอง % + ภาระค้ำประกัน % = %)',
      (v_savings - p_amount), v_debt, v_guarantee, (v_debt + v_guarantee);
  end if;

  insert into public.partial_withdrawal_requests (
    member_id, requested_amount, request_year_be, status,
    check_savings_at_request, check_debt_at_request, check_guarantee_at_request,
    note, requested_by
  ) values (
    p_member_id, p_amount, v_bday.year_be, 'pending',
    v_savings, v_debt, v_guarantee, coalesce(p_note, ''), auth.uid()
  ) returning id into v_req_id;

  return v_req_id;
end;
$$;

create or replace function public.review_partial_withdrawal(
  p_request_id uuid,
  p_decision text, -- 'approved' | 'rejected'
  p_note text default ''
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_req public.partial_withdrawal_requests%rowtype;
  v_savings numeric(14,2);
  v_debt numeric(14,2);
  v_guarantee numeric(14,2);
begin
  if not public.has_any_role(array['president', 'dev_manager']::public.app_role[]) then
    raise exception 'เฉพาะประธาน หรือ DevManager เท่านั้นที่อนุมัติคำขอถอนบางส่วนได้';
  end if;

  select * into v_req from public.partial_withdrawal_requests where id = p_request_id for update;
  if not found or v_req.status <> 'pending' then raise exception 'ไม่พบคำขอหรือคำขอถูกดำเนินการไปแล้ว'; end if;

  if p_decision = 'approved' then
    select savings_balance, total_active_debt into v_savings, v_debt
    from public.v_member_debt_summary where member_id = v_req.member_id;
    select coalesce(sum(effective_liability), 0) into v_guarantee
    from public.v_guarantor_liabilities where guarantor_member_id = v_req.member_id;

    if (v_savings - v_req.requested_amount) < (v_debt + v_guarantee) then
      raise exception 'ตรวจสอบล่าสุดไม่ผ่าน: สัจจะคงเหลือหลังถอนน้อยกว่าหนี้+ภาระค้ำประกัน';
    end if;
  end if;

  update public.partial_withdrawal_requests
  set status = p_decision, approved_by = auth.uid(), approved_at = now(), review_note = coalesce(p_note, ''), updated_at = now()
  where id = p_request_id;
end;
$$;

create or replace function public.payout_partial_withdrawal(p_request_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_req public.partial_withdrawal_requests%rowtype;
  v_bday public.business_days%rowtype;
  v_savings numeric(14,2);
  v_debt numeric(14,2);
  v_guarantee numeric(14,2);
  v_tx_id uuid;
begin
  if not public.has_any_role(array['president', 'dev_manager', 'treasurer', 'savings']::public.app_role[]) then
    raise exception 'ไม่มีสิทธิ์จ่ายเงินถอนบางส่วน';
  end if;

  select * into v_bday from public.business_days where status = 'open' order by business_date desc limit 1;
  if not found then raise exception 'ยังไม่มีรอบวันทำการที่เปิดอยู่'; end if;
  if v_bday.month <> 1 and not public.is_dev_manager() then
    raise exception 'จ่ายเงินถอนบางส่วนได้ในรอบเดือนมกราคมเท่านั้น';
  end if;

  select * into v_req from public.partial_withdrawal_requests where id = p_request_id for update;
  if not found or v_req.status <> 'approved' then raise exception 'คำขอยังไม่ได้รับการอนุมัติหรือจ่ายไปแล้ว'; end if;

  select savings_balance, total_active_debt into v_savings, v_debt
  from public.v_member_debt_summary where member_id = v_req.member_id;
  select coalesce(sum(effective_liability), 0) into v_guarantee
  from public.v_guarantor_liabilities where guarantor_member_id = v_req.member_id;

  if (v_savings - v_req.requested_amount) < (v_debt + v_guarantee) then
    raise exception 'ตรวจสอบวันจ่ายไม่ผ่าน: สัจจะคงเหลือหลังถอนน้อยกว่าหนี้+ภาระค้ำประกัน';
  end if;

  insert into public.savings_transactions (
    member_id, business_day_id, officer_id, tx_type, amount, tx_date, status, notes, created_by
  ) values (
    v_req.member_id, v_bday.id, auth.uid(), 'partial_withdrawal', -v_req.requested_amount, v_bday.business_date,
    'active', 'จ่ายเงินถอนสัจจะบางส่วน (รอบ ม.ค.)', auth.uid()
  ) returning id into v_tx_id;

  update public.members
  set savings_balance = savings_balance - v_req.requested_amount, updated_at = now()
  where id = v_req.member_id;

  update public.partial_withdrawal_requests
  set status = 'paid_out', paid_out_by = auth.uid(), paid_out_at = now(), payout_business_day_id = v_bday.id, updated_at = now()
  where id = p_request_id;

  return v_tx_id;
end;
$$;

-- 9.10 Transfer contract between officers (credit or dev_manager)
create or replace function public.transfer_contract(
  p_contract_id uuid,
  p_new_officer_id uuid,
  p_reason text
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_old_officer uuid;
begin
  if not public.has_any_role(array['credit', 'dev_manager']::public.app_role[]) then
    raise exception 'เฉพาะฝ่ายสินเชื่อ หรือ DevManager เท่านั้นที่โอนย้ายสัญญาได้';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 2 then
    raise exception 'กรุณาระบุเหตุผลการโอนย้ายสัญญา';
  end if;

  select officer_id into v_old_officer from public.contracts where id = p_contract_id for update;
  if not found then raise exception 'ไม่พบสัญญา'; end if;

  update public.contracts set officer_id = p_new_officer_id, updated_at = now() where id = p_contract_id;
  insert into public.contract_transfers (contract_id, from_officer_id, to_officer_id, reason, transferred_by)
  values (p_contract_id, v_old_officer, p_new_officer_id, p_reason, auth.uid());
end;
$$;

-- 9.11 Resign / Settle debt (กลบหนี้ / ลาออก)
create or replace function public.settle_and_resign_member(
  p_member_id uuid,
  p_note text default ''
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_member public.members%rowtype;
  v_bday public.business_days%rowtype;
  v_guarantee numeric(14,2);
  v_debt numeric(14,2);
  v_unpaid_interest numeric(14,2);
  v_refund numeric(14,2);
begin
  if not public.is_member_manager() then
    raise exception 'ไม่มีสิทธิ์ดำเนินการลาออก/กลบหนี้';
  end if;

  select * into v_member from public.members where id = p_member_id for update;
  if not found or v_member.status <> 'active' then raise exception 'ไม่พบสมาชิกหรือลาออกไปแล้ว'; end if;

  select coalesce(sum(effective_liability), 0) into v_guarantee
  from public.v_guarantor_liabilities where guarantor_member_id = p_member_id;

  if v_guarantee > 0 then
    raise exception 'ไม่สามารถลาออกได้: สมาชิกยังมีภาระค้ำประกันให้ผู้อื่นอยู่ % บาท', v_guarantee;
  end if;

  select coalesce(sum(remaining_principal), 0) into v_debt
  from public.contracts where member_id = p_member_id and status = 'active';

  select coalesce(sum(d.amount_due), 0) into v_unpaid_interest
  from public.loan_interest_dues d
  join public.contracts c on c.id = d.contract_id
  where c.member_id = p_member_id and c.status = 'active' and d.status = 'unpaid';

  v_refund := v_member.savings_balance - v_debt - v_unpaid_interest;
  if v_refund < 0 then
    raise exception 'เงินฝากสัจจะ (%) ไม่พอหักหนี้รวมดอกเบี้ยค้าง (%) ขาดอีก % บาท',
      v_member.savings_balance, (v_debt + v_unpaid_interest), abs(v_refund);
  end if;

  select * into v_bday from public.business_days where status = 'open' order by business_date desc limit 1;

  update public.loan_interest_dues d
  set status = 'settled'
  from public.contracts c
  where d.contract_id = c.id and c.member_id = p_member_id and c.status = 'active' and d.status = 'unpaid';

  update public.contracts
  set remaining_principal = 0, status = 'paid_off', updated_at = now()
  where member_id = p_member_id and status = 'active';

  if v_member.savings_balance > 0 then
    insert into public.savings_transactions (
      member_id, business_day_id, officer_id, tx_type, amount, tx_date, status, notes, created_by
    ) values (
      p_member_id, v_bday.id, auth.uid(), 'resignation_settlement', -v_member.savings_balance,
      coalesce(v_bday.business_date, current_date), 'active',
      format('กลบหนี้ลาออก: หักต้น %s ดอกเบี้ย %s คืนสมาชิก %s', v_debt, v_unpaid_interest, v_refund), auth.uid()
    );
  end if;

  insert into public.resignation_settlements (
    member_id, business_day_id, savings_before, debt_deducted, interest_deducted, refund_amount, note, settled_by
  ) values (
    p_member_id, v_bday.id, v_member.savings_balance, v_debt, v_unpaid_interest, v_refund, coalesce(p_note, ''), auth.uid()
  );

  update public.members
  set savings_balance = 0, monthly_savings_pledge = 0, status = 'resigned', resigned_at = now(), updated_at = now()
  where id = p_member_id;

  return jsonb_build_object(
    'savings_before', v_member.savings_balance,
    'debt_deducted', v_debt,
    'interest_deducted', v_unpaid_interest,
    'refund_amount', v_refund
  );
end;
$$;

-- 9.12 Void Request approval (DevManager ONLY — atomic reversal, NO hard delete!)
create or replace function public.approve_void_request(
  p_void_id uuid,
  p_decision text, -- 'approved' | 'rejected'
  p_review_note text default ''
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_req public.void_requests%rowtype;
  v_pay public.loan_payments%rowtype;
  v_stx public.savings_transactions%rowtype;
  v_has_active_pay int;
begin
  if not public.is_dev_manager() then
    raise exception 'เฉพาะ DevManager เท่านั้นที่อนุมัติคำขอยกเลิก (Void) ได้';
  end if;

  select * into v_req from public.void_requests where id = p_void_id for update;
  if not found or v_req.status <> 'pending' then
    raise exception 'ไม่พบคำขอยกเลิกหรือคำขอถูกดำเนินการไปแล้ว';
  end if;

  if p_decision = 'approved' then
    if v_req.target_table = 'loan_payments' then
      select * into v_pay from public.loan_payments where id = v_req.target_id for update;
      if found and v_pay.status = 'active' then
        update public.loan_payments
        set status = 'voided', void_reason = v_req.reason, voided_at = now()
        where id = v_pay.id;

        if array_length(v_pay.paid_due_ids, 1) > 0 then
          update public.loan_interest_dues
          set status = 'unpaid', paid_payment_id = null
          where id = any(v_pay.paid_due_ids);
        end if;

        update public.contracts
        set remaining_principal = remaining_principal + v_pay.principal_paid,
            status = 'active',
            updated_at = now()
        where id = v_pay.contract_id;
      end if;

    elsif v_req.target_table = 'savings_transactions' then
      select * into v_stx from public.savings_transactions where id = v_req.target_id for update;
      if found and v_stx.status = 'active' then
        update public.savings_transactions
        set status = 'voided', void_reason = v_req.reason, voided_at = now()
        where id = v_stx.id;

        update public.members
        set savings_balance = greatest(0, savings_balance - v_stx.amount),
            updated_at = now()
        where id = v_stx.member_id;
      end if;

    elsif v_req.target_table = 'cremation_payments' then
      update public.cremation_payments
      set status = 'voided', void_reason = v_req.reason, voided_at = now()
      where id = v_req.target_id and status = 'active';

    elsif v_req.target_table = 'contracts' then
      select count(*) into v_has_active_pay from public.loan_payments where contract_id = v_req.target_id and status = 'active';
      if v_has_active_pay > 0 then
        raise exception 'ไม่สามารถยกเลิกสัญญาได้ เนื่องจากยังมีรายการรับชำระที่ใช้งานอยู่ กรุณายกเลิกรายการรับชำระก่อน';
      end if;
      update public.contracts
      set status = 'voided', remaining_principal = 0, void_reason = v_req.reason, voided_at = now(), updated_at = now()
      where id = v_req.target_id and status <> 'voided';
      update public.loan_interest_dues set status = 'voided' where contract_id = v_req.target_id and status = 'unpaid';
    end if;
  end if;

  update public.void_requests
  set status = p_decision, reviewed_by = auth.uid(), review_note = coalesce(p_review_note, ''), reviewed_at = now()
  where id = p_void_id;
end;
$$;

-- ----------------------------------------------------------------------------
-- 10. ENABLE ROW LEVEL SECURITY (RLS) ON EVERY TABLE
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.loan_types enable row level security;
alter table public.system_settings enable row level security;
alter table public.business_days enable row level security;
alter table public.members enable row level security;
alter table public.contracts enable row level security;
alter table public.contract_guarantors enable row level security;
alter table public.contract_transfers enable row level security;
alter table public.loan_requests enable row level security;
alter table public.loan_interest_dues enable row level security;
alter table public.loan_payments enable row level security;
alter table public.savings_transactions enable row level security;
alter table public.cremation_payments enable row level security;
alter table public.partial_withdrawal_requests enable row level security;
alter table public.resignation_settlements enable row level security;
alter table public.void_requests enable row level security;
alter table public.audit_logs enable row level security;

-- Helper: authenticated staff must have a profile row
-- profiles
drop policy if exists "profiles_select_auth" on public.profiles;
create policy "profiles_select_auth" on public.profiles for select to authenticated using (true);
drop policy if exists "profiles_update_self_or_dev" on public.profiles;
create policy "profiles_update_self_or_dev" on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_dev_manager())
  with check (id = auth.uid() or public.is_dev_manager());

-- user_roles
drop policy if exists "user_roles_select_auth" on public.user_roles;
create policy "user_roles_select_auth" on public.user_roles for select to authenticated using (true);
drop policy if exists "user_roles_manage_dev" on public.user_roles;
drop policy if exists "user_roles_insert_dev" on public.user_roles;
create policy "user_roles_insert_dev" on public.user_roles for insert to authenticated
  with check (public.is_dev_manager());
drop policy if exists "user_roles_update_dev" on public.user_roles;
create policy "user_roles_update_dev" on public.user_roles for update to authenticated
  using (public.is_dev_manager()) with check (public.is_dev_manager());
drop policy if exists "user_roles_delete_dev" on public.user_roles;
create policy "user_roles_delete_dev" on public.user_roles for delete to authenticated
  using (public.is_dev_manager());

-- loan_types & system_settings
drop policy if exists "loan_types_select_auth" on public.loan_types;
create policy "loan_types_select_auth" on public.loan_types for select to authenticated using (true);
drop policy if exists "loan_types_manage_dev" on public.loan_types;
create policy "loan_types_manage_dev" on public.loan_types for all to authenticated
  using (public.is_dev_manager()) with check (public.is_dev_manager());

drop policy if exists "settings_select_auth" on public.system_settings;
create policy "settings_select_auth" on public.system_settings for select to authenticated using (true);
drop policy if exists "settings_manage_dev" on public.system_settings;
create policy "settings_manage_dev" on public.system_settings for all to authenticated
  using (public.is_dev_manager()) with check (public.is_dev_manager());

-- business_days
drop policy if exists "bdays_select_auth" on public.business_days;
create policy "bdays_select_auth" on public.business_days for select to authenticated using (true);
drop policy if exists "bdays_manage_dev" on public.business_days;
create policy "bdays_manage_dev" on public.business_days for all to authenticated
  using (public.is_dev_manager()) with check (public.is_dev_manager());

-- members (all authenticated can read & update info; only credit/treasurer/president/dev can insert)
drop policy if exists "members_select_auth" on public.members;
create policy "members_select_auth" on public.members for select to authenticated using (true);
drop policy if exists "members_insert_mgr" on public.members;
create policy "members_insert_mgr" on public.members for insert to authenticated
  with check (public.is_member_manager());
drop policy if exists "members_update_auth" on public.members;
create policy "members_update_auth" on public.members for update to authenticated
  using (auth.uid() is not null) with check (auth.uid() is not null);

-- contracts (executives, credit, dev see all; loan officers see their own; all auth can read for guarantor checks)
drop policy if exists "contracts_select_auth" on public.contracts;
create policy "contracts_select_auth" on public.contracts for select to authenticated using (true);
drop policy if exists "contracts_insert_loan_or_dev" on public.contracts;
create policy "contracts_insert_loan_or_dev" on public.contracts for insert to authenticated
  with check (public.is_dev_manager() or public.has_role('president') or (public.is_loan_officer() and officer_id = auth.uid()));
drop policy if exists "contracts_update_dev_or_owner" on public.contracts;
create policy "contracts_update_dev_or_owner" on public.contracts for update to authenticated
  using (public.is_dev_manager() or public.has_role('credit') or officer_id = auth.uid())
  with check (public.is_dev_manager() or public.has_role('credit') or officer_id = auth.uid());

-- contract_guarantors
drop policy if exists "guarantors_select_auth" on public.contract_guarantors;
create policy "guarantors_select_auth" on public.contract_guarantors for select to authenticated using (true);
drop policy if exists "guarantors_insert_auth" on public.contract_guarantors;
create policy "guarantors_insert_auth" on public.contract_guarantors for insert to authenticated
  with check (public.is_dev_manager() or public.has_any_role(array['credit','president','loan_general','loan_emergency','loan_rubber_durian']::public.app_role[]));

-- contract_transfers
drop policy if exists "transfers_select_auth" on public.contract_transfers;
create policy "transfers_select_auth" on public.contract_transfers for select to authenticated using (true);
drop policy if exists "transfers_insert_credit_dev" on public.contract_transfers;
create policy "transfers_insert_credit_dev" on public.contract_transfers for insert to authenticated
  with check (public.has_any_role(array['credit','dev_manager']::public.app_role[]));

-- loan_requests
drop policy if exists "loan_req_select_auth" on public.loan_requests;
create policy "loan_req_select_auth" on public.loan_requests for select to authenticated
  using (public.is_executive() or public.has_role('credit') or created_by = auth.uid() or assigned_officer_id = auth.uid());
drop policy if exists "loan_req_insert_credit" on public.loan_requests;
create policy "loan_req_insert_credit" on public.loan_requests for insert to authenticated
  with check (public.has_any_role(array['credit','dev_manager']::public.app_role[]));
drop policy if exists "loan_req_update_pres" on public.loan_requests;
create policy "loan_req_update_pres" on public.loan_requests for update to authenticated
  using (public.has_role('president') or public.is_dev_manager() or (public.has_role('credit') and status = 'returned'))
  with check (public.has_role('president') or public.is_dev_manager() or public.has_role('credit'));

-- loan_interest_dues
drop policy if exists "dues_select_auth" on public.loan_interest_dues;
create policy "dues_select_auth" on public.loan_interest_dues for select to authenticated using (true);
drop policy if exists "dues_manage_dev" on public.loan_interest_dues;
create policy "dues_manage_dev" on public.loan_interest_dues for all to authenticated
  using (public.is_dev_manager()) with check (public.is_dev_manager());

-- loan_payments (officers see own; executives/credit/dev see all)
drop policy if exists "loan_pay_select" on public.loan_payments;
create policy "loan_pay_select" on public.loan_payments for select to authenticated
  using (public.is_executive() or officer_id = auth.uid() or created_by = auth.uid());
drop policy if exists "loan_pay_insert_owner_or_dev" on public.loan_payments;
create policy "loan_pay_insert_owner_or_dev" on public.loan_payments for insert to authenticated
  with check (public.is_dev_manager() or officer_id = auth.uid());

-- savings_transactions (officers see own; executives/dev see all)
drop policy if exists "savings_select" on public.savings_transactions;
create policy "savings_select" on public.savings_transactions for select to authenticated
  using (public.is_executive() or officer_id = auth.uid() or created_by = auth.uid());
drop policy if exists "savings_insert_owner_or_dev" on public.savings_transactions;
create policy "savings_insert_owner_or_dev" on public.savings_transactions for insert to authenticated
  with check (public.is_dev_manager() or officer_id = auth.uid());

-- cremation_payments
drop policy if exists "cremation_select" on public.cremation_payments;
create policy "cremation_select" on public.cremation_payments for select to authenticated
  using (public.is_executive() or officer_id = auth.uid() or public.has_role('savings'));
drop policy if exists "cremation_insert_owner_or_dev" on public.cremation_payments;
create policy "cremation_insert_owner_or_dev" on public.cremation_payments for insert to authenticated
  with check (public.is_dev_manager() or officer_id = auth.uid());

-- partial_withdrawal_requests
drop policy if exists "pw_select" on public.partial_withdrawal_requests;
create policy "pw_select" on public.partial_withdrawal_requests for select to authenticated
  using (public.is_executive() or public.has_role('savings') or requested_by = auth.uid());
drop policy if exists "pw_insert" on public.partial_withdrawal_requests;
create policy "pw_insert" on public.partial_withdrawal_requests for insert to authenticated
  with check (public.has_any_role(array['savings','credit','treasurer','president','dev_manager']::public.app_role[]));

-- resignation_settlements
drop policy if exists "resign_select" on public.resignation_settlements;
create policy "resign_select" on public.resignation_settlements for select to authenticated
  using (public.is_executive() or public.is_member_manager());

-- void_requests (all staff can request; dev_manager sees all; requester sees own)
drop policy if exists "void_select" on public.void_requests;
create policy "void_select" on public.void_requests for select to authenticated
  using (public.is_dev_manager() or requested_by = auth.uid());
drop policy if exists "void_insert_auth" on public.void_requests;
create policy "void_insert_auth" on public.void_requests for insert to authenticated
  with check (requested_by = auth.uid());

-- audit_logs (read-only for dev_manager, president, accountant)
drop policy if exists "audit_select_exec" on public.audit_logs;
create policy "audit_select_exec" on public.audit_logs for select to authenticated
  using (public.has_any_role(array['dev_manager','president','accountant']::public.app_role[]));


-- ----------------------------------------------------------------------------
-- 11. STORAGE BUCKET FOR PROFILE AVATARS (Exception-safe)
-- ----------------------------------------------------------------------------
do $$
begin
  insert into storage.buckets (id, name, public)
  values ('avatars', 'avatars', true)
  on conflict (id) do nothing;

  drop policy if exists "avatars_public_read" on storage.objects;
  create policy "avatars_public_read" on storage.objects for select using (bucket_id = 'avatars');
  drop policy if exists "avatars_auth_upload" on storage.objects;
  create policy "avatars_auth_upload" on storage.objects for insert to authenticated
    with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
  drop policy if exists "avatars_auth_update" on storage.objects;
  create policy "avatars_auth_update" on storage.objects for update to authenticated
    using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
exception when others then
  raise notice 'Skipped storage bucket setup: %', sqlerrm;
end $$;

-- ----------------------------------------------------------------------------
-- 12. EXPLICIT GRANTS, FALLBACK ROLE/PROFILE RPCS & SCHEMA CACHE RELOAD
-- ----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;
alter default privileges in schema public grant execute on functions to authenticated;

create or replace function public.get_my_roles()
returns setof public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.user_roles where user_id = auth.uid();
$$;

revoke all on function public.get_my_roles() from public, anon;
grant execute on function public.get_my_roles() to authenticated;

create or replace function public.get_my_profile()
returns setof public.profiles
language sql
stable
security definer
set search_path = public
as $$
  select * from public.profiles where id = auth.uid() limit 1;
$$;

revoke all on function public.get_my_profile() from public, anon;
grant execute on function public.get_my_profile() to authenticated;

create or replace function public.whoami()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'uid', auth.uid(),
    'db_role', auth.role(),
    'email', (select email from auth.users where id = auth.uid()),
    'roles', coalesce((select jsonb_agg(role) from public.user_roles where user_id = auth.uid()), '[]'::jsonb)
  );
$$;

revoke all on function public.whoami() from public, anon;
grant execute on function public.whoami() to authenticated;

-- Ensure seed rows exist
insert into public.loan_types (code, name_th, interest_rate_percent, required_role) values
  ('general',       'เงินกู้สามัญ',            1.000, 'loan_general'),
  ('emergency',     'เงินกู้ฉุกเฉิน',          1.200, 'loan_emergency'),
  ('rubber_durian', 'เงินกู้ไม้ยางพารา-ทุเรียน', 1.000, 'loan_rubber_durian')
on conflict (code) do nothing;

insert into public.system_settings (key, value, description) values
  ('group_name', '"กลุ่มออมทรัพย์เพื่อการผลิต บ้านพิตำ"', 'ชื่อกลุ่มออมทรัพย์'),
  ('share_unit_baht', '10', 'มูลค่าหุ้นละกี่บาท (10 บาท = 1 หุ้น)'),
  ('cremation_fee_per_death', '50', 'ค่าสวัสดิการฌาปนกิจต่อศพ (บาท)'),
  ('interest_rounding', '"ceil"', 'วิธีปัดเศษดอกเบี้ย: ปัดขึ้นเป็นบาทเต็ม'),
  ('contract_prefix', '"LN"', 'คำนำหน้าเลขที่สัญญา')
on conflict (key) do nothing;

-- Sync any missing profile rows for existing Auth users
insert into public.profiles (id, email, full_name)
select
  u.id,
  coalesce(u.email, ''),
  coalesce(nullif(u.raw_user_meta_data->>'full_name', ''), split_part(coalesce(u.email, 'admin'), '@', 1))
from auth.users u
on conflict (id) do nothing;

-- Bootstrap initial dev_manager if none exists yet
do $$
begin
  if not exists (select 1 from public.user_roles where role = 'dev_manager') then
    insert into public.user_roles (user_id, role)
    select id, 'dev_manager'::public.app_role
    from auth.users
    order by created_at asc
    limit 1
    on conflict do nothing;
  end if;
end $$;

notify pgrst, 'reload schema';
