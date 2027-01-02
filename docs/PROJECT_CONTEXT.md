# Phitamsaving Hub — Project Context & Architecture

เอกสารอ้างอิงสถาปัตยกรรม โครงสร้างฐานข้อมูล PostgreSQL (Supabase), RPCs, Routes, Contexts และ Shared Modules ของระบบ **กลุ่มออมทรัพย์เพื่อการผลิต บ้านพิตำ (Phitamsaving Hub)**

---

## 1. Tech Stack & Routing
- **Frontend:** React 19 + TypeScript (Strict, `verbatimModuleSyntax`, `erasableSyntaxOnly`) + Vite 8 + Tailwind CSS v4 + Lucide Icons
- **Routing:** `HashRouter` (`react-router-dom` v7) สำหรับรองรับ Static Hosting / GitHub Pages
- **Backend & Auth:** Supabase Auth + PostgreSQL + Row Level Security (RLS) + `SECURITY DEFINER` RPCs
- **Typography & Numbers:** `IBM Plex Sans Thai` / `IBM Plex Sans` พร้อมคลาส `.tabular-nums` สำหรับตัวเลขเงินและจำนวนทุกจุด

---

## 2. Database Schema (Tables & Views)

### ตารางหลัก (`public.*`)
1. **`profiles`** — ข้อมูลเจ้าหน้าที่ (`id`, `email`, `prefix`, `full_name`, `nickname`, `phone`, `avatar_url`, `is_active`, `must_change_password`)
2. **`user_roles`** — บทบาทเจ้าหน้าที่ (`president`, `vice_president`, `secretary`, `treasurer`, `accountant`, `dev_manager`, `loan_general`, `loan_emergency`, `loan_rubber_durian`, `savings`, `credit`)
3. **`loan_types`** — ประเภทเงินกู้ (`general`, `emergency`, `rubber_durian` โดย `rubber_durian` ปิดการปล่อยกู้ใหม่ `is_active = false` แต่คงข้อมูลไว้สำหรับสัญญาเดิม/รายงาน) อัตราดอกเบี้ยต่อเดือน และ `required_role`
4. **`system_settings`** — ค่าตั้งค่าระบบ (`cremation_fee_per_death`, `contract_prefix`, ฯลฯ)
5. **`business_days`** — รอบวันทำการรายเดือน (`year_be`, `month`, `business_date`, `cremation_deaths`, `cremation_fee_per_death`, `status`: `'open' | 'closed'`, `interest_accrued_at`)
6. **`members`** — ทะเบียนสมาชิก
   - `member_no` (`text` unique — รองรับตัวเลข `1..1495` และรหัสมีอักษรนำหน้า `ส1..ส28`)
   - `savings_officer_id` (`uuid` FK → `profiles.id`)
   - `monthly_savings_pledge` (`numeric`, default `100`, กฎหลักร้อย: `>= 100 AND mod(monthly_savings_pledge, 100) = 0`)
   - `savings_balance` (`numeric >= 0`)
   - `shares` (`int` generated always as `floor(savings_balance / 10)`) — **10 บาท = 1 หุ้น**
   - `cremation_status`: `'active' | 'forfeited' | 'exempt'`
   - `status`: `'active' | 'resigned' | 'deceased'`
7. **`contracts`** — สัญญาเงินกู้ (`contract_no` รูปแบบ `<member_no>-<MM>/<YY_BE>`, `member_id`, `loan_type_code`, `principal_amount`, `remaining_principal`, `interest_rate_percent`, `officer_id`, `origin_business_day_id`, `status`: `'active' | 'paid_off' | 'voided'`, `source`)
   - คอลัมน์ระเบียบสินเชื่อ & Refinance (Migration 0010): `requires_special_approval`, `collateral_type` (`'savings_book' | 'guarantors_special' | 'land_title' | 'ns3' | 'vehicle_book' | 'other'`), `collateral_ref_no`, `collateral_description`, `collateral_estimated_value`, `refinance_contract_id`, `refinance_payoff_principal`, `refinance_payoff_interest`, `net_disbursement_amount`, `refinance_settled_due_ids`
