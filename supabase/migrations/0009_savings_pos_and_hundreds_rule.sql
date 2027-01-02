-- ============================================================================
-- Phitamsaving Hub — ระบบ POS ฝ่ายสัจจะ & ฌาปนกิจ (0009)
-- 1) รองรับสถานะสมาชิก 'deceased' และบังคับกฎยอดฝาก/ส่งประจำหลักร้อย (% 100 = 0, >= 100)
-- 2) เพิ่มคอลัมน์ bundle_id, receipt_no, previous/new_monthly_pledge, fee_per_death_snapshot
-- 3) เพิ่ม Partial Unique Index กันฝากสัจจะซ้ำในรอบวันทำการเดียวกัน
-- 4) อัปเดต record_savings_deposit, update_monthly_pledge, settle_and_resign_member
-- 5) สร้าง record_savings_pos_bundle และ get_member_savings_pos_status (Atomic Bundle)
-- 6) อัปเดต approve_void_request ให้ย้อนคืน Bundle (สัจจะ + ฌาปนกิจ + ยอดประจำ ม.ค.) พร้อมกัน
-- รันซ้ำได้ปลอดภัย 100% (Idempotent) ผ่านระบบ 1-Click Auto Update
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) ปรับปรุง Constraint ของ public.members (status & monthly_savings_pledge)
-- ----------------------------------------------------------------------------
do $mig_members_chk$
declare
  r record;
begin
  -- ลบ check constraint เดิมของคอลัมน์ status (ไม่กระทบ cremation_status)
  for r in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    join pg_attribute att on att.attrelid = rel.oid and att.attnum = any(con.conkey)
    where nsp.nspname = 'public'
      and rel.relname = 'members'
      and con.contype = 'c'
      and array_length(con.conkey, 1) = 1
      and att.attname = 'status'
  loop
    execute format('alter table public.members drop constraint if exists %I;', r.conname);
  end loop;

  -- ลบ check constraint เดิมของคอลัมน์ monthly_savings_pledge
  for r in
    select distinct con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    join pg_attribute att on att.attrelid = rel.oid and att.attnum = any(con.conkey)
    where nsp.nspname = 'public'
      and rel.relname = 'members'
      and con.contype = 'c'
      and att.attname = 'monthly_savings_pledge'
  loop
    execute format('alter table public.members drop constraint if exists %I;', r.conname);
  end loop;
end
$mig_members_chk$;

alter table public.members
  add constraint members_status_chk
  check (status in ('active', 'resigned', 'deceased'));

alter table public.members
  alter column monthly_savings_pledge set default 100;

-- อัปเกรดแถวตั้งต้นที่ยังมียอดส่งประจำเป็น 0 (จากค่า default เดิมตอนนำเข้า 910 คน) ให้เป็นขั้นต่ำ 100 บาท
do $init_zero_pledge$
begin
  if exists (select 1 from public.members where monthly_savings_pledge = 0) then
    alter table public.members disable trigger user;
    begin
      update public.members
      set monthly_savings_pledge = 100
      where monthly_savings_pledge = 0;
    exception when others then
      alter table public.members enable trigger user;
      raise;
    end;
    alter table public.members enable trigger user;
  end if;
end
$init_zero_pledge$;

-- ใช้ NOT VALID เพื่อไม่ให้ migration ล้มเหลวหากมีข้อมูลเก่าที่ไม่ลงท้าย 00 ค้างอยู่ แต่บังคับเข้มงวดกับแถวใหม่และทุกการอัปเดต
alter table public.members
  add constraint members_monthly_savings_pledge_hundreds_chk
  check (
    monthly_savings_pledge >= 100
    and mod(monthly_savings_pledge::numeric, 100) = 0
  ) not valid;

-- ----------------------------------------------------------------------------
-- 2) เพิ่มคอลัมน์สำหรับ POS Bundle & Void Reversal และ Partial Unique Index
-- ----------------------------------------------------------------------------
alter table public.savings_transactions
  add column if not exists bundle_id uuid,
  add column if not exists receipt_no text,
  add column if not exists previous_monthly_pledge numeric(12,2),
  add column if not exists new_monthly_pledge numeric(12,2);

