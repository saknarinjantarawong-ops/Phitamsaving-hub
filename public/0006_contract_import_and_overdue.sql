-- ============================================================================
-- Phitamsaving Hub — รองรับนำเข้าสัญญาเงินกู้จากไฟล์ CSV (รวมผู้ค้ำประกัน + ดอกเบี้ยค้างยกมา)
-- รันอัตโนมัติผ่านปุ่ม 1 คลิกในหน้า DevManager (0006_contract_import_and_overdue.sql)
-- ============================================================================

-- 1) ปรับตาราง loan_interest_dues ให้รองรับดอกเบี้ยค้างชำระยกมาก่อนเปิดระบบ (business_day_id เป็น null ได้)
alter table public.loan_interest_dues
  alter column business_day_id drop not null;

alter table public.loan_interest_dues
  add column if not exists is_brought_forward boolean not null default false;

create unique index if not exists uq_dues_active_period
  on public.loan_interest_dues (contract_id, period_year_be, period_month)
  where status <> 'voided';

-- 2) ฟังก์ชันแปลงเลขที่สัญญาให้เดือนมี 0 นำหน้า 2 หลักเสมอ (เช่น 13-3/68 -> 13-03/68)
create or replace function public.normalize_contract_no(p_raw text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_clean text := trim(coalesce(p_raw, ''));
  v_m text[];
begin
  v_m := regexp_match(v_clean, '^(.+)-(\d{1,2})/(\d{2,4})$');
  if v_m is not null then
    return trim(v_m[1]) || '-' || lpad((v_m[2]::int)::text, 2, '0') || '/' || right(v_m[3], 2);
  end if;
  return v_clean;
end;
$$;

grant execute on function public.normalize_contract_no(text) to authenticated;

-- 3) ฟังก์ชันตั้ง/แก้ไขจำนวนเดือนดอกเบี้ยค้างชำระยกมาของสัญญา (ไม่ใช้ Hard Delete)
create or replace function public.set_contract_brought_forward_dues(
  p_contract_id uuid,
  p_overdue_months int,
  p_anchor_year_be int default null,
  p_anchor_month int default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contract public.contracts%rowtype;
  v_first_yr int;
  v_first_mo int;
  v_anchor_yr int;
  v_anchor_mo int;
  v_monthly_due numeric(14,2);
  v_total_m int;
  v_yr int;
  v_mo int;
  i int;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;

  select * into v_contract from public.contracts where id = p_contract_id for update;
  if not found then
    raise exception 'ไม่พบสัญญาเงินกู้';
  end if;

  if not public.is_dev_manager() and v_contract.officer_id <> auth.uid() then
    raise exception 'เฉพาะ DevManager หรือเจ้าหน้าที่ผู้รับผิดชอบสัญญานี้เท่านั้นที่ตั้งค่าดอกเบี้ยค้างยกมาได้';
  end if;

  if coalesce(p_overdue_months, 0) < 0 or coalesce(p_overdue_months, 0) > 60 then
    raise exception 'จำนวนเดือนค้างดอกเบี้ยยกมาต้องอยู่ระหว่าง 0 ถึง 60 เดือน';
  end if;

  if p_anchor_year_be is not null and p_anchor_month is not null then
    v_anchor_yr := p_anchor_year_be;
    v_anchor_mo := p_anchor_month;
  else
    select year_be, month
    into v_first_yr, v_first_mo
    from public.business_days
    order by year_be asc, month asc
    limit 1;

    if found then
      if v_first_mo = 1 then
        v_anchor_yr := v_first_yr - 1;
        v_anchor_mo := 12;
      else
        v_anchor_yr := v_first_yr;
        v_anchor_mo := v_first_mo - 1;
      end if;
    else
      -- ค่าเริ่มต้นก่อนเปิดรอบ ม.ค. 2570 คือเดือน ธ.ค. 2569 ย้อนกลับไป
      v_anchor_yr := 2569;
      v_anchor_mo := 12;
    end if;
  end if;

  -- ยกเลิกรายการดอกเบี้ยค้างยกมาเดิมที่ยังไม่ได้ชำระ (ไม่ลบแถวตามกฎ No Hard Delete)
  update public.loan_interest_dues
  set status = 'voided'
  where contract_id = p_contract_id
    and is_brought_forward = true
    and status = 'unpaid';

  if coalesce(p_overdue_months, 0) > 0 and v_contract.remaining_principal > 0 then
    v_monthly_due := ceil((v_contract.remaining_principal * v_contract.interest_rate_percent) / 100.0);

    for i in reverse (p_overdue_months - 1)..0 loop
      v_total_m := (v_anchor_yr * 12 + (v_anchor_mo - 1)) - i;
      v_yr := v_total_m / 12;
      v_mo := mod(v_total_m, 12) + 1;

      if not exists (
        select 1 from public.loan_interest_dues
        where contract_id = p_contract_id
          and period_year_be = v_yr
          and period_month = v_mo
          and status <> 'voided'
      ) then
        insert into public.loan_interest_dues (
          contract_id,
          business_day_id,
          period_year_be,
          period_month,
          principal_snapshot,
          rate_percent,
          amount_due,
          status,
          is_brought_forward
        ) values (
          p_contract_id,
          null,
          v_yr,
          v_mo,
          v_contract.remaining_principal,
          v_contract.interest_rate_percent,
          v_monthly_due,
          'unpaid',
          true
        );
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'contract_id', p_contract_id,
    'overdue_months', coalesce(p_overdue_months, 0),
    'monthly_due', coalesce(v_monthly_due, 0)
  );
