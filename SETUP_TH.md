# คู่มือการติดตั้ง Phitamsaving Hub (ทำบนมือถือได้ทั้งหมด)

## 1. ตั้งค่า Supabase ฐานข้อมูล (ทำครั้งเดียว)
1. เปิด **Supabase Dashboard** → เลือกโปรเจกต์ `cyzvtjbcmiamjhhczofr`
2. ไปที่เมนู **SQL Editor** → กด **New query**
3. คัดลอกโค้ดทั้งหมดจากไฟล์ `supabase/migrations/0001_init_schema.sql` แล้วกด **Run**

## 2. ปิดการสมัครบัญชีเอง (Disable Public Signup)
1. ไปที่ **Authentication → Sign In / Providers** (หรือ User Signups)
2. ปิดตัวเลือก **Allow new users to sign up** แล้วกด **Save**

## 3. สร้างบัญชี DevManager คนแรก
1. ไปที่ **Authentication → Users → Add user → Create new user**
2. กรอกอีเมลและรหัสผ่านของคุณ (ติ๊ก **Auto Confirm User**)
3. กลับมาที่ **SQL Editor** แล้วรันคำสั่งนี้ (เปลี่ยนอีเมลเป็นของคุณ):
   ```sql
   insert into public.user_roles (user_id, role)
   select id, 'dev_manager'::public.app_role
   from auth.users
   where email = 'YOUR_EMAIL_HERE'
   on conflict do nothing;
   ```

## 4. เปิดใช้งาน Edge Function สำหรับสร้างบัญชีเจ้าหน้าที่ (ไม่ใช้ Service Key หน้าเว็บ)
1. ไปที่ **Edge Functions → Deploy a new function**
2. ตั้งชื่อฟังก์ชันว่า `create-staff-user`
3. คัดลอกโค้ดจากไฟล์ `supabase/functions/create-staff-user/index.ts` ไปวางและกด **Deploy**
   *(Supabase จะใส่ `SUPABASE_SERVICE_ROLE_KEY` ให้อัตโนมัติฝั่ง Server หรือตรวจสอบได้ที่ Edge Functions → Secrets)*

## 5. เปิด GitHub Pages
1. ไปที่ GitHub Repository → **Settings → Pages**
2. ตรง **Source** เลือก **GitHub Actions**
3. ทุกครั้งที่ Push โค้ดขึ้น Branch `main` เว็บจะ Deploy อัตโนมัติครับ