8. **`contract_guarantors`** — ผู้ค้ำประกันสัญญา (`contract_id`, `guarantor_member_id`, `is_active`)
9. **`contract_transfers`** — ประวัติโอนย้ายผู้ดูแลสัญญา
10. **`loan_requests`** — คำขอสินเชื่อ, Snapshot สถานะสมาชิก/ภาระค้ำประกัน และข้อมูลหลักประกัน/อนุมัติพิเศษ/หักกลบ Refinance (`requires_special_approval`, `collateral_type`, `collateral_ref_no`, `collateral_description`, `collateral_estimated_value`, `refinance_contract_id`, `refinance_payoff_principal`, `refinance_payoff_interest`, `net_disbursement_amount`)
11. **`loan_interest_dues`** — งวดดอกเบี้ยรายเดือน (`contract_id`, `business_day_id` nullable สำหรับยอดยกมา, `period_year_be`, `period_month`, `amount_due`, `status`: `'unpaid' | 'paid' | 'settled' | 'voided'`, `is_brought_forward`)
12. **`loan_payments`** — รายการรับชำระเงินกู้ (`contract_id`, `member_id`, `business_day_id`, `officer_id`, `interest_paid`, `interest_months_paid`, `principal_paid`, `total_paid` generated, `paid_due_ids`, `status`: `'active' | 'voided'`)
13. **`savings_transactions`** — รายการเงินสัจจะ
    - `tx_type`: `'deposit' | 'partial_withdrawal' | 'resignation_settlement' | 'opening_balance'`
    - `status`: `'active' | 'voided'`
    - คอลัมน์ POS Bundle (Migration 0009): `bundle_id uuid`, `receipt_no text` (`SV-<YY_BE><MM>-<4-digit-seq>`), `previous_monthly_pledge numeric`, `new_monthly_pledge numeric`
    - Partial Unique Index: `uq_savings_deposit_active_member_day` (`member_id, business_day_id WHERE tx_type = 'deposit' AND status = 'active'`)
14. **`cremation_payments`** — รายการชำระเงินฌาปนกิจ (`member_id`, `business_day_id`, `officer_id`, `deaths_count`, `fee_per_death_snapshot`, `amount`, `status`: `'active' | 'voided'`, `bundle_id`, `receipt_no`)
    - Partial Unique Index: `uq_cremation_active_member_day` (`member_id, business_day_id WHERE status = 'active'`)
15. **`partial_withdrawal_requests`** — คำขอถอนสัจจะบางส่วน (แจ้งรอบ ธ.ค. → อนุมัติ → จ่ายรอบ ม.ค.)
16. **`resignation_settlements`** — บันทึกการกลบหนี้และลาออก
17. **`void_requests`** — คำขอยกเลิกรายการ (`target_table`: `'loan_payments' | 'savings_transactions' | 'contracts' | 'cremation_payments'`, `target_id`, `reason`, `status`: `'pending' | 'approved' | 'rejected'`)
18. **`audit_logs`** & **`schema_migrations`** — บันทึก Audit อัตโนมัติทุกตาราง และประวัติการรัน 1-Click Auto Update

### Database Integrity Triggers & Views
- **`prevent_hard_delete()`**: บล็อก `DELETE` ถาวรบน `loan_payments`, `savings_transactions`, `contracts`, `cremation_payments` และบล็อก `DELETE/UPDATE` บน `audit_logs`
- **`v_member_debt_summary`**: สรุปยอดสัจจะ หุ้น หนี้เงินกู้คงเหลือรวม จำนวนสัญญา `active` และสถานะ `is_self_covered` (`savings_balance >= total_active_debt`)
- **`v_guarantor_liabilities`**: คำนวณภาระค้ำประกันรายสัญญา (ปลดภาระอัตโนมัติเมื่อผู้กู้ `is_self_covered = true`)

---

## 3. Core PostgreSQL RPCs (`SECURITY DEFINER`)

- **รอบวันทำการ:**
  - `open_business_day(p_year_be, p_month, p_business_date, p_cremation_deaths, p_notes)` — เปิดรอบและตั้งหนี้ดอกเบี้ยรายเดือนปัดขึ้นเป็นบาทเต็ม (`CEIL`)
  - `close_business_day(p_business_day_id)` — ปิดรอบและตัดสิทธิ์ฌาปนกิจ (`forfeited`) สมาชิกที่ค้างจ่ายในรอบที่มีผู้เสียชีวิต
