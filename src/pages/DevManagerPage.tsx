import React, { useCallback, useEffect, useMemo, useState } from 'react'
import Papa from 'papaparse'
import { useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  Database,
  Eye,
  KeyRound,
  Lock,
  Plus,
  Search,
  Settings,
  Shield,
  Undo2,
  Upload,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  checkAutoUpdaterStatus,
  ensureStaffUserRpcInstalled,
  isMissingFnError,
  type AutoUpdaterStatus,
} from '../lib/autoUpdater'
import { useAuth } from '../contexts/AuthContext'
import { useFeedbackModal } from '../contexts/FeedbackModalContext'
import {
  formatBaht,
  formatBahtUnit,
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
  Modal,
  Spinner,
  TextareaField,
} from '../components/ui'
import { DevAutoUpdaterPanel } from '../components/DevAutoUpdaterPanel'
import { ContractCsvImporter } from '../components/ContractCsvImporter'

type GroupKey = 'ops' | 'staff' | 'settings' | 'system'
type VoidSubFilter = 'pending' | 'all'
type SettingsSubTab = 'rates' | 'audit'
type SystemSubTab = 'autoupdate' | 'csv'

interface VoidTargetMeta {
  summary: string
  hasBundle: boolean
}

function parseGroupParam(raw: string | null): GroupKey {
  if (raw === 'ops' || raw === 'staff' || raw === 'settings' || raw === 'system') {
    return raw
  }
  return 'ops'
}