alter table public.cremation_payments
  add column if not exists bundle_id uuid,
  add column if not exists receipt_no text,
  add column if not exists fee_per_death_snapshot numeric(10,2);

create unique index if not exists uq_savings_deposit_active_member_day
  on public.savings_transactions (member_id, business_day_id)
  where tx_type = 'deposit' and status = 'active';

create index if not exists idx_savings_tx_bundle
  on public.savings_transactions (bundle_id)
  where bundle_id is not null;

create index if not exists idx_cremation_pay_bundle
  on public.cremation_payments (bundle_id)
  where bundle_id is not null;

-- ----------------------------------------------------------------------------
-- 3) อัปเดต RPC เดิมให้บังคับกฎหลักร้อยและกฎสัญญากู้คงค้าง
-- ----------------------------------------------------------------------------
create or replace function public.record_savings_deposit(
  p_member_id uuid,
  p_amount numeric,
  p_notes text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public
as $rec_sav_fn$
declare
  v_member public.members%rowtype;
  v_bday public.business_days%rowtype;
  v_tx_id uuid;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;

  select * into v_bday
  from public.business_days
  where status = 'open'
  order by business_date desc
  limit 1;

  if not found then
    raise exception 'ยังไม่มีรอบวันทำการที่เปิดอยู่';
  end if;

  select * into v_member
  from public.members
  where id = p_member_id
  for update;

  if not found then
    raise exception 'ไม่พบสมาชิก';
  end if;
  if v_member.status = 'deceased' then
    raise exception 'สมาชิกเสียชีวิตแล้ว ไม่สามารถรับชำระได้';
  end if;
  if v_member.status <> 'active' then
    raise exception 'สมาชิกไม่ได้อยู่ในสถานะปกติ';
  end if;

  if (v_member.savings_officer_id is distinct from auth.uid()) and not public.is_dev_manager() then
    raise exception 'เฉพาะเจ้าหน้าที่สัจจะผู้ดูแลสมาชิกคนเดิมเท่านั้นที่รับฝากได้';
  end if;

  if exists (
    select 1
    from public.savings_transactions
    where member_id = p_member_id
      and business_day_id = v_bday.id
      and tx_type = 'deposit'
      and status = 'active'
  ) then
    raise exception 'สมาชิกรายนี้ฝากสัจจะในรอบวันทำการนี้ไปแล้ว';
  end if;

  if p_amount is null
     or p_amount < 100
     or trunc(p_amount) <> p_amount
     or mod(p_amount, 100) <> 0 then
    raise exception 'ยอดฝากสัจจะต้องเป็นจำนวนเต็มหลักร้อย ขั้นต่ำ 100 บาท (ลงท้ายด้วย 00)';
  end if;

  insert into public.savings_transactions (
    member_id, business_day_id, officer_id, tx_type, amount, tx_date, status, notes, created_by
  ) values (
    p_member_id,
    v_bday.id,
    coalesce(v_member.savings_officer_id, auth.uid()),
    'deposit',
    p_amount,
    v_bday.business_date,
    'active',
    coalesce(p_notes, ''),
    auth.uid()
  ) returning id into v_tx_id;

  update public.members
  set savings_balance = savings_balance + p_amount,
      updated_at = now()
  where id = p_member_id;

  return v_tx_id;
end;
$rec_sav_fn$;

revoke all on function public.record_savings_deposit(uuid, numeric, text) from public, anon;
grant execute on function public.record_savings_deposit(uuid, numeric, text) to authenticated;

create or replace function public.update_monthly_pledge(
  p_member_id uuid,
  p_new_pledge numeric
)
returns void
language plpgsql
security definer
set search_path = public
as $upd_pledge_fn$
declare
  v_member public.members%rowtype;
  v_bday public.business_days%rowtype;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;

  select * into v_bday
  from public.business_days
  where status = 'open'
  order by business_date desc
  limit 1;

  if not found then
    raise exception 'ยังไม่มีรอบวันทำการที่เปิดอยู่';
  end if;

  if v_bday.month <> 1 and not public.is_dev_manager() then
    raise exception 'สามารถปรับยอดเงินฝากสัจจะประจำเดือนได้เฉพาะวันทำการเดือนมกราคมเท่านั้น';
  end if;

  if p_new_pledge is null
     or p_new_pledge < 100
     or trunc(p_new_pledge) <> p_new_pledge
     or mod(p_new_pledge, 100) <> 0 then
    raise exception 'ยอดส่งสัจจะประจำเดือนต้องเป็นจำนวนเต็มหลักร้อย ขั้นต่ำ 100 บาท (ลงท้ายด้วย 00)';
  end if;

  select * into v_member
  from public.members
  where id = p_member_id
  for update;

  if not found then
    raise exception 'ไม่พบสมาชิก';
  end if;
  if v_member.status <> 'active' then
    raise exception 'สมาชิกไม่ได้อยู่ในสถานะปกติ';
  end if;

  if (v_member.savings_officer_id is distinct from auth.uid()) and not public.is_dev_manager() then
    raise exception 'ไม่มีสิทธิ์แก้ไขสมาชิกของเจ้าหน้าที่คนอื่น';
  end if;

  if exists (
    select 1
    from public.contracts
    where member_id = p_member_id
      and status = 'active'
      and remaining_principal > 0
  ) and p_new_pledge < v_member.monthly_savings_pledge then
    raise exception 'สมาชิกมีสัญญาเงินกู้คงค้าง ไม่สามารถลดยอดส่งประจำต่ำกว่าเดิม (% บาท) ได้',
      v_member.monthly_savings_pledge;
  end if;

  update public.members
  set monthly_savings_pledge = p_new_pledge,
      updated_at = now()
  where id = p_member_id;
end;
$upd_pledge_fn$;

revoke all on function public.update_monthly_pledge(uuid, numeric) from public, anon;
grant execute on function public.update_monthly_pledge(uuid, numeric) to authenticated;

-- อัปเดต settle_and_resign_member ให้สอดคล้องกับ constraint monthly_savings_pledge >= 100
create or replace function public.settle_and_resign_member(
  p_member_id uuid,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $resign_fn$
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
  if not found or v_member.status <> 'active' then
    raise exception 'ไม่พบสมาชิกหรือไม่ได้อยู่ในสถานะปกติ';
  end if;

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
  set savings_balance = 0,
      monthly_savings_pledge = greatest(100, ceil(greatest(monthly_savings_pledge, 100) / 100.0) * 100),
      status = 'resigned',
      resigned_at = now(),
      updated_at = now()
  where id = p_member_id;

  return jsonb_build_object(
    'savings_before', v_member.savings_balance,
    'debt_deducted', v_debt,
    'interest_deducted', v_unpaid_interest,
    'refund_amount', v_refund
  );
end;
$resign_fn$;

revoke all on function public.settle_and_resign_member(uuid, text) from public, anon;
grant execute on function public.settle_and_resign_member(uuid, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 4) Helper RPC อ่านสถานะสมาชิกสำหรับหน้า POS ฝ่ายสัจจะแบบ Real-Time
-- ----------------------------------------------------------------------------
create or replace function public.get_member_savings_pos_status(
  p_member_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $pos_status_fn$
declare
  v_bday public.business_days%rowtype;
  v_has_open_bday boolean := false;
  v_paid_tx record;
  v_has_paid boolean := false;
  v_paid_receipt text := null;
  v_active_loan_count int := 0;
  v_missed_count int := 0;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;

  select * into v_bday
  from public.business_days
  where status = 'open'
  order by business_date desc
  limit 1;
  v_has_open_bday := found;

  if v_has_open_bday then
    select id, receipt_no
    into v_paid_tx
    from public.savings_transactions
    where member_id = p_member_id
      and business_day_id = v_bday.id
      and tx_type = 'deposit'
      and status = 'active'
    limit 1;

    if found then
      v_has_paid := true;
      v_paid_receipt := coalesce(
        nullif(v_paid_tx.receipt_no, ''),
        'SV-' || upper(left(replace(v_paid_tx.id::text, '-', ''), 8))
      );
    end if;
  end if;

  select count(*)::int
  into v_active_loan_count
  from public.contracts
  where member_id = p_member_id
    and status = 'active'
    and remaining_principal > 0;

  select count(*)::int
  into v_missed_count
  from public.business_days bd
  where bd.status = 'closed'
    and not exists (
      select 1
      from public.savings_transactions st
      where st.member_id = p_member_id
        and st.business_day_id = bd.id
        and st.tx_type = 'deposit'
        and st.status = 'active'
    );

  return jsonb_build_object(
    'has_paid_this_session', v_has_paid,
    'paid_receipt_no', v_paid_receipt,
    'has_active_loan', (v_active_loan_count > 0),
    'active_loan_count', v_active_loan_count,
    'missed_closed_days_count', v_missed_count
  );
end;
$pos_status_fn$;

revoke all on function public.get_member_savings_pos_status(uuid) from public, anon;
grant execute on function public.get_member_savings_pos_status(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 5) Atomic RPC: record_savings_pos_bundle (สัจจะ + ฌาปนกิจ + ปรับยอด ม.ค. ในบิลเดียว)
-- ----------------------------------------------------------------------------
create or replace function public.record_savings_pos_bundle(
  p_member_id uuid,
  p_savings_amount numeric,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $pos_bundle_fn$
declare
  v_bday public.business_days%rowtype;
  v_member public.members%rowtype;
  v_has_active_loan boolean := false;
  v_prev_pledge numeric(12,2);
  v_pledge_changed boolean := false;
  v_bundle_id uuid := gen_random_uuid();
  v_prefix text;
  v_seq int;
  v_receipt_no text;
  v_officer_id uuid;
  v_savings_tx_id uuid;
  v_cremation_payment_id uuid := null;
  v_cremation_deaths int := 0;
  v_cremation_fee numeric(10,2) := 0;
  v_cremation_amount numeric(14,2) := 0;
  v_new_balance numeric(14,2);
  v_new_shares int;
  v_effective_pledge numeric(12,2);
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;

  -- 1. ตรวจรอบวันทำการที่เปิดอยู่
  select * into v_bday
  from public.business_days
  where status = 'open'
  order by business_date desc
  limit 1;

  if not found then
    raise exception 'ยังไม่มีรอบวันทำการที่เปิดอยู่';
  end if;

  -- 2. ล็อกแถวสมาชิกและตรวจสิทธิ์/สถานะ
  select * into v_member
  from public.members
  where id = p_member_id
  for update;

  if not found then
    raise exception 'ไม่พบข้อมูลสมาชิก';
  end if;

  if (v_member.savings_officer_id is distinct from auth.uid()) and not public.is_dev_manager() then
    raise exception 'เฉพาะเจ้าหน้าที่ผู้ดูแลสมาชิกคนนี้ หรือ DevManager เท่านั้นที่รับชำระได้';
  end if;

  if v_member.status = 'deceased' then
    raise exception 'สมาชิกเสียชีวิตแล้ว ไม่สามารถรับชำระได้';
  end if;
  if v_member.status = 'resigned' then
    raise exception 'สมาชิกลาออกแล้ว ไม่สามารถรับชำระได้';
  end if;
  if v_member.status <> 'active' then
    raise exception 'สถานะสมาชิกไม่ปกติ ไม่สามารถรับชำระได้';
  end if;

  -- 3. ตรวจกันจ่ายซ้ำในรอบวันทำการเดียวกัน
  if exists (
    select 1
    from public.savings_transactions
    where member_id = p_member_id
      and business_day_id = v_bday.id
      and tx_type = 'deposit'
      and status = 'active'
  ) then
    raise exception 'สมาชิกรายนี้ชำระเงินสัจจะในรอบวันทำการนี้ไปแล้ว';
  end if;

  -- 4. ตรวจกฎหลักร้อย (จำนวนเต็ม >= 100 และลงท้ายด้วย 00)
  if p_savings_amount is null
     or p_savings_amount < 100
     or trunc(p_savings_amount) <> p_savings_amount
     or mod(p_savings_amount, 100) <> 0 then
    raise exception 'ยอดฝากสัจจะต้องเป็นจำนวนเต็มหลักร้อย ขั้นต่ำ 100 บาท (ลงท้ายด้วย 00)';
  end if;

  -- 5. ตรวจกฎเดือนมกราคม (January Adjustment Policy)
  v_prev_pledge := v_member.monthly_savings_pledge;

  if v_bday.month <> 1 then
    if p_savings_amount <> v_prev_pledge then
      raise exception 'รอบเดือนกุมภาพันธ์–ธันวาคม ต้องฝากตามยอดส่งประจำ (% บาท) เท่านั้น',
        v_prev_pledge;
    end if;
    v_pledge_changed := false;
  else
    v_has_active_loan := exists (
      select 1
      from public.contracts
      where member_id = p_member_id
        and status = 'active'
        and remaining_principal > 0
    );

    if v_has_active_loan and p_savings_amount < v_prev_pledge then
      raise exception 'สมาชิกมีสัญญาเงินกู้คงค้าง เดือนมกราคมเพิ่มยอดได้เท่านั้น (ขั้นต่ำ % บาท)',
        v_prev_pledge;
    end if;

    if p_savings_amount < 100 then
      raise exception 'ยอดฝากสัจจะขั้นต่ำ 100 บาท';
    end if;

    v_pledge_changed := (p_savings_amount <> v_prev_pledge);
  end if;

  -- 6. สร้างเลขที่ใบเสร็จ SV-<YY_BE><MM>-<4-digit-seq> แบบป้องกันชนกัน
  v_prefix := 'SV-' || right(v_bday.year_be::text, 2) || lpad(v_bday.month::text, 2, '0') || '-';
  perform pg_advisory_xact_lock(hashtext('savings_receipt_' || v_prefix));

  select coalesce(max(
    nullif(substring(receipt_no from '^SV-\d{4}-(\d+)$'), '')::int
  ), 0) + 1
  into v_seq
  from public.savings_transactions
  where receipt_no like v_prefix || '%';

  v_receipt_no := v_prefix || lpad(v_seq::text, 4, '0');
  v_officer_id := coalesce(v_member.savings_officer_id, auth.uid());

  -- 7. บันทึกรายการฝากสัจจะ และอัปเดตยอดสะสม + ยอดส่งประจำใหม่ (กรณีเปลี่ยนในเดือน ม.ค.)
  insert into public.savings_transactions (
    member_id,
    business_day_id,
    officer_id,
    tx_type,
    amount,
    tx_date,
    status,
    notes,
    created_by,
    bundle_id,
    receipt_no,
    previous_monthly_pledge,
    new_monthly_pledge
  ) values (
    p_member_id,
    v_bday.id,
    v_officer_id,
    'deposit',
    p_savings_amount,
    v_bday.business_date,
    'active',
    coalesce(p_notes, ''),
    auth.uid(),
    v_bundle_id,
    v_receipt_no,
    case when v_pledge_changed then v_prev_pledge else null end,
    case when v_pledge_changed then p_savings_amount else null end
  )
  returning id into v_savings_tx_id;

  update public.members
  set savings_balance = savings_balance + p_savings_amount,
      monthly_savings_pledge = case
        when v_pledge_changed then p_savings_amount
        else monthly_savings_pledge
      end,
      updated_at = now()
  where id = p_member_id
  returning savings_balance, shares, monthly_savings_pledge
  into v_new_balance, v_new_shares, v_effective_pledge;

  -- 8. บังคับจ่ายคู่ฌาปนกิจในบิลเดียวกัน (เมื่อสมาชิกมีสิทธิ์ปกติและรอบนี้มีผู้เสียชีวิต > 0)
  v_cremation_fee := coalesce(v_bday.cremation_fee_per_death, 50);

  if v_member.cremation_status = 'active' and v_bday.cremation_deaths > 0 then
    if exists (
      select 1
      from public.cremation_payments
      where member_id = p_member_id
        and business_day_id = v_bday.id
        and status = 'active'
    ) then
      raise exception 'สมาชิกรายนี้มีรายการชำระฌาปนกิจในรอบวันทำการนี้แล้ว';
    end if;

    v_cremation_deaths := v_bday.cremation_deaths;
    v_cremation_amount := v_cremation_deaths * v_cremation_fee;

    insert into public.cremation_payments (
      member_id,
      business_day_id,
      officer_id,
      deaths_count,
      fee_per_death_snapshot,
      amount,
      payment_date,
      status,
      notes,
      created_by,
      bundle_id,
      receipt_no
    ) values (
      p_member_id,
      v_bday.id,
      v_officer_id,
      v_cremation_deaths,
      v_cremation_fee,
      v_cremation_amount,
      v_bday.business_date,
      'active',
      coalesce(p_notes, ''),
      auth.uid(),
      v_bundle_id,
      v_receipt_no
    )
    returning id into v_cremation_payment_id;
  end if;

  return jsonb_build_object(
    'receipt_no', v_receipt_no,
    'bundle_id', v_bundle_id,
    'savings_tx_id', v_savings_tx_id,
    'cremation_payment_id', v_cremation_payment_id,
    'savings_amount', p_savings_amount,
    'cremation_amount', v_cremation_amount,
    'cremation_deaths', v_cremation_deaths,
    'cremation_fee_per_death', v_cremation_fee,
    'total_amount', (p_savings_amount + v_cremation_amount),
    'new_savings_balance', v_new_balance,
    'new_shares', v_new_shares,
    'previous_monthly_pledge', v_prev_pledge,
    'new_monthly_pledge', v_effective_pledge,
    'pledge_changed', v_pledge_changed
  );
end;
$pos_bundle_fn$;

revoke all on function public.record_savings_pos_bundle(uuid, numeric, text) from public, anon;
grant execute on function public.record_savings_pos_bundle(uuid, numeric, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 6) อัปเดต approve_void_request รองรับ Atomic Bundle Reversal (สัจจะ + ฌาปนกิจ + ยอดประจำเดิม)
-- ----------------------------------------------------------------------------
create or replace function public.approve_void_request(
  p_void_id uuid,
  p_decision text, -- 'approved' | 'rejected'
  p_review_note text default ''
)
returns void
language plpgsql
security definer
set search_path = public
as $void_fn$
declare
  v_req public.void_requests%rowtype;
  v_pay public.loan_payments%rowtype;
  v_stx public.savings_transactions%rowtype;
  v_cp public.cremation_payments%rowtype;
  v_bundled_stx public.savings_transactions%rowtype;
  v_has_active_pay int;
  v_restored_pledge numeric(12,2);
begin
  if not public.is_dev_manager() then
    raise exception 'เฉพาะ DevManager เท่านั้นที่อนุมัติคำขอยกเลิก (Void) ได้';
  end if;

  select * into v_req
  from public.void_requests
  where id = p_void_id
  for update;

  if not found or v_req.status <> 'pending' then
    raise exception 'ไม่พบคำขอยกเลิกหรือคำขอถูกดำเนินการไปแล้ว';
  end if;

  if p_decision = 'approved' then
    if v_req.target_table = 'loan_payments' then
      select * into v_pay
      from public.loan_payments
      where id = v_req.target_id
      for update;

      if found and v_pay.status = 'active' then
        update public.loan_payments
        set status = 'voided',
            void_reason = v_req.reason,
            voided_at = now()
        where id = v_pay.id;

        if array_length(v_pay.paid_due_ids, 1) > 0 then
          update public.loan_interest_dues
          set status = 'unpaid',
              paid_payment_id = null
          where id = any(v_pay.paid_due_ids);
        end if;

        update public.contracts
        set remaining_principal = remaining_principal + v_pay.principal_paid,
            status = 'active',
            updated_at = now()
        where id = v_pay.contract_id;
      end if;

    elsif v_req.target_table = 'savings_transactions' then
      select * into v_stx
      from public.savings_transactions
      where id = v_req.target_id
      for update;

      if found and v_stx.status = 'active' then
        update public.savings_transactions
        set status = 'voided',
            void_reason = v_req.reason,
            voided_at = now()
        where id = v_stx.id;

        v_restored_pledge := case
          when v_stx.previous_monthly_pledge is not null
               and v_stx.previous_monthly_pledge >= 100
               and mod(v_stx.previous_monthly_pledge, 100) = 0
            then v_stx.previous_monthly_pledge
          when v_stx.previous_monthly_pledge is not null
            then greatest(100, ceil(v_stx.previous_monthly_pledge / 100.0) * 100)
          else null
        end;

        update public.members
        set savings_balance = greatest(0, savings_balance - v_stx.amount),
            monthly_savings_pledge = coalesce(v_restored_pledge, monthly_savings_pledge),
            updated_at = now()
        where id = v_stx.member_id;

        -- หากเป็นรายการ Bundle ให้ยกเลิกฌาปนกิจที่ผูก bundle_id เดียวกันพร้อมกันอัตโนมัติ
        if v_stx.bundle_id is not null then
          update public.cremation_payments
          set status = 'voided',
              void_reason = v_req.reason,
              voided_at = now()
          where bundle_id = v_stx.bundle_id
            and status = 'active';
        end if;
      end if;

    elsif v_req.target_table = 'cremation_payments' then
      select * into v_cp
      from public.cremation_payments
      where id = v_req.target_id
      for update;

      if found and v_cp.status = 'active' then
        update public.cremation_payments
        set status = 'voided',
            void_reason = v_req.reason,
            voided_at = now()
        where id = v_cp.id;

        -- หากผูก bundle_id เดียวกับรายการฝากสัจจะ ให้ยกเลิกและคืนยอดสัจจะ + ยอดส่งประจำเดิมพร้อมกัน
        if v_cp.bundle_id is not null then
          for v_bundled_stx in
            select *
            from public.savings_transactions
            where bundle_id = v_cp.bundle_id
              and status = 'active'
            for update
          loop
            update public.savings_transactions
            set status = 'voided',
                void_reason = v_req.reason,
                voided_at = now()
            where id = v_bundled_stx.id;

            v_restored_pledge := case
              when v_bundled_stx.previous_monthly_pledge is not null
                   and v_bundled_stx.previous_monthly_pledge >= 100
                   and mod(v_bundled_stx.previous_monthly_pledge, 100) = 0
                then v_bundled_stx.previous_monthly_pledge
              when v_bundled_stx.previous_monthly_pledge is not null
                then greatest(100, ceil(v_bundled_stx.previous_monthly_pledge / 100.0) * 100)
              else null
            end;

            update public.members
            set savings_balance = greatest(0, savings_balance - v_bundled_stx.amount),
                monthly_savings_pledge = coalesce(v_restored_pledge, monthly_savings_pledge),
                updated_at = now()
            where id = v_bundled_stx.member_id;
          end loop;
        end if;
      end if;

    elsif v_req.target_table = 'contracts' then
      select count(*) into v_has_active_pay
      from public.loan_payments
      where contract_id = v_req.target_id
        and status = 'active';

      if v_has_active_pay > 0 then
        raise exception 'ไม่สามารถยกเลิกสัญญาได้ เนื่องจากยังมีรายการรับชำระที่ใช้งานอยู่ กรุณายกเลิกรายการรับชำระก่อน';
      end if;

      update public.contracts
      set status = 'voided',
          remaining_principal = 0,
          void_reason = v_req.reason,
          voided_at = now(),
          updated_at = now()
      where id = v_req.target_id
        and status <> 'voided';

      update public.loan_interest_dues
      set status = 'voided'
      where contract_id = v_req.target_id
        and status = 'unpaid';
    end if;
  end if;

  update public.void_requests
  set status = p_decision,
      reviewed_by = auth.uid(),
      review_note = coalesce(p_review_note, ''),
      reviewed_at = now()
  where id = p_void_id;
end;
$void_fn$;

revoke all on function public.approve_void_request(uuid, text, text) from public, anon;
grant execute on function public.approve_void_request(uuid, text, text) to authenticated;

do $reload$
begin
  perform pg_notify('pgrst', 'reload schema');
end
$reload$;