- **สินเชื่อและรับชำระเงินกู้ (Credit Policy & POS — Migration 0010):**
  - `format_contract_no(p_member_no, p_month, p_year_be)` — สร้างเลขสัญญา `<member_no>-<MM>/<YY>`
  - `create_loan_request(..., p_collateral_type, p_collateral_ref_no, p_collateral_description, p_collateral_estimated_value, p_refinance_contract_id)` — บังคับโควตา 1 สัญญา `active` ต่อประเภท (`general` / `emergency`), โหมด Refinance ปิดสัญญาสามัญเดิม (ยอดรับสุทธิ > 0), เกณฑ์สัจจะ 100% (`savings_book`) vs เกินสัจจะ (`requires_special_approval = true` + ผู้ค้ำ `active` 2 คน), และเพดานฉุกเฉิน ≤ 50,000 บาท + หลักทรัพย์ค้ำประกัน
  - `review_loan_request(p_request_id, p_decision, p_note)` — อนุมัติ/ตีกลับ/ปฏิเสธคำขอ โดยเมื่ออนุมัติคำขอ Refinance จะปิดสัญญาสามัญเดิม (`paid_off`), เปลี่ยนงวดดอกเบี้ยค้างเดิมเป็น `settled`, ปลดผู้ค้ำเดิม (`is_active = false`) และคัดลอกข้อมูลหลักประกัน/ยอดหักกลบจริงลงสัญญาใหม่แบบ Atomic
  - `transfer_contract(p_contract_id, p_new_officer_id, p_reason)`
  - `import_contracts_batch(...)` — นำเข้าสัญญาพร้อมผู้ค้ำและงวดดอกเบี้ยค้างยกมา
  - `record_loan_payment(p_contract_id, p_interest_months, p_principal_paid, p_notes)` — ตัดดอกเบี้ยแบบ FIFO และบังคับจ่ายดอกเบี้ยค้างครบทุกงวดก่อนตัดเงินต้น
- **ฝ่ายสัจจะ & ฌาปนกิจ (POS Bundle & Hundreds Rule — Migration 0009):**
  - `record_savings_pos_bundle(p_member_id, p_savings_amount, p_notes)` — บันทึกฝากสัจจะหลักร้อย (`>= 100`, `% 100 = 0`) + บังคับจ่ายคู่ฌาปนกิจ (`cremation_status = 'active'` และ `cremation_deaths > 0`) + ปรับยอดส่งประจำเดือน ม.ค. (ห้ามลดยอดหากมีสัญญากู้คงค้าง) ใน Transaction เดียว พร้อมออกเลขใบเสร็จ `SV-<YY_BE><MM>-<4-digit-seq>`
  - `get_member_savings_pos_status(p_member_id)` — คืนสถานะจ่ายในรอบปัจจุบัน, สัญญากู้คงค้าง และจำนวนรอบที่ปิดแล้วซึ่งสมาชิกขาดส่งสะสม
  - `record_savings_deposit(p_member_id, p_amount, p_notes)` / `update_monthly_pledge(p_member_id, p_new_pledge)` — บังคับกฎหลักร้อยและกฎห้ามลดยอดเมื่อมีสัญญากู้คงค้าง
  - `record_cremation_payment(p_member_id, p_notes)`
  - `create_partial_withdrawal_request(...)` / `review_partial_withdrawal(...)` / `payout_partial_withdrawal(...)`
  - `settle_and_resign_member(p_member_id, p_note)`
- **ระบบ Void & บัญชีผู้ใช้ & 1-Click Auto Update:**
  - `approve_void_request(p_void_id, p_decision, p_review_note)` — ย้อนคืนรายการแบบ Atomic (รองรับทั้งการยกเลิกคู่ `bundle_id` ของสัจจะ/ฌาปนกิจ และการ Void สัญญา Refinance ที่คืนสถานะสัญญาสามัญเดิม งวดดอกเบี้ย `refinance_settled_due_ids` และผู้ค้ำประกันเดิมกลับเป็น `active`)
  - `dev_create_staff_user(...)` / `change_my_password(p_new_password)` / `get_my_roles()` / `get_my_profile()`
  - `dev_get_applied_migrations()` / `dev_apply_migration(p_id, p_title, p_sql)` — ระบบ 1-Click Auto Update (ซิงค์ไฟล์ผ่าน `supabase/migrations/`, `public/`, และ `public/migrations_manifest.json`)

---

## 4. Frontend Routes, Contexts & Shared Modules

