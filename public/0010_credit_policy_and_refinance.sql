-- ============================================================================
-- Phitamsaving Hub — ระเบียบสินเชื่อใหม่ & ระบบรีไฟแนนซ์ปิดสัญญาสามัญเดิมอัตโนมัติ (0010)
-- 1) ปิดการปล่อยกู้ใหม่ประเภทไม้ยางพารา-ทุเรียน (is_active = false โดยไม่ลบแถวเดิม)
-- 2) เพิ่มคอลัมน์หลักประกัน อนุมัติพิเศษ และข้อมูลหักกลบ Refinance บน loan_requests & contracts
-- 3) อัปเดต create_loan_request บังคับโควตา 1 สัญญา/ประเภท, กฎสัจจะ 100%, ผู้ค้ำ 2 คน,
--    เพดานฉุกเฉิน 50,000 บาท + หลักทรัพย์ค้ำประกัน และโหมด Refinance สัญญาสามัญเดิม
-- 4) อัปเดต review_loan_request ปิดสัญญาสามัญเดิมและเคลียร์ดอกเบี้ยค้าง/ผู้ค้ำเดิมแบบ Atomic
-- 5) อัปเดต approve_void_request คืนสถานะสัญญาสามัญเดิม งวดดอกเบี้ย และผู้ค้ำเดิมเมื่อ Void สัญญา Refinance
-- รันซ้ำได้ปลอดภัย 100% (Idempotent) ผ่านระบบ 1-Click Auto Update
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) ปิดการปล่อยกู้ใหม่ประเภททุเรียน-ไม้ยางพารา (คงแถวเดิมไว้เพื่อสัญญาเก่า/รายงาน)
-- ----------------------------------------------------------------------------
update public.loan_types
set is_active = false
where code = 'rubber_durian';

-- ----------------------------------------------------------------------------
-- 2) เพิ่มคอลัมน์บน public.loan_requests และ public.contracts
-- ----------------------------------------------------------------------------
alter table public.loan_requests
  add column if not exists requires_special_approval boolean not null default false,
  add column if not exists collateral_type text,
  add column if not exists collateral_ref_no text,
  add column if not exists collateral_description text,
  add column if not exists collateral_estimated_value numeric,
  add column if not exists refinance_contract_id uuid references public.contracts(id),
  add column if not exists refinance_payoff_principal numeric not null default 0,
  add column if not exists refinance_payoff_interest numeric not null default 0,
  add column if not exists net_disbursement_amount numeric;

alter table public.contracts
  add column if not exists requires_special_approval boolean not null default false,
  add column if not exists collateral_type text,
  add column if not exists collateral_ref_no text,
  add column if not exists collateral_description text,
  add column if not exists collateral_estimated_value numeric,
  add column if not exists refinance_contract_id uuid references public.contracts(id),
  add column if not exists refinance_payoff_principal numeric not null default 0,
  add column if not exists refinance_payoff_interest numeric not null default 0,
  add column if not exists net_disbursement_amount numeric,
  add column if not exists refinance_settled_due_ids uuid[] not null default '{}'::uuid[];

create index if not exists idx_loan_requests_refinance_contract_id
  on public.loan_requests (refinance_contract_id)
  where refinance_contract_id is not null;

create index if not exists idx_contracts_refinance_contract_id
  on public.contracts (refinance_contract_id)
  where refinance_contract_id is not null;

-- ----------------------------------------------------------------------------
-- 3) อัปเดต RPC create_loan_request (ลบ signature 6 พารามิเตอร์เดิมก่อนเพื่อไม่ให้ overload กำกวม)
-- ----------------------------------------------------------------------------
drop function if exists public.create_loan_request(uuid, text, numeric, uuid, uuid[], text);

