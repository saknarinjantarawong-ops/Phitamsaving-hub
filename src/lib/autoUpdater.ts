import { supabase } from './supabase'

export interface ManifestMigration {
  id: string
  title: string
  file: string
}

export interface AppliedMigration {
  id: string
  title: string
  applied_at: string
}

export interface AutoUpdaterStatus {
  engineInstalled: boolean
  applied: AppliedMigration[]
  manifest: ManifestMigration[]
  pending: ManifestMigration[]
}

export const isMissingFnError = (err: { code?: string; message?: string } | null) =>
  Boolean(
    err &&
      (err.code === 'PGRST202' ||
        err.code === '42883' ||
        err.message?.includes('Could not find the function'))
  )

const STAFF_PASSWORD_MIGRATION_ID = '0008_force_first_login_password_change'
const STAFF_PASSWORD_MIGRATION_FILE = '0008_force_first_login_password_change.sql'
const STAFF_PASSWORD_MIGRATION_TITLE =
  'ระบบบังคับเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งแรก และห้ามตั้งรหัสใหม่ซ้ำรหัสเดิม'

let staffRpcVerifiedInMemory = false

export async function ensureStaffUserRpcInstalled(): Promise<{
  ok: boolean
  newlyInstalled: boolean
  error: string | null
}> {
  if (staffRpcVerifiedInMemory) {
    return { ok: true, newlyInstalled: false, error: null }
  }

  const appliedRes = await supabase.rpc('dev_get_applied_migrations')
  if (!appliedRes.error && Array.isArray(appliedRes.data)) {
    const alreadyHas0008 = (appliedRes.data as AppliedMigration[]).some(
      (m) => m.id === STAFF_PASSWORD_MIGRATION_ID
    )
    if (alreadyHas0008) {
      staffRpcVerifiedInMemory = true
      return { ok: true, newlyInstalled: false, error: null }
    }
  }

  const res = await fetch(
    `${import.meta.env.BASE_URL}${STAFF_PASSWORD_MIGRATION_FILE}?v=${Date.now()}`
  )
  if (!res.ok) {
    return {
      ok: false,
      newlyInstalled: false,
      error: `โหลดไฟล์ ${STAFF_PASSWORD_MIGRATION_FILE} ไม่สำเร็จ (HTTP ${res.status})`,
    }
  }
  const sql = await res.text()
  const { error } = await supabase.rpc('dev_apply_migration', {
    p_id: STAFF_PASSWORD_MIGRATION_ID,
    p_title: STAFF_PASSWORD_MIGRATION_TITLE,
    p_sql: sql,
  })
  if (error) {
    return { ok: false, newlyInstalled: false, error: error.message }
  }
  staffRpcVerifiedInMemory = true
  return { ok: true, newlyInstalled: true, error: null }
}

export async function checkAutoUpdaterStatus(): Promise<AutoUpdaterStatus> {
  const [rpcRes, manifestRes] = await Promise.all([
    supabase.rpc('dev_get_applied_migrations'),
    fetch(`${import.meta.env.BASE_URL}migrations_manifest.json?v=${Date.now()}`)
      .then((r) => (r.ok ? (r.json() as Promise<ManifestMigration[]>) : []))
      .catch(() => [] as ManifestMigration[]),
  ])

  if (rpcRes.error) {
    if (isMissingFnError(rpcRes.error)) {
      return {
        engineInstalled: false,
        applied: [],
        manifest: manifestRes,
        pending: manifestRes,
      }
    }
    return {
      engineInstalled: false,
      applied: [],
      manifest: manifestRes,
      pending: manifestRes,
    }
  }

  const applied = Array.isArray(rpcRes.data) ? (rpcRes.data as AppliedMigration[]) : []
  const appliedIds = new Set(applied.map((a) => a.id))
  const pending = manifestRes.filter((m) => !appliedIds.has(m.id))

  return {
    engineInstalled: true,
    applied,
    manifest: manifestRes,
    pending,
  }
}

export async function runMigrationsOneClick(
  migrationsToRun: ManifestMigration[],
  onProgress?: (msg: string, percent?: number) => void
): Promise<{ appliedCount: number; error: string | null }> {
  let count = 0
  const total = migrationsToRun.length || 1
  for (const mig of migrationsToRun) {
    onProgress?.(`กำลังอัปเดต: ${mig.title}...`, Math.round((count / total) * 100))
    const res = await fetch(`${import.meta.env.BASE_URL}${mig.file}?v=${Date.now()}`)
    if (!res.ok) {
      return { appliedCount: count, error: `โหลดไฟล์ ${mig.file} ไม่สำเร็จ (HTTP ${res.status})` }
    }
    const sql = await res.text()
    const { error } = await supabase.rpc('dev_apply_migration', {
      p_id: mig.id,
      p_title: mig.title,
      p_sql: sql,
    })
    if (error) {
      return { appliedCount: count, error: `[${mig.id}] ${error.message}` }
    }
    count += 1
    onProgress?.(`อัปเดตแล้ว ${count} / ${total} รายการ`, Math.round((count / total) * 100))
  }
  return { appliedCount: count, error: null }
}

export async function syncDefault910MembersOneClick(
  onProgress?: (msg: string, percent?: number) => void
): Promise<{ total: number; error: string | null }> {
  onProgress?.('กำลังโหลดรายชื่อสมาชิกตั้งต้น 910 คน...', 5)
  const res = await fetch(`${import.meta.env.BASE_URL}members_910.json?v=${Date.now()}`)
  if (!res.ok) {
    return { total: 0, error: `โหลดไฟล์ members_910.json ไม่สำเร็จ (HTTP ${res.status})` }
  }
  const rows = (await res.json()) as {
    member_no: string
    prefix: string
    full_name: string
    cremation_status: string
    status: string
  }[]

  const chunkSize = 300
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize)
    const done = Math.min(i + chunk.length, rows.length)
    const pct = Math.round((done / Math.max(rows.length, 1)) * 100)
    onProgress?.(`กำลังบันทึกข้อมูลสมาชิก ${done} / ${rows.length} คน...`, pct)
    const { error } = await supabase.from('members').upsert(chunk, { onConflict: 'member_no' })
    if (error) {
      return { total: i, error: error.message }
    }
  }
  return { total: rows.length, error: null }
}
