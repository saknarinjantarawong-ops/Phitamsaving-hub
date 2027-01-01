-- ============================================================================
-- Phitamsaving Hub — บังคับเปลี่ยนรหัสผ่านทันทีหลังเข้าสู่ระบบครั้งแรก และห้ามซ้ำรหัสเดิม (0008)
-- รันอัตโนมัติผ่านระบบ 1-Click Auto Update ในหน้า DevManager
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1) เพิ่มคอลัมน์ must_change_password ใน public.profiles
alter table public.profiles
  add column if not exists must_change_password boolean not null default false;

-- อัปเดต get_my_profile() ให้ตรงกับโครงสร้างคอลัมน์ล่าสุดของ public.profiles
create or replace function public.get_my_profile()
returns setof public.profiles
language sql
stable
security definer
set search_path = public
as $prof_fn$
  select * from public.profiles where id = auth.uid() limit 1;
$prof_fn$;

revoke all on function public.get_my_profile() from public, anon;
grant execute on function public.get_my_profile() to authenticated;

-- ป้องกันการแก้ค่า must_change_password เป็น false โดยตรงผ่านตารางโดยไม่ผ่านฟังก์ชันเปลี่ยนรหัสผ่าน
create or replace function public.guard_profile_password_flag()
returns trigger
language plpgsql
as $guard_fn$
begin
  if old.must_change_password = true
     and new.must_change_password = false
     and current_user not in ('postgres', 'supabase_admin', 'service_role')
     and not public.is_dev_manager() then
    raise exception 'กรุณาเปลี่ยนรหัสผ่านใหม่ก่อนเข้าใช้งานระบบ';
  end if;
  return new;
end;
$guard_fn$;

drop trigger if exists trg_guard_profile_password_flag on public.profiles;
create trigger trg_guard_profile_password_flag
  before update on public.profiles
  for each row execute function public.guard_profile_password_flag();

-- สำหรับบัญชีเจ้าหน้าที่ที่ถูกสร้างไว้แล้วแต่ยังไม่เคยล็อกอินเข้าระบบเลย (last_sign_in_at is null และไม่ใช่ dev_manager)
-- ให้บังคับเปลี่ยนรหัสผ่านในการล็อกอินครั้งแรกด้วยเช่นกัน
update public.profiles p
set must_change_password = true
from auth.users u
where p.id = u.id
  and u.last_sign_in_at is null
  and u.deleted_at is null
  and not exists (
    select 1 from public.user_roles ur
    where ur.user_id = p.id and ur.role = 'dev_manager'
  );

update auth.users u
set raw_user_meta_data = coalesce(u.raw_user_meta_data, '{}'::jsonb) || '{"must_change_password": true}'::jsonb
where u.last_sign_in_at is null
  and u.deleted_at is null
  and exists (
    select 1 from public.profiles p
    where p.id = u.id and p.must_change_password = true
  );

