-- ============================================================================
-- Phitamsaving Hub — เปิดใช้งานปุ่มอัปเดตระบบอัตโนมัติ 1 คลิกในหน้า DevManager (0005)
-- (รันใน SQL Editor ครั้งสุดท้ายแค่ครั้งเดียว! หลังจากนี้กดปุ่มในหน้า DevManager ได้ทันทีทุกครั้ง)
-- รวมอัปเดตเลขที่สัญญาแบบใหม่ เลขสมาชิก-ดด/ปป (เช่น 359-03/69) ให้พร้อมกันในตัว
-- ============================================================================

-- ส่วนที่ A: ตารางบันทึกประวัติการอัปเดตฐานข้อมูล (เฉพาะ DevManager)
create table if not exists public.schema_migrations (
  id text primary key,
  title text not null default '',
  applied_by uuid references public.profiles(id),
  applied_at timestamptz not null default now()
);

alter table public.schema_migrations enable row level security;

drop policy if exists "schema_migrations_select_dev" on public.schema_migrations;
create policy "schema_migrations_select_dev" on public.schema_migrations
  for select to authenticated using (public.is_dev_manager());

grant select, insert, update on public.schema_migrations to authenticated;

-- ฟังก์ชันอ่านรายการอัปเดตที่ติดตั้งแล้ว
create or replace function public.dev_get_applied_migrations()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
begin
  if auth.uid() is null or not public.is_dev_manager() then
    raise exception 'เฉพาะ DevManager เท่านั้นที่ตรวจสอบสถานะอัปเดตระบบได้';
  end if;

  return coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', id,
          'title', title,
          'applied_at', applied_at
        )
        order by id asc
      )
      from public.schema_migrations
    ),
    '[]'::jsonb
  );
end;
$fn$;

revoke all on function public.dev_get_applied_migrations() from public, anon;
grant execute on function public.dev_get_applied_migrations() to authenticated;

-- ฟังก์ชันรันชุดอัปเดตฐานข้อมูลอัตโนมัติจากปุ่มในหน้า DevManager (ตรวจสิทธิ์ DevManager + บันทึก Audit Log)
create or replace function public.dev_apply_migration(
  p_id text,
  p_title text,
  p_sql text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_email text;
begin
  if auth.uid() is null or not public.is_dev_manager() then
    raise exception 'ไม่อนุญาต: เฉพาะ DevManager เท่านั้นที่มีสิทธิ์กดอัปเดตระบบอัตโนมัติ';
  end if;

  if length(trim(coalesce(p_id, ''))) = 0 or length(trim(coalesce(p_sql, ''))) = 0 then
    raise exception 'ข้อมูลชุดอัปเดตไม่ครบถ้วน';
  end if;

  execute p_sql;

  insert into public.schema_migrations (id, title, applied_by, applied_at)
  values (trim(p_id), coalesce(p_title, ''), auth.uid(), now())
  on conflict (id) do update
    set title = excluded.title,
        applied_by = excluded.applied_by,
        applied_at = now();

  select email into v_email from auth.users where id = auth.uid();
  insert into public.audit_logs (actor_id, actor_email, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(),
    v_email,
    'AUTO_MIGRATION',
    'schema_migrations',
    trim(p_id),
    null,
    jsonb_build_object('id', trim(p_id), 'title', coalesce(p_title, ''))
  );

  perform pg_notify('pgrst', 'reload schema');

  return jsonb_build_object(
    'ok', true,
    'id', trim(p_id),
    'title', coalesce(p_title, ''),
    'applied_at', now()
  );
end;
$fn$;

revoke all on function public.dev_apply_migration(text, text, text) from public, anon;
grant execute on function public.dev_apply_migration(text, text, text) to authenticated;

-- ส่วนที่ B: ติดตั้งรูปแบบเลขสัญญาใหม่ (เลขสมาชิก-ดด/ปป เช่น 359-03/69) ไปพร้อมกันทันที
-- ============================================================================
-- Phitamsaving Hub — เปลี่ยนรูปแบบเลขที่สัญญาเป็น เลขสมาชิก-ดด/ปป (เช่น 359-03/69)
-- และบังคับกฎ: สมาชิก 1 คน กู้ได้ไม่เกิน 1 สัญญาต่อรอบเดือนวันทำการ (ห้ามออกซ้ำ)
-- รันซ้ำได้ปลอดภัย 100%
-- ============================================================================

-- 1) ปรับ Unique Constraint ของเลขที่สัญญาให้ห้ามซ้ำในสัญญาที่ใช้งานอยู่/ปิดแล้ว
-- (แต่หากสัญญาเดิมถูกอนุมัติยกเลิก Voided แล้ว สามารถออกสัญญาที่ถูกต้องทดแทนในเดือนนั้นได้โดยไม่ขัดกฎห้ามลบข้อมูล)
alter table public.contracts drop constraint if exists contracts_contract_no_key;
drop index if exists public.uq_contracts_non_voided_no;
create unique index uq_contracts_non_voided_no
  on public.contracts (contract_no)
  where status <> 'voided';

-- 2) ฟังก์ชันสร้างเลขที่สัญญา: เลขสมาชิก-ดด/ปป (ปี พ.ศ. 2 หลักสุดท้าย) เช่น 359-03/69 หรือ ส1-03/69
create or replace function public.format_contract_no(
  p_member_no text,
  p_month int,
  p_year_be int
)
returns text
language sql
immutable
set search_path = public
as $$
  select trim(p_member_no) || '-' || lpad(p_month::text, 2, '0') || '/' || right(p_year_be::text, 2);
