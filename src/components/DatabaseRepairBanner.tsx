import { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  ExternalLink,
  FileText,
  RotateCw,
  Users,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { Button, Card } from './ui'

const SUPABASE_SQL_EDITOR_URL =
  'https://supabase.com/dashboard/project/cyzvtjbcmiamjhhczofr/sql/new'

export function DatabaseRepairBanner() {
  const {
    schemaMissing,
    schemaIncomplete,
    memberImportPending,
    contractFormatPending,
    isDevManager,
    refreshingRoles,
    refreshUserData,
    user,
  } = useAuth()
  const [sqlText, setSqlText] = useState<string>('')
  const [loadingSql, setLoadingSql] = useState(false)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const [showRawBox, setShowRawBox] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const mode: 'init' | 'repair' | 'members910' | 'contractFormat' | null = schemaMissing
    ? 'init'
    : schemaIncomplete
    ? 'repair'
    : memberImportPending && isDevManager
    ? 'members910'
    : contractFormatPending && isDevManager
    ? 'contractFormat'
    : null

  const targetFile =
    mode === 'init'
      ? '0001_init_schema.sql'
      : mode === 'repair'
      ? '0002_role_fix.sql'
      : mode === 'members910'
      ? '0003_import_910_members.sql'
      : '0004_contract_no_format.sql'

  useEffect(() => {
    if (!mode) return
    let cancelled = false
    setCopied(false)
    setCopyError(false)
    setLoadingSql(true)
    fetch(`${import.meta.env.BASE_URL}${targetFile}?v=${Date.now()}`)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((txt) => {
        if (!cancelled) {
          setSqlText(txt)
          setLoadingSql(false)
        }
      })
      .catch(() => {
        if (!cancelled) setLoadingSql(false)
      })
    return () => {
      cancelled = true
    }
  }, [mode, targetFile])

  if (!mode) return null

  const fallbackCopy = (text: string) => {
    try {
      const el = document.createElement('textarea')
      el.value = text
      el.setAttribute('readonly', '')
      el.style.position = 'fixed'
      el.style.top = '-9999px'
      document.body.appendChild(el)
      el.focus()
      el.select()
      el.setSelectionRange(0, text.length)
      const ok = document.execCommand('copy')
      document.body.removeChild(el)
      return ok
    } catch {
      return false
    }
  }

  const handleCopy = async () => {
    if (!sqlText) return
    setCopyError(false)
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(sqlText)
        setCopied(true)
        return
      }
    } catch {
      // Fall through to execCommand fallback
    }
    if (fallbackCopy(sqlText)) {
      setCopied(true)
    } else {
      setCopyError(true)
      setShowRawBox(true)
    }
  }

  const headerTag =
    mode === 'contractFormat'
      ? 'อัปเดตรูปแบบเลขที่สัญญาใหม่ (359-03/69)'
      : mode === 'members910'
      ? 'พร้อมนำเข้าทะเบียนสมาชิกตั้งต้น (910 คน)'
      : 'พบสาเหตุที่บทบาท DevManager ยังไม่แสดง'

  const headerTitle =
    mode === 'contractFormat'
      ? 'เปลี่ยนเลขที่สัญญาเป็น เลขสมาชิก-ดด/ปป และห้ามกู้ซ้ำในเดือนเดียวกัน'
      : mode === 'members910'
      ? 'นำเข้าสมาชิก 910 ราย (เลข 1–1495 และ ส1–ส28)'
      : 'ชุดคำสั่ง SQL ตอนติดตั้งครั้งแรกถูกตัดครึ่งบนมือถือ'

  const copyBtnLabel =
    mode === 'contractFormat'
      ? '1. คัดลอก SQL เลขสัญญาใหม่'
      : mode === 'members910'
      ? '1. คัดลอก SQL สมาชิก 910 คน'
      : '1. คัดลอก SQL ซ่อมระบบ'

  const refreshBtnLabel =
    mode === 'contractFormat'
      ? '3. รันแล้ว กดยืนยันอัปเดต'
      : mode === 'members910'
      ? '3. รันแล้ว กดดูสมาชิก 910 คน'
      : '3. รันแล้ว กดรับสิทธิ์'

  return (
    <Card className="mb-5 overflow-hidden border-2 border-[#A16207] bg-white shadow-md">
      <div className="bg-gradient-to-r from-[#0F172A] to-[#1E3A8A] px-4 py-3.5 text-white sm:px-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300">
            {mode === 'contractFormat' ? (
              <FileText className="h-5 w-5" />
            ) : mode === 'members910' ? (
              <Users className="h-5 w-5" />
            ) : (
              <Database className="h-5 w-5" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-amber-300">
              {headerTag}
            </p>
            <h2 className="mt-0.5 text-base font-bold leading-snug sm:text-lg">{headerTitle}</h2>
          </div>
        </div>
      </div>

      <div className="space-y-4 p-4 sm:p-5">
        {mode === 'contractFormat' ? (
          <p className="text-sm leading-relaxed text-[#334155]">
            ชุดคำสั่งนี้อัปเดตฐานข้อมูลให้ออกเลขที่สัญญาเป็น <strong>เลขสมาชิก-ดด/ปป</strong> (เช่น{' '}
            <strong>359-03/69</strong> หรือ <strong>ส1-03/69</strong> จากรอบวันทำการที่เปิดอยู่ตอนอนุมัติ)
            พร้อมบังคับกฎ <strong>กู้ได้ไม่เกิน 1 สัญญาต่อเดือน</strong> กด 3 ปุ่มด้านล่างได้เลยครับ:
          </p>
        ) : mode === 'members910' ? (
          <p className="text-sm leading-relaxed text-[#334155]">
            เตรียมรายชื่อสมาชิกทั้ง <strong>910 คน</strong> (เลขปกติ 892 คน + หมวด <strong>ส1–ส28</strong> อีก 18 คน,
            สวัสดิการฌาปนกิจปกติทุกคน, ยอดสัจจะเริ่มต้น 0 บาท) พร้อมอัปเกรดฐานข้อมูลให้รองรับรหัสตัวอักษรเรียบร้อยแล้ว{' '}
            <strong>กด 3 ปุ่มด้านล่างตามลำดับได้เลยครับ:</strong>
          </p>
        ) : (
          <p className="text-sm leading-relaxed text-[#334155]">
            ฐานข้อมูลมีตารางและสิทธิ์ของ <strong>{user?.email || 'บัญชีคุณ'}</strong> แล้ว
            แต่ขาดส่วนท้ายของไฟล์ (<strong>RLS Policies, Views และฟังก์ชันระบบ</strong>) ทำให้หน้าเว็บถูกบล็อกการอ่านบทบาท{' '}
            <strong>กรุณากด 3 ปุ่มด้านล่างตามลำดับ (ใช้เวลาไม่เกิน 30 วินาที):</strong>
          </p>
        )}

        <div className="grid gap-2.5 sm:grid-cols-3">
          <Button
            variant={copied ? 'secondary' : 'gold'}
            onClick={handleCopy}
            disabled={loadingSql || !sqlText}
            className="w-full justify-center py-3 text-sm font-semibold"
          >
            {copied ? (
              <>
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                คัดลอกครบ 100% แล้ว!
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                {loadingSql ? 'กำลังเตรียมโค้ด...' : copyBtnLabel}
              </>
            )}
          </Button>

          <a
            href={SUPABASE_SQL_EDITOR_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#1E3A8A]"
          >
            <ExternalLink className="h-4 w-4 text-amber-300" />
            2. เปิด SQL Editor (วาง + Run)
          </a>

          <Button
            variant="primary"
            onClick={refreshUserData}
            disabled={refreshingRoles}
            className="w-full justify-center py-3 text-sm font-semibold"
          >
            <RotateCw className={`h-4 w-4 ${refreshingRoles ? 'animate-spin' : ''}`} />
            {refreshingRoles ? 'กำลังโหลดข้อมูล...' : refreshBtnLabel}
          </Button>
        </div>

        {copied && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900">
            คัดลอกโค้ดครบสมบูรณ์แล้ว ({sqlText.length.toLocaleString()} ตัวอักษร) — กดปุ่ม{' '}
            <strong>"2. เปิด SQL Editor"</strong> แล้วกดค้างในช่องว่างเลือก <strong>วาง (Paste)</strong> จากนั้นกดปุ่มสีเขียว{' '}
            <strong>Run</strong> ได้เลยครับ
          </div>
        )}

        {copyError && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            เบราว์เซอร์ไม่อนุญาตให้คัดลอกอัตโนมัติ กรุณาแตะในกล่องโค้ดด้านล่างแล้วกด <strong>เลือกทั้งหมด → คัดลอก</strong>
          </div>
        )}

        <div>
          <button
            type="button"
            onClick={() => setShowRawBox((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A8A] underline-offset-2 hover:underline"
          >
            {showRawBox ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {showRawBox ? 'ซ่อนกล่องโค้ด SQL' : 'หากกดปุ่มคัดลอกไม่ได้ แตะที่นี่เพื่อเปิดกล่องโค้ด'}
          </button>

          {showRawBox && (
            <textarea
              ref={textareaRef}
              readOnly
              value={sqlText}
              onFocus={(e) => e.currentTarget.select()}
              rows={6}
              className="mt-2 w-full rounded-lg border border-slate-300 bg-slate-900 p-2.5 font-mono text-[11px] text-emerald-300"
            />
          )}
        </div>
      </div>
    </Card>
  )
}