-- 2) ฟังก์ชันสำหรับผู้ใช้เปลี่ยนรหัสผ่านของตนเอง (บังคับรหัสใหม่ต้องไม่ซ้ำกับรหัสเดิม)
create or replace function public.change_my_password(
  p_new_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $chg_fn$
declare
  v_uid uuid := auth.uid();
  v_current_hash text;
  v_email text;
  v_was_forced boolean := false;
begin
  if v_uid is null then
    raise exception 'กรุณาเข้าสู่ระบบก่อนเปลี่ยนรหัสผ่าน';
  end if;

  if length(coalesce(p_new_password, '')) < 6 then
    raise exception 'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร';
  end if;

  select encrypted_password, email
  into v_current_hash, v_email
  from auth.users
  where id = v_uid
    and deleted_at is null
  for update;

  if not found then
    raise exception 'ไม่พบบัญชีผู้ใช้ในระบบ';
  end if;

  -- ตรวจสอบห้ามใช้รหัสผ่านใหม่ซ้ำกับรหัสผ่านเดิมเด็ดขาด (เปรียบเทียบด้วย bcrypt hash ฝั่งฐานข้อมูล)
  if v_current_hash is not null
     and v_current_hash <> ''
     and crypt(p_new_password, v_current_hash) = v_current_hash then
    raise exception 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม กรุณาตั้งรหัสผ่านใหม่ที่แตกต่างจากเดิม';
  end if;

  select coalesce(must_change_password, false)
  into v_was_forced
  from public.profiles
  where id = v_uid;

  update auth.users
  set
    encrypted_password = crypt(p_new_password, gen_salt('bf', 10)),
    raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"must_change_password": false}'::jsonb,
    confirmation_token = coalesce(confirmation_token, ''),
    recovery_token = coalesce(recovery_token, ''),
    email_change_token_new = coalesce(email_change_token_new, ''),
    email_change = coalesce(email_change, ''),
    email_change_token_current = coalesce(email_change_token_current, ''),
    phone_change = coalesce(phone_change, ''),
    phone_change_token = coalesce(phone_change_token, ''),
    reauthentication_token = coalesce(reauthentication_token, ''),
    updated_at = now()
  where id = v_uid;

  update public.profiles
  set
    must_change_password = false,
    updated_at = now()
  where id = v_uid;

  insert into public.audit_logs (
    actor_id,
    actor_email,
    action,
    table_name,
    record_id,
    old_data,
    new_data
  ) values (
    v_uid,
    v_email,
    case when v_was_forced then 'FIRST_LOGIN_PASSWORD_CHANGE' else 'CHANGE_OWN_PASSWORD' end,
    'profiles',
    v_uid::text,
    jsonb_build_object('must_change_password', v_was_forced),
    jsonb_build_object('must_change_password', false)
  );

  return jsonb_build_object(
    'ok', true,
    'user_id', v_uid,
    'must_change_password', false
  );
end;
$chg_fn$;

revoke all on function public.change_my_password(text) from public, anon;
grant execute on function public.change_my_password(text) to authenticated;