### Routes (`src/App.tsx`)
- `/executive` — `ExecutiveDashboard` (ผู้บริหาร / DevManager)
- `/dashboard` — `StaffDashboard`
- `/members` — `MembersPage` (ทะเบียนสมาชิก, เพิ่ม/แก้ไขภายใต้กฎหลักร้อย, กลบหนี้ลาออก)
- `/loan-requests` — `LoanRequestsPage` (Credit Origination Workbench 3 แท็บ Split-Screen, วิเคราะห์สินเชื่อ/ผู้ค้ำ/หลักทรัพย์, รีไฟแนนซ์สัญญาสามัญเดิม & โอนย้ายสัญญา)
- `/contracts` — `ContractsPage`
- `/payments` — `PaymentsPage` (POS รับชำระเงินกู้ 100vh Split Layout + Multi-Contract Auto-Advance)
- `/savings` — `SavingsPage` (POS ฝ่ายสัจจะ & ฌาปนกิจ 100vh Split Layout + แท็บถอนบางส่วน ธ.ค./ม.ค.)
- `/guarantors` — `GuarantorsPage`
- `/reports` — `ReportsPage`
- `/devmanager` — `DevManagerPage` (1-Click Auto Update, จัดการเจ้าหน้าที่, เปิด/ปิดรอบวันทำการ, อนุมัติ Void, นำเข้า CSV, Audit Logs)
- `/profile` — `ProfilePage` (และ `ForcePasswordChangePage` เมื่อเข้าใช้ครั้งแรก)

### Contexts (`src/contexts/`)
- **`AuthContext.tsx` (`useAuth`)**: จัดการ Session, Profile, Roles, `activeBusinessDay`, `myContractIndexByMemberNo` และ Role Flags (`isExecutive`, `isDevManager`, `isPresident`, `isLoanOfficer`, `isSavingsOfficer`, `isCreditOfficer`, `isMemberManager`)
- **`FeedbackModalContext.tsx` (`useFeedbackModal`)**: Global Modal แจ้งสถานะ `showLoading`, `updateProgress`, `showSuccess`, `showError`, `close`

### Shared Components (`src/components/`)
- **`AppShell.tsx`**: โครงสร้างเมนูหลัก Desktop Sidebar / Mobile Navigation
- **`ui.tsx`**: Primitives กลาง (`PageHeader`, `Card`, `StatCard`, `Badge`, `Alert`, `Modal`, `Button`, `InputField`, `SelectField`, `TextareaField`, `EmptyState`, `Spinner`)
- **`ReceiptTemplate.tsx`**: เทมเพลตใบเสร็จกลาง รองรับกระดาษ `'58mm' | '80mm' | 'A5'` ทั้ง `kind: 'loan'` (รับชำระเงินกู้) และ `kind: 'savings'` (เงินฝากสัจจะ + หุ้น + ปรับยอดประจำ ม.ค. + ฌาปนกิจ) ซ่อนเงินรับ/เงินทอนอัตโนมัติเมื่อพิมพ์ซ้ำจากประวัติ
- **`VoidRequestModal.tsx`**: Modal ส่งคำขอยกเลิกรายการไปยัง `void_requests` (ห้าม Hard Delete)
- **`DevAutoUpdaterPanel.tsx`** / **`DatabaseRepairBanner.tsx`** / **`ContractCsvImporter.tsx`**

### Shared Utilities (`src/lib/`)
- **`supabase.ts`**: Supabase Client และ `fetchAllMembers()` (ดึงข้อมูลแบบแบ่งหน้าละ 1,000 แถว พร้อมเรียงรหัสแบบ Natural Sort `1..1495` ตามด้วย `ส1..ส28`)
- **`format.ts`**: `formatBaht`, `formatBahtUnit`, `formatThaiDate`, `formatThaiDateTime`, `formatPeriodLabel`, `formatContractNo`, `calcMonthlyInterestCeil`, `compareMemberNo`, `loanTypeLabel`, `collateralTypeLabel`, `voidTableLabel`, `downloadCsv`
- **`receipt.ts`**: `ReceiptData` (`LoanReceiptData | SavingsReceiptData`), `ReceiptPaperSize`, `formatReceiptRefNo` และ `printReceipt(data, options)` ซึ่งพิมพ์ผ่าน isolated hidden `<iframe>` โดยแยกข้อผิดพลาดจากการพิมพ์ออกจาก Transaction 100%
- **`autoUpdater.ts`** & **`contractImport.ts`**: ระบบตรวจสอบ/รัน SQL Migration แบบ 1-Click และการนำเข้าสัญญา CSV
