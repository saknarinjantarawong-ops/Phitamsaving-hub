# AGENTS.md — Phitamsaving Hub

เอกสารนี้กำหนดแนวทางปฏิบัติบังคับสำหรับ AI Coding Agents ทุกตัวที่ทำงานในโปรเจกต์ **Phitamsaving Hub**

## กฎและเอกสารอ้างอิงหลัก (Mandatory References)

ก่อนวางแผน ออกแบบ หรือแก้ไขโค้ดทุกครั้ง **ต้องอ่านและปฏิบัติตามไฟล์ต่อไปนี้อย่างเคร่งครัด**:

1. **[`.antigravityrules`](./.antigravityrules)** — กฎหลักของโปรเจกต์ (บังคับใช้ทุกข้อ):
   - Source of Truth และการห้ามใส่ค่าลับ/ข้อมูลจริงของสมาชิกในโค้ดหรือเอกสาร
   - กฎ Minimalist UI Copy (ห้ามใส่ subtitle, helper text, intro paragraph, ประโยคสอนใช้งาน หรือ badge อธิบายฟีเจอร์ใน JSX)
   - กฎการแจ้งสถานะด้วย `useFeedbackModal()` (`src/contexts/FeedbackModalContext.tsx`) เท่านั้น
   - การใช้ Shared Architecture (`useAuth()`, `src/components/ui.tsx`, `src/lib/format.ts`, `fetchAllMembers()`, `HashRouter`)
   - ความถูกต้องของข้อมูลการเงินและฐานข้อมูล (No Hard Delete, Server-Side RPC Enforcement, และการซิงก์ SQL Migration ครบทั้ง 3 จุด)
   - วินัยขอบเขตงานและการตรวจสอบคุณภาพโค้ด (`npm run lint` และ `npm run build`)

2. **[`docs/PROJECT_CONTEXT.md`](./docs/PROJECT_CONTEXT.md)** — เอกสารบริบทและสถาปัตยกรรมของระบบ:
   - โครงสร้างตารางฐานข้อมูล, RLS Policies, Views และ PostgreSQL RPCs
   - โครงสร้าง Routes, Contexts, Shared Components และ Utilities
   - หากยังไม่มีไฟล์หรือเมื่อจบงานที่มีการเพิ่มตาราง, RPC, Route หรือ Shared Component ใหม่ ให้เสนออัปเดต `docs/PROJECT_CONTEXT.md` เฉพาะส่วนที่เปลี่ยนแปลงตามที่ระบุใน `.antigravityrules`

3. **[`design-system/phitamsaving-hub/MASTER.md`](./design-system/phitamsaving-hub/MASTER.md)** และ **[`src/index.css`](./src/index.css)** — ระบบสี ฟอนต์ (`IBM Plex Sans Thai` / `IBM Plex Sans`), `.tabular-nums` และสเปกคอมโพเนนต์