export function DevManagerPage() {
  const {
    memberImportPending,
    refreshActiveBusinessDay,
    refreshMyContractIndex,
  } = useAuth()
  const { showLoading, updateProgress, showSuccess, showError } = useFeedbackModal()
  const [searchParams, setSearchParams] = useSearchParams()

  const group = parseGroupParam(searchParams.get('group'))
  const selectGroup = useCallback(
    (next: GroupKey) => {
      setSearchParams({ group: next }, { replace: true })
    },
    [setSearchParams]
  )

  // Sub-navigation states
  const [voidSub, setVoidSub] = useState<VoidSubFilter>('pending')
  const [settingsSub, setSettingsSub] = useState<SettingsSubTab>('rates')
  const [systemSub, setSystemSub] = useState<SystemSubTab>('autoupdate')
  const [showAllBdays, setShowAllBdays] = useState(false)

  // Core data states
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [userRolesMap, setUserRolesMap] = useState<Map<string, AppRole[]>>(new Map())
  const [loanTypes, setLoanTypes] = useState<LoanType[]>([])
  const [rateDrafts, setRateDrafts] = useState<Record<string, string>>({})
  const [cremationFeeSetting, setCremationFeeSetting] = useState<string>('50')
  const [businessDays, setBusinessDays] = useState<BusinessDay[]>([])
  const [openDeathsDraft, setOpenDeathsDraft] = useState<string>('0')
  const [voidRequests, setVoidRequests] = useState<VoidRequest[]>([])
  const [voidTargetMetaMap, setVoidTargetMetaMap] = useState<
    Map<string, VoidTargetMeta>
  >(new Map())
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([])
  const [autoStatus, setAutoStatus] = useState<AutoUpdaterStatus | null>(null)

  // Filters (Staff & Audit)
  const [staffSearch, setStaffSearch] = useState('')
  const [auditSearch, setAuditSearch] = useState('')
  const [auditActionFilter, setAuditActionFilter] = useState('ALL')
  const [auditTableFilter, setAuditTableFilter] = useState('ALL')

  // Modal: Open Business Day
  const [openBdayModalOpen, setOpenBdayModalOpen] = useState(false)
  const [bdayYearBE, setBdayYearBE] = useState(() => getCurrentYearBE())
  const [bdayMonth, setBdayMonth] = useState(() => new Date().getMonth() + 1)
  const [bdayDate, setBdayDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  )
  const [bdayDeaths, setBdayDeaths] = useState(0)
  const [bdayNotes, setBdayNotes] = useState('')

  // Modal: Close Business Day (Danger Confirmation)
  const [closeBdayTarget, setCloseBdayTarget] = useState<BusinessDay | null>(null)

  // Modal: Void Decision Confirmation
  const [voidDecisionModal, setVoidDecisionModal] = useState<{
    request: VoidRequest
    decision: 'approved' | 'rejected'
  } | null>(null)
  const [voidReviewNote, setVoidReviewNote] = useState('')

  // Modal: Create Staff Account
  const [createStaffOpen, setCreateStaffOpen] = useState(false)
  const [staffEmail, setStaffEmail] = useState('')
  const [staffPassword, setStaffPassword] = useState('')
  const [staffPrefix, setStaffPrefix] = useState('')
  const [staffName, setStaffName] = useState('')
  const [staffNickname, setStaffNickname] = useState('')
  const [staffPhone, setStaffPhone] = useState('')
  const [staffRoles, setStaffRoles] = useState<AppRole[]>([])

  // Modal: Edit Staff Roles
  const [roleTargetProfile, setRoleTargetProfile] = useState<Profile | null>(null)

  // Modal: Reset Staff Password
  const [resetPwdTarget, setResetPwdTarget] = useState<Profile | null>(null)
  const [resetPwdValue, setResetPwdValue] = useState('')

  // Modal: Audit Log JSON Detail
  const [auditDetailTarget, setAuditDetailTarget] = useState<AuditLog | null>(null)

  // CSV Import state
  const [csvTarget, setCsvTarget] = useState<'members' | 'contracts'>('contracts')
  const [csvPreviewRows, setCsvPreviewRows] = useState<Record<string, string>[]>([])
  const [csvHeaders, setCsvHeaders] = useState<string[]>([])

  // Fetch target summaries for void_requests so each row shows amount, member/contract, and Bundle badge
  const fetchVoidTargetMeta = useCallback(
    async (reqs: VoidRequest[]): Promise<Map<string, VoidTargetMeta>> => {
      const metaMap = new Map<string, VoidTargetMeta>()
      if (reqs.length === 0) return metaMap

      const lpIds = reqs
        .filter((r) => r.target_table === 'loan_payments')
        .map((r) => r.target_id)
      const stIds = reqs
        .filter((r) => r.target_table === 'savings_transactions')
        .map((r) => r.target_id)
      const cpIds = reqs
        .filter((r) => r.target_table === 'cremation_payments')
        .map((r) => r.target_id)
      const ctIds = reqs
        .filter((r) => r.target_table === 'contracts')
        .map((r) => r.target_id)

      const [lpRes, stRes, cpRes, ctRes] = await Promise.all([
        lpIds.length > 0
          ? supabase
              .from('loan_payments')
              .select(
                'id, total_paid, contract:contracts(contract_no), member:members(member_no, prefix, full_name)'
              )
              .in('id', lpIds)
          : Promise.resolve({ data: [] }),
        stIds.length > 0
          ? supabase
              .from('savings_transactions')
              .select(
                'id, amount, receipt_no, bundle_id, member:members(member_no, prefix, full_name)'
              )
              .in('id', stIds)
          : Promise.resolve({ data: [] }),
        cpIds.length > 0
          ? supabase
              .from('cremation_payments')
              .select(
                'id, amount, receipt_no, bundle_id, member:members(member_no, prefix, full_name)'
              )
              .in('id', cpIds)
          : Promise.resolve({ data: [] }),
        ctIds.length > 0
          ? supabase
              .from('contracts')
              .select(
                'id, contract_no, principal_amount, member:members(member_no, prefix, full_name)'
              )
              .in('id', ctIds)
          : Promise.resolve({ data: [] }),
      ])

      for (const row of (lpRes.data ?? []) as {
        id: string
        total_paid: number
        contract?: { contract_no?: string } | null
        member?: { member_no?: string; prefix?: string; full_name?: string } | null
      }[]) {
        const mLabel = row.member
          ? `#${row.member.member_no} ${row.member.prefix || ''}${row.member.full_name || ''}`.trim()
          : ''
        const cNo = row.contract?.contract_no ? `${row.contract.contract_no} • ` : ''
        metaMap.set(row.id, {
          summary: `${cNo}${mLabel ? `${mLabel} • ` : ''}${formatBahtUnit(row.total_paid)}`,
          hasBundle: false,
        })
      }

      for (const row of (stRes.data ?? []) as {
        id: string
        amount: number
        receipt_no?: string | null
        bundle_id?: string | null
        member?: { member_no?: string; prefix?: string; full_name?: string } | null
      }[]) {
        const mLabel = row.member
          ? `#${row.member.member_no} ${row.member.prefix || ''}${row.member.full_name || ''}`.trim()
          : ''
        const ref = row.receipt_no ? `${row.receipt_no} • ` : ''
        metaMap.set(row.id, {
          summary: `${ref}${mLabel ? `${mLabel} • ` : ''}${formatBahtUnit(Math.abs(Number(row.amount)))}`,
          hasBundle: Boolean(row.bundle_id),
        })
      }

      for (const row of (cpRes.data ?? []) as {
        id: string
        amount: number
        receipt_no?: string | null
        bundle_id?: string | null
        member?: { member_no?: string; prefix?: string; full_name?: string } | null
      }[]) {
        const mLabel = row.member
          ? `#${row.member.member_no} ${row.member.prefix || ''}${row.member.full_name || ''}`.trim()
          : ''
        const ref = row.receipt_no ? `${row.receipt_no} • ` : ''
        metaMap.set(row.id, {
          summary: `${ref}${mLabel ? `${mLabel} • ` : ''}${formatBahtUnit(row.amount)}`,
          hasBundle: Boolean(row.bundle_id),
        })
      }

      for (const row of (ctRes.data ?? []) as {
        id: string
        contract_no: string
        principal_amount: number
        member?: { member_no?: string; prefix?: string; full_name?: string } | null
      }[]) {
        const mLabel = row.member
          ? `#${row.member.member_no} ${row.member.prefix || ''}${row.member.full_name || ''}`.trim()
          : ''
        metaMap.set(row.id, {
          summary: `${row.contract_no}${mLabel ? ` • ${mLabel}` : ''} • ${formatBahtUnit(row.principal_amount)}`,
          hasBundle: false,
        })
      }

      return metaMap
    },
    []
  )

  const fetchConsoleSnapshot = useCallback(async () => {
    const [pRes, urRes, ltRes, feeRes, bdRes, vrRes, alRes, updaterSt] =
      await Promise.all([
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('user_roles').select('*'),
        supabase.from('loan_types').select('*').order('code'),
        supabase
          .from('system_settings')
          .select('value')
          .eq('key', 'cremation_fee_per_death')
          .maybeSingle(),
        supabase
          .from('business_days')
          .select('*')
          .order('business_date', { ascending: false }),
        supabase
          .from('void_requests')
          .select('*')
          .order('created_at', { ascending: false }),
        supabase
          .from('audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100),
        checkAutoUpdaterStatus(),
      ])

    const profs = (pRes.data ?? []) as Profile[]
    const rmap = new Map<string, AppRole[]>()
    for (const row of (urRes.data ?? []) as { user_id: string; role: AppRole }[]) {
      const list = rmap.get(row.user_id) ?? []
      list.push(row.role)
      rmap.set(row.user_id, list)
    }

    const lts = (ltRes.data ?? []) as LoanType[]
    const drafts: Record<string, string> = {}
    for (const lt of lts) {
      drafts[lt.code] = String(lt.interest_rate_percent)
    }

    const feeVal = feeRes.data
      ? Number((feeRes.data as { value: unknown }).value ?? 50)
      : 50

    const bdays = (bdRes.data ?? []) as BusinessDay[]
    const openDay = bdays.find((b) => b.status === 'open')
    const vreqs = (vrRes.data ?? []) as VoidRequest[]
    const metaMap = await fetchVoidTargetMeta(vreqs)
    const alogs = (alRes.data ?? []) as AuditLog[]

    return {
      profs,
      rmap,
      lts,
      drafts,
      feeStr: String(Number.isFinite(feeVal) ? feeVal : 50),
      bdays,
      openDeathsStr: String(openDay?.cremation_deaths ?? 0),
      vreqs,
      metaMap,
      alogs,
      updaterSt,
    }
  }, [fetchVoidTargetMeta])

  const applySnapshot = useCallback(
    (snap: Awaited<ReturnType<typeof fetchConsoleSnapshot>>) => {
      setProfiles(snap.profs)
      setUserRolesMap(snap.rmap)
      setLoanTypes(snap.lts)
      setRateDrafts(snap.drafts)
      setCremationFeeSetting(snap.feeStr)
      setBusinessDays(snap.bdays)
      setOpenDeathsDraft(snap.openDeathsStr)
      setVoidRequests(snap.vreqs)
      setVoidTargetMetaMap(snap.metaMap)
      setAuditLogs(snap.alogs)
      setAutoStatus(snap.updaterSt)
    },
    []
  )

  const loadAll = useCallback(async () => {
    const snap = await fetchConsoleSnapshot()
    applySnapshot(snap)
  }, [fetchConsoleSnapshot, applySnapshot])

  useEffect(() => {
    let cancelled = false
    void fetchConsoleSnapshot().then((snap) => {
      if (cancelled) return
      applySnapshot(snap)
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [fetchConsoleSnapshot, applySnapshot])

  // Derived Command Strip metrics
  const openBday = useMemo(
    () => businessDays.find((b) => b.status === 'open') ?? null,
    [businessDays]
  )
  const pendingVoidRequests = useMemo(
    () => voidRequests.filter((v) => v.status === 'pending'),
    [voidRequests]
  )
  const pendingVoidCount = pendingVoidRequests.length
  const mustChangeCount = useMemo(
    () => profiles.filter((p) => Boolean(p.must_change_password)).length,
    [profiles]
  )
  const pendingMigrationsCount = autoStatus
    ? autoStatus.engineInstalled
      ? autoStatus.pending.length
      : Math.max(1, autoStatus.pending.length)
    : 0
  const hasSystemAttention = Boolean(
    pendingMigrationsCount > 0 || memberImportPending
  )

  const profileById = useMemo(() => {
    const map = new Map<string, Profile>()
    for (const p of profiles) map.set(p.id, p)
    return map
  }, [profiles])

  // 1. Create Staff Account via secure PostgreSQL RPC (preserving exact logic & Edge Function fallback)
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  const resetCreateStaffForm = () => {
    setStaffEmail('')
    setStaffPassword('')
    setStaffName('')
    setStaffPrefix('')
    setStaffNickname('')
    setStaffPhone('')
    setStaffRoles([])
  }

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault()
    if (staffRoles.length === 0) {
      showError('กรุณาเลือกอย่างน้อย 1 บทบาท')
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
        const { data, error: fnErr } = await supabase.functions.invoke(
          'create-staff-user',
          {
            body: {
              email: cleanEmail,
              password: staffPassword,
              prefix: staffPrefix.trim(),
              full_name: staffName.trim(),
              nickname: staffNickname.trim(),
              phone: staffPhone.trim(),
              assigned_roles: staffRoles,
            },
          }
        )
        setSubmitting(false)
        if (fnErr || data?.error) {
          const rawMsg = String(data?.error || fnErr?.message || '')
          const isEdgeNotDeployed =
            rawMsg.includes('Failed to send a request to the Edge Function') ||
            rawMsg.includes('FunctionsFetchError')
          showError(
            isEdgeNotDeployed
              ? 'กรุณาเปิดใช้งานระบบอัปเดตฐานข้อมูล (0005) ในกลุ่ม "ระบบ & นำเข้า" ก่อนสร้างบัญชี'
              : rawMsg || 'สร้างบัญชีไม่สำเร็จ'
          )
          return
        }
        setCreateStaffOpen(false)
        resetCreateStaffForm()
        showSuccess(`สร้างบัญชี ${cleanEmail} สำเร็จ`)
        await loadAll()
        return
      }
    }

    setSubmitting(false)
    if (rpcRes.error) {
      showError(
        isMissingFnError(rpcRes.error)
          ? 'ระบบกำลังรีเฟรชแคชฐานข้อมูล กรุณากดสร้างบัญชีอีกครั้ง'
          : rpcRes.error.message
      )
      return
    }

    setCreateStaffOpen(false)
    resetCreateStaffForm()
    showSuccess(`สร้างบัญชี ${cleanEmail} สำเร็จ`)
    await loadAll()
  }

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!resetPwdTarget) return
    if (resetPwdValue.length < 6) {
      showError('รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร')
      return
    }

    setSubmitting(true)
    showLoading(`กำลังรีเซ็ตรหัสผ่านของ ${resetPwdTarget.email}...`)

    const installRes = await ensureStaffUserRpcInstalled()
    if (installRes.ok && installRes.newlyInstalled) {
      await sleep(650)
    }

    let res = await supabase.rpc('dev_reset_staff_password', {
      p_user_id: resetPwdTarget.id,
      p_new_password: resetPwdValue,
    })

    if (res.error && isMissingFnError(res.error) && installRes.ok) {
      for (let attempt = 0; attempt < 4; attempt++) {
        await sleep(650)
        res = await supabase.rpc('dev_reset_staff_password', {
          p_user_id: resetPwdTarget.id,
          p_new_password: resetPwdValue,
        })
        if (!res.error || !isMissingFnError(res.error)) break
      }
    }

    setSubmitting(false)
    if (res.error) {
      showError(res.error.message)
      return
    }

    const targetName = `${resetPwdTarget.prefix}${resetPwdTarget.full_name}`
    setResetPwdTarget(null)
    setResetPwdValue('')
    showSuccess(`ตั้งรหัสผ่านเริ่มต้นใหม่ของ ${targetName} เรียบร้อยแล้ว`)
    await loadAll()
  }

  const toggleUserRole = async (userId: string, role: AppRole, hasIt: boolean) => {
    if (submitting) return
    setSubmitting(true)
    showLoading('กำลังอัปเดตบทบาทผู้ใช้...')
    const { error } = hasIt
      ? await supabase
          .from('user_roles')
          .delete()
          .eq('user_id', userId)
          .eq('role', role)
      : await supabase.from('user_roles').insert({ user_id: userId, role })
    setSubmitting(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess('อัปเดตบทบาทผู้ใช้สำเร็จ')
    await loadAll()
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
    setOpenBdayModalOpen(false)
    setBdayNotes('')
    showSuccess('เปิดรอบวันทำการใหม่และตั้งดอกเบี้ยประจำรอบเรียบร้อยแล้ว')
    await Promise.all([
      refreshActiveBusinessDay(),
      refreshMyContractIndex(),
      loadAll(),
    ])
  }

  const handleUpdateDeaths = async (bdayId: string, deaths: number) => {
    if (submitting) return
    setSubmitting(true)
    showLoading('กำลังอัปเดตจำนวนศพประจำเดือน...')
    const { error } = await supabase
      .from('business_days')
      .update({ cremation_deaths: Math.max(0, Math.floor(deaths)) })
      .eq('id', bdayId)
    setSubmitting(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess('อัปเดตจำนวนศพประจำเดือนแล้ว')
    await Promise.all([refreshActiveBusinessDay(), loadAll()])
  }

  const handleConfirmCloseBday = async () => {
    if (!closeBdayTarget || submitting) return
    const targetId = closeBdayTarget.id
    setSubmitting(true)
    showLoading('กำลังปิดรอบวันทำการ...')
    const { data, error } = await supabase.rpc('close_business_day', {
      p_business_day_id: targetId,
    })
    setSubmitting(false)
    if (error) {
      showError(error.message)
      return
    }
    setCloseBdayTarget(null)
    const res = data as { forfeited_cremation_count?: number }
    showSuccess(
      `ปิดรอบวันทำการเรียบร้อยแล้ว • ตัดสิทธิ์ฌาปนกิจผู้ขาดส่ง ${
        res?.forfeited_cremation_count ?? 0
      } คน`
    )
    await Promise.all([refreshActiveBusinessDay(), loadAll()])
  }

  // 3. Interest Rates & Cremation Fee
  const handleUpdateRate = async (code: string) => {
    if (submitting) return
    const rate = Number(rateDrafts[code])
    if (!Number.isFinite(rate) || rate < 0) {
      showError('อัตราดอกเบี้ยต้องไม่ติดลบ')
      return
    }
    setSubmitting(true)
    showLoading('กำลังอัปเดตอัตราดอกเบี้ย...')
    const { error } = await supabase
      .from('loan_types')
      .update({
        interest_rate_percent: rate,
        updated_at: new Date().toISOString(),
      })
      .eq('code', code)
    setSubmitting(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess('อัปเดตอัตราดอกเบี้ยสำเร็จ')
    await loadAll()
  }

  const handleUpdateCremationFee = async () => {
    if (submitting) return
    const fee = Number(cremationFeeSetting)
    if (!Number.isFinite(fee) || fee < 0) {
      showError('ค่าธรรมเนียมต้องไม่ติดลบ')
      return
    }
    setSubmitting(true)
    showLoading('กำลังบันทึกอัตราค่าฌาปนกิจ...')
    const { error } = await supabase.from('system_settings').upsert(
      {
        key: 'cremation_fee_per_death',
        value: fee,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    )
    setSubmitting(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess('บันทึกอัตราค่าฌาปนกิจสำเร็จ')
    await loadAll()
  }

  // 4. Void Approvals (via Confirmation Modal with review_note)
  const openVoidConfirmModal = (
    request: VoidRequest,
    decision: 'approved' | 'rejected'
  ) => {
    setVoidDecisionModal({ request, decision })
    setVoidReviewNote('')
  }

  const handleConfirmVoidDecision = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!voidDecisionModal || submitting) return
    const { request, decision } = voidDecisionModal
    const note =
      voidReviewNote.trim() ||
      (decision === 'approved' ? 'อนุมัติโดย DevManager' : 'ปฏิเสธคำขอยกเลิก')

    setSubmitting(true)
    showLoading(
      decision === 'approved'
        ? 'กำลังอนุมัติคำขอยกเลิก...'
        : 'กำลังปฏิเสธคำขอยกเลิก...'
    )
    const { error } = await supabase.rpc('approve_void_request', {
      p_void_id: request.id,
      p_decision: decision,
      p_review_note: note,
    })
    setSubmitting(false)
    if (error) {
      showError(error.message)
      return
    }
    setVoidDecisionModal(null)
    setVoidReviewNote('')
    showSuccess(
      decision === 'approved'
        ? 'อนุมัติยกเลิกและปรับยอดอัตโนมัติเรียบร้อยแล้ว'
        : 'ปฏิเสธคำขอยกเลิกแล้ว'
    )
    await Promise.all([refreshMyContractIndex(), loadAll()])
  }

  // 5. CSV Upload preview & import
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
    if (csvPreviewRows.length === 0 || submitting) return
    setSubmitting(true)

    if (csvTarget === 'members') {
      const rows = csvPreviewRows
        .map((r) => {
          const rawPledge = Number(
            r.monthly_savings_pledge || r['สัจจะรายเดือน'] || 100
          )
          const cleanPledge =
            Number.isFinite(rawPledge) && rawPledge >= 100
              ? Math.ceil(rawPledge / 100) * 100
              : 100
          return {
            member_no: String(
              r.member_no || r['No.'] || r['เลขสมาชิก'] || ''
            ).trim(),
            prefix: (r.prefix || r['คำนำหน้า'] || '').trim(),
            full_name: (
              r.full_name ||
              r['ชื่อสกุล'] ||
              r['ชื่อ-สกุล'] ||
              ''
            ).trim(),
            nickname: (r.nickname || r['ชื่อเล่น'] || '').trim(),
            phone: (r.phone || r['เบอร์โทร'] || '').trim(),
            address: (r.address || r['ที่อยู่'] || '').trim(),
            monthly_savings_pledge: cleanPledge,
            savings_balance: Number(
              r.savings_balance || r['สัจจะสะสม'] || 0
            ),
            cremation_status: r.cremation_status || 'active',
          }
        })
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
        const { error } = await supabase
          .from('members')
          .upsert(chunk, { onConflict: 'member_no' })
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
        await loadAll()
      }
    } else {
      setSubmitting(false)
    }
  }

  // Filtered Lists
  const filteredVoidRequests = useMemo(
    () =>
      voidSub === 'pending'
        ? pendingVoidRequests
        : voidRequests,
    [voidSub, pendingVoidRequests, voidRequests]
  )

  const filteredProfiles = useMemo(() => {
    const q = staffSearch.trim().toLowerCase()
    if (!q) return profiles
    return profiles.filter((p) => {
      const roles = userRolesMap.get(p.id) ?? []
      const roleMatch = roles.some(
        (r) =>
          r.toLowerCase().includes(q) ||
          ROLE_LABELS[r].toLowerCase().includes(q)
      )
      return (
        `${p.prefix}${p.full_name}`.toLowerCase().includes(q) ||
        (p.nickname || '').toLowerCase().includes(q) ||
        (p.email || '').toLowerCase().includes(q) ||
        roleMatch
      )
    })
  }, [profiles, staffSearch, userRolesMap])

  const distinctAuditTables = useMemo(
    () => Array.from(new Set(auditLogs.map((a) => a.table_name))).sort(),
    [auditLogs]
  )

  const distinctAuditActions = useMemo(
    () => Array.from(new Set(auditLogs.map((a) => a.action))).sort(),
    [auditLogs]
  )

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase()
    return auditLogs.filter((a) => {
      if (auditActionFilter !== 'ALL' && a.action !== auditActionFilter) {
        return false
      }
      if (auditTableFilter !== 'ALL' && a.table_name !== auditTableFilter) {
        return false
      }
      if (!q) return true
      return (
        (a.actor_email || 'system').toLowerCase().includes(q) ||
        a.table_name.toLowerCase().includes(q) ||
        a.action.toLowerCase().includes(q) ||
        (a.record_id || '').toLowerCase().includes(q)
      )
    })
  }, [auditLogs, auditSearch, auditActionFilter, auditTableFilter])

  const visibleHistoryBdays = showAllBdays
    ? businessDays
    : businessDays.slice(0, 6)

  if (loading) return <Spinner label="กำลังโหลด DevManager..." />

  return (
    <div className="space-y-4">
      {/* 1. Header Bar (1 Line) */}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold tracking-tight text-[#0F172A] sm:text-2xl">
          DevManager
        </h1>

        {openBday ? (
          <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-bold text-emerald-800">
            <CalendarClock className="h-4 w-4 text-emerald-600" />
            รอบ {formatPeriodLabel(openBday.year_be, openBday.month)}
          </span>
        ) : (
          <Button
            size="sm"
            variant="primary"
            onClick={() => setOpenBdayModalOpen(true)}
          >
            <Plus className="h-4 w-4" />
            เปิดรอบวันทำการ
          </Button>
        )}
      </div>

      {/* 2. Command Strip (4 Compact Tiles: 1 Row Desktop, 2x2 Mobile) */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {/* Tile 1: Business Day */}
        <button
          type="button"
          onClick={() => selectGroup('ops')}
          className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-3.5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors hover:border-[#CBD5E1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#475569]">
              รอบวันทำการ
            </span>
            {openBday ? (
              <Badge variant="green">เปิดอยู่</Badge>
            ) : (
              <Badge variant="neutral">ยังไม่เปิด</Badge>
            )}
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2 tabular-nums">
            <span className="text-base font-bold text-[#0F172A]">
              {openBday
                ? formatPeriodLabel(openBday.year_be, openBday.month)
                : '-'}
            </span>
            {openBday && (
              <span className="text-xs font-semibold text-[#64748B]">
                ศพ: {openBday.cremation_deaths}
              </span>
            )}
          </div>
        </button>

        {/* Tile 2: Pending Voids */}
        <button
          type="button"
          onClick={() => {
            selectGroup('ops')
            setVoidSub('pending')
          }}
          className={`flex flex-col justify-between rounded-xl border p-3.5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A] ${
            pendingVoidCount > 0
              ? 'border-red-300 bg-red-50/50 hover:border-red-400'
              : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#475569]">
              คำขอ Void ค้าง
            </span>
            <Undo2
              className={`h-4 w-4 ${
                pendingVoidCount > 0 ? 'text-[#DC2626]' : 'text-[#64748B]'
              }`}
            />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2 tabular-nums">
            <span
              className={`text-xl font-bold ${
                pendingVoidCount > 0 ? 'text-[#DC2626]' : 'text-[#0F172A]'
              }`}
            >
              {pendingVoidCount}
            </span>
            <span className="text-xs text-[#64748B]">รายการ</span>
          </div>
        </button>

        {/* Tile 3: Staff */}
        <button
          type="button"
          onClick={() => selectGroup('staff')}
          className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-3.5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors hover:border-[#CBD5E1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#475569]">บุคลากร</span>
            {mustChangeCount > 0 ? (
              <Badge variant="gold">รอเปลี่ยนรหัส {mustChangeCount}</Badge>
            ) : (
              <Users className="h-4 w-4 text-[#64748B]" />
            )}
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2 tabular-nums">
            <span className="text-xl font-bold text-[#0F172A]">
              {profiles.length}
            </span>
            <span className="text-xs text-[#64748B]">บัญชี</span>
          </div>
        </button>

        {/* Tile 4: System / DB Status */}
        <button
          type="button"
          onClick={() => {
            selectGroup('system')
            setSystemSub('autoupdate')
          }}
          className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-3.5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors hover:border-[#CBD5E1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A]"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#475569]">
              สถานะระบบ (DB)
            </span>
            <Database className="h-4 w-4 text-[#1E3A8A]" />
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 tabular-nums">
            {pendingMigrationsCount > 0 ? (
              <Badge variant={autoStatus?.engineInstalled ? 'gold' : 'red'}>
                มีอัปเดต {pendingMigrationsCount}
              </Badge>
            ) : (
              <Badge variant="green">ล่าสุด</Badge>
            )}
          </div>
        </button>
      </div>

      {/* 3. Segmented Navigation (4 Main Groups) */}
      <div
        role="tablist"
        aria-label="กลุ่มงานจัดการระบบ"
        className="grid grid-cols-2 gap-1.5 rounded-xl border border-[#CBD5E1] bg-white p-1 sm:inline-flex sm:w-auto"
      >
        <button
          type="button"
          role="tab"
          aria-selected={group === 'ops'}
          onClick={() => selectGroup('ops')}
          className={`inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg px-3.5 text-xs font-bold transition-colors ${
            group === 'ops'
              ? 'bg-[#0F172A] text-white shadow-xs'
              : 'text-[#475569] hover:bg-slate-50 hover:text-[#0F172A]'
          }`}
        >
          <CalendarClock className="h-4 w-4" />
          <span>ปฏิบัติการ</span>
          {pendingVoidCount > 0 && (
            <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#DC2626] px-1.5 text-[11px] font-bold text-white tabular-nums">
              {pendingVoidCount}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={group === 'staff'}
          onClick={() => selectGroup('staff')}
          className={`inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg px-3.5 text-xs font-bold transition-colors ${
            group === 'staff'
              ? 'bg-[#0F172A] text-white shadow-xs'
              : 'text-[#475569] hover:bg-slate-50 hover:text-[#0F172A]'
          }`}
        >
          <Users className="h-4 w-4" />
          <span>บุคลากร</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={group === 'settings'}
          onClick={() => selectGroup('settings')}
          className={`inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg px-3.5 text-xs font-bold transition-colors ${
            group === 'settings'
              ? 'bg-[#0F172A] text-white shadow-xs'
              : 'text-[#475569] hover:bg-slate-50 hover:text-[#0F172A]'
          }`}
        >
          <Settings className="h-4 w-4" />
          <span>ตั้งค่า &amp; Audit</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={group === 'system'}
          onClick={() => selectGroup('system')}
          className={`inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg px-3.5 text-xs font-bold transition-colors ${
            group === 'system'
              ? 'bg-[#0F172A] text-white shadow-xs'
              : 'text-[#475569] hover:bg-slate-50 hover:text-[#0F172A]'
          }`}
        >
          <Database className="h-4 w-4" />
          <span>ระบบ &amp; นำเข้า</span>
          {hasSystemAttention && (
            <span
              className="h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-amber-400/30"
              aria-label="มีรายการรออัปเดต"
            />
          )}
        </button>
      </div>

      {/* ==================== GROUP 1: ปฏิบัติการ (bday + voids) ==================== */}
      {group === 'ops' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,38fr)_minmax(0,62fr)]">
          {/* Left Column (~38%): รอบวันทำการ */}
          <div className="space-y-3">
            <Card className="p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#0F172A]">
                  รอบวันทำการปัจจุบัน
                </h2>
                {openBday ? (
                  <Badge variant="green">เปิดอยู่</Badge>
                ) : (
                  <Badge variant="neutral">ยังไม่เปิด</Badge>
                )}
              </div>

              {openBday ? (
                <div className="mt-3 space-y-3 text-xs">
                  <div className="space-y-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 tabular-nums">
                    <div className="flex justify-between gap-2">
                      <span className="text-[#64748B]">รอบ พ.ศ.</span>
                      <span className="font-bold text-[#0F172A]">
                        {formatPeriodLabel(
                          openBday.year_be,
                          openBday.month,
                          false
                        )}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#64748B]">วันที่ทำการ</span>
                      <span className="font-semibold text-[#0F172A]">
                        {formatThaiDate(openBday.business_date, false)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[#64748B]">จำนวนศพฌาปนกิจ</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          aria-label="จำนวนศพฌาปนกิจ"
                          value={openDeathsDraft}
                          onChange={(e) => setOpenDeathsDraft(e.target.value)}
                          className="h-8 w-16 rounded-md border border-[#CBD5E1] bg-white px-2 text-center text-xs font-bold text-[#0F172A] tabular-nums"
                        />
                        {Number(openDeathsDraft) !==
                          openBday.cremation_deaths && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={submitting}
                            onClick={() =>
                              void handleUpdateDeaths(
                                openBday.id,
                                Number(openDeathsDraft)
                              )
                            }
                            className="min-h-[32px] px-2.5 py-1"
                          >
                            บันทึก
                          </Button>
                        )}
                        <span className="text-[11px] font-semibold text-[#A16207]">
                          ({formatBaht(
                            openBday.cremation_deaths *
                              openBday.cremation_fee_per_death
                          )}
                          ฿)
                        </span>
                      </div>
                    </div>
                    {openBday.notes?.trim() && (
                      <div className="flex justify-between gap-2 border-t border-[#E2E8F0] pt-1.5">
                        <span className="text-[#64748B]">หมายเหตุ</span>
                        <span className="text-right font-medium text-[#0F172A]">
                          {openBday.notes}
                        </span>
                      </div>
                    )}
                  </div>

                  <Button
                    variant="danger"
                    size="sm"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => setCloseBdayTarget(openBday)}
                  >
                    <Lock className="h-3.5 w-3.5" />
                    ปิดรอบวันทำการ
                  </Button>
                </div>
              ) : (
                <div className="mt-3 space-y-3">
                  <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3 py-4 text-center text-xs font-medium text-[#64748B]">
                    ยังไม่มีรอบวันทำการที่เปิดอยู่
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    className="w-full"
                    onClick={() => setOpenBdayModalOpen(true)}
                  >
                    <Plus className="h-4 w-4" />
                    เปิดรอบวันทำการ
                  </Button>
                </div>
              )}
            </Card>

            {/* Recent Business Days History (6 latest + expand) */}
            <Card className="p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="text-xs font-bold text-[#0F172A]">
                  ประวัติรอบล่าสุด
                </h3>
                {businessDays.length > 6 && (
                  <button
                    type="button"
                    onClick={() => setShowAllBdays((v) => !v)}
                    className="text-xs font-semibold text-[#1E3A8A] hover:underline"
                  >
                    {showAllBdays
                      ? 'ย่อรายการ'
                      : `ดูทั้งหมด (${businessDays.length})`}
                  </button>
                )}
              </div>

              {businessDays.length === 0 ? (
                <p className="py-2 text-xs text-[#64748B]">ยังไม่มีประวัติรอบ</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs tabular-nums">
                    <thead className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                      <tr>
                        <th className="py-1.5 pr-2">รอบ</th>
                        <th className="px-2 py-1.5">วันที่</th>
                        <th className="px-2 py-1.5 text-center">ศพ</th>
                        <th className="py-1.5 pl-2 text-right">สถานะ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleHistoryBdays.map((b) => (
                        <tr key={b.id}>
                          <td className="py-2 pr-2 font-semibold text-[#0F172A]">
                            {formatPeriodLabel(b.year_be, b.month)}
                          </td>
                          <td className="px-2 py-2 text-[#475569]">
                            {formatThaiDate(b.business_date)}
                          </td>
                          <td className="px-2 py-2 text-center font-medium text-[#0F172A]">
                            {b.cremation_deaths}
                          </td>
                          <td className="py-2 pl-2 text-right">
                            <Badge
                              variant={b.status === 'open' ? 'green' : 'neutral'}
                            >
                              {b.status === 'open' ? 'เปิดอยู่' : 'ปิดแล้ว'}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>

          {/* Right Column (~62%): คิวคำขอยกเลิก (Void Queue) */}
          <Card className="p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#0F172A]">
                คิวคำขอยกเลิก (Void)
              </h2>

              <div className="inline-flex rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] p-0.5">
                <button
                  type="button"
                  onClick={() => setVoidSub('pending')}
                  className={`rounded-md px-2.5 py-1 text-xs font-bold transition-colors tabular-nums ${
                    voidSub === 'pending'
                      ? 'bg-[#0F172A] text-white'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  รออนุมัติ ({pendingVoidCount})
                </button>
                <button
                  type="button"
                  onClick={() => setVoidSub('all')}
                  className={`rounded-md px-2.5 py-1 text-xs font-bold transition-colors tabular-nums ${
                    voidSub === 'all'
                      ? 'bg-[#0F172A] text-white'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  ประวัติทั้งหมด ({voidRequests.length})
                </button>
              </div>
            </div>

            {filteredVoidRequests.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] py-10 text-center text-xs font-medium text-[#64748B]">
                ไม่มีคำขอยกเลิก
              </div>
            ) : (
              <div className="divide-y divide-[#E2E8F0]">
                {filteredVoidRequests.map((v) => {
                  const meta = voidTargetMetaMap.get(v.target_id)
                  const reqProf = profileById.get(v.requested_by)
                  const requesterName = reqProf
                    ? `${reqProf.prefix}${reqProf.full_name}`.trim() ||
                      reqProf.email
                    : 'เจ้าหน้าที่'

                  return (
                    <div
                      key={v.id}
                      className="flex flex-col gap-2.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                    >
                      {/* 2-line compact summary */}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <Badge variant="blue">
                            {voidTableLabel(v.target_table)}
                          </Badge>
                          {meta?.hasBundle && (
                            <Badge variant="gold">Bundle</Badge>
                          )}
                          <span className="truncate font-bold text-[#0F172A] tabular-nums">
                            {meta?.summary ?? `#${v.target_id.slice(0, 8)}`}
                          </span>
                          {v.status !== 'pending' && (
                            <Badge
                              variant={
                                v.status === 'approved' ? 'green' : 'red'
                              }
                            >
                              {v.status === 'approved'
                                ? 'อนุมัติแล้ว'
                                : 'ปฏิเสธ'}
                            </Badge>
                          )}
                        </div>

                        <p className="truncate text-xs text-[#475569] tabular-nums">
                          <span className="font-semibold text-[#0F172A]">
                            เหตุผล: {v.reason}
                          </span>
                          {' • '}
                          <span>{requesterName}</span>
                          {' • '}
                          <span className="text-[#64748B]">
                            {formatThaiDateTime(v.created_at)}
                          </span>
                        </p>
                      </div>

                      {v.status === 'pending' && (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={submitting}
                            onClick={() => openVoidConfirmModal(v, 'rejected')}
                            className="border-red-200 text-red-700 hover:bg-red-50"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            ปฏิเสธ
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={submitting}
                            onClick={() => openVoidConfirmModal(v, 'approved')}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            อนุมัติ
                          </Button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ==================== GROUP 2: บุคลากร (users) ==================== */}
      {group === 'staff' && (
        <Card className="p-4">
          {/* 1-Line Toolbar */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative min-w-[220px] max-w-sm flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#64748B]" />
              <input
                type="text"
                placeholder="ค้นหาชื่อ / อีเมล / บทบาท"
                value={staffSearch}
                onChange={(e) => setStaffSearch(e.target.value)}
                className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] pr-3 pl-9 text-xs font-medium text-[#0F172A] focus:border-[#1E3A8A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/15"
              />
            </div>

            <Button
              size="sm"
              variant="primary"
              onClick={() => setCreateStaffOpen(true)}
            >
              <UserPlus className="h-4 w-4" />
              เพิ่มเจ้าหน้าที่
            </Button>
          </div>

          {/* Dense Staff Table */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs tabular-nums">
              <thead className="border-b border-[#E2E8F0] bg-slate-50 text-[#475569]">
                <tr>
                  <th className="px-3 py-2.5">ชื่อ-สกุล / อีเมล</th>
                  <th className="px-3 py-2.5">บทบาท</th>
                  <th className="px-3 py-2.5">สถานะ</th>
                  <th className="px-3 py-2.5 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredProfiles.map((p) => {
                  const currentRoles = userRolesMap.get(p.id) ?? []
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5">
                        <p className="font-bold text-[#0F172A]">
                          {p.prefix}
                          {p.full_name}
                          {p.nickname ? ` (${p.nickname})` : ''}
                        </p>
                        <p className="text-[11px] text-[#64748B]">{p.email}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        {currentRoles.length === 0 ? (
                          <span className="text-[#94A3B8]">-</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {currentRoles.map((r) => (
                              <Badge key={r} variant="blue">
                                {ROLE_LABELS[r]}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {p.is_active === false ? (
                          <Badge variant="neutral">ปิดใช้งาน</Badge>
                        ) : p.must_change_password ? (
                          <Badge variant="gold">รอเปลี่ยนรหัส</Badge>
                        ) : (
                          <Badge variant="green">ปกติ</Badge>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setRoleTargetProfile(p)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-slate-50"
                          >
                            <Shield className="h-3.5 w-3.5 text-[#1E3A8A]" />
                            แก้สิทธิ์
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetPwdTarget(p)
                              setResetPwdValue('')
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-slate-50"
                          >
                            <KeyRound className="h-3.5 w-3.5 text-[#A16207]" />
                            รีเซ็ตรหัส
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* ==================== GROUP 3: ตั้งค่า & Audit (rates + audit) ==================== */}
      {group === 'settings' && (
        <div className="space-y-3">
          <div className="inline-flex rounded-lg border border-[#CBD5E1] bg-white p-0.5">
            <button
              type="button"
              onClick={() => setSettingsSub('rates')}
              className={`rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${
                settingsSub === 'rates'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              อัตราดอกเบี้ยและค่าธรรมเนียม
            </button>
            <button
              type="button"
              onClick={() => setSettingsSub('audit')}
              className={`rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${
                settingsSub === 'audit'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              ประวัติระบบ (Audit)
            </button>
          </div>

          {settingsSub === 'rates' ? (
            <Card className="p-4">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[500px] text-left text-xs tabular-nums">
                  <thead className="border-b border-[#E2E8F0] bg-slate-50 text-[#475569]">
                    <tr>
                      <th className="px-3 py-2.5">รายการ</th>
                      <th className="px-3 py-2.5">รหัส</th>
                      <th className="px-3 py-2.5 text-right">อัตรา</th>
                      <th className="px-3 py-2.5 text-right">บันทึก</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {loanTypes.map((lt) => (
                      <tr key={lt.code}>
                        <td className="px-3 py-2.5 font-bold text-[#0F172A]">
                          {lt.name_th}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[#64748B]">
                          {lt.code}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <input
                              type="number"
                              step="0.05"
                              min="0"
                              aria-label={lt.name_th}
                              value={rateDrafts[lt.code] ?? ''}
                              onChange={(e) =>
                                setRateDrafts((prev) => ({
                                  ...prev,
                                  [lt.code]: e.target.value,
                                }))
                              }
                              className="h-8 w-24 rounded-md border border-[#CBD5E1] bg-white px-2.5 text-right text-xs font-bold text-[#0F172A] tabular-nums"
                            />
                            <span className="text-[#475569]">% / เดือน</span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={submitting}
                            onClick={() => void handleUpdateRate(lt.code)}
                          >
                            บันทึก
                          </Button>
                        </td>
                      </tr>
                    ))}

                    {/* Cremation Fee per Death Setting */}
                    <tr>
                      <td className="px-3 py-2.5 font-bold text-[#0F172A]">
                        ค่าสงเคราะห์ฌาปนกิจต่อศพ
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[#64748B]">
                        cremation_fee_per_death
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            type="number"
                            inputMode="numeric"
                            step="1"
                            min="0"
                            aria-label="ค่าสงเคราะห์ฌาปนกิจต่อศพ"
                            value={cremationFeeSetting}
                            onChange={(e) =>
                              setCremationFeeSetting(e.target.value)
                            }
                            className="h-8 w-24 rounded-md border border-[#CBD5E1] bg-white px-2.5 text-right text-xs font-bold text-[#0F172A] tabular-nums"
                          />
                          <span className="text-[#475569]">บาท / ศพ</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={submitting}
                          onClick={() => void handleUpdateCremationFee()}
                        >
                          บันทึก
                        </Button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </Card>
          ) : (
            <Card className="p-4">
              {/* 1-Line Filter Bar */}
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[#64748B]" />
                  <input
                    type="text"
                    placeholder="ค้นหาผู้ทำรายการ / รหัส..."
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] pr-3 pl-9 text-xs font-medium text-[#0F172A] focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
                  />
                </div>

                <select
                  aria-label="กรองการกระทำ"
                  value={auditActionFilter}
                  onChange={(e) => setAuditActionFilter(e.target.value)}
                  className="h-9 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-semibold text-[#0F172A]"
                >
                  <option value="ALL">ทุกการกระทำ</option>
                  {distinctAuditActions.map((act) => (
                    <option key={act} value={act}>
                      {act}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="กรองตาราง"
                  value={auditTableFilter}
                  onChange={(e) => setAuditTableFilter(e.target.value)}
                  className="h-9 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-semibold text-[#0F172A]"
                >
                  <option value="ALL">ทุกตาราง</option>
                  {distinctAuditTables.map((tbl) => (
                    <option key={tbl} value={tbl}>
                      {tbl}
                    </option>
                  ))}
                </select>
              </div>

              {/* Dense Audit Logs Table */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-xs tabular-nums">
                  <thead className="border-b border-[#E2E8F0] bg-slate-50 text-[#475569]">
                    <tr>
                      <th className="px-3 py-2">เวลา</th>
                      <th className="px-3 py-2">ผู้ทำรายการ</th>
                      <th className="px-3 py-2">ตาราง</th>
                      <th className="px-3 py-2">การกระทำ</th>
                      <th className="px-3 py-2 text-right">ข้อมูล JSON</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {filteredAuditLogs.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2 text-[#64748B]">
                          {formatThaiDateTime(a.created_at)}
                        </td>
                        <td className="px-3 py-2 font-medium text-[#0F172A]">
                          {a.actor_email || 'system'}
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold text-[#1E3A8A]">
                          {a.table_name}
                        </td>
                        <td className="px-3 py-2">
                          <Badge
                            variant={
                              a.action === 'DELETE'
                                ? 'red'
                                : a.action === 'INSERT'
                                ? 'green'
                                : 'blue'
                            }
                          >
                            {a.action}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-right">
                          {(a.old_data || a.new_data) && (
                            <button
                              type="button"
                              onClick={() => setAuditDetailTarget(a)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2 text-[11px] font-semibold text-[#0F172A] hover:bg-slate-50"
                            >
                              <Eye className="h-3 w-3 text-[#1E3A8A]" />
                              ดู JSON
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ==================== GROUP 4: ระบบ & นำเข้า (autoupdate + csv) ==================== */}
      {group === 'system' && (
        <div className="space-y-3">
          <div className="inline-flex rounded-lg border border-[#CBD5E1] bg-white p-0.5">
            <button
              type="button"
              onClick={() => setSystemSub('autoupdate')}
              className={`rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${
                systemSub === 'autoupdate'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              อัปเดตฐานข้อมูล &amp; ซิงค์
            </button>
            <button
              type="button"
              onClick={() => setSystemSub('csv')}
              className={`rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${
                systemSub === 'csv'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              นำเข้าสัญญา CSV
            </button>
          </div>

          {systemSub === 'autoupdate' ? (
            <DevAutoUpdaterPanel
              onAfterRun={loadAll}
              onOpenContractImport={() => {
                setCsvTarget('contracts')
                setSystemSub('csv')
              }}
            />
          ) : (
            <div className="space-y-3">
              <div className="inline-flex rounded-lg border border-[#CBD5E1] bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => setCsvTarget('contracts')}
                  className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                    csvTarget === 'contracts'
                      ? 'bg-[#1E3A8A] text-white'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  สัญญาเงินกู้
                </button>
                <button
                  type="button"
                  onClick={() => setCsvTarget('members')}
                  className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                    csvTarget === 'members'
                      ? 'bg-[#1E3A8A] text-white'
                      : 'text-[#475569] hover:text-[#0F172A]'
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
                <Card className="space-y-4 p-4">
                  <h2 className="text-sm font-bold text-[#0F172A]">
                    นำเข้าข้อมูลสมาชิก (.csv)
                  </h2>
                  <input
                    type="file"
                    accept=".csv"
                    onChange={handleCsvFile}
                    className="block w-full rounded-lg border border-dashed border-[#94A3B8] bg-slate-50 p-2.5 text-xs"
                  />
                  {csvPreviewRows.length > 0 && (
                    <>
                      <p className="text-xs font-bold text-[#1E3A8A] tabular-nums">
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
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={handleImportCsv}
                        disabled={submitting}
                      >
                        <Upload className="h-4 w-4" />
                        ยืนยันนำเข้าสมาชิก
                      </Button>
                    </>
                  )}
                </Card>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== MODALS ==================== */}

      {/* 1. Open Business Day Modal */}
      <Modal
        open={openBdayModalOpen}
        onClose={() => setOpenBdayModalOpen(false)}
        title="เปิดรอบวันทำการ"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleOpenBday} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <InputField
              label="ปี พ.ศ. *"
              type="number"
              inputMode="numeric"
              value={bdayYearBE}
              onChange={(e) => setBdayYearBE(Number(e.target.value))}
              required
            />
            <InputField
              label="เดือน (1-12) *"
              type="number"
              inputMode="numeric"
              min={1}
              max={12}
              value={bdayMonth}
              onChange={(e) => setBdayMonth(Number(e.target.value))}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <InputField
              label="วันที่ทำการ *"
              type="date"
              value={bdayDate}
              onChange={(e) => setBdayDate(e.target.value)}
              required
            />
            <InputField
              label="จำนวนศพฌาปนกิจ *"
              type="number"
              inputMode="numeric"
              min={0}
              value={bdayDeaths}
              onChange={(e) => setBdayDeaths(Number(e.target.value))}
              required
            />
          </div>
          <InputField
            label="หมายเหตุ"
            value={bdayNotes}
            onChange={(e) => setBdayNotes(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpenBdayModalOpen(false)}
            >
              ยกเลิก
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              เปิดรอบวันทำการ
            </Button>
          </div>
        </form>
      </Modal>

      {/* 2. Close Business Day Danger Confirmation Modal */}
      <Modal
        open={Boolean(closeBdayTarget)}
        onClose={() => setCloseBdayTarget(null)}
        title="ยืนยันปิดรอบวันทำการ"
        maxWidth="max-w-md"
      >
        {closeBdayTarget && (
          <div className="space-y-4">
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-950">
              <p className="font-bold">
                รอบ{' '}
                {formatPeriodLabel(
                  closeBdayTarget.year_be,
                  closeBdayTarget.month,
                  false
                )}
              </p>
              <p className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-[#DC2626]">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                ปิดรอบจะตัดสิทธิ์ฌาปนกิจผู้ไม่ชำระทันที
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCloseBdayTarget(null)}
              >
                ยกเลิก
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={submitting}
                onClick={() => void handleConfirmCloseBday()}
              >
                <Lock className="h-4 w-4" />
                ยืนยันปิดรอบ
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* 3. Void Decision Confirmation Modal */}
      <Modal
        open={Boolean(voidDecisionModal)}
        onClose={() => setVoidDecisionModal(null)}
        title={
          voidDecisionModal?.decision === 'approved'
            ? 'ยืนยันอนุมัติคำขอยกเลิก'
            : 'ยืนยันปฏิเสธคำขอยกเลิก'
        }
        maxWidth="max-w-md"
      >
        {voidDecisionModal && (
          <form onSubmit={handleConfirmVoidDecision} className="space-y-3.5">
            <div className="space-y-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs tabular-nums">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="blue">
                  {voidTableLabel(voidDecisionModal.request.target_table)}
                </Badge>
                {voidTargetMetaMap.get(voidDecisionModal.request.target_id)
                  ?.hasBundle && <Badge variant="gold">Bundle</Badge>}
              </div>
              <p className="pt-1 font-bold text-[#0F172A]">
                {voidTargetMetaMap.get(voidDecisionModal.request.target_id)
                  ?.summary ?? voidDecisionModal.request.target_id}
              </p>
              <p className="text-[#475569]">
                เหตุผลผู้ขอ: {voidDecisionModal.request.reason}
              </p>
            </div>

            <TextareaField
              label="หมายเหตุการพิจารณา (review_note)"
              rows={2}
              value={voidReviewNote}
              onChange={(e) => setVoidReviewNote(e.target.value)}
            />

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setVoidDecisionModal(null)}
              >
                ยกเลิก
              </Button>
              <Button
                type="submit"
                variant={
                  voidDecisionModal.decision === 'approved'
                    ? 'primary'
                    : 'danger'
                }
                disabled={submitting}
              >
                {voidDecisionModal.decision === 'approved'
                  ? 'ยืนยันอนุมัติ'
                  : 'ยืนยันปฏิเสธ'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* 4. Create Staff Account Modal */}
      <Modal
        open={createStaffOpen}
        onClose={() => setCreateStaffOpen(false)}
        title="เพิ่มเจ้าหน้าที่"
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleCreateStaff} className="space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <InputField
              label="อีเมล *"
              type="email"
              value={staffEmail}
              onChange={(e) => setStaffEmail(e.target.value)}
              required
            />
            <InputField
              label="รหัสผ่านเริ่มต้น *"
              type="password"
              minLength={6}
              value={staffPassword}
              onChange={(e) => setStaffPassword(e.target.value)}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <InputField
              label="คำนำหน้า"
              value={staffPrefix}
              onChange={(e) => setStaffPrefix(e.target.value)}
            />
            <InputField
              label="ชื่อ-สกุล *"
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              className="sm:col-span-2"
              required
            />
            <InputField
              label="ชื่อเล่น"
              value={staffNickname}
              onChange={(e) => setStaffNickname(e.target.value)}
            />
          </div>
          <InputField
            label="เบอร์โทรศัพท์"
            value={staffPhone}
            onChange={(e) => setStaffPhone(e.target.value)}
          />
          <div>
            <p className="mb-1.5 text-xs font-semibold text-[#334155]">
              บทบาท *
            </p>
            <div className="flex flex-wrap gap-1.5">
              {ALL_ROLES.map((r) => {
                const active = staffRoles.includes(r)
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() =>
                      setStaffRoles((prev) =>
                        active ? prev.filter((x) => x !== r) : [...prev, r]
                      )
                    }
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                        : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-slate-50'
                    }`}
                  >
                    {active && <Check className="h-3.5 w-3.5" />}
                    {ROLE_LABELS[r]}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCreateStaffOpen(false)}
            >
              ยกเลิก
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              <UserPlus className="h-4 w-4" />
              สร้างบัญชี
            </Button>
          </div>
        </form>
      </Modal>

      {/* 5. Edit Staff Roles Modal */}
      <Modal
        open={Boolean(roleTargetProfile)}
        onClose={() => setRoleTargetProfile(null)}
        title={
          roleTargetProfile
            ? `แก้สิทธิ์ — ${roleTargetProfile.prefix}${roleTargetProfile.full_name}`
            : 'แก้สิทธิ์'
        }
        maxWidth="max-w-md"
      >
        {roleTargetProfile && (
          <div className="space-y-4">
            <p className="text-xs text-[#64748B]">{roleTargetProfile.email}</p>
            <div className="flex flex-wrap gap-2">
              {ALL_ROLES.map((r) => {
                const currentRoles =
                  userRolesMap.get(roleTargetProfile.id) ?? []
                const has = currentRoles.includes(r)
                return (
                  <button
                    key={r}
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      void toggleUserRole(roleTargetProfile.id, r, has)
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                      has
                        ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                        : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-slate-50'
                    }`}
                  >
                    {has ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Plus className="h-3.5 w-3.5 text-[#64748B]" />
                    )}
                    {ROLE_LABELS[r]}
                  </button>
                )
              })}
            </div>
            <div className="flex justify-end pt-1">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setRoleTargetProfile(null)}
              >
                เสร็จสิ้น
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* 6. Reset Staff Password Modal */}
      <Modal
        open={Boolean(resetPwdTarget)}
        onClose={() => setResetPwdTarget(null)}
        title={
          resetPwdTarget
            ? `รีเซ็ตรหัส — ${resetPwdTarget.prefix}${resetPwdTarget.full_name}`
            : 'รีเซ็ตรหัสผ่าน'
        }
        maxWidth="max-w-sm"
      >
        {resetPwdTarget && (
          <form onSubmit={handleConfirmResetPassword} className="space-y-4">
            <p className="text-xs text-[#64748B]">{resetPwdTarget.email}</p>
            <InputField
              label="รหัสผ่านเริ่มต้นใหม่ *"
              type="password"
              minLength={6}
              value={resetPwdValue}
              onChange={(e) => setResetPwdValue(e.target.value)}
              required
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setResetPwdTarget(null)}
              >
                ยกเลิก
              </Button>
              <Button type="submit" variant="primary" disabled={submitting}>
                <KeyRound className="h-4 w-4" />
                บันทึกรหัสใหม่
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* 7. Audit Log JSON Detail Modal */}
      <Modal
        open={Boolean(auditDetailTarget)}
        onClose={() => setAuditDetailTarget(null)}
        title={
          auditDetailTarget
            ? `${auditDetailTarget.action} • ${auditDetailTarget.table_name}`
            : 'รายละเอียด Audit'
        }
        maxWidth="max-w-2xl"
      >
        {auditDetailTarget && (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[#64748B] tabular-nums">
              <span>{auditDetailTarget.actor_email || 'system'}</span>
              <span>{formatThaiDateTime(auditDetailTarget.created_at)}</span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {auditDetailTarget.old_data && (
                <div>
                  <p className="mb-1 font-bold text-[#475569]">old_data</p>
                  <pre className="max-h-80 overflow-auto rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-[11px] text-[#0F172A]">
                    {JSON.stringify(auditDetailTarget.old_data, null, 2)}
                  </pre>
                </div>
              )}
              {auditDetailTarget.new_data && (
                <div
                  className={
                    auditDetailTarget.old_data ? '' : 'sm:col-span-2'
                  }
                >
                  <p className="mb-1 font-bold text-[#1E3A8A]">new_data</p>
                  <pre className="max-h-80 overflow-auto rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-[11px] text-[#0F172A]">
                    {JSON.stringify(auditDetailTarget.new_data, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
