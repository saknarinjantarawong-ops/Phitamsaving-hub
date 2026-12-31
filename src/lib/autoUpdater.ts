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

export async function ensureStaffUserRpcInstalled(): Promise<{ ok: boolean; error: string | null }> {
  const res = await fetch(`${import.meta.env.BASE_URL}0007_create_staff_user_rpc.sql?v=${Date.now()}`)
  if (!res.ok) {
    return { ok: false, error: `โหลดไฟล์ 0007_create_staff_user_rpc.sql ไม่สำเร็จ (HTTP ${res.status})` }
  }
  const sql = await res.text()
  const { error } = await supabase.rpc('dev_apply_migration', {
    p_id: '0007_create_staff_user_rpc',
    p_title: 'ระบบสร้างบัญชีเจ้าหน้าที่และตั้งรหัสผ่านผ่านฐานข้อมูลโดยตรง (ไม่ต้องพึ่ง Edge Function)',
    p_sql: sql,
  })
  if (error) {
    return { ok: false, error: error.message }
  }
  return { ok: true, error: null }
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
  onProgress?: (msg: string) => void
): Promise<{ appliedCount: number; error: string | null }> {
  let count = 0
  for (const mig of migrationsToRun) {
    onProgress?.(`กำลังอัปเดต: ${mig.title}...`)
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
  }
  return { appliedCount: count, error: null }
}

export async function syncDefault910MembersOneClick(
  onProgress?: (msg: string) => void
): Promise<{ total: number; error: string | null }> {
  onProgress?.('กำลังโหลดรายชื่อสมาชิกตั้งต้น 910 คน...')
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
    onProgress?.(`กำลังบันทึกข้อมูลสมาชิก ${Math.min(i + chunk.length, rows.length)} / ${rows.length} คน...`)
    const { error } = await supabase.from('members').upsert(chunk, { onConflict: 'member_no' })
    if (error) {
      return { total: i, error: error.message }
    }
  }
  return { total: rows.length, error: null }
}