end;
$$;

revoke all on function public.set_contract_brought_forward_dues(uuid, int, int, int) from public, anon;
grant execute on function public.set_contract_brought_forward_dues(uuid, int, int, int) to authenticated;

-- 4) ฟังก์ชันนำเข้าสัญญาเงินกู้ + ผู้ค้ำประกัน + ดอกเบี้ยค้างยกมา แบบ Batch Atomic
create or replace function public.import_contracts_batch(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_member_no text;
  v_member_id uuid;
  v_contract_no text;
  v_loan_type text;
  v_rate numeric(6,3);
  v_prin numeric(14,2);
  v_rem numeric(14,2);
  v_officer_id uuid;
  v_start_date date;
  v_overdue int;
  v_contract_id uuid;
  v_g_no text;
  v_gid uuid;
  v_imported_contracts int := 0;
  v_imported_guarantors int := 0;
  v_overdue_contracts int := 0;
  v_email text;
begin
  if auth.uid() is null or not public.is_dev_manager() then
    raise exception 'เฉพาะ DevManager เท่านั้นที่มีสิทธิ์นำเข้าสัญญาเงินกู้จากไฟล์ CSV';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'รูปแบบข้อมูลนำเข้าไม่ถูกต้อง (ต้องเป็น JSON Array)';
  end if;

  alter table public.contracts disable trigger user;
  alter table public.contract_guarantors disable trigger user;
  alter table public.loan_interest_dues disable trigger user;

  begin
    for v_item in select * from jsonb_array_elements(p_items) loop
      v_member_no := trim(coalesce(v_item->>'member_no', ''));
      v_contract_no := public.normalize_contract_no(v_item->>'contract_no');
      v_loan_type := coalesce(nullif(trim(v_item->>'loan_type_code'), ''), 'general');
      v_prin := coalesce((v_item->>'principal_amount')::numeric, 0);
      v_rem := coalesce((v_item->>'remaining_principal')::numeric, 0);
      v_officer_id := nullif(trim(coalesce(v_item->>'officer_id', '')), '')::uuid;
      v_start_date := coalesce(nullif(trim(coalesce(v_item->>'start_date', '')), '')::date, current_date);
      v_overdue := greatest(0, coalesce((v_item->>'overdue_months')::int, 0));

      if v_member_no = '' or v_contract_no = '' then
        raise exception 'พบแถวที่ไม่มีเลขสมาชิกหรือเลขที่สัญญา';
      end if;

      if v_officer_id is null then
        raise exception 'สัญญา % ยังไม่ได้ระบุบัญชีผู้รับผิดชอบสัญญา', v_contract_no;
      end if;

      if v_prin <= 0 or v_rem < 0 or v_rem > v_prin then
        raise exception 'สัญญา % มียอดวงเงินกู้ (%) หรือยอดคงเหลือ (%) ไม่ถูกต้อง', v_contract_no, v_prin, v_rem;
      end if;

      select id into v_member_id from public.members where member_no = v_member_no;
      if not found then
        raise exception 'ไม่พบสมาชิกผู้กู้เลขที่ "%" ในทะเบียนสมาชิก (สัญญา %)', v_member_no, v_contract_no;
      end if;

      select interest_rate_percent into v_rate from public.loan_types where code = v_loan_type;
      if not found then
        raise exception 'ไม่พบประเภทเงินกู้ "%" (สัญญา %)', v_loan_type, v_contract_no;
      end if;

      select id into v_contract_id
      from public.contracts
      where contract_no = v_contract_no and status <> 'voided'
      limit 1;

      if found then
        update public.contracts
        set
          member_id = v_member_id,
          loan_type_code = v_loan_type,
          principal_amount = v_prin,
          remaining_principal = v_rem,
          interest_rate_percent = v_rate,
          officer_id = v_officer_id,
          start_date = v_start_date,
          status = case when v_rem = 0 then 'paid_off' else 'active' end,
          updated_at = now()
        where id = v_contract_id;
      else
        insert into public.contracts (
          contract_no,
          member_id,
          loan_type_code,
          principal_amount,
          remaining_principal,
          interest_rate_percent,
          officer_id,
          start_date,
          status,
          source,
          created_by
        ) values (
          v_contract_no,
          v_member_id,
          v_loan_type,
          v_prin,
          v_rem,
          v_rate,
          v_officer_id,
          v_start_date,
          case when v_rem = 0 then 'paid_off' else 'active' end,
          'csv_import',
          auth.uid()
        )
        returning id into v_contract_id;
      end if;

      v_imported_contracts := v_imported_contracts + 1;

      -- อัปเดตผู้ค้ำประกันของสัญญานี้ (ไม่ลบแถว ใช้ is_active = true/false)
      update public.contract_guarantors
      set is_active = false
      where contract_id = v_contract_id;

      if v_item ? 'guarantor_member_nos' and jsonb_typeof(v_item->'guarantor_member_nos') = 'array' then
        for v_g_no in select trim(value #>> '{}') from jsonb_array_elements(v_item->'guarantor_member_nos') loop
          if v_g_no <> '' then
            select id into v_gid from public.members where member_no = v_g_no;
            if not found then
              raise exception 'ไม่พบผู้ค้ำประกันเลขสมาชิก "%" ในทะเบียนสมาชิก (สัญญา %)', v_g_no, v_contract_no;
            end if;
            if v_gid <> v_member_id then
              insert into public.contract_guarantors (contract_id, guarantor_member_id, is_active)
              values (v_contract_id, v_gid, true)
              on conflict (contract_id, guarantor_member_id) do update
                set is_active = true;
              v_imported_guarantors := v_imported_guarantors + 1;
            end if;
          end if;
        end loop;
      end if;

      -- ตั้งค่าดอกเบี้ยค้างชำระยกมา (ถ้ามี)
      perform public.set_contract_brought_forward_dues(v_contract_id, v_overdue);
      if v_overdue > 0 then
        v_overdue_contracts := v_overdue_contracts + 1;
      end if;
    end loop;
  exception when others then
    alter table public.contracts enable trigger user;
    alter table public.contract_guarantors enable trigger user;
    alter table public.loan_interest_dues enable trigger user;
    raise;
  end;

  alter table public.contracts enable trigger user;
  alter table public.contract_guarantors enable trigger user;
  alter table public.loan_interest_dues enable trigger user;

  select email into v_email from auth.users where id = auth.uid();
  insert into public.audit_logs (actor_id, actor_email, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(),
    v_email,
    'IMPORT_CONTRACTS_CSV',
    'contracts',
    'batch',
    null,
    jsonb_build_object(
      'imported_contracts', v_imported_contracts,
      'imported_guarantors', v_imported_guarantors,
      'overdue_contracts', v_overdue_contracts
    )
  );

  return jsonb_build_object(
    'imported_contracts', v_imported_contracts,
    'imported_guarantors', v_imported_guarantors,
    'overdue_contracts', v_overdue_contracts
  );
end;
$$;

revoke all on function public.import_contracts_batch(jsonb) from public, anon;
grant execute on function public.import_contracts_batch(jsonb) to authenticated;

notify pgrst, 'reload schema';
