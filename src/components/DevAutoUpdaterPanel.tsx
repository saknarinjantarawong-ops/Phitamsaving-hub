import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  RotateCw,
  ShieldCheck,
  Users,
  Zap,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { formatThaiDateTime } from '../lib/format'
import {
  checkAutoUpdaterStatus,
  runMigrationsOneClick,
  syncDefault910MembersOneClick,
  type AutoUpdaterStatus,
} from '../lib/autoUpdater'
import { Alert, Badge, Button, Card } from './ui'

const SUPABASE_SQL_EDITOR_URL =
  'https://supabase.com/dashboard/project/cyzvtjbcmiamjhhczofr/sql/new'

export function DevAutoUpdaterPanel({
  onAfterRun,
  onOpenContractImport,
}: {
  onAfterRun?: () => void
  onOpenContractImport?: () => void
}) {
  const { refreshUserData } = useAuth()
  const [status, setStatus] = useState<AutoUpdaterStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [progressMsg, setProgressMsg] = useState<string | null>(null)
  const [resultMsg, setResultMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  )

  // One-time bootstrap SQL copy state (only used before 0005 is installed)
  const [bootstrapSql, setBootstrapSql] = useState('')
  const [copiedBootstrap, setCopiedBootstrap] = useState(false)

  const loadStatus = useCallback(async () => {
    setLoading(true)
    const st = await checkAutoUpdaterStatus()
    setStatus(st)
    if (!st.engineInstalled) {
      fetch(`${import.meta.env.BASE_URL}0005_enable_one_click_updater.sql?v=${Date.now()}`)
        .then((r) => (r.ok ? r.text() : ''))
        .then((txt) => setBootstrapSql(txt))
        .catch(() => {})
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    loadStatus()
  }, [loadStatus])

  const handleCopyBootstrap = async () => {
    if (!bootstrapSql) return
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(bootstrapSql)
        setCopiedBootstrap(true)
        return
      }
    } catch {
      // Fallback below
    }
    const el = document.createElement('textarea')
    el.value = bootstrapSql
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.top = '-9999px'
    document.body.appendChild(el)
    el.focus()
    el.select()
    el.setSelectionRange(0, bootstrapSql.length)
    document.execCommand('copy')
    document.body.removeChild(el)
    setCopiedBootstrap(true)
  }

  const handleRunPendingOrForceSync = async (forceAll: boolean) => {
    if (!status) return
    const list = forceAll ? status.manifest : status.pending
    if (list.length === 0) {
      setResultMsg({ type: 'success', text: 'ระบบเป็นเวอร์ชันล่าสุดครบทุกรายการแล้ว' })
      return
    }
    setRunning(true)
    setResultMsg(null)
    const { appliedCount, error } = await runMigrationsOneClick(list, (msg) => setProgressMsg(msg))
    setProgressMsg(null)
    setRunning(false)

    if (error) {
      setResultMsg({ type: 'error', text: `อัปเดตไม่สำเร็จ: ${error}` })
    } else {
      setResultMsg({
        type: 'success',
        text: `อัปเดตฐานข้อมูลอัตโนมัติสำเร็จ ${appliedCount} รายการ! พร้อมใช้งานทันที`,
      })
      await Promise.all([loadStatus(), refreshUserData()])
      onAfterRun?.()
    }
  }

  const handleSync910Members = async () => {
    setRunning(true)
    setResultMsg(null)
    const { total, error } = await syncDefault910MembersOneClick((msg) => setProgressMsg(msg))
    setProgressMsg(null)
    setRunning(false)

    if (error) {
      setResultMsg({ type: 'error', text: `ซิงค์สมาชิกไม่สำเร็จ: ${error}` })
    } else {
      setResultMsg({
        type: 'success',
        text: `ซิงค์ทะเบียนสมาชิกตั้งต้นครบ ${total} คน (เลข 1–1495 และ ส1–ส28) อัตโนมัติเรียบร้อยแล้ว!`,
      })
      await refreshUserData()
      onAfterRun?.()
    }
  }

  return (
    <div className="space-y-4">
      {resultMsg && (
        <Alert variant={resultMsg.type === 'success' ? 'success' : 'error'}>
          {resultMsg.text}
        </Alert>
      )}

      {progressMsg && (
        <Alert variant="info">
          <div className="flex items-center gap-2 font-semibold">
            <RotateCw className="h-4 w-4 animate-spin" />
            <span>{progressMsg}</span>
          </div>
        </Alert>
      )}

      {/* Card 1: 1-Click Database Auto-Updater */}
      <Card className="overflow-hidden border-[#1E3A8A]/25 p-0">
        <div className="bg-gradient-to-r from-[#0F172A] to-[#1E3A8A] px-5 py-4 text-white">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-400/20 text-amber-300">
                <Zap className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold">
                  ระบบอัปเดตฐานข้อมูลอัตโนมัติ (1-Click Auto Update)
                </h2>
                <p className="text-xs text-slate-300">
                  กดปุ่มเดียวในหน้านี้เพื่อรันอัปเดตระบบโดยไม่ต้องเปิด Supabase SQL Editor
                </p>
              </div>
            </div>
            {!loading &&
              (status?.engineInstalled ? (
                <Badge variant="green">พร้อมทำงานอัตโนมัติ 1 คลิก</Badge>
              ) : (
                <Badge variant="gold">รอเปิดใช้งานครั้งแรก (ครั้งเดียว)</Badge>
              ))}
          </div>
        </div>

        <div className="space-y-4 p-5">
          {loading ? (
            <p className="text-sm text-[#64748B]">กำลังตรวจสอบสถานะระบบอัปเดตอัตโนมัติ...</p>
          ) : !status?.engineInstalled ? (
            <div className="space-y-3.5 rounded-xl border-2 border-amber-300 bg-amber-50/70 p-4">
              <p className="text-sm leading-relaxed text-[#0F172A]">
                <strong>เปิดใช้งานครั้งแรกแค่ครั้งเดียว:</strong> เนื่องจากในฐานข้อมูลยังไม่มีตัวรับคำสั่งอัตโนมัติ
                กรุณากดวางชุดคำสั่งเปิดระบบใน SQL Editor <strong>ครั้งสุดท้ายนี้ครั้งเดียว</strong>{' '}
                (ชุดนี้จะปรับเลขสัญญาแบบใหม่ <strong>359-03/69</strong> ให้เสร็จพร้อมกันเลย)
                <br />
                <span className="text-xs text-[#475569]">
                  หลังจากเปิดใช้งานแล้ว ครั้งต่อไปที่มีอัปเดตระบบใหม่ แค่กดปุ่มในหน้านี้ปุ่มเดียวจบครับ!
                </span>
              </p>

              <div className="grid gap-2.5 sm:grid-cols-3">
                <Button
                  variant={copiedBootstrap ? 'secondary' : 'gold'}
                  onClick={handleCopyBootstrap}
                  disabled={!bootstrapSql}
                  className="w-full justify-center py-3"
                >
                  {copiedBootstrap ? (
                    <>
                      <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                      คัดลอกแล้ว!
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      1. คัดลอก SQL เปิดปุ่มอัตโนมัติ
                    </>
                  )}
                </Button>

                <a
                  href={SUPABASE_SQL_EDITOR_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 py-3 text-sm font-semibold text-white hover:bg-[#1E3A8A]"
                >
                  <ExternalLink className="h-4 w-4 text-amber-300" />
                  2. เปิด SQL Editor (วาง + Run)
                </a>

                <Button
                  variant="primary"
                  onClick={async () => {
                    await Promise.all([loadStatus(), refreshUserData()])
                  }}
                  className="w-full justify-center py-3"
                >
                  <RotateCw className="h-4 w-4" />
                  3. รันแล้ว กดเปิดใช้งาน
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
                  <div>
                    <p className="text-sm font-bold text-emerald-950">
                      {status.pending.length > 0
                        ? `พบรายการอัปเดตระบบใหม่ ${status.pending.length} รายการ`
                        : 'ฐานข้อมูลของคุณเป็นเวอร์ชันล่าสุดครบทุกรายการแล้ว'}
                    </p>
                    <p className="text-xs text-emerald-800">
                      ตรวจสิทธิ์เฉพาะ DevManager และบันทึกประวัติลง Audit Log ทุกครั้งอัตโนมัติ
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {status.pending.length > 0 ? (
                    <Button
                      variant="gold"
                      onClick={() => handleRunPendingOrForceSync(false)}
                      disabled={running}
                    >
                      <Zap className="h-4 w-4" />
                      {running
                        ? 'กำลังอัปเดต...'
                        : `อัปเดตอัตโนมัติทันที (${status.pending.length})`}
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      onClick={() => handleRunPendingOrForceSync(true)}
                      disabled={running}
                    >
                      <Zap className="h-4 w-4" />
                      {running ? 'กำลังซิงค์...' : 'กดซิงค์อัปเดตล่าสุดอัตโนมัติ (1 คลิก)'}
                    </Button>
                  )}
                </div>
              </div>

              {status.applied.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-bold uppercase tracking-wide text-[#475569]">
                    ประวัติชุดอัปเดตที่ติดตั้งแล้ว ({status.applied.length} รายการ)
                  </p>
                  <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0]">
                    {status.applied.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col gap-1 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div>
                          <span className="font-mono font-bold text-[#1E3A8A]">{item.id}</span>
                          {item.title && <span className="ml-2 text-[#0F172A]">{item.title}</span>}
                        </div>
                        <span className="text-[11px] text-[#64748B]">
                          {formatThaiDateTime(item.applied_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </Card>

      {/* Card 2: 1-Click Direct Data Actions (Works right now without SQL Editor!) */}
      <Card className="p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#1E3A8A]">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#0F172A]">
                ซิงค์ทะเบียนสมาชิกตั้งต้น 910 คนอัตโนมัติ (กดปุ่มเดียวทำงานทันที)
              </h3>
              <p className="mt-0.5 text-xs text-[#475569]">
                บันทึก/อัปเดตรายชื่อสมาชิกทั้ง 910 ราย (เลข 1–1495 และ ส1–ส28) ลงฐานข้อมูลโดยตรงผ่านระบบเว็บ
                โดยไม่ทับยอดเงินฝากสัจจะที่มีอยู่แล้ว
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            onClick={handleSync910Members}
            disabled={running}
            className="shrink-0"
          >
            <Users className="h-4 w-4" />
            {running ? 'กำลังทำงาน...' : 'ซิงค์สมาชิก 910 คนทันที'}
          </Button>
        </div>
      </Card>

      {onOpenContractImport && (
        <Card className="border-amber-300 bg-amber-50/40 p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-bold text-[#0F172A]">
                นำเข้าสัญญาเงินกู้ปัจจุบัน (ชุด 171 สัญญาของ ศักดิ์นรินทร์ + อัปโหลด CSV เจ้าหน้าที่คนอื่น)
              </h3>
              <p className="mt-0.5 text-xs text-[#475569]">
                แปลงเลขสัญญาเดือนหลักเดียวเป็น 2 หลักอัตโนมัติ (เช่น 13-3/68 → 13-03/68) พร้อมผูกผู้ค้ำประกันและระบุเดือนค้างดอกเบี้ยยกมาได้
              </p>
            </div>
            <Button variant="gold" onClick={onOpenContractImport} className="shrink-0">
              <Zap className="h-4 w-4" />
              เปิดหน้านำเข้า 171 สัญญา / CSV
            </Button>
          </div>
        </Card>
      )}
    </div>
  )
}
