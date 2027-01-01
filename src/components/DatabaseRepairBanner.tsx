import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  ExternalLink,
  RotateCw,
  Users,
  Zap,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import {
  checkAutoUpdaterStatus,
  runMigrationsOneClick,
  type ManifestMigration,
} from '../lib/autoUpdater'
import { Button, Card } from './ui'

const SUPABASE_SQL_EDITOR_URL =
  'https://supabase.com/dashboard/project/cyzvtjbcmiamjhhczofr/sql/new'

export function DatabaseRepairBanner() {
  const location = useLocation()
  const {
    schemaMissing,
    schemaIncomplete,
    memberImportPending,
    contractFormatPending,
    isDevManager,
    refreshingRoles,
    refreshUserData,
  } = useAuth()
  const [sqlText, setSqlText] = useState<string>('')
  const [loadingSql, setLoadingSql] = useState(false)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const [showRawBox, setShowRawBox] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const [engineReady, setEngineReady] = useState(false)
  const [pendingMigrations, setPendingMigrations] = useState<ManifestMigration[]>([])
  const [autoRunning, setAutoRunning] = useState(false)
  const [autoFeedback, setAutoFeedback] = useState<string | null>(null)

  useEffect(() => {
    if (!isDevManager || schemaMissing || schemaIncomplete) return
    checkAutoUpdaterStatus().then((st) => {
      setEngineReady(st.engineInstalled)
      setPendingMigrations(st.pending)
    })
  }, [isDevManager, schemaMissing, schemaIncomplete, contractFormatPending])

  const mode: 'init' | 'repair' | 'members910' | 'oneClickAuto' | 'enableAutoOnce' | null =
    schemaMissing
      ? 'init'
      : schemaIncomplete
      ? 'repair'
      : memberImportPending && isDevManager
      ? 'members910'
      : isDevManager && engineReady && (pendingMigrations.length > 0 || contractFormatPending)
      ? 'oneClickAuto'
      : isDevManager && !engineReady && contractFormatPending
      ? 'enableAutoOnce'
      : null

  const hideOnDevManagerPage =
    location.pathname === '/devmanager' &&
    !schemaMissing &&
    !schemaIncomplete &&
    !memberImportPending

  const targetFile =
    mode === 'init'
      ? '0001_init_schema.sql'
      : mode === 'repair'
      ? '0002_role_fix.sql'
      : mode === 'members910'
      ? '0003_import_910_members.sql'
      : '0005_enable_one_click_updater.sql'

  useEffect(() => {
    if (!mode || mode === 'oneClickAuto' || hideOnDevManagerPage) return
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
  }, [mode, targetFile, hideOnDevManagerPage])

  if (!mode || hideOnDevManagerPage) return null

  if (mode === 'oneClickAuto') {
    const handleOneClick = async () => {
      setAutoRunning(true)
      setAutoFeedback(null)
      const st = await checkAutoUpdaterStatus()
      const targets = st.pending.length > 0 ? st.pending : st.manifest
      const { error } = await runMigrationsOneClick(targets)
      setAutoRunning(false)
      if (error) {
        setAutoFeedback(`อัปเดตไม่สำเร็จ: ${error}`)
      } else {
        setPendingMigrations([])
        await refreshUserData()
      }
    }

    return (
      <Card className="mb-5 overflow-hidden border-2 border-[#A16207] bg-white shadow-md">
        <div className="flex flex-col gap-3 bg-gradient-to-r from-[#0F172A] to-[#1E3A8A] px-4 py-4 text-white sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300">
              <Zap className="h-5 w-5" />
            </div>
            <p className="text-sm font-bold">
              อัปเดตฐานข้อมูล ({pendingMigrations.length || 1} รายการ)
            </p>
          </div>
          <Button variant="gold" onClick={handleOneClick} disabled={autoRunning}>
            <Zap className="h-4 w-4" />
            {autoRunning ? 'กำลังอัปเดต...' : 'อัปเดตฐานข้อมูล'}
          </Button>
        </div>
        {autoFeedback && (
          <div className="bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800">{autoFeedback}</div>
        )}
      </Card>
    )
  }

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

  const headerTitle =
    mode === 'enableAutoOnce'
      ? 'เปิดใช้งานระบบอัปเดตฐานข้อมูล'
      : mode === 'members910'
      ? 'นำเข้าทะเบียนสมาชิก 910 คน'
      : 'ซ่อมแซมโครงสร้างฐานข้อมูล'

  const copyBtnLabel =
    mode === 'enableAutoOnce'
      ? '1. คัดลอก SQL'
      : mode === 'members910'
      ? '1. คัดลอก SQL สมาชิก'
      : '1. คัดลอก SQL'

  const refreshBtnLabel = '3. รีเฟรชสถานะ'

  return (
    <Card className="mb-5 overflow-hidden border-2 border-[#A16207] bg-white shadow-md">
      <div className="bg-gradient-to-r from-[#0F172A] to-[#1E3A8A] px-4 py-3.5 text-white sm:px-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300">
            {mode === 'enableAutoOnce' ? (
              <Zap className="h-5 w-5" />
            ) : mode === 'members910' ? (
              <Users className="h-5 w-5" />
            ) : (
              <Database className="h-5 w-5" />
            )}
          </div>
          <h2 className="text-base font-bold leading-snug sm:text-lg">{headerTitle}</h2>
        </div>
      </div>

      <div className="space-y-3 p-4 sm:p-5">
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
                คัดลอกแล้ว
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                {loadingSql ? 'กำลังโหลด...' : copyBtnLabel}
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
            2. เปิด SQL Editor
          </a>

          <Button
            variant="primary"
            onClick={refreshUserData}
            disabled={refreshingRoles}
            className="w-full justify-center py-3 text-sm font-semibold"
          >
            <RotateCw className={`h-4 w-4 ${refreshingRoles ? 'animate-spin' : ''}`} />
            {refreshingRoles ? 'กำลังโหลด...' : refreshBtnLabel}
          </Button>
        </div>

        {copyError && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            คัดลอกอัตโนมัติไม่สำเร็จ กรุณาคัดลอกจากกล่องโค้ดด้านล่าง
          </div>
        )}

        <div>
          <button
            type="button"
            onClick={() => setShowRawBox((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A8A] underline-offset-2 hover:underline"
          >
            {showRawBox ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {showRawBox ? 'ซ่อนโค้ด SQL' : 'แสดงโค้ด SQL'}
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