create or replace function public.create_loan_request(
  p_member_id uuid,
  p_loan_type_code text,
  p_requested_amount numeric,
  p_assigned_officer_id uuid,
  p_guarantor_member_ids uuid[],
  p_purpose text default '',
  p_collateral_type text default null,
  p_collateral_ref_no text default null,
  p_collateral_description text default null,
  p_collateral_estimated_value numeric default null,
  p_refinance_contract_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $create_loan_req_fn$
declare
  v_req_id uuid;
  v_bday public.business_days%rowtype;
  v_loan_type public.loan_types%rowtype;
  v_member public.members%rowtype;
  v_old_contract public.contracts%rowtype;
  v_year_be int;
  v_req_no text;
  v_expected_contract_no text;
  v_savings numeric(14,2);
  v_debt numeric(14,2);
  v_cnt int;
  v_guarantee numeric(14,2);
  v_requires_special boolean := false;
  v_collateral_type text := null;
  v_collateral_ref_no text := null;
  v_collateral_description text := null;
  v_collateral_estimated_value numeric := null;
  v_refinance_id uuid := null;
  v_payoff_principal numeric := 0;
  v_payoff_interest numeric := 0;
  v_net_disbursement numeric := 0;
  v_guarantors uuid[] := '{}'::uuid[];
  v_raw_guarantor_count int := 0;
  v_active_guarantor_count int := 0;
  v_active_general_count int := 0;
begin
  if not public.has_any_role(array['credit', 'dev_manager']::public.app_role[]) then
    raise exception 'เฉพาะฝ่ายสินเชื่อ หรือ DevManager เท่านั้นที่สร้างคำขอสินเชื่อได้';
  end if;

  if coalesce(p_requested_amount, 0) <= 0 then
    raise exception 'จำนวนเงินขอกู้ต้องมากกว่า 0 บาท';
  end if;

  select * into v_loan_type
  from public.loan_types
  where code = p_loan_type_code;

  if not found then
    raise exception 'ไม่พบประเภทสินเชื่อที่ระบุ';
  end if;

  if not coalesce(v_loan_type.is_active, false) then
    raise exception 'ประเภทสินเชื่อ "%" ปิดการปล่อยกู้ใหม่แล้ว', v_loan_type.name_th;
  end if;

  if p_assigned_officer_id is null or not exists (
    select 1 from public.profiles
    where id = p_assigned_officer_id
      and is_active = true
  ) then
    raise exception 'กรุณาเลือกเจ้าหน้าที่ผู้ดูแลสัญญาที่ใช้งานอยู่';
  end if;

  select * into v_member
  from public.members
  where id = p_member_id;

  if not found then
    raise exception 'ไม่พบข้อมูลสมาชิก';
  end if;

  if v_member.status <> 'active' then
    raise exception 'สมาชิกเลขที่ % ไม่ได้อยู่ในสถานะปกติ ไม่สามารถยื่นขอกู้ได้', v_member.member_no;
  end if;

  select * into v_bday
  from public.business_days
  where status = 'open'
  order by business_date desc
  limit 1;

  if not found then
    raise exception 'ยังไม่มีรอบวันทำการที่เปิดอยู่ กรุณาติดต่อ DevManager เพื่อเปิดรอบวันทำการก่อนยื่นคำขอ';
  end if;

  if exists (
    select 1 from public.loan_requests
    where member_id = p_member_id
      and status = 'pending'
  ) then
    raise exception 'สมาชิกเลขที่ % มีคำขอสินเชื่อที่รออนุมัติอยู่แล้ว กรุณาพิจารณาคำขอเดิมก่อน', v_member.member_no;
  end if;

  v_expected_contract_no := public.format_contract_no(v_member.member_no, v_bday.month, v_bday.year_be);
  if exists (
    select 1 from public.contracts
    where contract_no = v_expected_contract_no
      and status <> 'voided'
  ) then
    raise exception 'สมาชิกเลขที่ % มีสัญญาเงินกู้ในรอบเดือนนี้แล้ว (เลขสัญญา %) — กู้ได้ไม่เกิน 1 สัญญาต่อเดือน',
      v_member.member_no, v_expected_contract_no;
  end if;

  -- ==========================================================================
  -- ตรวจสอบตามประเภทสินเชื่อ
  -- ==========================================================================
  if p_loan_type_code = 'general' then
    select count(*) into v_active_general_count
    from public.contracts
    where member_id = p_member_id
      and loan_type_code = 'general'
      and status = 'active';

    if v_active_general_count > 0 then
      if p_refinance_contract_id is null then
        raise exception 'สมาชิกมีสัญญาสามัญอยู่แล้ว ต้องทำสัญญาวงเงินใหม่เพื่อปิดสัญญาเดิม';
      end if;

      select * into v_old_contract
      from public.contracts
      where id = p_refinance_contract_id
        and member_id = p_member_id
        and loan_type_code = 'general'
        and status = 'active';

      if not found then
        raise exception 'สมาชิกมีสัญญาสามัญอยู่แล้ว ต้องทำสัญญาวงเงินใหม่เพื่อปิดสัญญาเดิม';
      end if;

      if v_active_general_count > 1 then
        raise exception 'สมาชิกมีสัญญาสามัญคงค้างมากกว่า 1 สัญญา กรุณาชำระปิดสัญญาเดิมให้เหลือ 1 สัญญาก่อนทำรีไฟแนนซ์';
      end if;

      v_refinance_id := v_old_contract.id;
      v_payoff_principal := coalesce(v_old_contract.remaining_principal, 0);

      select coalesce(sum(amount_due), 0)
      into v_payoff_interest
      from public.loan_interest_dues
      where contract_id = v_old_contract.id
        and status = 'unpaid';

      if p_requested_amount <= (v_payoff_principal + v_payoff_interest) then
        raise exception 'วงเงินสัญญาใหม่ต้องมากกว่ายอดหักปิดสัญญาเดิมรวมดอกเบี้ยค้าง (% บาท) เพื่อให้มียอดรับเงินสดสุทธิมากกว่า 0 บาท',
          (v_payoff_principal + v_payoff_interest);
      end if;
    else
      v_refinance_id := null;
      v_payoff_principal := 0;
      v_payoff_interest := 0;
    end if;

    v_net_disbursement := p_requested_amount - v_payoff_principal - v_payoff_interest;

    -- เทียบวงเงินสัญญาใหม่กับสัจจะสะสม (แยกจากหนี้ฉุกเฉิน)
    if p_requested_amount <= coalesce(v_member.savings_balance, 0) then
      v_requires_special := false;
      v_collateral_type := 'savings_book';
      v_collateral_ref_no := null;
      v_collateral_description := 'สมุดเงินฝากสัจจะสมาชิก';
      v_collateral_estimated_value := null;
      v_guarantors := '{}'::uuid[];
    else
      v_requires_special := true;
      v_collateral_type := 'guarantors_special';
      v_collateral_ref_no := null;
      v_collateral_description := null;
      v_collateral_estimated_value := null;

      v_raw_guarantor_count := coalesce(cardinality(p_guarantor_member_ids), 0);

      select coalesce(array_agg(gid order by first_ord), '{}'::uuid[])
      into v_guarantors
      from (
        select g as gid, min(ord) as first_ord
        from unnest(coalesce(p_guarantor_member_ids, '{}'::uuid[])) with ordinality as u(g, ord)
        where g is not null
        group by g
      ) dedup;

      if v_raw_guarantor_count <> 2 or coalesce(cardinality(v_guarantors), 0) <> 2 then
        raise exception 'สินเชื่อสามัญเกินวงเงินสัจจะ ต้องมีผู้ค้ำประกันไม่ซ้ำกันครบ 2 คน';
      end if;

      if p_member_id = any(v_guarantors) then
        raise exception 'ผู้ขอกู้ไม่สามารถเป็นผู้ค้ำประกันสัญญาของตนเองได้';
      end if;

      select count(*) into v_active_guarantor_count
      from public.members
      where id = any(v_guarantors)
        and status = 'active';

      if v_active_guarantor_count <> 2 then
        raise exception 'ผู้ค้ำประกันทั้ง 2 คนต้องเป็นสมาชิกที่มีสถานะปกติ';
      end if;
    end if;

  elsif p_loan_type_code = 'emergency' then
    if exists (
      select 1 from public.contracts
      where member_id = p_member_id
        and loan_type_code = 'emergency'
        and status = 'active'
    ) then
      raise exception 'สมาชิกมีสัญญาฉุกเฉินค้างอยู่แล้ว (กู้ได้ครั้งละ 1 สัญญา)';
    end if;

    if p_requested_amount > 50000 then
      raise exception 'สินเชื่อฉุกเฉินวงเงินไม่เกิน 50,000 บาท';
    end if;

    v_collateral_type := trim(coalesce(p_collateral_type, ''));
    v_collateral_description := trim(coalesce(p_collateral_description, ''));

    if v_collateral_type = '' or v_collateral_type in ('savings_book', 'guarantors_special') then
      raise exception 'สินเชื่อฉุกเฉินต้องระบุประเภทหลักทรัพย์ค้ำประกัน';
    end if;

    if v_collateral_description = '' then
      raise exception 'สินเชื่อฉุกเฉินต้องระบุรายละเอียดหลักทรัพย์ค้ำประกัน';
    end if;

    if p_collateral_estimated_value is not null and p_collateral_estimated_value < 0 then
      raise exception 'มูลค่าประเมินหลักทรัพย์ต้องไม่ติดลบ';
    end if;

    v_requires_special := false;
    v_guarantors := '{}'::uuid[];
    v_refinance_id := null;
    v_payoff_principal := 0;
    v_payoff_interest := 0;
    v_net_disbursement := p_requested_amount;
    v_collateral_ref_no := nullif(trim(coalesce(p_collateral_ref_no, '')), '');
    v_collateral_estimated_value := p_collateral_estimated_value;

  else
    raise exception 'ไม่รองรับการสร้างคำขอสำหรับประเภทสินเชื่อนี้ (%)', p_loan_type_code;
  end if;

  v_year_be := v_bday.year_be;
  v_req_no := public.next_request_no(v_year_be);

  select savings_balance, total_active_debt, active_contract_count
  into v_savings, v_debt, v_cnt
  from public.v_member_debt_summary
  where member_id = p_member_id;

  select coalesce(sum(effective_liability), 0)
  into v_guarantee
  from public.v_guarantor_liabilities
  where guarantor_member_id = p_member_id;

  insert into public.loan_requests (
    request_no,
    member_id,
    loan_type_code,
    requested_amount,
    assigned_officer_id,
    guarantor_member_ids,
    purpose,
    snapshot_savings,
    snapshot_active_debt,
    snapshot_active_contracts,
    snapshot_guarantee_liability,
    requires_special_approval,
    collateral_type,
    collateral_ref_no,
    collateral_description,
    collateral_estimated_value,
    refinance_contract_id,
    refinance_payoff_principal,
    refinance_payoff_interest,
    net_disbursement_amount,
    status,
    created_by
  ) values (
    v_req_no,
    p_member_id,
    p_loan_type_code,
    p_requested_amount,
    p_assigned_officer_id,
    v_guarantors,
    coalesce(p_purpose, ''),
    coalesce(v_savings, v_member.savings_balance, 0),
    coalesce(v_debt, 0),
    coalesce(v_cnt, 0),
    coalesce(v_guarantee, 0),
    v_requires_special,
    v_collateral_type,
    v_collateral_ref_no,
    v_collateral_description,
    v_collateral_estimated_value,
    v_refinance_id,
    v_payoff_principal,
    v_payoff_interest,
    v_net_disbursement,
    'pending',
    auth.uid()
  ) returning id into v_req_id;

  return v_req_id;
end;
$create_loan_req_fn$;

revoke all on function public.create_loan_request(uuid, text, numeric, uuid, uuid[], text, text, text, text, numeric, uuid) from public, anon;
grant execute on function public.create_loan_request(uuid, text, numeric, uuid, uuid[], text, text, text, text, numeric, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 4) อัปเดต RPC review_loan_request รองรับปิดสัญญาสามัญเดิมแบบ Atomic เมื่ออนุมัติ Refinance
-- ----------------------------------------------------------------------------
create or replace function public.review_loan_request(
  p_request_id uuid,
  p_decision text, -- 'approved' | 'rejected' | 'returned'
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $review_loan_req_fn$
declare
  v_req public.loan_requests%rowtype;
  v_loan_type public.loan_types%rowtype;
  v_bday public.business_days%rowtype;
  v_member public.members%rowtype;
  v_old_contract public.contracts%rowtype;
  v_contract_no text;
  v_contract_id uuid;
  v_gid uuid;
  v_actual_payoff_principal numeric := 0;
  v_actual_payoff_interest numeric := 0;
  v_actual_net_disbursement numeric := null;
  v_settled_due_ids uuid[] := '{}'::uuid[];
begin
  if not public.has_role('president') then
    raise exception 'เฉพาะประธานเท่านั้นที่มีสิทธิ์อนุมัติ/ปฏิเสธคำขอสินเชื่อ';
  end if;

  select * into v_req
  from public.loan_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'ไม่พบคำขอสินเชื่อ';
  end if;

  if v_req.status <> 'pending' then
    raise exception 'คำขอนี้ถูกดำเนินการไปแล้ว';
  end if;

  if p_decision not in ('approved', 'rejected', 'returned') then
    raise exception 'สถานะการตัดสินไม่ถูกต้อง';
  end if;

  if p_decision = 'approved' then
    select * into v_bday
    from public.business_days
    where status = 'open'
    order by business_date desc
    limit 1;

    if not found then
      raise exception 'ยังไม่มีรอบวันทำการที่เปิดอยู่ กรุณาให้ DevManager เปิดรอบวันทำการก่อนอนุมัติสัญญา';
    end if;

    select * into v_member
    from public.members
    where id = v_req.member_id;

    if not found or v_member.status <> 'active' then
      raise exception 'ไม่พบข้อมูลสมาชิกผู้ขอกู้ หรือสมาชิกไม่ได้อยู่ในสถานะปกติ';
    end if;

    select * into v_loan_type
    from public.loan_types
    where code = v_req.loan_type_code;

    if not found or not coalesce(v_loan_type.is_active, false) then
      raise exception 'ประเภทสินเชื่อนี้ปิดการปล่อยกู้ใหม่แล้ว ไม่สามารถอนุมัติได้';
    end if;

    v_contract_no := public.format_contract_no(v_member.member_no, v_bday.month, v_bday.year_be);

    if exists (
      select 1 from public.contracts
      where contract_no = v_contract_no
        and status <> 'voided'
    ) then
      raise exception 'ไม่สามารถอนุมัติได้: สมาชิกเลขที่ % มีสัญญาเงินกู้ในรอบเดือนนี้แล้ว (เลขสัญญา %) — กฎของกลุ่มกู้ได้ไม่เกิน 1 สัญญาต่อเดือน',
        v_member.member_no, v_contract_no;
    end if;

    -- ตรวจโควตาซ้ำ ณ เวลาอนุมัติ
    if v_req.loan_type_code = 'emergency' then
      if exists (
        select 1 from public.contracts
        where member_id = v_req.member_id
          and loan_type_code = 'emergency'
          and status = 'active'
      ) then
        raise exception 'ไม่สามารถอนุมัติได้: สมาชิกมีสัญญาฉุกเฉินค้างอยู่แล้ว (กู้ได้ครั้งละ 1 สัญญา)';
      end if;

      if v_req.requested_amount > 50000 then
        raise exception 'สินเชื่อฉุกเฉินวงเงินไม่เกิน 50,000 บาท';
      end if;
    elsif v_req.loan_type_code = 'general' and v_req.refinance_contract_id is null then
      if exists (
        select 1 from public.contracts
        where member_id = v_req.member_id
          and loan_type_code = 'general'
          and status = 'active'
      ) then
        raise exception 'สมาชิกมีสัญญาสามัญเปิดใช้งานอยู่แล้ว ต้องยื่นคำขอแบบรีไฟแนนซ์ปิดสัญญาเดิม';
      end if;
    end if;

    -- กรณีรีไฟแนนซ์ปิดสัญญาสามัญเดิม
    if v_req.refinance_contract_id is not null then
      select * into v_old_contract
      from public.contracts
      where id = v_req.refinance_contract_id
      for update;

      if not found then
        raise exception 'ไม่พบสัญญาสามัญเดิมที่อ้างอิงสำหรับการรีไฟแนนซ์';
      end if;

      if v_old_contract.member_id <> v_req.member_id
         or v_old_contract.loan_type_code <> 'general'
         or v_old_contract.status <> 'active' then
        raise exception 'สัญญาสามัญเดิม (%) ไม่ได้อยู่ในสถานะปกติ ไม่สามารถปิดเพื่อรีไฟแนนซ์ได้',
          v_old_contract.contract_no;
      end if;

      v_actual_payoff_principal := coalesce(v_old_contract.remaining_principal, 0);

      select
        coalesce(array_agg(id order by period_year_be asc, period_month asc), '{}'::uuid[]),
        coalesce(sum(amount_due), 0)
      into v_settled_due_ids, v_actual_payoff_interest
      from public.loan_interest_dues
      where contract_id = v_old_contract.id
        and status = 'unpaid';

      if v_req.requested_amount <= (v_actual_payoff_principal + v_actual_payoff_interest) then
        raise exception 'วงเงินสัญญาใหม่ (% บาท) ต้องมากกว่ายอดปิดสัญญาเดิมรวมดอกเบี้ยค้าง ณ ปัจจุบัน (% บาท)',
          v_req.requested_amount, (v_actual_payoff_principal + v_actual_payoff_interest);
      end if;

      v_actual_net_disbursement := v_req.requested_amount - v_actual_payoff_principal - v_actual_payoff_interest;

      -- ปิดสัญญาเดิมแบบ Atomic
      if coalesce(cardinality(v_settled_due_ids), 0) > 0 then
        update public.loan_interest_dues
        set status = 'settled'
        where id = any(v_settled_due_ids)
          and status = 'unpaid';
      end if;

      update public.contracts
      set remaining_principal = 0,
          status = 'paid_off',
          updated_at = now()
      where id = v_old_contract.id;

      update public.contract_guarantors
      set is_active = false
      where contract_id = v_old_contract.id
        and is_active = true;
    else
      v_actual_payoff_principal := 0;
      v_actual_payoff_interest := 0;
      v_actual_net_disbursement := coalesce(v_req.net_disbursement_amount, v_req.requested_amount);
      v_settled_due_ids := '{}'::uuid[];
    end if;

    insert into public.contracts (
      contract_no,
      member_id,
      loan_type_code,
      principal_amount,
      remaining_principal,
      interest_rate_percent,
      officer_id,
      origin_business_day_id,
      start_date,
      status,
      source,
      notes,
      requires_special_approval,
      collateral_type,
      collateral_ref_no,
      collateral_description,
      collateral_estimated_value,
      refinance_contract_id,
      refinance_payoff_principal,
      refinance_payoff_interest,
      net_disbursement_amount,
      refinance_settled_due_ids,
      created_by
    ) values (
      v_contract_no,
      v_req.member_id,
      v_req.loan_type_code,
      v_req.requested_amount,
      v_req.requested_amount,
      coalesce(v_loan_type.interest_rate_percent, 1.0),
      v_req.assigned_officer_id,
      v_bday.id,
      v_bday.business_date,
      'active',
      'request',
      v_req.purpose,
      coalesce(v_req.requires_special_approval, false),
      v_req.collateral_type,
      v_req.collateral_ref_no,
      v_req.collateral_description,
      v_req.collateral_estimated_value,
      v_req.refinance_contract_id,
      v_actual_payoff_principal,
      v_actual_payoff_interest,
      v_actual_net_disbursement,
      v_settled_due_ids,
      auth.uid()
    ) returning id into v_contract_id;

    if coalesce(cardinality(v_req.guarantor_member_ids), 0) > 0 then
      foreach v_gid in array v_req.guarantor_member_ids loop
        if v_gid <> v_req.member_id then
          insert into public.contract_guarantors (contract_id, guarantor_member_id, is_active)
          values (v_contract_id, v_gid, true)
          on conflict (contract_id, guarantor_member_id) do update set is_active = true;
        end if;
      end loop;
    end if;

    update public.loan_requests
    set status = p_decision,
        reviewed_by = auth.uid(),
        review_note = coalesce(p_note, ''),
        reviewed_at = now(),
        created_contract_id = v_contract_id,
        refinance_payoff_principal = v_actual_payoff_principal,
        refinance_payoff_interest = v_actual_payoff_interest,
        net_disbursement_amount = v_actual_net_disbursement,
        updated_at = now()
    where id = p_request_id;
  else
    update public.loan_requests
    set status = p_decision,
        reviewed_by = auth.uid(),
        review_note = coalesce(p_note, ''),
        reviewed_at = now(),
        updated_at = now()
    where id = p_request_id;
  end if;

  return jsonb_build_object(
    'request_id', p_request_id,
    'decision', p_decision,
    'contract_id', v_contract_id,
    'contract_no', v_contract_no,
    'net_disbursement_amount', v_actual_net_disbursement
  );
end;
$review_loan_req_fn$;

revoke all on function public.review_loan_request(uuid, text, text) from public, anon;
grant execute on function public.review_loan_request(uuid, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 5) อัปเดต RPC approve_void_request รองรับ Void สัญญา Refinance แบบ Atomic
--    (คงความสามารถ Bundle Reversal ของฝ่ายสัจจะ/ฌาปนกิจจาก 0009 ครบถ้วน)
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
  v_contract public.contracts%rowtype;
  v_old_contract public.contracts%rowtype;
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
      select * into v_contract
      from public.contracts
      where id = v_req.target_id
      for update;

      if found and v_contract.status <> 'voided' then
        select count(*) into v_has_active_pay
        from public.loan_payments
        where contract_id = v_contract.id
          and status = 'active';

        if v_has_active_pay > 0 then
          raise exception 'ไม่สามารถยกเลิกสัญญาได้ เนื่องจากยังมีรายการรับชำระที่ใช้งานอยู่ กรุณายกเลิกรายการรับชำระก่อน';
        end if;

        if exists (
          select 1 from public.contracts
          where refinance_contract_id = v_contract.id
            and status <> 'voided'
        ) then
          raise exception 'ไม่สามารถยกเลิกสัญญานี้ได้ เนื่องจากสัญญานี้ถูกรีไฟแนนซ์ต่อไปยังสัญญาใหม่แล้ว กรุณายกเลิกสัญญาใหม่ก่อน';
        end if;

        if v_contract.refinance_contract_id is not null then
          select * into v_old_contract
          from public.contracts
          where id = v_contract.refinance_contract_id
          for update;

          if exists (
            select 1 from public.contracts
            where member_id = v_contract.member_id
              and loan_type_code = 'general'
              and status = 'active'
              and id <> v_contract.id
          ) then
            raise exception 'ไม่สามารถยกเลิกสัญญารีไฟแนนซ์เพื่อคืนสถานะสัญญาเดิมได้ เนื่องจากสมาชิกมีสัญญาสามัญอื่นเปิดใช้งานอยู่แล้ว';
          end if;
        end if;

        update public.contracts
        set status = 'voided',
            remaining_principal = 0,
            void_reason = v_req.reason,
            voided_at = now(),
            updated_at = now()
        where id = v_contract.id;

        update public.loan_interest_dues
        set status = 'voided'
        where contract_id = v_contract.id
          and status = 'unpaid';

        update public.contract_guarantors
        set is_active = false
        where contract_id = v_contract.id
          and is_active = true;

        -- คืนสถานะสัญญาสามัญเดิมเมื่อยกเลิกสัญญา Refinance
        if v_contract.refinance_contract_id is not null then
          update public.contracts
          set status = 'active',
              remaining_principal = coalesce(v_contract.refinance_payoff_principal, 0),
              updated_at = now()
          where id = v_contract.refinance_contract_id;

          if coalesce(cardinality(v_contract.refinance_settled_due_ids), 0) > 0 then
            update public.loan_interest_dues
            set status = 'unpaid'
            where id = any(v_contract.refinance_settled_due_ids)
              and status = 'settled';
          end if;

          update public.contract_guarantors
          set is_active = true
          where contract_id = v_contract.refinance_contract_id;
        end if;
      end if;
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