-- 3) อัปเดต dev_create_staff_user ให้ตั้งค่า must_change_password = true ทุกครั้งที่เพิ่มบัญชีใหม่
create or replace function public.dev_create_staff_user(
  p_email text,
  p_password text,
  p_full_name text,
  p_assigned_roles public.app_role[],
  p_prefix text default '',
  p_nickname text default '',
  p_phone text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $staff_fn$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_full_name text := trim(coalesce(p_full_name, ''));
  v_prefix text := trim(coalesce(p_prefix, ''));
  v_nickname text := trim(coalesce(p_nickname, ''));
  v_phone text := trim(coalesce(p_phone, ''));
  v_instance_id uuid;
  v_user_id uuid;
  v_existing_auth_id uuid;
  v_encrypted_pw text;
  v_role public.app_role;
  v_actor_email text;
begin
  if auth.uid() is null or not public.is_dev_manager() then
    raise exception 'ไม่อนุญาต: เฉพาะ DevManager เท่านั้นที่สร้างบัญชีเจ้าหน้าที่ได้';
  end if;

  if v_email = '' or position('@' in v_email) < 2 then
    raise exception 'กรุณากรอกอีเมลให้ถูกต้อง';
  end if;

  if length(coalesce(p_password, '')) < 6 then
    raise exception 'รหัสผ่านเริ่มต้นต้องมีอย่างน้อย 6 ตัวอักษร';
  end if;

  if v_full_name = '' then
    raise exception 'กรุณากรอกชื่อ-สกุล';
  end if;

  if coalesce(array_length(p_assigned_roles, 1), 0) = 0 then
    raise exception 'กรุณาเลือกอย่างน้อย 1 บทบาท / ฝ่ายงาน';
  end if;

  select id
  into v_existing_auth_id
  from auth.users
  where lower(email) = v_email
    and deleted_at is null
  limit 1;

  if v_existing_auth_id is not null then
    if exists (select 1 from public.profiles where id = v_existing_auth_id) then
      raise exception 'อีเมล % มีบัญชีอยู่ในระบบแล้ว (สามารถคลิกเพิ่ม/ลดบทบาทได้ในรายชื่อผู้ใช้ด้านล่าง)', v_email;
    end if;

    v_user_id := v_existing_auth_id;
    v_encrypted_pw := crypt(p_password, gen_salt('bf', 10));

    update auth.users
    set
      encrypted_password = v_encrypted_pw,
      email_confirmed_at = coalesce(email_confirmed_at, now()),
      confirmation_token = coalesce(confirmation_token, ''),
      recovery_token = coalesce(recovery_token, ''),
      email_change_token_new = coalesce(email_change_token_new, ''),
      email_change = coalesce(email_change, ''),
      email_change_token_current = coalesce(email_change_token_current, ''),
      phone_change = coalesce(phone_change, ''),
      phone_change_token = coalesce(phone_change_token, ''),
      reauthentication_token = coalesce(reauthentication_token, ''),
      raw_app_meta_data = coalesce(raw_app_meta_data, '{"provider":"email","providers":["email"]}'::jsonb),
      raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object(
        'sub', v_user_id::text,
        'email', v_email,
        'email_verified', true,
        'prefix', v_prefix,
        'full_name', v_full_name,
        'nickname', v_nickname,
        'phone', v_phone,
        'must_change_password', true
      ),
      updated_at = now()
    where id = v_user_id;

    if not exists (
      select 1 from auth.identities where user_id = v_user_id and provider = 'email'
    ) then
      insert into auth.identities (
        id,
        user_id,
        provider_id,
        identity_data,
        provider,
        last_sign_in_at,
        created_at,
        updated_at
      ) values (
        gen_random_uuid(),
        v_user_id,
        v_user_id::text,
        jsonb_build_object(
          'sub', v_user_id::text,
          'email', v_email,
          'email_verified', true,
          'phone_verified', false
        ),
        'email',
        now(),
        now(),
        now()
      );
    end if;
  else
    v_user_id := gen_random_uuid();

    select coalesce(
      (select instance_id from auth.users where instance_id is not null limit 1),
      '00000000-0000-0000-0000-000000000000'::uuid
    ) into v_instance_id;

    v_encrypted_pw := crypt(p_password, gen_salt('bf', 10));

    insert into auth.users (
      instance_id,
      id,
      aud,
      role,
      email,
      encrypted_password,
      email_confirmed_at,
      confirmation_token,
      recovery_token,
      email_change_token_new,
      email_change,
      email_change_token_current,
      email_change_confirm_status,
      phone_change,
      phone_change_token,
      reauthentication_token,
      raw_app_meta_data,
      raw_user_meta_data,
      is_sso_user,
      is_anonymous,
      created_at,
      updated_at
    ) values (
      v_instance_id,
      v_user_id,
      'authenticated',
      'authenticated',
      v_email,
      v_encrypted_pw,
      now(),
      '',
      '',
      '',
      '',
      '',
      0,
      '',
      '',
      '',
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object(
        'sub', v_user_id::text,
        'email', v_email,
        'email_verified', true,
        'phone_verified', false,
        'prefix', v_prefix,
        'full_name', v_full_name,
        'nickname', v_nickname,
        'phone', v_phone,
        'must_change_password', true
      ),
      false,
      false,
      now(),
      now()
    );

    insert into auth.identities (
      id,
      user_id,
      provider_id,
      identity_data,
      provider,
      last_sign_in_at,
      created_at,
      updated_at
    ) values (
      gen_random_uuid(),
      v_user_id,
      v_user_id::text,
      jsonb_build_object(
        'sub', v_user_id::text,
        'email', v_email,
        'email_verified', true,
        'phone_verified', false
      ),
      'email',
      now(),
      now(),
      now()
    );
  end if;

  -- บันทึกข้อมูลโปรไฟล์พร้อมตั้งค่าบังคับเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งแรก
  insert into public.profiles (
    id,
    email,
    prefix,
    full_name,
    nickname,
    phone,
    is_active,
    must_change_password,
    updated_at
  ) values (
    v_user_id,
    v_email,
    v_prefix,
    v_full_name,
    v_nickname,
    v_phone,
    true,
    true,
    now()
  )
  on conflict (id) do update set
    email = excluded.email,
    prefix = excluded.prefix,
    full_name = excluded.full_name,
    nickname = excluded.nickname,
    phone = excluded.phone,
    is_active = true,
    must_change_password = true,
    updated_at = now();

  foreach v_role in array p_assigned_roles loop
    insert into public.user_roles (user_id, role, assigned_by)
    values (v_user_id, v_role, auth.uid())
    on conflict (user_id, role) do nothing;
  end loop;

  select email into v_actor_email from auth.users where id = auth.uid();
  insert into public.audit_logs (
    actor_id,
    actor_email,
    action,
    table_name,
    record_id,
    old_data,
    new_data
  ) values (
    auth.uid(),
    v_actor_email,
    'CREATE_STAFF_USER',
    'profiles',
    v_user_id::text,
    null,
    jsonb_build_object(
      'email', v_email,
      'prefix', v_prefix,
      'full_name', v_full_name,
      'nickname', v_nickname,
      'phone', v_phone,
      'assigned_roles', to_jsonb(p_assigned_roles),
      'must_change_password', true
    )
  );

  return jsonb_build_object(
    'user_id', v_user_id,
    'email', v_email,
    'full_name', v_full_name,
    'assigned_roles', to_jsonb(p_assigned_roles),
    'must_change_password', true
  );
end;
$staff_fn$;

revoke all on function public.dev_create_staff_user(text, text, text, public.app_role[], text, text, text) from public, anon;
grant execute on function public.dev_create_staff_user(text, text, text, public.app_role[], text, text, text) to authenticated;

-- 4) อัปเดต dev_reset_staff_password ให้บังคับผู้ใช้ตั้งรหัสผ่านส่วนตัวใหม่ในการล็อกอินถัดไป (ยกเว้นรีเซ็ตให้ตัวเอง)
create or replace function public.dev_reset_staff_password(
  p_user_id uuid,
  p_new_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $reset_fn$
declare
  v_target_email text;
  v_actor_email text;
  v_force_change boolean := (p_user_id <> auth.uid());
begin
  if auth.uid() is null or not public.is_dev_manager() then
    raise exception 'ไม่อนุญาต: เฉพาะ DevManager เท่านั้นที่ตั้งรหัสผ่านใหม่ได้';
  end if;

  if length(coalesce(p_new_password, '')) < 6 then
    raise exception 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร';
  end if;

  select email into v_target_email from auth.users where id = p_user_id and deleted_at is null;
  if not found then
    raise exception 'ไม่พบบัญชีผู้ใช้นี้ในระบบ';
  end if;

  update auth.users
  set
    encrypted_password = crypt(p_new_password, gen_salt('bf', 10)),
    email_confirmed_at = coalesce(email_confirmed_at, now()),
    raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('must_change_password', v_force_change),
    confirmation_token = coalesce(confirmation_token, ''),
    recovery_token = coalesce(recovery_token, ''),
    email_change_token_new = coalesce(email_change_token_new, ''),
    email_change = coalesce(email_change, ''),
    email_change_token_current = coalesce(email_change_token_current, ''),
    phone_change = coalesce(phone_change, ''),
    phone_change_token = coalesce(phone_change_token, ''),
    reauthentication_token = coalesce(reauthentication_token, ''),
    updated_at = now()
  where id = p_user_id;

  update public.profiles
  set
    must_change_password = v_force_change,
    updated_at = now()
  where id = p_user_id;

  select email into v_actor_email from auth.users where id = auth.uid();
  insert into public.audit_logs (
    actor_id,
    actor_email,
    action,
    table_name,
    record_id,
    old_data,
    new_data
  ) values (
    auth.uid(),
    v_actor_email,
    'RESET_STAFF_PASSWORD',
    'profiles',
    p_user_id::text,
    null,
    jsonb_build_object('email', v_target_email, 'must_change_password', v_force_change)
  );

  return jsonb_build_object(
    'ok', true,
    'user_id', p_user_id,
    'email', v_target_email,
    'must_change_password', v_force_change
  );
end;
$reset_fn$;

revoke all on function public.dev_reset_staff_password(uuid, text) from public, anon;
grant execute on function public.dev_reset_staff_password(uuid, text) to authenticated;

notify pgrst, 'reload schema';
