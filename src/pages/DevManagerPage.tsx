import React, { useCallback, useEffect, useState } from 'react'
import Papa from 'papaparse'
import {
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  KeyRound,
  Lock,
  Percent,
  Upload,
  UserPlus,
  Undo2,
  XCircle,
  Zap,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { ensureStaffUserRpcInstalled, isMissingFnError } from '../lib/autoUpdater'
import { useAuth } from '../contexts/AuthContext'
import { useFeedbackModal } from '../contexts/FeedbackModalContext'
import {
  formatPeriodLabel,
  formatThaiDate,
  formatThaiDateTime,
  getCurrentYearBE,
  voidTableLabel,
} from '../lib/format'
import {
  ALL_ROLES,
  ROLE_LABELS,
  type AppRole,
  type AuditLog,
  type BusinessDay,
  type LoanType,
  type Profile,
  type VoidRequest,
} from '../types/database'
import {
  Badge,
  Button,
  Card,
  InputField,
  PageHeader,
  Spinner,
} from '../components/ui'
import { DevAutoUpdaterPanel } from '../components/DevAutoUpdaterPanel'
import { ContractCsvImporter } from '../components/ContractCsvImporter'

type TabKey = 'autoupdate' | 'users' | 'bday' | 'rates' | 'voids' | 'csv' | 'audit'

export function DevManagerPage() {
  const { refreshActiveBusinessDay, refreshMyContractIndex } = useAuth()
  const { showLoading, updateProgress, showSuccess, showError } = useFeedbackModal()
  const [tab, setTab] = useState<TabKey>('autoupdate')
  const [loading, setLoading] = useState(true)

  const [profiles, setProfiles] = useState<Profile[]>([])
  const [userRolesMap, setUserRolesMap] = useState<Map<string, AppRole[]>>(new Map())
  const [loanTypes, setLoanTypes] = useState<LoanType[]>([])
  const [businessDays, setBusinessDays] = useState<BusinessDay[]>([])
  const [voidRequests, setVoidRequests] = useState<VoidRequest[]>([])
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([])

  // Create Staff Account form
  const [staffEmail, setStaffEmail] = useState('')
  const [staffPassword, setStaffPassword] = useState('')
  const [staffPrefix, setStaffPrefix] = useState('')
  const [staffName, setStaffName] = useState('')
  const [staffNickname, setStaffNickname] = useState('')
  const [staffPhone, setStaffPhone] = useState('')
  const [staffRoles, setStaffRoles] = useState<AppRole[]>([])

  // Open Business Day form
  const [bdayYearBE, setBdayYearBE] = useState(getCurrentYearBE())
  const [bdayMonth, setBdayMonth] = useState(new Date().getMonth() + 1)
  const [bdayDate, setBdayDate] = useState(new Date().toISOString().slice(0, 10))
  const [bdayDeaths, setBdayDeaths] = useState(0)
  const [bdayNotes, setBdayNotes] = useState('')

  // CSV Import state
  const [csvTarget, setCsvTarget] = useState<'members' | 'contracts'>('contracts')
  const [csvPreviewRows, setCsvPreviewRows] = useState<Record<string, string>[]>([])
  const [csvHeaders, setCsvHeaders] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)

  const loadAll = useCallback(async () => {
    setLoading(true)
    const [pRes, urRes, ltRes, bdRes, vrRes, alRes] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at', { ascending: false }),
      supabase.from('user_roles').select('*'),
      supabase.from('loan_types').select('*').order('code'),
      supabase.from('business_days').select('*').order('business_date', { ascending: false }),
      supabase.from('void_requests').select('*').order('created_at', { ascending: false }),
      supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(80),
    ])

    setProfiles((pRes.data ?? []) as Profile[])
    const rmap = new Map<string, AppRole[]>()
    for (const row of (urRes.data ?? []) as { user_id: string; role: AppRole }[]) {
      const list = rmap.get(row.user_id) ?? []
      list.push(row.role)
      rmap.set(row.user_id, list)
    }
    setUserRolesMap(rmap)
    setLoanTypes((ltRes.data ?? []) as LoanType[])
    setBusinessDays((bdRes.data ?? []) as BusinessDay[])
    setVoidRequests((vrRes.data ?? []) as VoidRequest[])
    setAuditLogs((alRes.data ?? []) as AuditLog[])
    setLoading(false)
  }, [])

  useEffect(() => {
    loadAll()
  }, [loadAll])

  // 1. Create Staff Account via secure PostgreSQL RPC (with on-the-fly auto-install & Edge Function fallback)
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault()
    if (staffRoles.length === 0) {
      showError('กรุณาเลือกอย่างน้อย 1 บทบาท/ฝ่ายงาน')
      return
    }

    const cleanEmail = staffEmail.trim().toLowerCase()
    const rpcArgs = {
      p_email: cleanEmail,
      p_password: staffPassword,
      p_full_name: staffName.trim(),
      p_assigned_roles: staffRoles,
      p_prefix: staffPrefix.trim(),
      p_nickname: staffNickname.trim(),
      p_phone: staffPhone.trim(),
    }

    setSubmitting(true)
    showLoading(`กำลังสร้างบัญชีเจ้าหน้าที่ ${cleanEmail}...`)

    // Ensure latest migration (0008: force first-login password change & non-duplicate rule) is installed first
    const installRes = await ensureStaffUserRpcInstalled()
    if (installRes.ok && installRes.newlyInstalled) {
      await sleep(650)
    }

    let rpcRes = await supabase.rpc('dev_create_staff_user', rpcArgs)

    if (rpcRes.error && isMissingFnError(rpcRes.error)) {
      if (installRes.ok) {
        for (let attempt = 0; attempt < 4; attempt++) {
          await sleep(650)
          rpcRes = await supabase.rpc('dev_create_staff_user', rpcArgs)
          if (!rpcRes.error || !isMissingFnError(rpcRes.error)) break
        }
      } else {
        // Fallback to Edge Function if 1-Click Updater (0005) has not been bootstrapped yet
        const { data, error: fnErr } = await supabase.functions.invoke('create-staff-user', {
          body: {
            email: cleanEmail,
            password: staffPassword,
            prefix: staffPrefix.trim(),
            full_name: staffName.trim(),
            nickname: staffNickname.trim(),
            phone: staffPhone.trim(),
            assigned_roles: staffRoles,
          },
        })
        setSubmitting(false)
        if (fnErr || data?.error) {
          const rawMsg = String(data?.error || fnErr?.message || '')
          const isEdgeNotDeployed =
            rawMsg.includes('Failed to send a request to the Edge Function') ||
            rawMsg.includes('FunctionsFetchError')
          showError(
            isEdgeNotDeployed
              ? 'ยังไม่ได้เปิดใช้งานระบบฐานข้อมูลอัตโนมัติ (0005) — กรุณากดแท็บ "อัปเดตอัตโนมัติ 1 คลิก" ด้านซ้ายสุดเพื่อเปิดใช้งานครั้งแรก 1 ครั้ง แล้วจะสร้างบัญชีเจ้าหน้าที่จากหน้านี้ได้ทันทีโดยไม่ต้องใช้ Edge Function ครับ'
              : rawMsg || 'สร้างบัญชีไม่สำเร็จ'
          )
          return
        }
        showSuccess(
          `สร้างบัญชี ${cleanEmail} สำเร็จ (ระบบจะบังคับเปลี่ยนรหัสผ่านใหม่ทันทีเมื่อล็อกอินครั้งแรก)`
        )
        setStaffEmail('')
        setStaffPassword('')
        setStaffName('')
        setStaffPrefix('')
        setStaffNickname('')
        setStaffPhone('')
        setStaffRoles([])
        loadAll()
        return
      }
    }

    setSubmitting(false)
    if (rpcRes.error) {
      showError(
        isMissingFnError(rpcRes.error)
          ? 'ติดตั้งฟังก์ชันสร้างบัญชีแล้ว ระบบกำลังรีเฟรชแคชฐานข้อมูล กรุณากดปุ่ม "สร้างบัญชีผู้ใช้" อีกครั้งครับ'
          : rpcRes.error.message
      )
      return
    }

    showSuccess(
      `สร้างบัญชี ${cleanEmail} สำเร็จ • เมื่อผู้ใช้ล็อกอินครั้งแรก ระบบจะบังคับให้ตั้งรหัสผ่านใหม่ทันที`
    )
    setStaffEmail('')
    setStaffPassword('')
    setStaffName('')
    setStaffPrefix('')
    setStaffNickname('')
    setStaffPhone('')
    setStaffRoles([])
    loadAll()
  }

  const handleResetStaffPassword = async (profile: Profile) => {
    const newPassword = window.prompt(
      `ตั้งรหัสผ่านเริ่มต้นใหม่สำหรับ ${profile.prefix}${profile.full_name} (${profile.email})\n(อย่างน้อย 6 ตัวอักษร • ผู้ใช้จะต้องเปลี่ยนรหัสผ่านใหม่เมื่อล็อกอินครั้งถัดไป):`
    )
    if (newPassword === null) return
    if (newPassword.length < 6) {
      showError('รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร')
      return
    }

    setSubmitting(true)
    showLoading(`กำลังรีเซ็ตรหัสผ่านของ ${profile.email}...`)

    const installRes = await ensureStaffUserRpcInstalled()
    if (installRes.ok && installRes.newlyInstalled) {
      await sleep(650)
    }

    let res = await supabase.rpc('dev_reset_staff_password', {
      p_user_id: profile.id,
      p_new_password: newPassword,
    })

    if (res.error && isMissingFnError(res.error) && installRes.ok) {
      for (let attempt = 0; attempt < 4; attempt++) {
        await sleep(650)
        res = await supabase.rpc('dev_reset_staff_password', {
          p_user_id: profile.id,
          p_new_password: newPassword,
        })
        if (!res.error || !isMissingFnError(res.error)) break
      }
    }

    setSubmitting(false)
    if (res.error) {
      showError(res.error.message)
      return
    }
    showSuccess(
      `ตั้งรหัสผ่านเริ่มต้นใหม่ของ ${profile.prefix}${profile.full_name} (${profile.email}) เรียบร้อยแล้ว`
    )
    loadAll()
  }

  const toggleUserRole = async (userId: string, role: AppRole, hasIt: boolean) => {
    showLoading('กำลังอัปเดตบทบาทผู้ใช้...')
    if (hasIt) {
      const { error } = await supabase.from('user_roles').delete().eq('user_id', userId).eq('role', role)
      if (error) showError(error.message)
      else showSuccess('อัปเดตบทบาทผู้ใช้สำเร็จ')
    } else {
      const { error } = await supabase.from('user_roles').insert({ user_id: userId, role })
      if (error) showError(error.message)
      else showSuccess('อัปเดตบทบาทผู้ใช้สำเร็จ')
    }
    loadAll()
  }

  // 2. Business Days & Cremation
  const handleOpenBday = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    showLoading('กำลังเปิดรอบวันทำการใหม่...')
    const { error } = await supabase.rpc('open_business_day', {
      p_year_be: Number(bdayYearBE),
      p_month: Number(bdayMonth),
      p_business_date: bdayDate,
      p_cremation_deaths: Number(bdayDeaths),
      p_notes: bdayNotes.trim(),
    })
    setSubmitting(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess(
      'เปิดรอบวันทำการใหม่และตั้งดอกเบี้ยประจำรอบ (ปัดขึ้นบาทเต็ม) อัตโนมัติเรียบร้อยแล้ว'
    )
    setBdayNotes('')
    await Promise.all([refreshActiveBusinessDay(), refreshMyContractIndex(), loadAll()])
  }

  const handleUpdateDeaths = async (bdayId: string, deaths: number) => {
    showLoading('กำลังอัปเดตจำนวนศพประจำเดือน...')
    const { error } = await supabase
      .from('business_days')
      .update({ cremation_deaths: Math.max(0, deaths) })
      .eq('id', bdayId)
    if (error) showError(error.message)
    else {
      showSuccess('อัปเดตจำนวนศพประจำเดือนแล้ว')
      await refreshActiveBusinessDay()
      loadAll()
    }
  }

  const handleCloseBday = async (bdayId: string) => {
    if (!window.confirm('ยืนยันปิดรอบวันทำการ? ระบบจะล็อกรอบและตัดสิทธิ์ฌาปนกิจสมาชิกที่ยังไม่ได้ชำระทันที')) return
    setSubmitting(true)
    showLoading('กำลังปิดรอบวันทำการ...')
    const { data, error } = await supabase.rpc('close_business_day', { p_business_day_id: bdayId })
    setSubmitting(false)
    if (error) {
      showError(error.message)
      return
    }
    const res = data as { forfeited_cremation_count?: number }
    showSuccess(
      `ปิดรอบวันทำการเรียบร้อยแล้ว • ตัดสิทธิ์ฌาปนกิจผู้ขาดส่ง ${res?.forfeited_cremation_count ?? 0} คน`
    )
    await Promise.all([refreshActiveBusinessDay(), loadAll()])
  }

  // 3. Interest Rates
  const handleUpdateRate = async (code: string, rate: number) => {
    showLoading('กำลังอัปเดตอัตราดอกเบี้ย...')
    const { error } = await supabase
      .from('loan_types')
      .update({ interest_rate_percent: rate, updated_at: new Date().toISOString() })
      .eq('code', code)
    if (error) showError(error.message)
    else {
      showSuccess('อัปเดตอัตราดอกเบี้ยสำเร็จ')
      loadAll()
    }
  }

  // 4. Void Approvals
  const handleVoidDecision = async (id: string, decision: 'approved' | 'rejected') => {
    setSubmitting(true)
    showLoading(decision === 'approved' ? 'กำลังอนุมัติคำขอยกเลิก...' : 'กำลังปฏิเสธคำขอยกเลิก...')
    const { error } = await supabase.rpc('approve_void_request', {
      p_void_id: id,
      p_decision: decision,
      p_review_note: decision === 'approved' ? 'อนุมัติโดย DevManager' : 'ปฏิเสธคำขอยกเลิก',
    })
    setSubmitting(false)
    if (error) showError(error.message)
    else {
      showSuccess(
        decision === 'approved'
          ? 'อนุมัติยกเลิกและปรับยอดอัตโนมัติเรียบร้อยแล้ว'
          : 'ปฏิเสธคำขอยกเลิกแล้ว'
      )
      await Promise.all([refreshMyContractIndex(), loadAll()])
    }
  }

  // 5. CSV Upload preview & flexible import
  const handleCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    showLoading(`กำลังอ่านไฟล์ ${file.name}...`)
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        setCsvHeaders(results.meta.fields ?? [])
        setCsvPreviewRows(results.data)
        showSuccess(`อ่านไฟล์สำเร็จ ${results.data.length} รายการ`)
      },
      error: (err) => {
        showError(`อ่านไฟล์ไม่สำเร็จ: ${err.message}`)
      },
    })
  }

  const handleImportCsv = async () => {
    if (csvPreviewRows.length === 0) return
    setSubmitting(true)

    if (csvTarget === 'members') {
      const rows = csvPreviewRows
        .map((r) => ({
          member_no: String(r.member_no || r['No.'] || r['เลขสมาชิก'] || '').trim(),
          prefix: (r.prefix || r['คำนำหน้า'] || '').trim(),
          full_name: (r.full_name || r['ชื่อสกุล'] || r['ชื่อ-สกุล'] || '').trim(),
          nickname: (r.nickname || r['ชื่อเล่น'] || '').trim(),
          phone: (r.phone || r['เบอร์โทร'] || '').trim(),
          address: (r.address || r['ที่อยู่'] || '').trim(),
          monthly_savings_pledge: Number(r.monthly_savings_pledge || r['สัจจะรายเดือน'] || 0),
          savings_balance: Number(r.savings_balance || r['สัจจะสะสม'] || 0),
          cremation_status: r.cremation_status || 'active',
        }))
        .filter((r) => r.member_no.length > 0 && r.full_name.length > 0)

      showLoading('กำลังนำเข้าข้อมูลสมาชิก...', {
        progress: 0,
        detail: `0 / ${rows.length} รายการ`,
      })

      const chunkSize = 300
      let importErr: string | null = null
      for (let i = 0; i < rows.length; i += chunkSize) {
        const chunk = rows.slice(i, i + chunkSize)
        const current = Math.min(i + chunk.length, rows.length)
        const pct = Math.round((current / Math.max(rows.length, 1)) * 100)
        updateProgress(
          pct,
          `กำลังนำเข้าข้อมูลสมาชิก ${current} / ${rows.length} รายการ...`,
          `${current} / ${rows.length} รายการ`
        )
        const { error } = await supabase.from('members').upsert(chunk, { onConflict: 'member_no' })
        if (error) {
          importErr = error.message
          break
        }
      }
      setSubmitting(false)
      if (importErr) showError(importErr)
      else {
        showSuccess(`นำเข้าข้อมูลสมาชิกสำเร็จ ${rows.length} รายการ`)
        setCsvPreviewRows([])
      }
    } else {
      setSubmitting(false)
      showError(
        'โครงสร้างตารางนำเข้าสัญญาเดิม (.csv) สามารถส่งรูปแบบคอลัมน์จริงให้ปรับ mapping เพิ่มเติมได้เลยครับ'
      )
    }
  }

  const tabs: { key: TabKey; label: string; icon: React.ReactNode }[] = [
    { key: 'autoupdate', label: 'อัปเดตอัตโนมัติ (1 คลิก)', icon: <Zap className="h-4 w-4 text-amber-500" /> },
    { key: 'bday', label: 'วันทำการ & ฌาปนกิจ', icon: <CalendarClock className="h-4 w-4" /> },
    { key: 'users', label: 'บัญชี & บทบาท', icon: <UserPlus className="h-4 w-4" /> },
    { key: 'voids', label: `อนุมัติ Void (${voidRequests.filter((v) => v.status === 'pending').length})`, icon: <Undo2 className="h-4 w-4" /> },
    { key: 'rates', label: 'อัตราดอกเบี้ย', icon: <Percent className="h-4 w-4" /> },
    { key: 'csv', label: 'นำเข้า CSV', icon: <Upload className="h-4 w-4" /> },
    { key: 'audit', label: 'Audit Log', icon: <ClipboardList className="h-4 w-4" /> },
  ]

  if (loading) return <Spinner label="กำลังโหลดคอนโซล DevManager..." />

  return (
    <div className="space-y-5">
      <PageHeader title="จัดการระบบ (DevManager)" />

      {/* Tab bar */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg border px-3.5 text-xs font-semibold transition-colors ${
              tab === t.key
                ? 'border-[#0F172A] bg-[#0F172A] text-white'
                : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-slate-50'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB: 1-Click Auto Updater & Direct Sync */}
      {tab === 'autoupdate' && (
        <DevAutoUpdaterPanel
          onAfterRun={loadAll}
          onOpenContractImport={() => {
            setCsvTarget('contracts')
            setTab('csv')
          }}
        />
      )}

      {/* TAB: Business Days & Cremation */}
      {tab === 'bday' && (
        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="mb-3 text-base font-bold text-[#0F172A]">เปิดรอบวันทำการ</h2>
            <form onSubmit={handleOpenBday} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
              <InputField label="ปี พ.ศ." type="number" value={bdayYearBE} onChange={(e) => setBdayYearBE(Number(e.target.value))} required />
              <InputField label="เดือน" type="number" min={1} max={12} value={bdayMonth} onChange={(e) => setBdayMonth(Number(e.target.value))} required />
              <InputField label="วันที่ทำการ" type="date" value={bdayDate} onChange={(e) => setBdayDate(e.target.value)} required />
              <InputField label="จำนวนศพฌาปนกิจ" type="number" min={0} value={bdayDeaths} onChange={(e) => setBdayDeaths(Number(e.target.value))} required />
              <Button type="submit" variant="primary" disabled={submitting}>เปิดรอบวันทำการ</Button>
            </form>
          </Card>

          <Card className="p-5">
            <h2 className="mb-3 text-base font-bold text-[#0F172A]">ประวัติรอบวันทำการ</h2>
            <div className="space-y-3">
              {businessDays.map((b) => (
                <div key={b.id} className="flex flex-col gap-3 rounded-xl border border-[#E2E8F0] p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="font-bold text-[#0F172A]">รอบ {formatPeriodLabel(b.year_be, b.month, false)}</p>
                      <Badge variant={b.status === 'open' ? 'green' : 'neutral'}>
                        {b.status === 'open' ? 'เปิดอยู่' : 'ปิดแล้ว'}
                      </Badge>
                    </div>
                    <p className="text-xs text-[#64748B]">
                      {formatThaiDate(b.business_date, false)} • ฌาปนกิจ {b.cremation_deaths} ศพ ({b.cremation_deaths * b.cremation_fee_per_death} บ./คน)
                    </p>
                  </div>
                  {b.status === 'open' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        defaultValue={b.cremation_deaths}
                        aria-label="จำนวนศพ"
                        onBlur={(e) => {
                          const v = Number(e.target.value)
                          if (v !== b.cremation_deaths) handleUpdateDeaths(b.id, v)
                        }}
                        className="min-h-[38px] w-20 rounded-lg border border-[#CBD5E1] px-2 text-center text-sm"
                      />
                      <Button size="sm" variant="danger" onClick={() => handleCloseBday(b.id)} disabled={submitting}>
                        <Lock className="h-3.5 w-3.5" />
                        ปิดรอบวันทำการ
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* TAB: Users & Multi-Roles */}
      {tab === 'users' && (
        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="mb-3 text-base font-bold text-[#0F172A]">สร้างบัญชีเจ้าหน้าที่ / ผู้บริหาร</h2>
            <form onSubmit={handleCreateStaff} className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <InputField label="อีเมล *" type="email" value={staffEmail} onChange={(e) => setStaffEmail(e.target.value)} required />
                <InputField label="รหัสผ่านเริ่มต้น *" type="password" minLength={6} value={staffPassword} onChange={(e) => setStaffPassword(e.target.value)} required />
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <InputField label="คำนำหน้า" value={staffPrefix} onChange={(e) => setStaffPrefix(e.target.value)} />
                <InputField label="ชื่อ-สกุล *" value={staffName} onChange={(e) => setStaffName(e.target.value)} className="sm:col-span-2" required />
                <InputField label="ชื่อเล่น" value={staffNickname} onChange={(e) => setStaffNickname(e.target.value)} />
              </div>
              <InputField label="เบอร์โทรศัพท์" value={staffPhone} onChange={(e) => setStaffPhone(e.target.value)} />
              <div>
                <p className="mb-1.5 text-xs font-semibold text-[#334155]">บทบาท / ฝ่ายงาน *</p>
                <div className="flex flex-wrap gap-2">
                  {ALL_ROLES.map((r) => {
                    const active = staffRoles.includes(r)
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() =>
                          setStaffRoles((prev) => (active ? prev.filter((x) => x !== r) : [...prev, r]))
                        }
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                          active ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white' : 'border-[#CBD5E1] bg-white text-[#334155]'
                        }`}
                      >
                        {ROLE_LABELS[r]}
                      </button>
                    )
                  })}
                </div>
              </div>
              <Button type="submit" variant="primary" disabled={submitting}>
                <UserPlus className="h-4 w-4" />
                {submitting ? 'กำลังสร้างบัญชี...' : 'สร้างบัญชีผู้ใช้'}
              </Button>
            </form>
          </Card>

          <Card className="p-5">
            <h2 className="mb-3 text-base font-bold text-[#0F172A]">รายชื่อผู้ใช้และจัดการสิทธิ์</h2>
            <div className="space-y-3">
              {profiles.map((p) => {
                const currentRoles = userRolesMap.get(p.id) ?? []
                return (
                  <div key={p.id} className="rounded-xl border border-[#E2E8F0] p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-bold text-[#0F172A]">
                          {p.prefix}{p.full_name}{' '}
                          <span className="text-xs font-normal text-[#64748B]">({p.email})</span>
                        </p>
                        {p.must_change_password && (
                          <Badge variant="gold">รอเปลี่ยนรหัสครั้งแรก</Badge>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleResetStaffPassword(p)}
                        disabled={submitting}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#334155] hover:bg-slate-50 disabled:opacity-50"
                      >
                        <KeyRound className="h-3.5 w-3.5 text-[#1E3A8A]" />
                        ตั้งรหัสใหม่
                      </button>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {ALL_ROLES.map((r) => {
                        const has = currentRoles.includes(r)
                        return (
                          <button
                            key={r}
                            type="button"
                            onClick={() => toggleUserRole(p.id, r, has)}
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                              has
                                ? 'border-[#A16207] bg-[#FEF3C7] text-[#92400E]'
                                : 'border-slate-200 bg-slate-50 text-slate-400 hover:text-slate-700'
                            }`}
                          >
                            {has ? '✓ ' : '+ '}{ROLE_LABELS[r]}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </Card>
        </div>
      )}

      {/* TAB: Void Approvals */}
      {tab === 'voids' && (
        <Card className="p-5">
          <h2 className="mb-3 text-base font-bold text-[#0F172A]">คำขอยกเลิกรายการ</h2>
          {voidRequests.length === 0 ? (
            <p className="text-sm text-[#64748B]">ยังไม่มีคำขอยกเลิก</p>
          ) : (
            <div className="space-y-3">
              {voidRequests.map((v) => (
                <div key={v.id} className="flex flex-col gap-3 rounded-xl border border-[#E2E8F0] p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="blue">{voidTableLabel(v.target_table)}</Badge>
                      <Badge variant={v.status === 'pending' ? 'gold' : v.status === 'approved' ? 'green' : 'red'}>
                        {v.status === 'pending' ? 'รออนุมัติ' : v.status === 'approved' ? 'อนุมัติแล้ว' : 'ปฏิเสธ'}
                      </Badge>
                    </div>
                    <p className="font-semibold text-[#0F172A]">เหตุผล: {v.reason}</p>
                    <p className="text-xs text-[#64748B]">{formatThaiDateTime(v.created_at)}</p>
                  </div>
                  {v.status === 'pending' && (
                    <div className="flex gap-2">
                      <Button size="sm" variant="primary" onClick={() => handleVoidDecision(v.id, 'approved')} disabled={submitting}>
                        <CheckCircle2 className="h-4 w-4" />
                        อนุมัติยกเลิก
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => handleVoidDecision(v.id, 'rejected')} disabled={submitting}>
                        <XCircle className="h-4 w-4" />
                        ปฏิเสธ
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* TAB: Interest Rates */}
      {tab === 'rates' && (
        <Card className="p-5">
          <h2 className="mb-3 text-base font-bold text-[#0F172A]">อัตราดอกเบี้ยเงินกู้</h2>
          <div className="space-y-3">
            {loanTypes.map((lt) => (
              <div key={lt.code} className="flex flex-col gap-3 rounded-xl border border-[#E2E8F0] p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-bold text-[#0F172A]">{lt.name_th}</p>
                  <p className="text-xs text-[#64748B]">{lt.code}</p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    defaultValue={lt.interest_rate_percent}
                    id={`rate-${lt.code}`}
                    className="min-h-[40px] w-24 rounded-lg border border-[#CBD5E1] px-3 text-right text-sm tabular-nums"
                  />
                  <span className="text-sm text-[#475569]">% / เดือน</span>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      const el = document.getElementById(`rate-${lt.code}`) as HTMLInputElement | null
                      if (el) handleUpdateRate(lt.code, Number(el.value))
                    }}
                  >
                    บันทึก
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* TAB: CSV Import */}
      {tab === 'csv' && (
        <div className="space-y-4">
          <div className="inline-flex rounded-xl border border-[#CBD5E1] bg-white p-1">
            <button
              type="button"
              onClick={() => setCsvTarget('contracts')}
              className={`min-h-[38px] rounded-lg px-4 text-xs font-semibold transition-colors ${
                csvTarget === 'contracts'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:bg-slate-50'
              }`}
            >
              สัญญาเงินกู้
            </button>
            <button
              type="button"
              onClick={() => setCsvTarget('members')}
              className={`min-h-[38px] rounded-lg px-4 text-xs font-semibold transition-colors ${
                csvTarget === 'members'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:bg-slate-50'
              }`}
            >
              ทะเบียนสมาชิก
            </button>
          </div>

          {csvTarget === 'contracts' ? (
            <ContractCsvImporter
              profiles={profiles}
              loanTypes={loanTypes}
              onImported={loadAll}
            />
          ) : (
            <Card className="space-y-4 p-5">
              <h2 className="text-base font-bold text-[#0F172A]">
                นำเข้าข้อมูลสมาชิก (.csv)
              </h2>
              <input type="file" accept=".csv" onChange={handleCsvFile} className="text-sm" />
              {csvPreviewRows.length > 0 && (
                <>
                  <p className="text-xs font-semibold text-[#1E3A8A]">
                    {csvPreviewRows.length} แถว
                  </p>
                  <div className="overflow-x-auto rounded-lg border border-[#E2E8F0]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50">
                        <tr>
                          {csvHeaders.map((h) => (
                            <th key={h} className="px-2.5 py-2">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {csvPreviewRows.slice(0, 5).map((r, i) => (
                          <tr key={i}>
                            {csvHeaders.map((h) => (
                              <td key={h} className="px-2.5 py-1.5">
                                {r[h]}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Button variant="primary" onClick={handleImportCsv} disabled={submitting}>
                    <Upload className="h-4 w-4" />
                    ยืนยันนำเข้าข้อมูลสมาชิก
                  </Button>
                </>
              )}
            </Card>
          )}
        </div>
      )}

      {/* TAB: Audit Log */}
      {tab === 'audit' && (
        <Card className="p-5">
          <h2 className="mb-3 text-base font-bold text-[#0F172A]">Audit Log</h2>
          <div className="space-y-2">
            {auditLogs.map((a) => (
              <div key={a.id} className="rounded-lg border border-[#E2E8F0] bg-slate-50/70 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge variant={a.action === 'DELETE' ? 'red' : a.action === 'INSERT' ? 'green' : 'blue'}>
                      {a.action}
                    </Badge>
                    <span className="font-mono font-bold text-[#0F172A]">{a.table_name}</span>
                    <span className="text-[#475569]">{a.actor_email || 'system'}</span>
                  </div>
                  <span className="text-[#64748B]">{formatThaiDateTime(a.created_at)}</span>
                </div>
                {a.new_data && (
                  <details className="mt-1.5">
                    <summary className="cursor-pointer font-medium text-[#1E3A8A]">ดูรายละเอียดค่าเก่า / ค่าใหม่</summary>
                    <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {a.old_data && (
                        <pre className="overflow-x-auto rounded bg-white p-2 text-[10px]">{JSON.stringify(a.old_data, null, 2)}</pre>
                      )}
                      <pre className="overflow-x-auto rounded bg-white p-2 text-[10px]">{JSON.stringify(a.new_data, null, 2)}</pre>
                    </div>
                  </details>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  )
}