$$;

grant execute on function public.format_contract_no(text, int, int) to authenticated;

-- 3) อัปเดต create_loan_request ให้ตรวจสอบล่วงหน้าห้ามยื่นกู้ซ้ำในรอบเดือนเดียวกัน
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
  v_bday public.business_days%rowtype;
  v_has_bday boolean := false;
  v_year_be int;
  v_req_no text;
  v_member_no text;
  v_expected_contract_no text;
  v_savings numeric(14,2);
  v_debt numeric(14,2);
  v_cnt int;
  v_guarantee numeric(14,2);
begin
  if not public.has_any_role(array['credit', 'dev_manager']::public.app_role[]) then
    raise exception 'เฉพาะฝ่ายสินเชื่อ หรือ DevManager เท่านั้นที่สร้างคำขอสินเชื่อได้';
  end if;

  select member_no into v_member_no from public.members where id = p_member_id;
  if not found then
    raise exception 'ไม่พบข้อมูลสมาชิก';
  end if;

  if exists (
    select 1 from public.loan_requests
    where member_id = p_member_id and status = 'pending'
  ) then
    raise exception 'สมาชิกเลขที่ % มีคำขอสินเชื่อที่รออนุมัติอยู่แล้ว กรุณาพิจารณาคำขอเดิมก่อน', v_member_no;
  end if;

  select * into v_bday from public.business_days where status = 'open' order by business_date desc limit 1;
  v_has_bday := found;

  if v_has_bday then
    v_expected_contract_no := public.format_contract_no(v_member_no, v_bday.month, v_bday.year_be);
    if exists (
      select 1 from public.contracts
      where contract_no = v_expected_contract_no and status <> 'voided'
    ) then
      raise exception 'สมาชิกเลขที่ % มีสัญญาเงินกู้ในรอบเดือนนี้แล้ว (เลขสัญญา %) — กู้ได้ไม่เกิน 1 สัญญาต่อเดือน',
        v_member_no, v_expected_contract_no;
    end if;
  end if;

  v_year_be := coalesce(v_bday.year_be, extract(year from current_date)::int + 543);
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

grant execute on function public.create_loan_request(uuid, text, numeric, uuid, uuid[], text) to authenticated;

-- 4) อัปเดต review_loan_request ให้ออกเลขสัญญาเป็น เลขสมาชิก-ดด/ปป จากรอบวันทำการที่เปิดอยู่ตอนอนุมัติ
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
  v_member_no text;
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
    select * into v_bday from public.business_days where status = 'open' order by business_date desc limit 1;
    if not found then
      raise exception 'ยังไม่มีรอบวันทำการที่เปิดอยู่ กรุณาให้ DevManager เปิดรอบวันทำการก่อนอนุมัติสัญญา';
    end if;

    select member_no into v_member_no from public.members where id = v_req.member_id;
    if not found then
      raise exception 'ไม่พบข้อมูลสมาชิกผู้ขอกู้';
    end if;

    v_contract_no := public.format_contract_no(v_member_no, v_bday.month, v_bday.year_be);

    if exists (
      select 1 from public.contracts
      where contract_no = v_contract_no and status <> 'voided'
    ) then
      raise exception 'ไม่สามารถอนุมัติได้: สมาชิกเลขที่ % มีสัญญาเงินกู้ในรอบเดือนนี้แล้ว (เลขสัญญา %) — กฎของกลุ่มกู้ได้ไม่เกิน 1 สัญญาต่อเดือน',
        v_member_no, v_contract_no;
    end if;

    select interest_rate_percent into v_rate from public.loan_types where code = v_req.loan_type_code;

    insert into public.contracts (
      contract_no, member_id, loan_type_code, principal_amount, remaining_principal,
      interest_rate_percent, officer_id, origin_business_day_id, start_date,
      status, source, notes, created_by
    ) values (
      v_contract_no, v_req.member_id, v_req.loan_type_code, v_req.requested_amount, v_req.requested_amount,
      coalesce(v_rate, 1.0), v_req.assigned_officer_id, v_bday.id, v_bday.business_date,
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

  return jsonb_build_object(
    'request_id', p_request_id,
    'decision', p_decision,
    'contract_id', v_contract_id,
    'contract_no', v_contract_no
  );
end;
$$;

grant execute on function public.review_loan_request(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';

-- บันทึกสถานะว่าชุด 0002–0005 ติดตั้งครบเรียบร้อยแล้ว
insert into public.schema_migrations (id, title) values
  ('0002_role_fix', 'ตั้งค่า RLS Policies, Views และสิทธิ์การเข้าใช้งาน'),
  ('0003_import_910_members', 'อัปเกรดรหัสสมาชิก (รองรับ ส1–ส28) และนำเข้าสมาชิก 910 คน'),
  ('0004_contract_no_format', 'รูปแบบเลขที่สัญญา เลขสมาชิก-ดด/ปป (เช่น 359-03/69) และห้ามกู้ซ้ำในเดือนเดียวกัน'),
  ('0005_enable_one_click_updater', 'เปิดใช้งานปุ่มอัปเดตฐานข้อมูลอัตโนมัติ 1 คลิกในหน้า DevManager')
on conflict (id) do update set title = excluded.title, applied_at = now();

notify pgrst, 'reload schema';

select
  'เปิดใช้งานปุ่มอัปเดตอัตโนมัติ 1 คลิกสำเร็จ!' as status,
  public.format_contract_no('359', 3, 2569) as example_contract_no;
