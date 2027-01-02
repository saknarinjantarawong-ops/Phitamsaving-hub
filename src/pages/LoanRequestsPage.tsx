import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCheck2,
  FileText,
  Landmark,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useFeedbackModal } from '../contexts/FeedbackModalContext'
import { fetchAllMembers, supabase } from '../lib/supabase'
import {
  calcMonthlyInterestCeil,
  collateralTypeLabel,
  compareMemberNo,
  formatBaht,
  formatBahtUnit,
  formatContractNo,
  formatPeriodLabel,
  formatThaiDate,
  formatThaiDateTime,
  loanTypeLabel,
} from '../lib/format'
import type {
  AppRole,
  CollateralType,
  Contract,
  ContractTransfer,
  GuarantorLiability,
  LoanInterestDue,
  LoanRequest,
  LoanType,
  Member,
  MemberDebtSummary,
  PartialWithdrawalRequest,
  Profile,
} from '../types/database'
import {
  Badge,
  Button,
  Card,
  InputField,
  Modal,
  PageHeader,
  SelectField,
  Spinner,
  TextareaField,
} from '../components/ui'

type WorkbenchTab = 'originate' | 'tracking' | 'transfer'
type TrackingStatusFilter = 'pending' | 'returned' | 'approved' | 'rejected' | 'all'

interface BorrowerAnalysis {
  member: Member
  debtSummary: MemberDebtSummary | null
  activeContracts: (Contract & { officer?: Profile })[]
  unpaidDuesByContract: Map<string, LoanInterestDue[]>
  guarantees: GuarantorLiability[]
  totalGuarantee: number
  memberRequests: LoanRequest[]
  activeWithdrawals: PartialWithdrawalRequest[]
}

interface GuarantorHealth {
  member: Member
  savings: number
  personalDebt: number
  effectiveLiability: number
  netSavings: number
  unpaidDuesCount: number
  unpaidInterestAmount: number
  withdrawalAmount: number
  hasWithdrawalRequest: boolean
}

interface ChecklistItem {
  key: string
  status: 'pass' | 'warn' | 'fail'
  label: string
}

const PURPOSE_TAGS = ['การเกษตร', 'ค้าขาย', 'การศึกษา', 'ซ่อมแซม/ฉุกเฉิน'] as const

const EMERGENCY_COLLATERAL_OPTIONS: { code: CollateralType; label: string }[] = [
  { code: 'land_title', label: 'โฉนดที่ดิน' },
  { code: 'ns3', label: 'น.ส.3 / น.ส.3 ก.' },
  { code: 'vehicle_book', label: 'เล่มทะเบียนรถ' },
  { code: 'other', label: 'อื่น ๆ' },
]

export function LoanRequestsPage() {
  const { isCreditOfficer, activeBusinessDay } = useAuth()
  const { showLoading, showSuccess, showError } = useFeedbackModal()

  // Global state
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('originate')
  const [loading, setLoading] = useState(true)
  const [allMembers, setAllMembers] = useState<Member[]>([])
  const [loanTypes, setLoanTypes] = useState<LoanType[]>([])
  const [officers, setOfficers] = useState<Profile[]>([])
  const [userRolesMap, setUserRolesMap] = useState<Map<string, AppRole[]>>(new Map())
  const [requests, setRequests] = useState<(LoanRequest & { member?: Member })[]>([])
  const [activeContracts, setActiveContracts] = useState<
    (Contract & { member?: Member; officer?: Profile })[]
  >([])
  const [contractNoByIdMap, setContractNoByIdMap] = useState<Map<string, string>>(new Map())
  const [transfers, setTransfers] = useState<ContractTransfer[]>([])

  // Tab 1: Borrower Omnibox & Analysis
  const omniboxRef = useRef<HTMLInputElement | null>(null)
  const [borrowerQuery, setBorrowerQuery] = useState('')
  const [borrowerDropdownOpen, setBorrowerDropdownOpen] = useState(false)
  const [borrowerHighlightIdx, setBorrowerHighlightIdx] = useState(0)
  const [selectedMemberId, setSelectedMemberId] = useState('')
  const [analysisLoading, setAnalysisLoading] = useState(false)
  const [analysis, setAnalysis] = useState<BorrowerAnalysis | null>(null)
  const [contractsExpanded, setContractsExpanded] = useState(false)

  // Tab 1: Loan Form State
  const [loanTypeCode, setLoanTypeCode] = useState<'general' | 'emergency'>('general')
  const [amount, setAmount] = useState('')
  const [assignedOfficerId, setAssignedOfficerId] = useState('')
  const [purpose, setPurpose] = useState('')

  // Tab 1: Guarantors (Mode B)
  const [guarantorIds, setGuarantorIds] = useState<string[]>([])
  const [guarantorQuery, setGuarantorQuery] = useState('')
  const [guarantorDropdownOpen, setGuarantorDropdownOpen] = useState(false)
  const [guarantorHealthMap, setGuarantorHealthMap] = useState<Map<string, GuarantorHealth>>(
    new Map()
  )
  const [guarantorLoadingIds, setGuarantorLoadingIds] = useState<Set<string>>(new Set())

  // Tab 1: Emergency Collateral (Mode C)
  const [collateralType, setCollateralType] = useState<CollateralType>('land_title')
  const [collateralRefNo, setCollateralRefNo] = useState('')
  const [collateralDescription, setCollateralDescription] = useState('')
  const [collateralEstimatedValue, setCollateralEstimatedValue] = useState('')

  // Tab 1: Soft-Warning Confirmation & Submission
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const pendingCopyOfficerRef = useRef<string | null>(null)

  // Tab 2: Tracking Filters
  const [trackingFilter, setTrackingFilter] = useState<TrackingStatusFilter>('pending')
  const [trackingSearch, setTrackingSearch] = useState('')

  // Tab 3: Contract Transfer
  const [transferSearch, setTransferSearch] = useState('')
  const [transferContract, setTransferContract] = useState<
    (Contract & { member?: Member; officer?: Profile }) | null
  >(null)
  const [newOfficerId, setNewOfficerId] = useState('')
  const [transferReason, setTransferReason] = useState('')

  const memberByIdMap = useMemo(() => {
    const map = new Map<string, Member>()
    for (const m of allMembers) map.set(m.id, m)
    return map
  }, [allMembers])

  const officerByIdMap = useMemo(() => {
    const map = new Map<string, Profile>()
    for (const o of officers) map.set(o.id, o)
    return map
  }, [officers])

  const loadData = useCallback(async () => {
    setLoading(true)
    const [membersList, ltRes, pRes, urRes, reqRes, cRes, trRes] = await Promise.all([
      fetchAllMembers(),
      supabase.from('loan_types').select('*').eq('is_active', true),
      supabase.from('profiles').select('*').order('full_name'),
      supabase.from('user_roles').select('user_id, role'),
      supabase
        .from('loan_requests')
        .select('*, member:members(*)')
        .order('created_at', { ascending: false })
        .limit(200),
      supabase
        .from('contracts')
        .select('*, member:members(*), officer:profiles(*)')
        .eq('status', 'active')
        .order('created_at', { ascending: false }),
      supabase
        .from('contract_transfers')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100),
    ])

    const roleMap = new Map<string, AppRole[]>()
    for (const row of (urRes.data ?? []) as { user_id: string; role: AppRole }[]) {
      const list = roleMap.get(row.user_id) ?? []
      list.push(row.role)
      roleMap.set(row.user_id, list)
    }

    const reqList = (reqRes.data ?? []) as (LoanRequest & { member?: Member })[]
    const activeList = (cRes.data ?? []) as (Contract & { member?: Member; officer?: Profile })[]
    const trList = (trRes.data ?? []) as ContractTransfer[]

    const cNoMap = new Map<string, string>()
    for (const c of activeList) {
      cNoMap.set(c.id, c.contract_no)
    }

    // Resolve contract_no for any closed/historical contracts referenced by refinance or transfers
    const missingContractIds = Array.from(
      new Set(
        [
          ...reqList.map((r) => r.refinance_contract_id).filter(Boolean),
          ...reqList.map((r) => r.created_contract_id).filter(Boolean),
          ...trList.map((t) => t.contract_id).filter(Boolean),
        ].filter((id): id is string => Boolean(id) && !cNoMap.has(id as string))
      )
    )

    if (missingContractIds.length > 0) {
      const { data: extraContracts } = await supabase
        .from('contracts')
        .select('id, contract_no')
        .in('id', missingContractIds)
      for (const ec of (extraContracts ?? []) as { id: string; contract_no: string }[]) {
        cNoMap.set(ec.id, ec.contract_no)
      }
    }

    setAllMembers(membersList)
    setLoanTypes(
      ((ltRes.data ?? []) as LoanType[]).filter(
        (lt) => lt.is_active && (lt.code === 'general' || lt.code === 'emergency')
      )
    )
    setOfficers((pRes.data ?? []) as Profile[])
    setUserRolesMap(roleMap)
    setRequests(reqList)
    setActiveContracts(activeList)
    setContractNoByIdMap(cNoMap)
    setTransfers(trList)
    setLoading(false)
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Keyboard shortcut F2 -> focus Borrower Omnibox on Tab 1
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2' && activeTab === 'originate') {
        e.preventDefault()
        omniboxRef.current?.focus()
        omniboxRef.current?.select()
        setBorrowerDropdownOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeTab])

  // Parallel live load of all 7 data sources when borrower is selected
  const loadBorrowerAnalysis = useCallback(async (memberId: string) => {
    if (!memberId) {
      setAnalysis(null)
      return
    }
    setAnalysisLoading(true)
    const [memRes, debtRes, guarRes, conRes, duesRes, reqRes, pwRes] = await Promise.all([
      supabase.from('members').select('*').eq('id', memberId).maybeSingle(),
      supabase.from('v_member_debt_summary').select('*').eq('member_id', memberId).maybeSingle(),
      supabase.from('v_guarantor_liabilities').select('*').eq('guarantor_member_id', memberId),
      supabase
        .from('contracts')
        .select('*, officer:profiles(*)')
        .eq('member_id', memberId)
        .eq('status', 'active')
        .order('created_at', { ascending: true }),
      supabase
        .from('loan_interest_dues')
        .select('*, contract:contracts!inner(member_id, status)')
        .eq('contract.member_id', memberId)
        .eq('status', 'unpaid')
        .order('period_year_be', { ascending: true })
        .order('period_month', { ascending: true }),
      supabase
        .from('loan_requests')
        .select('*')
        .eq('member_id', memberId)
        .order('created_at', { ascending: false })
        .limit(20),
      supabase
        .from('partial_withdrawal_requests')
        .select('*')
        .eq('member_id', memberId)
        .in('status', ['pending', 'approved']),
    ])

    const freshMember = (memRes.data as Member | null) ?? null
    if (!freshMember) {
      setAnalysis(null)
      setAnalysisLoading(false)
      return
    }

    const memberContracts = (conRes.data ?? []) as (Contract & { officer?: Profile })[]
    const activeContractIds = new Set(memberContracts.map((c) => c.id))

    const duesMap = new Map<string, LoanInterestDue[]>()
    for (const d of (duesRes.data ?? []) as LoanInterestDue[]) {
      if (!activeContractIds.has(d.contract_id)) continue
      const list = duesMap.get(d.contract_id) ?? []
      list.push(d)
      duesMap.set(d.contract_id, list)
    }

    const gl = ((guarRes.data ?? []) as GuarantorLiability[]).filter(
      (g) => Number(g.effective_liability) > 0
    )

    if (memberContracts.some((c) => c.loan_type_code === 'emergency')) {
      setLoanTypeCode((prev) => (prev === 'emergency' ? 'general' : prev))
    }

    const activeGen = memberContracts.filter((c) => c.loan_type_code === 'general')
    if (pendingCopyOfficerRef.current) {
      setAssignedOfficerId(pendingCopyOfficerRef.current)
      pendingCopyOfficerRef.current = null
    } else if (activeGen.length === 1) {
      setAssignedOfficerId(activeGen[0].officer_id)
    }

    setAnalysis({
      member: freshMember,
      debtSummary: (debtRes.data as MemberDebtSummary | null) ?? null,
      activeContracts: memberContracts,
      unpaidDuesByContract: duesMap,
      guarantees: gl,
      totalGuarantee: gl.reduce((s, g) => s + Number(g.effective_liability || 0), 0),
      memberRequests: (reqRes.data ?? []) as LoanRequest[],
      activeWithdrawals: (pwRes.data ?? []) as PartialWithdrawalRequest[],
    })
    setAnalysisLoading(false)
  }, [])

  // Load live health card for a guarantor
  const loadGuarantorHealth = useCallback(
    async (gid: string) => {
      const target = memberByIdMap.get(gid)
      setGuarantorLoadingIds((prev) => new Set(prev).add(gid))
      const [memRes, debtRes, guarRes, duesRes, pwRes] = await Promise.all([
        supabase.from('members').select('*').eq('id', gid).maybeSingle(),
        supabase.from('v_member_debt_summary').select('*').eq('member_id', gid).maybeSingle(),
        supabase.from('v_guarantor_liabilities').select('*').eq('guarantor_member_id', gid),
        supabase
          .from('loan_interest_dues')
          .select('*, contract:contracts!inner(member_id, status)')
          .eq('contract.member_id', gid)
          .eq('contract.status', 'active')
          .eq('status', 'unpaid'),
        supabase
          .from('partial_withdrawal_requests')
          .select('*')
          .eq('member_id', gid)
          .in('status', ['pending', 'approved']),
      ])

      const m = (memRes.data as Member | null) ?? target
      if (m) {
        const savings = Number(m.savings_balance ?? 0)
        const personalDebt = Number(
          (debtRes.data as MemberDebtSummary | null)?.total_active_debt ?? 0
        )
        const effectiveLiability = ((guarRes.data ?? []) as GuarantorLiability[]).reduce(
          (s, g) => s + Number(g.effective_liability || 0),
          0
        )
        const dues = (duesRes.data ?? []) as LoanInterestDue[]
        const unpaidInterestAmount = dues.reduce((s, d) => s + Number(d.amount_due || 0), 0)
        const pws = (pwRes.data ?? []) as PartialWithdrawalRequest[]
        const withdrawalAmount = pws.reduce((s, p) => s + Number(p.requested_amount || 0), 0)

        setGuarantorHealthMap((prev) => {
          const next = new Map(prev)
          next.set(gid, {
            member: m,
            savings,
            personalDebt,
            effectiveLiability,
            netSavings: savings - personalDebt - effectiveLiability,
            unpaidDuesCount: dues.length,
            unpaidInterestAmount,
            withdrawalAmount,
            hasWithdrawalRequest: pws.length > 0,
          })
          return next
        })
      }

      setGuarantorLoadingIds((prev) => {
        const next = new Set(prev)
        next.delete(gid)
        return next
      })
    },
    [memberByIdMap]
  )

  // Active contract counts per officer
  const officerActiveCountMap = useMemo(() => {
    const map = new Map<string, number>()
    for (const c of activeContracts) {
      map.set(c.officer_id, (map.get(c.officer_id) ?? 0) + 1)
    }
    return map
  }, [activeContracts])

  // Derived loan type metadata
  const generalLoanType = useMemo(
    () =>
      loanTypes.find((lt) => lt.code === 'general') ?? {
        code: 'general',
        name_th: 'เงินกู้สามัญ',
        interest_rate_percent: 1,
        required_role: 'loan_general' as AppRole,
        is_active: true,
      },
    [loanTypes]
  )

  const emergencyLoanType = useMemo(
    () =>
      loanTypes.find((lt) => lt.code === 'emergency') ?? {
        code: 'emergency',
        name_th: 'เงินกู้ฉุกเฉิน',
        interest_rate_percent: 1.2,
        required_role: 'loan_emergency' as AppRole,
        is_active: true,
      },
    [loanTypes]
  )

  const selectedLoanType = loanTypeCode === 'emergency' ? emergencyLoanType : generalLoanType

  // Borrower's active contracts split by type
  const activeGeneralContracts = useMemo(
    () => (analysis?.activeContracts ?? []).filter((c) => c.loan_type_code === 'general'),
    [analysis]
  )
  const activeEmergencyContracts = useMemo(
    () => (analysis?.activeContracts ?? []).filter((c) => c.loan_type_code === 'emergency'),
    [analysis]
  )
  const activeRubberDurianContracts = useMemo(
    () => (analysis?.activeContracts ?? []).filter((c) => c.loan_type_code === 'rubber_durian'),
    [analysis]
  )

  const refinanceTargetContract =
    activeGeneralContracts.length === 1 ? activeGeneralContracts[0] : null
  const hasMultipleGeneralContracts = activeGeneralContracts.length > 1
  const hasActiveEmergency = activeEmergencyContracts.length > 0

  const isRefinanceMode = loanTypeCode === 'general' && refinanceTargetContract !== null

  // Eligible officers for selected loan type (is_active = true AND role === required_role)
  const eligibleOfficers = useMemo(() => {
    const reqRole = selectedLoanType.required_role
    return officers.filter(
      (o) => o.is_active && (userRolesMap.get(o.id) ?? []).includes(reqRole)
    )
  }, [officers, userRolesMap, selectedLoanType.required_role])

  const effectiveAssignedOfficerId = useMemo(() => {
    if (eligibleOfficers.some((o) => o.id === assignedOfficerId)) {
      return assignedOfficerId
    }
    if (isRefinanceMode && refinanceTargetContract) {
      const oldOfficerId = refinanceTargetContract.officer_id
      if (eligibleOfficers.some((o) => o.id === oldOfficerId)) {
        return oldOfficerId
      }
    }
    return eligibleOfficers[0]?.id ?? ''
  }, [eligibleOfficers, assignedOfficerId, isRefinanceMode, refinanceTargetContract])

  // Borrower Omnibox search results (sorted naturally via compareMemberNo)
  const borrowerResults = useMemo(() => {
    const q = borrowerQuery.trim().toLowerCase()
    if (!q) return allMembers.slice(0, 30)

    const exactOrPrefix: Member[] = []
    const partial: Member[] = []
    for (const m of allMembers) {
      const mNo = m.member_no.toLowerCase()
      const name = `${m.prefix}${m.full_name}`.toLowerCase()
      const nick = (m.nickname ?? '').toLowerCase()
      if (mNo === q || mNo.startsWith(q)) {
        exactOrPrefix.push(m)
      } else if (mNo.includes(q) || name.includes(q) || nick.includes(q)) {
        partial.push(m)
      }
    }
    exactOrPrefix.sort((a, b) => compareMemberNo(a.member_no, b.member_no))
    partial.sort((a, b) => compareMemberNo(a.member_no, b.member_no))
    return [...exactOrPrefix, ...partial].slice(0, 30)
  }, [allMembers, borrowerQuery])

  // Guarantor picker search results (active only, exclude borrower & already picked)
  const guarantorResults = useMemo(() => {
    const q = guarantorQuery.trim().toLowerCase()
    const pool = allMembers.filter(
      (m) =>
        m.status === 'active' &&
        m.id !== selectedMemberId &&
        !guarantorIds.includes(m.id)
    )
    if (!q) return pool.slice(0, 20)

    const exactOrPrefix: Member[] = []
    const partial: Member[] = []
    for (const m of pool) {
      const mNo = m.member_no.toLowerCase()
      const name = `${m.prefix}${m.full_name}`.toLowerCase()
      const nick = (m.nickname ?? '').toLowerCase()
      if (mNo === q || mNo.startsWith(q)) {
        exactOrPrefix.push(m)
      } else if (mNo.includes(q) || name.includes(q) || nick.includes(q)) {
        partial.push(m)
      }
    }
    exactOrPrefix.sort((a, b) => compareMemberNo(a.member_no, b.member_no))
    partial.sort((a, b) => compareMemberNo(a.member_no, b.member_no))
    return [...exactOrPrefix, ...partial].slice(0, 20)
  }, [allMembers, guarantorQuery, selectedMemberId, guarantorIds])

  const handleSelectBorrower = (member: Member) => {
    setSelectedMemberId(member.id)
    setBorrowerQuery(`#${member.member_no} ${member.prefix}${member.full_name}`)
    setBorrowerDropdownOpen(false)
    setContractsExpanded(false)
    setGuarantorIds((prev) => prev.filter((id) => id !== member.id))
    void loadBorrowerAnalysis(member.id)
  }

  const handleClearBorrower = () => {
    setSelectedMemberId('')
    setBorrowerQuery('')
    setAnalysis(null)
    setContractsExpanded(false)
    setAmount('')
    setGuarantorIds([])
    omniboxRef.current?.focus()
  }

  // Financial Calculations
  const borrower = analysis?.member ?? null
  const savingsBalance = Number(borrower?.savings_balance ?? 0)
  const monthlyPledge = Number(borrower?.monthly_savings_pledge ?? 0)
  const requestedAmount = Number(amount || 0) > 0 ? Math.floor(Number(amount)) : 0

  const payoffPrincipal = isRefinanceMode
    ? Number(refinanceTargetContract?.remaining_principal ?? 0)
    : 0
  const payoffInterest = useMemo(() => {
    if (!isRefinanceMode || !refinanceTargetContract || !analysis) return 0
    const dues = analysis.unpaidDuesByContract.get(refinanceTargetContract.id) ?? []
    return dues.reduce((s, d) => s + Number(d.amount_due || 0), 0)
  }, [isRefinanceMode, refinanceTargetContract, analysis])

  const payoffUnpaidCount = useMemo(() => {
    if (!isRefinanceMode || !refinanceTargetContract || !analysis) return 0
    return (analysis.unpaidDuesByContract.get(refinanceTargetContract.id) ?? []).length
  }, [isRefinanceMode, refinanceTargetContract, analysis])

  const payoffTotal = payoffPrincipal + payoffInterest
  const netDisbursement = isRefinanceMode
    ? requestedAmount - payoffTotal
    : requestedAmount
  const availableWithinSavings = Math.max(0, savingsBalance - payoffPrincipal - payoffInterest)

  const isSpecialApproval =
    loanTypeCode === 'general' && borrower !== null && requestedAmount > savingsBalance
  const excessOverSavings = isSpecialApproval ? requestedAmount - savingsBalance : 0

  const newMonthlyInterest = calcMonthlyInterestCeil(
    requestedAmount,
    Number(selectedLoanType.interest_rate_percent || 0)
  )

  const otherRemainingContracts = useMemo(() => {
    if (!analysis) return []
    return analysis.activeContracts.filter((c) => c.id !== refinanceTargetContract?.id)
  }, [analysis, refinanceTargetContract])

  const otherMonthlyInterestTotal = useMemo(
    () =>
      otherRemainingContracts.reduce(
        (sum, c) =>
          sum +
          calcMonthlyInterestCeil(
            Number(c.remaining_principal || 0),
            Number(c.interest_rate_percent || 0)
          ),
        0
      ),
    [otherRemainingContracts]
  )

  const totalMonthlyBurdenAfterLoan =
    otherMonthlyInterestTotal + newMonthlyInterest + monthlyPledge

  const expectedContractNo =
    borrower && activeBusinessDay
      ? formatContractNo(borrower.member_no, activeBusinessDay.month, activeBusinessDay.year_be)
      : null

  const alreadyHasContractThisMonth = Boolean(
    expectedContractNo &&
      (analysis?.activeContracts.some((c) => c.contract_no === expectedContractNo) ||
        activeContracts.some((c) => c.contract_no === expectedContractNo))
  )

  const pendingBorrowerRequest = useMemo(
    () => (analysis?.memberRequests ?? []).find((r) => r.status === 'pending') ?? null,
    [analysis]
  )

  const otherContractsUnpaidSummary = useMemo(() => {
    if (!analysis) return { count: 0, amount: 0 }
    let count = 0
    let amt = 0
    for (const c of otherRemainingContracts) {
      const dues = analysis.unpaidDuesByContract.get(c.id) ?? []
      count += dues.length
      amt += dues.reduce((s, d) => s + Number(d.amount_due || 0), 0)
    }
    return { count, amount: amt }
  }, [analysis, otherRemainingContracts])

  // Automated Policy Checklist (Hard Blocks & Soft Warnings)
  const { checklist, hasHardBlock, softWarnings } = useMemo(() => {
    const items: ChecklistItem[] = []
    const warnings: string[] = []
    let hardBlocked = false

    const addFail = (key: string, label: string) => {
      hardBlocked = true
      items.push({ key, status: 'fail', label })
    }
    const addPass = (key: string, label: string) => {
      items.push({ key, status: 'pass', label })
    }
    const addWarn = (key: string, label: string) => {
      warnings.push(label)
      items.push({ key, status: 'warn', label })
    }

    if (!isCreditOfficer) {
      addFail('role', 'เฉพาะฝ่ายสินเชื่อ หรือ DevManager')
    }

    // 1. Business day
    if (!activeBusinessDay) {
      addFail('bday', 'ไม่มีรอบวันทำการเปิดอยู่')
    } else {
      addPass(
        'bday',
        `รอบ ${formatPeriodLabel(activeBusinessDay.year_be, activeBusinessDay.month)} เปิดอยู่`
      )
    }

    // 2. Borrower active
    if (!borrower) {
      addFail('borrower', 'ยังไม่ได้เลือกสมาชิกผู้ขอกู้')
    } else if (borrower.status !== 'active') {
      addFail('borrower', `ผู้กู้สถานะไม่ปกติ (${borrower.status})`)
    } else {
      addPass('borrower', `ผู้กู้ #${borrower.member_no} สถานะปกติ`)
    }

    // 3. Duplicate month / pending request
    if (borrower) {
      if (pendingBorrowerRequest) {
        addFail('dup', `มีคำขอรออนุมัติค้างอยู่ (${pendingBorrowerRequest.request_no})`)
      } else if (alreadyHasContractThisMonth && expectedContractNo) {
        addFail('dup', `มีสัญญารอบเดือนนี้แล้ว (${expectedContractNo})`)
      } else {
        addPass('dup', 'ไม่ซ้ำรอบเดือน และไม่มีคำขอค้าง')
      }
    }

    // 4. Amount > 0
    if (requestedAmount <= 0) {
      addFail('amount', 'ระบุวงเงินสัญญาใหม่มากกว่า 0 บาท')
    } else {
      addPass('amount', `วงเงินสัญญาใหม่ ${formatBaht(requestedAmount)} ฿`)
    }

    // 5. Loan-type specific hard blocks
    if (loanTypeCode === 'general') {
      if (hasMultipleGeneralContracts) {
        addFail('gen_multi', `มีสัญญาสามัญเดิม ${activeGeneralContracts.length} สัญญา (เกิน 1)`)
      } else if (isRefinanceMode && refinanceTargetContract) {
        if (requestedAmount <= payoffTotal) {
          addFail(
            'refi_net',
            `ยอดรับสุทธิต้อง > 0 ฿ (ยอดปิดเดิม ${formatBaht(payoffTotal)} ฿)`
          )
        } else {
          addWarn(
            'refi_warn',
            `รีไฟแนนซ์ปิดสัญญา ${refinanceTargetContract.contract_no} (หัก ${formatBaht(payoffTotal)} ฿ | รับสุทธิ ${formatBaht(netDisbursement)} ฿)`
          )
        }
      }

      if (borrower && requestedAmount > 0) {
        if (requestedAmount <= savingsBalance) {
          addPass('gen_cov', 'อยู่ในวงเงินสัจจะ 100% (สมุดสัจจะค้ำ)')
        } else {
          addWarn(
            'special_warn',
            `เกินสัจจะ +${formatBaht(excessOverSavings)} ฿ (ต้องขออนุมัติพิเศษ)`
          )
          if (guarantorIds.length !== 2) {
            addFail('guar_cnt', `ผู้ค้ำประกันไม่ครบ 2 คน (${guarantorIds.length}/2)`)
          } else {
            addPass('guar_cnt', 'เลือกผู้ค้ำประกันครบ 2 คน')
          }
        }
      }
    } else if (loanTypeCode === 'emergency') {
      if (hasActiveEmergency) {
        addFail('emg_quota', 'มีสัญญาฉุกเฉินค้างอยู่แล้ว (1/1)')
      } else {
        addPass('emg_quota', 'โควตาสัญญาฉุกเฉินว่าง (0/1)')
      }

      if (requestedAmount > 50000) {
        addFail('emg_cap', 'วงเงินฉุกเฉินเกินเพดาน 50,000 บาท')
      } else if (requestedAmount > 0) {
        addPass('emg_cap', 'วงเงินไม่เกินเพดาน 50,000 บาท')
      }

      if (!collateralType || collateralDescription.trim().length === 0) {
        addFail('emg_col', 'ต้องระบุประเภทและรายละเอียดหลักทรัพย์')
      } else {
        addPass('emg_col', `หลักทรัพย์: ${collateralTypeLabel(collateralType)}`)
      }
    }

    // 6. Assigned officer
    if (!effectiveAssignedOfficerId) {
      addFail('officer', 'ยังไม่ได้เลือกผู้ดูแลสัญญา')
    } else {
      addPass('officer', 'ระบุผู้ดูแลสัญญาแล้ว')
    }

    // 7. Soft warnings: overdue interest on other contracts, withdrawal requests, guarantor health
    if (otherContractsUnpaidSummary.count > 0) {
      addWarn(
        'other_overdue',
        `ผู้กู้ค้างดอกเบี้ยสัญญาอื่น ${otherContractsUnpaidSummary.count} งวด (${formatBaht(otherContractsUnpaidSummary.amount)} ฿)`
      )
    }

    if ((analysis?.activeWithdrawals.length ?? 0) > 0) {
      const sumPw = (analysis?.activeWithdrawals ?? []).reduce(
        (s, p) => s + Number(p.requested_amount || 0),
        0
      )
      addWarn('borrower_pw', `ผู้กู้มีคำขอถอนสัจจะค้าง ${formatBaht(sumPw)} ฿`)
    }

    if (isSpecialApproval) {
      for (const gid of guarantorIds) {
        const gh = guarantorHealthMap.get(gid)
        if (!gh) continue
        if (gh.netSavings < 0) {
          addWarn(
            `g_neg_${gid}`,
            `ผู้ค้ำ #${gh.member.member_no} สัจจะสุทธิติดลบ (${formatBaht(gh.netSavings)} ฿)`
          )
        }
        if (gh.unpaidDuesCount > 0) {
          addWarn(
            `g_due_${gid}`,
            `ผู้ค้ำ #${gh.member.member_no} ค้างดอกเบี้ย ${gh.unpaidDuesCount} งวด`
          )
        }
        if (gh.hasWithdrawalRequest) {
          addWarn(
            `g_pw_${gid}`,
            `ผู้ค้ำ #${gh.member.member_no} มีคำขอถอนสัจจะ ${formatBaht(gh.withdrawalAmount)} ฿`
          )
        }
      }
    }

    return { checklist: items, hasHardBlock: hardBlocked, softWarnings: warnings }
  }, [
    isCreditOfficer,
    activeBusinessDay,
    borrower,
    pendingBorrowerRequest,
    alreadyHasContractThisMonth,
    expectedContractNo,
    requestedAmount,
    loanTypeCode,
    hasMultipleGeneralContracts,
    activeGeneralContracts.length,
    isRefinanceMode,
    refinanceTargetContract,
    payoffTotal,
    netDisbursement,
    savingsBalance,
    excessOverSavings,
    guarantorIds,
    hasActiveEmergency,
    collateralType,
    collateralDescription,
    effectiveAssignedOfficerId,
    otherContractsUnpaidSummary,
    analysis,
    isSpecialApproval,
    guarantorHealthMap,
  ])

  const executeSubmitLoanRequest = async () => {
    if (hasHardBlock || submitting || !borrower) return
    setConfirmSubmitOpen(false)
    setSubmitting(true)
    showLoading('กำลังส่งคำขอ...')

    const estVal =
      loanTypeCode === 'emergency' && collateralEstimatedValue.trim() !== ''
        ? Number(collateralEstimatedValue)
        : null

    const { error } = await supabase.rpc('create_loan_request', {
      p_member_id: borrower.id,
      p_loan_type_code: loanTypeCode,
      p_requested_amount: requestedAmount,
      p_assigned_officer_id: effectiveAssignedOfficerId,
      p_guarantor_member_ids: isSpecialApproval ? guarantorIds : [],
      p_purpose: purpose.trim(),
      p_collateral_type:
        loanTypeCode === 'emergency'
          ? collateralType
          : isSpecialApproval
          ? 'guarantors_special'
          : 'savings_book',
      p_collateral_ref_no:
        loanTypeCode === 'emergency' && collateralRefNo.trim()
          ? collateralRefNo.trim()
          : null,
      p_collateral_description:
        loanTypeCode === 'emergency'
          ? collateralDescription.trim()
          : isSpecialApproval
          ? null
          : 'สมุดเงินฝากสัจจะสมาชิก',
      p_collateral_estimated_value: estVal,
      p_refinance_contract_id:
        isRefinanceMode && refinanceTargetContract ? refinanceTargetContract.id : null,
    })

    setSubmitting(false)
    if (error) {
      showError(error.message)
      return
    }

    showSuccess(
      isSpecialApproval
        ? 'ส่งคำขออนุมัติพิเศษให้ประธานเรียบร้อยแล้ว'
        : isRefinanceMode
        ? 'ส่งคำขอกู้เพิ่มวงเงิน (ปิดสัญญาเดิม) เรียบร้อยแล้ว'
        : 'ส่งคำขออนุมัติสินเชื่อเรียบร้อยแล้ว',
      { autoCloseMs: false }
    )

    setSelectedMemberId('')
    setBorrowerQuery('')
    setAnalysis(null)
    setAmount('')
    setGuarantorIds([])
    setGuarantorQuery('')
    setPurpose('')
    setCollateralRefNo('')
    setCollateralDescription('')
    setCollateralEstimatedValue('')
    await loadData()
  }

  const handlePrimarySubmitClick = (e: React.FormEvent) => {
    e.preventDefault()
    if (hasHardBlock || submitting || analysisLoading) return
    if (softWarnings.length > 0) {
      setConfirmSubmitOpen(true)
      return
    }
    void executeSubmitLoanRequest()
  }

  const handleCopyReturnedToOriginate = (req: LoanRequest & { member?: Member }) => {
    const m = req.member ?? memberByIdMap.get(req.member_id)
    pendingCopyOfficerRef.current = req.assigned_officer_id
    setSelectedMemberId(req.member_id)
    setBorrowerQuery(m ? `#${m.member_no} ${m.prefix}${m.full_name}` : '')
    setLoanTypeCode(req.loan_type_code === 'emergency' ? 'emergency' : 'general')
    setAmount(String(Math.floor(Number(req.requested_amount || 0))))
    const copiedGuarantors = Array.isArray(req.guarantor_member_ids)
      ? req.guarantor_member_ids.slice(0, 2)
      : []
    setGuarantorIds(copiedGuarantors)
    setPurpose(req.purpose ?? '')
    if (req.loan_type_code === 'emergency') {
      const ct = req.collateral_type as CollateralType | undefined
      setCollateralType(
        ct && ['land_title', 'ns3', 'vehicle_book', 'other'].includes(ct) ? ct : 'land_title'
      )
      setCollateralRefNo(req.collateral_ref_no ?? '')
      setCollateralDescription(req.collateral_description ?? '')
      setCollateralEstimatedValue(
        req.collateral_estimated_value != null ? String(req.collateral_estimated_value) : ''
      )
    }
    setActiveTab('originate')
    void loadBorrowerAnalysis(req.member_id)
    for (const gid of copiedGuarantors) {
      if (!guarantorHealthMap.has(gid) && !guarantorLoadingIds.has(gid)) {
        void loadGuarantorHealth(gid)
      }
    }
  }

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!transferContract || !newOfficerId) return
    setSubmitting(true)
    showLoading(`กำลังโอนย้ายสัญญา ${transferContract.contract_no}...`)
    const { error } = await supabase.rpc('transfer_contract', {
      p_contract_id: transferContract.id,
      p_new_officer_id: newOfficerId,
      p_reason: transferReason.trim(),
    })
    setSubmitting(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess(`โอนย้ายสัญญา ${transferContract.contract_no} เรียบร้อยแล้ว`, {
      autoCloseMs: false,
    })
    setTransferContract(null)
    setTransferReason('')
    setNewOfficerId('')
    await loadData()
  }

  // Counts & Filtered Lists for Tab 2 & Tab 3
  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'pending').length,
    [requests]
  )
  const returnedCount = useMemo(
    () => requests.filter((r) => r.status === 'returned').length,
    [requests]
  )

  const filteredRequests = useMemo(() => {
    const q = trackingSearch.trim().toLowerCase()
    return requests.filter((r) => {
      if (trackingFilter !== 'all' && r.status !== trackingFilter) return false
      if (!q) return true
      const m = r.member ?? memberByIdMap.get(r.member_id)
      return (
        r.request_no.toLowerCase().includes(q) ||
        String(m?.member_no ?? '').toLowerCase().includes(q) ||
        `${m?.prefix ?? ''}${m?.full_name ?? ''}`.toLowerCase().includes(q)
      )
    })
  }, [requests, trackingFilter, trackingSearch, memberByIdMap])

  const filteredTransferContracts = useMemo(() => {
    const q = transferSearch.trim().toLowerCase()
    if (!q) return activeContracts
    return activeContracts.filter(
      (c) =>
        c.contract_no.toLowerCase().includes(q) ||
        String(c.member?.member_no ?? '').toLowerCase().includes(q) ||
        `${c.member?.prefix ?? ''}${c.member?.full_name ?? ''}`.toLowerCase().includes(q)
    )
  }, [activeContracts, transferSearch])

  const submitButtonLabel = isSpecialApproval
    ? 'ส่งคำขออนุมัติพิเศษให้ประธาน'
    : isRefinanceMode
    ? 'ส่งคำขอกู้เพิ่มวงเงิน'
    : 'ส่งคำขออนุมัติ'

  if (loading) return <Spinner label="กำลังโหลดข้อมูลฝ่ายสินเชื่อ..." />

  return (
    <div className="space-y-5">
      <PageHeader
        title="คำขอสินเชื่อ & โอนย้ายสัญญา"
        actions={
          <>
            {activeBusinessDay ? (
              <Badge variant="blue">
                รอบ {formatPeriodLabel(activeBusinessDay.year_be, activeBusinessDay.month)} (
                {formatThaiDate(activeBusinessDay.business_date)})
              </Badge>
            ) : (
              <Badge variant="red">ยังไม่เปิดรอบวันทำการ</Badge>
            )}
            <Button variant="outline" size="sm" onClick={loadData}>
              <RefreshCw className="h-3.5 w-3.5" />
              รีเฟรช
            </Button>
          </>
        }
      />

      {/* 3 Primary Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E2E8F0] pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('originate')}
          className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
            activeTab === 'originate'
              ? 'bg-[#0F172A] text-white'
              : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-slate-50 hover:text-[#0F172A]'
          }`}
        >
          <FileCheck2 className="h-4 w-4" />
          ยื่นคำขอสินเชื่อ
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('tracking')}
          className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
            activeTab === 'tracking'
              ? 'bg-[#0F172A] text-white'
              : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-slate-50 hover:text-[#0F172A]'
          }`}
        >
          <FileText className="h-4 w-4" />
          ติดตามคำขอ
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ${
              activeTab === 'tracking'
                ? 'bg-white/20 text-white'
                : 'bg-[#EFF6FF] text-[#1E3A8A]'
            }`}
          >
            {pendingCount}
          </span>
          {returnedCount > 0 && (
            <span className="inline-flex items-center rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-white tabular-nums">
              ตีกลับ {returnedCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('transfer')}
          className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
            activeTab === 'transfer'
              ? 'bg-[#0F172A] text-white'
              : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-slate-50 hover:text-[#0F172A]'
          }`}
        >
          <ArrowRightLeft className="h-4 w-4" />
          โอนย้ายสัญญา
        </button>
      </div>

      {/* =====================================================================
          TAB 1: CREDIT ORIGINATION WORKBENCH (Split-Screen 58% / 42%)
         ===================================================================== */}
      {activeTab === 'originate' && (
        <form
          onSubmit={handlePrimarySubmitClick}
          className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,58fr)_minmax(0,42fr)]"
        >
          {/* LEFT COLUMN (58%) */}
          <div className="space-y-4">
            {/* SECTION 1: BORROWER OMNIBOX & CREDIT STRIP */}
            <Card className="p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#0F172A]">1. ผู้ขอกู้</h2>
                <span className="rounded border border-[#CBD5E1] bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#475569]">
                  F2
                </span>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#64748B]" />
                <input
                  ref={omniboxRef}
                  type="text"
                  value={borrowerQuery}
                  placeholder="รหัสสมาชิก หรือ ชื่อ-สกุล"
                  aria-label="ค้นหาผู้ขอกู้"
                  onFocus={() => setBorrowerDropdownOpen(true)}
                  onBlur={() => window.setTimeout(() => setBorrowerDropdownOpen(false), 180)}
                  onChange={(e) => {
                    setBorrowerQuery(e.target.value)
                    setBorrowerHighlightIdx(0)
                    setBorrowerDropdownOpen(true)
                  }}
                  onKeyDown={(e) => {
                    if (!borrowerDropdownOpen && (e.key === 'ArrowDown' || e.key === 'Enter')) {
                      setBorrowerDropdownOpen(true)
                      return
                    }
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      setBorrowerHighlightIdx((i) =>
                        Math.min(i + 1, Math.max(0, borrowerResults.length - 1))
                      )
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault()
                      setBorrowerHighlightIdx((i) => Math.max(0, i - 1))
                    } else if (e.key === 'Enter' && borrowerDropdownOpen) {
                      e.preventDefault()
                      const picked = borrowerResults[borrowerHighlightIdx]
                      if (picked) handleSelectBorrower(picked)
                    } else if (e.key === 'Escape') {
                      setBorrowerDropdownOpen(false)
                    }
                  }}
                  className="min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-10 pr-10 text-sm text-[#0F172A] focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/15"
                />
                {(selectedMemberId || borrowerQuery) && (
                  <button
                    type="button"
                    onClick={handleClearBorrower}
                    aria-label="ล้างผู้ขอกู้"
                    className="absolute right-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-md text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}

                {borrowerDropdownOpen && borrowerResults.length > 0 && (
                  <div className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-[#CBD5E1] bg-white py-1 shadow-xl">
                    {borrowerResults.map((m, idx) => (
                      <button
                        key={m.id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleSelectBorrower(m)}
                        className={`flex w-full items-center justify-between px-3.5 py-2 text-left text-sm transition-colors ${
                          idx === borrowerHighlightIdx
                            ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                            : 'text-[#0F172A] hover:bg-slate-50'
                        }`}
                      >
                        <span className="truncate font-medium">
                          <span className="font-mono font-bold text-[#1E3A8A]">#{m.member_no}</span>{' '}
                          {m.prefix}
                          {m.full_name} {m.nickname ? `(${m.nickname})` : ''}
                        </span>
                        <span className="ml-2 shrink-0 text-xs text-[#475569] tabular-nums">
                          สัจจะ {formatBaht(m.savings_balance)} ฿
                          {m.status !== 'active' ? ` • ${m.status}` : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {analysisLoading && <Spinner label="กำลังวิเคราะห์ข้อมูลสมาชิก..." />}

              {/* Borrower Credit Strip */}
              {!analysisLoading && borrower && analysis && (
                <div className="rounded-xl border border-[#BFDBFE] bg-[#F8FAFC] p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-[#0F172A] px-2 py-0.5 font-mono text-xs font-bold text-white">
                        #{borrower.member_no}
                      </span>
                      <span className="text-sm font-bold text-[#0F172A]">
                        {borrower.prefix}
                        {borrower.full_name}
                        {borrower.nickname ? ` (${borrower.nickname})` : ''}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={borrower.status === 'active' ? 'green' : 'red'}>
                        {borrower.status === 'active'
                          ? 'สมาชิกปกติ'
                          : borrower.status === 'resigned'
                          ? 'ลาออก'
                          : 'เสียชีวิต'}
                      </Badge>
                      <Badge
                        variant={
                          borrower.cremation_status === 'active'
                            ? 'blue'
                            : borrower.cremation_status === 'forfeited'
                            ? 'red'
                            : 'neutral'
                        }
                      >
                        {borrower.cremation_status === 'active'
                          ? 'ฌาปนกิจปกติ'
                          : borrower.cremation_status === 'forfeited'
                          ? 'พ้นสิทธิ์ฌาปนกิจ'
                          : 'ยกเว้นฌาปนกิจ'}
                      </Badge>
                    </div>
                  </div>

                  {/* Metrics Strip */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 tabular-nums">
                    <div className="rounded-lg border border-[#E2E8F0] bg-white p-2.5">
                      <p className="text-[11px] font-medium text-[#64748B]">สัจจะสะสม</p>
                      <p className="mt-0.5 text-sm font-bold text-[#1E3A8A]">
                        {formatBaht(borrower.savings_balance)} ฿
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        {formatBaht(borrower.shares)} หุ้น
                      </p>
                    </div>

                    <div className="rounded-lg border border-[#E2E8F0] bg-white p-2.5">
                      <p className="text-[11px] font-medium text-[#64748B]">ส่งประจำ/รอบ</p>
                      <p className="mt-0.5 text-sm font-bold text-[#0F172A]">
                        {formatBaht(borrower.monthly_savings_pledge)} ฿
                      </p>
                    </div>

                    <div className="rounded-lg border border-[#E2E8F0] bg-white p-2.5">
                      <p className="text-[11px] font-medium text-[#64748B]">โควตาสัญญา</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs font-bold">
                        <span
                          className={
                            activeGeneralContracts.length > 0
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }
                        >
                          สามัญ: {activeGeneralContracts.length}/1
                        </span>
                        <span className="text-[#CBD5E1]">|</span>
                        <span
                          className={
                            activeEmergencyContracts.length > 0
                              ? 'text-red-700'
                              : 'text-emerald-700'
                          }
                        >
                          ฉุกเฉิน: {activeEmergencyContracts.length}/1
                        </span>
                      </div>
                      {activeRubberDurianContracts.length > 0 && (
                        <p className="text-[11px] text-[#64748B]">
                          ทุเรียน-ยางเดิม: {activeRubberDurianContracts.length}
                        </p>
                      )}
                    </div>

                    <div className="rounded-lg border border-[#E2E8F0] bg-white p-2.5">
                      <p className="text-[11px] font-medium text-[#64748B]">ภาระค้ำผู้อื่น</p>
                      <p className="mt-0.5 text-sm font-bold text-[#A16207]">
                        {formatBaht(analysis.totalGuarantee)} ฿
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        {analysis.guarantees.length} สัญญา
                      </p>
                    </div>
                  </div>

                  {/* Per-Contract Overdue Interest Warning Badges & Expandable Existing Contracts */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                      {analysis.activeContracts.map((c) => {
                        const dues = analysis.unpaidDuesByContract.get(c.id) ?? []
                        if (dues.length === 0) return null
                        const sumDue = dues.reduce((s, d) => s + Number(d.amount_due || 0), 0)
                        return (
                          <Badge key={c.id} variant="red">
                            ค้างดอกเบี้ย {c.contract_no}: {dues.length} งวด ({formatBaht(sumDue)} ฿)
                          </Badge>
                        )
                      })}
                      {analysis.activeWithdrawals.length > 0 && (
                        <Badge variant="gold">
                          ขอถอนสัจจะ{' '}
                          {formatBaht(
                            analysis.activeWithdrawals.reduce(
                              (s, p) => s + Number(p.requested_amount || 0),
                              0
                            )
                          )}{' '}
                          ฿
                        </Badge>
                      )}
                    </div>

                    {analysis.activeContracts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setContractsExpanded((v) => !v)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E3A8A] hover:underline"
                      >
                        {contractsExpanded
                          ? 'ย่อสัญญาเดิม'
                          : `ดูสัญญาเดิม (${analysis.activeContracts.length})`}
                        {contractsExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>

                  {contractsExpanded && analysis.activeContracts.length > 0 && (
                    <div className="space-y-1.5 rounded-lg border border-[#E2E8F0] bg-white p-2.5 text-xs tabular-nums">
                      {analysis.activeContracts.map((c) => {
                        const dues = analysis.unpaidDuesByContract.get(c.id) ?? []
                        const sumDue = dues.reduce((s, d) => s + Number(d.amount_due || 0), 0)
                        return (
                          <div
                            key={c.id}
                            className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1.5 last:border-b-0 last:pb-0"
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-[#1E3A8A]">
                                {c.contract_no}
                              </span>
                              <Badge
                                variant={
                                  c.loan_type_code === 'general'
                                    ? 'blue'
                                    : c.loan_type_code === 'emergency'
                                    ? 'gold'
                                    : 'neutral'
                                }
                              >
                                {loanTypeLabel(c.loan_type_code)}
                              </Badge>
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-[#334155]">
                              <span>คงเหลือ {formatBaht(c.remaining_principal)} ฿</span>
                              {dues.length > 0 && (
                                <span className="font-semibold text-red-600">
                                  ค้าง {dues.length} งวด ({formatBaht(sumDue)} ฿)
                                </span>
                              )}
                              {c.officer && (
                                <span className="text-[#64748B]">
                                  {c.officer.prefix}
                                  {c.officer.full_name}
                                </span>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </Card>

            {/* SECTION 2: LOAN TYPE, AMOUNT & OFFICER */}
            <Card className="p-4 sm:p-5 space-y-4">
              <h2 className="text-sm font-bold text-[#0F172A]">
                2. ประเภทสินเชื่อ วงเงิน และผู้ดูแลสัญญา
              </h2>

              {/* 2 Loan Type Cards */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* General Card */}
                <button
                  type="button"
                  onClick={() => setLoanTypeCode('general')}
                  className={`flex flex-col items-start gap-2 rounded-xl border p-3.5 text-left transition-colors ${
                    loanTypeCode === 'general'
                      ? 'border-[#1E3A8A] bg-[#EFF6FF]/80 ring-2 ring-[#1E3A8A]/20'
                      : 'border-[#CBD5E1] bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#0F172A]">
                      สามัญ ({generalLoanType.interest_rate_percent}%/ด.)
                    </span>
                    {activeGeneralContracts.length > 0 ? (
                      <Badge variant="gold">กู้เพิ่มวงเงิน (ปิดสัญญาเดิม)</Badge>
                    ) : (
                      <Badge variant="green">กู้ใหม่</Badge>
                    )}
                  </div>
                </button>

                {/* Emergency Card */}
                <button
                  type="button"
                  disabled={hasActiveEmergency}
                  onClick={() => {
                    if (!hasActiveEmergency) setLoanTypeCode('emergency')
                  }}
                  className={`flex flex-col items-start gap-2 rounded-xl border p-3.5 text-left transition-colors ${
                    hasActiveEmergency
                      ? 'cursor-not-allowed border-red-200 bg-red-50/50 opacity-75'
                      : loanTypeCode === 'emergency'
                      ? 'border-[#1E3A8A] bg-[#EFF6FF]/80 ring-2 ring-[#1E3A8A]/20'
                      : 'border-[#CBD5E1] bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#0F172A] tabular-nums">
                      ฉุกเฉิน ({emergencyLoanType.interest_rate_percent}%/ด. | ≤ 50,000฿)
                    </span>
                    {hasActiveEmergency ? (
                      <Badge variant="red">มีสัญญาอยู่แล้ว (1/1)</Badge>
                    ) : (
                      <Badge variant="blue">0/1</Badge>
                    )}
                  </div>
                </button>
              </div>

              {/* Refinance Summary Strip */}
              {isRefinanceMode && refinanceTargetContract && (
                <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-3.5 text-xs text-amber-950 space-y-2 tabular-nums">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">
                      สัญญาสามัญเดิม: <span className="font-mono">{refinanceTargetContract.contract_no}</span>
                    </span>
                    <Badge variant="gold">ปิดสัญญาเดิมอัตโนมัติเมื่อประธานอนุมัติ</Badge>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div className="rounded-lg bg-white/90 px-2.5 py-2 border border-amber-200">
                      <span className="text-[11px] text-amber-800">เงินต้นคงเหลือเดิม</span>
                      <p className="font-bold text-[#0F172A]">{formatBaht(payoffPrincipal)} ฿</p>
                    </div>
                    <div className="rounded-lg bg-white/90 px-2.5 py-2 border border-amber-200">
                      <span className="text-[11px] text-amber-800">
                        ดอกเบี้ยค้างเดิม ({payoffUnpaidCount} งวด)
                      </span>
                      <p className="font-bold text-[#0F172A]">{formatBaht(payoffInterest)} ฿</p>
                    </div>
                    <div className="rounded-lg bg-white/90 px-2.5 py-2 border border-amber-200">
                      <span className="text-[11px] text-amber-800">กู้เพิ่มได้ในสิทธิ์สัจจะ</span>
                      <p className="font-bold text-[#1E3A8A]">
                        {formatBaht(availableWithinSavings)} ฿
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Requested Amount & Quick Presets */}
              <div className="space-y-2">
                <InputField
                  label="วงเงินสัญญาใหม่ (บาท) *"
                  type="number"
                  min="1"
                  step="1"
                  placeholder="0"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  error={
                    loanTypeCode === 'emergency' && requestedAmount > 50000
                      ? 'สินเชื่อฉุกเฉินวงเงินไม่เกิน 50,000 บาท'
                      : isRefinanceMode && requestedAmount > 0 && netDisbursement <= 0
                      ? `วงเงินใหม่ต้องมากกว่ายอดปิดสัญญาเดิม (${formatBaht(payoffTotal)} บาท)`
                      : undefined
                  }
                  className="tabular-nums"
                />

                {isRefinanceMode && (
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold tabular-nums">
                    <span className="text-[#475569]">ปิดเดิม {formatBaht(payoffTotal)}฿</span>
                    <span className="text-[#CBD5E1]">|</span>
                    <span
                      className={
                        netDisbursement > 0 ? 'text-emerald-700' : 'text-red-600'
                      }
                    >
                      รับสุทธิ {formatBaht(netDisbursement)}฿
                    </span>
                  </div>
                )}

                {loanTypeCode === 'general' ? (
                  <div className="flex flex-wrap gap-1.5 tabular-nums">
                    <button
                      type="button"
                      disabled={!borrower || savingsBalance <= 0}
                      onClick={() => setAmount(String(Math.floor(savingsBalance)))}
                      className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-xs font-semibold text-[#1E3A8A] transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      เต็มสิทธิ์สัจจะ ({formatBaht(savingsBalance)})
                    </button>
                    {[5000, 10000, 20000].map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        onClick={() =>
                          setAmount(String(Math.max(0, Math.floor(Number(amount || 0))) + delta))
                        }
                        className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-slate-50"
                      >
                        +{formatBaht(delta)}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5 tabular-nums">
                    {[10000, 20000, 30000, 50000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAmount(String(preset))}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                          requestedAmount === preset
                            ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                            : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-slate-50'
                        }`}
                      >
                        {formatBaht(preset)}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Assigned Officer & Purpose */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <SelectField
                  label="ผู้ดูแลสัญญา *"
                  value={effectiveAssignedOfficerId}
                  onChange={(e) => setAssignedOfficerId(e.target.value)}
                >
                  <option value="">— เลือกผู้ดูแลสัญญา —</option>
                  {eligibleOfficers.map((o) => {
                    const count = officerActiveCountMap.get(o.id) ?? 0
                    const isPrevious =
                      isRefinanceMode && refinanceTargetContract?.officer_id === o.id
                    return (
                      <option key={o.id} value={o.id}>
                        {o.prefix}
                        {o.full_name} ({count} สัญญา){isPrevious ? ' (ผู้ดูแลเดิม)' : ''}
                      </option>
                    )
                  })}
                </SelectField>

                <div className="space-y-1.5">
                  <InputField
                    label="วัตถุประสงค์การกู้"
                    type="text"
                    placeholder="ระบุวัตถุประสงค์"
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {PURPOSE_TAGS.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setPurpose(tag)}
                        className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          purpose === tag
                            ? 'border-[#0F172A] bg-[#0F172A] text-white'
                            : 'border-[#CBD5E1] bg-slate-50 text-[#334155] hover:bg-slate-100'
                        }`}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </Card>

            {/* SECTION 3: DYNAMIC COLLATERAL / GUARANTORS (3 MODES) */}
            <Card className="p-4 sm:p-5 space-y-3.5">
              <h2 className="text-sm font-bold text-[#0F172A]">3. หลักประกัน / ผู้ค้ำประกัน</h2>

              {/* MODE A: General <= 100% Savings */}
              {loanTypeCode === 'general' && (!borrower || requestedAmount <= savingsBalance) && (
                <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5 text-sm font-semibold text-emerald-900">
                  <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600" />
                  <span>สมุดเงินฝากสัจจะค้ำประกัน (อยู่ในวงเงิน 100% — ไม่ต้องมีผู้ค้ำ)</span>
                </div>
              )}

              {/* MODE B: General > 100% Savings (Special Approval + 2 Guarantors) */}
              {loanTypeCode === 'general' && borrower && requestedAmount > savingsBalance && (
                <div className="space-y-3.5">
                  <div className="flex items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm font-bold text-amber-950 tabular-nums">
                    <ShieldAlert className="h-5 w-5 shrink-0 text-amber-600" />
                    <span>
                      เกินวงเงินสัจจะ +{formatBaht(excessOverSavings)}฿ — ต้องให้ประธานอนุมัติพิเศษ
                      + ผู้ค้ำสมาชิก 2 คน
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#334155] tabular-nums">
                      ผู้ค้ำประกัน ({guarantorIds.length}/2)
                    </span>
                  </div>

                  {guarantorIds.length < 2 && (
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#64748B]" />
                      <input
                        type="text"
                        value={guarantorQuery}
                        placeholder="ค้นหาสมาชิกผู้ค้ำประกัน..."
                        aria-label="ค้นหาผู้ค้ำประกัน"
                        onFocus={() => setGuarantorDropdownOpen(true)}
                        onBlur={() =>
                          window.setTimeout(() => setGuarantorDropdownOpen(false), 180)
                        }
                        onChange={(e) => {
                          setGuarantorQuery(e.target.value)
                          setGuarantorDropdownOpen(true)
                        }}
                        className="min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 text-sm text-[#0F172A] focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/15"
                      />
                      {guarantorDropdownOpen && guarantorResults.length > 0 && (
                        <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-[#CBD5E1] bg-white py-1 shadow-xl">
                          {guarantorResults.map((gm) => (
                            <button
                              key={gm.id}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                if (guarantorIds.length >= 2) return
                                setGuarantorIds((prev) => [...prev, gm.id])
                                setGuarantorQuery('')
                                setGuarantorDropdownOpen(false)
                                if (
                                  !guarantorHealthMap.has(gm.id) &&
                                  !guarantorLoadingIds.has(gm.id)
                                ) {
                                  void loadGuarantorHealth(gm.id)
                                }
                              }}
                              className="flex w-full items-center justify-between px-3.5 py-2 text-left text-sm text-[#0F172A] hover:bg-[#EFF6FF]"
                            >
                              <span className="truncate font-medium">
                                <span className="font-mono font-bold text-[#1E3A8A]">
                                  #{gm.member_no}
                                </span>{' '}
                                {gm.prefix}
                                {gm.full_name}
                              </span>
                              <span className="ml-2 shrink-0 text-xs text-[#475569] tabular-nums">
                                สัจจะ {formatBaht(gm.savings_balance)} ฿
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Guarantor Health Cards */}
                  {guarantorIds.length > 0 && (
                    <div className="space-y-2.5">
                      {guarantorIds.map((gid, index) => {
                        const gh = guarantorHealthMap.get(gid)
                        const gm = gh?.member ?? memberByIdMap.get(gid)
                        const isLoadingGh = guarantorLoadingIds.has(gid)
                        return (
                          <div
                            key={gid}
                            className="rounded-xl border border-[#CBD5E1] bg-slate-50/70 p-3 space-y-2 tabular-nums"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <UserCheck className="h-4 w-4 text-[#1E3A8A]" />
                                <span className="text-xs font-bold text-[#0F172A]">
                                  ผู้ค้ำคนที่ {index + 1}: #{gm?.member_no} {gm?.prefix}
                                  {gm?.full_name}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setGuarantorIds((prev) => prev.filter((id) => id !== gid))
                                }
                                aria-label="ลบผู้ค้ำประกัน"
                                className="flex h-7 w-7 items-center justify-center rounded-md text-[#64748B] hover:bg-red-50 hover:text-red-600"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>

                            {isLoadingGh || !gh ? (
                              <p className="text-xs text-[#64748B]">กำลังโหลดสถานะผู้ค้ำ...</p>
                            ) : (
                              <>
                                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
                                  <div className="rounded-lg bg-white p-2 border border-[#E2E8F0]">
                                    <span className="text-[11px] text-[#64748B]">สัจจะสะสม</span>
                                    <p className="font-bold text-[#1E3A8A]">
                                      {formatBaht(gh.savings)} ฿
                                    </p>
                                  </div>
                                  <div className="rounded-lg bg-white p-2 border border-[#E2E8F0]">
                                    <span className="text-[11px] text-[#64748B]">หนี้ส่วนตัว</span>
                                    <p className="font-bold text-[#0F172A]">
                                      {formatBaht(gh.personalDebt)} ฿
                                    </p>
                                  </div>
                                  <div className="rounded-lg bg-white p-2 border border-[#E2E8F0]">
                                    <span className="text-[11px] text-[#64748B]">ภาระค้ำเดิม</span>
                                    <p className="font-bold text-[#A16207]">
                                      {formatBaht(gh.effectiveLiability)} ฿
                                    </p>
                                  </div>
                                  <div className="rounded-lg bg-white p-2 border border-[#E2E8F0]">
                                    <span className="text-[11px] text-[#64748B]">
                                      สัจจะสุทธิคงเหลือ
                                    </span>
                                    <p
                                      className={`font-bold ${
                                        gh.netSavings < 0 ? 'text-red-600' : 'text-emerald-700'
                                      }`}
                                    >
                                      {formatBaht(gh.netSavings)} ฿
                                    </p>
                                  </div>
                                </div>

                                {(gh.unpaidDuesCount > 0 || gh.hasWithdrawalRequest) && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {gh.unpaidDuesCount > 0 && (
                                      <Badge variant="gold">
                                        ค้างดอกเบี้ย {gh.unpaidDuesCount} งวด (
                                        {formatBaht(gh.unpaidInterestAmount)} ฿)
                                      </Badge>
                                    )}
                                    {gh.hasWithdrawalRequest && (
                                      <Badge variant="gold">
                                        กำลังขอถอนสัจจะ {formatBaht(gh.withdrawalAmount)} ฿
                                      </Badge>
                                    )}
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* MODE C: Emergency (Asset Collateral Required) */}
              {loanTypeCode === 'emergency' && (
                <div className="space-y-3.5 rounded-xl border border-[#CBD5E1] bg-slate-50/70 p-3.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A]">
                    <Landmark className="h-4 w-4 text-[#1E3A8A]" />
                    <span>หลักทรัพย์ค้ำประกัน (บังคับ)</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {EMERGENCY_COLLATERAL_OPTIONS.map((opt) => (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => setCollateralType(opt.code)}
                        className={`min-h-[38px] rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                          collateralType === opt.code
                            ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                            : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-slate-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <InputField
                      label="เลขที่เอกสารสิทธิ์ / ทะเบียน"
                      type="text"
                      placeholder="เลขโฉนด / ทะเบียนรถ"
                      value={collateralRefNo}
                      onChange={(e) => setCollateralRefNo(e.target.value)}
                    />
                    <InputField
                      label="มูลค่าประเมิน (บาท)"
                      type="number"
                      min="0"
                      step="1"
                      placeholder="0"
                      value={collateralEstimatedValue}
                      onChange={(e) => setCollateralEstimatedValue(e.target.value)}
                      className="tabular-nums"
                    />
                  </div>

                  <InputField
                    label="รายละเอียดหลักทรัพย์ *"
                    type="text"
                    placeholder="รายละเอียดที่ตั้ง / ยี่ห้อรุ่น / ผู้ถือกรรมสิทธิ์"
                    value={collateralDescription}
                    onChange={(e) => setCollateralDescription(e.target.value)}
                  />
                </div>
              )}
            </Card>
          </div>

          {/* RIGHT COLUMN (42%) — LIVE CREDIT SHEET */}
          <div className="lg:sticky lg:top-4">
            <Card className="overflow-hidden border-[#CBD5E1]">
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0F172A] px-4 py-3.5 text-white">
                <div>
                  <p className="text-[11px] font-medium text-slate-300">เลขสัญญาคาดการณ์</p>
                  <p className="font-mono text-base font-bold tracking-tight">
                    {expectedContractNo ?? '--/--'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {isRefinanceMode ? (
                    <Badge variant="gold">รีไฟแนนซ์ปิดสัญญาเดิม</Badge>
                  ) : (
                    <Badge variant="blue">กู้ใหม่</Badge>
                  )}
                  {isSpecialApproval && <Badge variant="red">อนุมัติพิเศษ</Badge>}
                </div>
              </div>

              <div className="p-4 space-y-4">
                {/* Financial Simulation Table */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2 text-xs tabular-nums">
                  <div className="flex items-center justify-between">
                    <span className="text-[#475569]">ประเภทสินเชื่อ</span>
                    <span className="font-bold text-[#0F172A]">
                      {loanTypeLabel(loanTypeCode)} ({selectedLoanType.interest_rate_percent}%/ด.)
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-[#475569]">วงเงินสัญญาใหม่</span>
                    <span className="text-sm font-bold text-[#0F172A]">
                      {formatBaht(requestedAmount)} ฿
                    </span>
                  </div>

                  {isRefinanceMode && refinanceTargetContract && (
                    <>
                      <div className="flex items-center justify-between text-amber-900">
                        <span>หักปิดเงินต้นเดิม ({refinanceTargetContract.contract_no})</span>
                        <span className="font-semibold">-{formatBaht(payoffPrincipal)} ฿</span>
                      </div>
                      <div className="flex items-center justify-between text-amber-900">
                        <span>หักดอกเบี้ยค้างเดิม</span>
                        <span className="font-semibold">-{formatBaht(payoffInterest)} ฿</span>
                      </div>
                      <div className="flex items-center justify-between border-t border-[#CBD5E1] pt-2">
                        <span className="font-bold text-[#0F172A]">ยอดเงินสดจ่ายสุทธิ</span>
                        <span
                          className={`text-lg font-extrabold ${
                            netDisbursement > 0 ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {formatBaht(netDisbursement)} ฿
                        </span>
                      </div>
                    </>
                  )}

                  {loanTypeCode === 'general' && borrower && (
                    <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-2">
                      <span className="text-[#475569]">เทียบสัจจะสะสม</span>
                      {requestedAmount <= savingsBalance ? (
                        <span className="font-bold text-emerald-700">คุ้มหนี้เอง 100%</span>
                      ) : (
                        <span className="font-bold text-amber-700">
                          เกินสัจจะ +{formatBaht(excessOverSavings)}฿
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-2">
                    <span className="text-[#475569]">ดอกเบี้ยสัญญาใหม่/เดือน</span>
                    <span className="font-bold text-[#1E3A8A]">
                      {formatBaht(newMonthlyInterest)} ฿
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#0F172A]">
                      ภาระจ่ายต่อรอบรวมทุกสัญญาหลังกู้
                    </span>
                    <span className="text-sm font-bold text-[#0F172A]">
                      {formatBaht(totalMonthlyBurdenAfterLoan)} ฿
                    </span>
                  </div>
                </div>

                {/* Automated Policy Checklist */}
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-[#334155]">ผลตรวจเกณฑ์สินเชื่อ</p>
                  <div className="space-y-1 rounded-xl border border-[#E2E8F0] bg-white p-3 text-xs tabular-nums">
                    {checklist.map((item) => (
                      <div key={item.key} className="flex items-start gap-2">
                        {item.status === 'pass' && (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        )}
                        {item.status === 'warn' && (
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                        )}
                        {item.status === 'fail' && (
                          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                        )}
                        <span
                          className={
                            item.status === 'fail'
                              ? 'font-semibold text-red-700'
                              : item.status === 'warn'
                              ? 'font-semibold text-amber-800'
                              : 'text-[#334155]'
                          }
                        >
                          {item.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Context-Aware Primary Action Button */}
                <Button
                  type="submit"
                  variant={isSpecialApproval ? 'gold' : 'primary'}
                  className="w-full"
                  disabled={hasHardBlock || submitting || analysisLoading}
                >
                  <Send className="h-4 w-4" />
                  {submitting ? 'กำลังส่งคำขอ...' : submitButtonLabel}
                </Button>
              </div>
            </Card>
          </div>
        </form>
      )}

      {/* =====================================================================
          TAB 2: TRACKING LOAN REQUESTS
         ===================================================================== */}
      {activeTab === 'tracking' && (
        <Card className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { key: 'pending', label: 'รออนุมัติ' },
                  { key: 'returned', label: 'ตีกลับ' },
                  { key: 'approved', label: 'อนุมัติแล้ว' },
                  { key: 'rejected', label: 'ปฏิเสธ' },
                  { key: 'all', label: 'ทั้งหมด' },
                ] as { key: TrackingStatusFilter; label: string }[]
              ).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setTrackingFilter(f.key)}
                  className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    trackingFilter === f.key
                      ? 'bg-[#1E3A8A] text-white'
                      : 'border border-[#CBD5E1] bg-white text-[#475569] hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#64748B]" />
              <input
                type="text"
                placeholder="ค้นหาเลขคำขอ / สมาชิก..."
                value={trackingSearch}
                onChange={(e) => setTrackingSearch(e.target.value)}
                className="min-h-[38px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 text-xs text-[#0F172A]"
              />
            </div>
          </div>

          {filteredRequests.length === 0 ? (
            <div className="rounded-xl bg-slate-50 py-10 text-center text-sm text-[#64748B]">
              ไม่พบรายการคำขอสินเชื่อ
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredRequests.map((r) => {
                const m = r.member ?? memberByIdMap.get(r.member_id)
                const oldContractNo = r.refinance_contract_id
                  ? contractNoByIdMap.get(r.refinance_contract_id)
                  : null
                const createdContractNo = r.created_contract_id
                  ? contractNoByIdMap.get(r.created_contract_id)
                  : null
                const guarantorNames = (r.guarantor_member_ids ?? [])
                  .map((gid) => {
                    const gm = memberByIdMap.get(gid)
                    return gm ? `#${gm.member_no} ${gm.prefix}${gm.full_name}` : null
                  })
                  .filter(Boolean)

                return (
                  <div
                    key={r.id}
                    className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 transition-colors hover:border-[#CBD5E1] space-y-2 tabular-nums"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#1E3A8A]">
                          {r.request_no}
                        </span>
                        <span className="text-sm font-bold text-[#0F172A]">
                          #{m?.member_no} {m?.prefix}
                          {m?.full_name}
                        </span>
                        <Badge variant="blue">{loanTypeLabel(r.loan_type_code)}</Badge>
                        {r.requires_special_approval && (
                          <Badge variant="red">อนุมัติพิเศษ</Badge>
                        )}
                        {r.refinance_contract_id && (
                          <Badge variant="gold">
                            กู้เพิ่ม (ปิดสัญญาเดิม{oldContractNo ? ` ${oldContractNo}` : ''})
                          </Badge>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-[#64748B]">
                          {formatThaiDate(r.created_at)}
                        </span>
                        {r.status === 'pending' && <Badge variant="gold">รออนุมัติ</Badge>}
                        {r.status === 'approved' && (
                          <Badge variant="green">
                            อนุมัติแล้ว{createdContractNo ? ` (${createdContractNo})` : ''}
                          </Badge>
                        )}
                        {r.status === 'rejected' && <Badge variant="red">ปฏิเสธ</Badge>}
                        {r.status === 'returned' && <Badge variant="gold">ตีกลับ</Badge>}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#334155]">
                      <span>
                        วงเงิน: <strong className="text-[#0F172A]">{formatBahtUnit(r.requested_amount)}</strong>
                      </span>
                      {r.refinance_contract_id && (
                        <>
                          <span>
                            หักปิดเดิม:{' '}
                            <strong>
                              {formatBahtUnit(
                                Number(r.refinance_payoff_principal || 0) +
                                  Number(r.refinance_payoff_interest || 0)
                              )}
                            </strong>
                          </span>
                          <span className="text-emerald-700">
                            จ่ายสุทธิ:{' '}
                            <strong>
                              {formatBahtUnit(r.net_disbursement_amount ?? r.requested_amount)}
                            </strong>
                          </span>
                        </>
                      )}
                      {r.collateral_type && (
                        <span>
                          หลักประกัน: <strong>{collateralTypeLabel(r.collateral_type)}</strong>
                          {r.collateral_ref_no ? ` (${r.collateral_ref_no})` : ''}
                          {r.collateral_description &&
                          r.collateral_type !== 'savings_book' &&
                          r.collateral_type !== 'guarantors_special'
                            ? ` — ${r.collateral_description}`
                            : ''}
                          {r.collateral_estimated_value != null
                            ? ` [${formatBaht(r.collateral_estimated_value)} ฿]`
                            : ''}
                        </span>
                      )}
                    </div>

                    {guarantorNames.length > 0 && (
                      <p className="text-xs text-[#475569]">
                        ผู้ค้ำประกัน: <strong>{guarantorNames.join(', ')}</strong>
                      </p>
                    )}

                    {r.review_note && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-xs text-amber-950">
                        หมายเหตุประธาน: <strong>{r.review_note}</strong>
                      </div>
                    )}

                    {r.status === 'returned' && isCreditOfficer && (
                      <div className="pt-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleCopyReturnedToOriginate(r)}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          คัดลอกไปยื่นใหม่
                        </Button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </Card>
      )}

      {/* =====================================================================
          TAB 3: CONTRACT TRANSFER & HISTORY
         ===================================================================== */}
      {activeTab === 'transfer' && (
        <div className="space-y-5">
          <Card className="p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="h-5 w-5 text-[#A16207]" />
                <h2 className="text-base font-bold text-[#0F172A]">โอนย้ายผู้ดูแลสัญญา</h2>
              </div>
              <div className="relative w-full sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#64748B]" />
                <input
                  type="text"
                  placeholder="ค้นหาเลขสัญญา / ผู้กู้..."
                  value={transferSearch}
                  onChange={(e) => setTransferSearch(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 text-xs"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[660px] text-left text-sm">
                <thead className="border-b border-[#E2E8F0] bg-slate-50 text-xs text-[#475569]">
                  <tr>
                    <th className="px-3 py-2">เลขสัญญา</th>
                    <th className="px-3 py-2">ผู้กู้</th>
                    <th className="px-3 py-2">ประเภท</th>
                    <th className="px-3 py-2 text-right">หนี้คงเหลือ</th>
                    <th className="px-3 py-2">ผู้ดูแลปัจจุบัน</th>
                    {isCreditOfficer && <th className="px-3 py-2 text-right">จัดการ</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                  {filteredTransferContracts.map((c) => (
                    <tr key={c.id}>
                      <td className="px-3 py-2 font-mono text-xs font-bold text-[#1E3A8A]">
                        {c.contract_no}
                      </td>
                      <td className="px-3 py-2">
                        #{c.member?.member_no} {c.member?.prefix}
                        {c.member?.full_name}
                      </td>
                      <td className="px-3 py-2 text-xs">{loanTypeLabel(c.loan_type_code)}</td>
                      <td className="px-3 py-2 text-right font-semibold">
                        {formatBahtUnit(c.remaining_principal)}
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {c.officer?.prefix}
                        {c.officer?.full_name}
                      </td>
                      {isCreditOfficer && (
                        <td className="px-3 py-2 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setTransferContract(c)
                              setNewOfficerId('')
                              setTransferReason('')
                            }}
                          >
                            <ArrowRightLeft className="h-3.5 w-3.5" />
                            โอนย้าย
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-4 sm:p-5 space-y-3">
            <h2 className="text-base font-bold text-[#0F172A]">ประวัติการโอนย้ายสัญญา</h2>
            {transfers.length === 0 ? (
              <p className="rounded-lg bg-slate-50 py-6 text-center text-xs text-[#64748B]">
                ยังไม่มีประวัติการโอนย้ายสัญญา
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead className="border-b border-[#E2E8F0] bg-slate-50 text-[#475569]">
                    <tr>
                      <th className="px-3 py-2">วันเวลา</th>
                      <th className="px-3 py-2">เลขสัญญา</th>
                      <th className="px-3 py-2">จากผู้ดูแลเดิม</th>
                      <th className="px-3 py-2">ไปยังผู้ดูแลใหม่</th>
                      <th className="px-3 py-2">เหตุผล</th>
                      <th className="px-3 py-2">ผู้ทำรายการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                    {transfers.map((tr) => {
                      const cNo = contractNoByIdMap.get(tr.contract_id) ?? '-'
                      const fromOff = tr.from_officer_id
                        ? officerByIdMap.get(tr.from_officer_id)
                        : null
                      const toOff = officerByIdMap.get(tr.to_officer_id)
                      const actor = officerByIdMap.get(tr.transferred_by)
                      return (
                        <tr key={tr.id}>
                          <td className="px-3 py-2 text-[#64748B]">
                            {formatThaiDateTime(tr.created_at)}
                          </td>
                          <td className="px-3 py-2 font-mono font-bold text-[#1E3A8A]">{cNo}</td>
                          <td className="px-3 py-2">
                            {fromOff ? `${fromOff.prefix}${fromOff.full_name}` : '-'}
                          </td>
                          <td className="px-3 py-2 font-semibold text-[#0F172A]">
                            {toOff ? `${toOff.prefix}${toOff.full_name}` : '-'}
                          </td>
                          <td className="px-3 py-2 text-[#334155]">{tr.reason}</td>
                          <td className="px-3 py-2 text-[#64748B]">
                            {actor ? `${actor.prefix}${actor.full_name}` : '-'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Soft-Warning Confirmation Modal Before Submitting Loan Request */}
      <Modal
        open={confirmSubmitOpen}
        onClose={() => setConfirmSubmitOpen(false)}
        title="ยืนยันส่งคำขอสินเชื่อ"
      >
        {borrower && (
          <div className="space-y-4 text-xs tabular-nums">
            <div className="rounded-xl border border-[#E2E8F0] bg-slate-50 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[#64748B]">ผู้ขอกู้</span>
                <span className="font-bold text-[#0F172A]">
                  #{borrower.member_no} {borrower.prefix}
                  {borrower.full_name}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#64748B]">ประเภท / วงเงินใหม่</span>
                <span className="font-bold text-[#1E3A8A]">
                  {loanTypeLabel(loanTypeCode)} • {formatBahtUnit(requestedAmount)}
                </span>
              </div>
              {isRefinanceMode && refinanceTargetContract && (
                <>
                  <div className="flex items-center justify-between text-amber-900">
                    <span>หักปิดสัญญาเดิม ({refinanceTargetContract.contract_no})</span>
                    <span className="font-semibold">-{formatBahtUnit(payoffTotal)}</span>
                  </div>
                  <div className="flex items-center justify-between border-t border-[#CBD5E1] pt-1.5">
                    <span className="font-bold text-[#0F172A]">ยอดจ่ายเงินสดสุทธิ</span>
                    <span className="text-sm font-extrabold text-emerald-700">
                      {formatBahtUnit(netDisbursement)}
                    </span>
                  </div>
                </>
              )}
              {isSpecialApproval && (
                <>
                  <div className="flex items-center justify-between text-amber-900">
                    <span>ส่วนเกินสัจจะสะสม</span>
                    <span className="font-bold">+{formatBahtUnit(excessOverSavings)}</span>
                  </div>
                  <div className="border-t border-[#E2E8F0] pt-1.5">
                    <span className="text-[#64748B]">ผู้ค้ำประกัน 2 คน:</span>
                    <ul className="mt-1 space-y-0.5 font-semibold text-[#0F172A]">
                      {guarantorIds.map((gid) => {
                        const gh = guarantorHealthMap.get(gid)
                        const gm = gh?.member ?? memberByIdMap.get(gid)
                        return (
                          <li key={gid}>
                            #{gm?.member_no} {gm?.prefix}
                            {gm?.full_name}
                            {gh ? ` (สัจจะสุทธิ ${formatBaht(gh.netSavings)} ฿)` : ''}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                </>
              )}
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-1 text-amber-950">
              <p className="font-bold">รายการแจ้งเตือนก่อนส่ง:</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {softWarnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setConfirmSubmitOpen(false)}>
                ยกเลิก
              </Button>
              <Button
                variant={isSpecialApproval ? 'gold' : 'primary'}
                onClick={() => void executeSubmitLoanRequest()}
                disabled={submitting}
              >
                <Send className="h-4 w-4" />
                ยืนยันส่งคำขอ
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Transfer Contract Modal */}
      <Modal
        open={Boolean(transferContract)}
        onClose={() => setTransferContract(null)}
        title={`โอนย้ายสัญญา ${transferContract?.contract_no ?? ''}`}
      >
        <form onSubmit={handleTransfer} className="space-y-4">
          <SelectField
            label="เจ้าหน้าที่ผู้รับโอน *"
            value={newOfficerId}
            onChange={(e) => setNewOfficerId(e.target.value)}
            required
          >
            <option value="">— เลือกเจ้าหน้าที่ —</option>
            {officers
              .filter((o) => o.is_active && o.id !== transferContract?.officer_id)
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.prefix}
                  {o.full_name}
                </option>
              ))}
          </SelectField>
          <TextareaField
            label="เหตุผล *"
            value={transferReason}
            onChange={(e) => setTransferReason(e.target.value)}
            required
          />
          <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
            ยืนยันโอนย้ายสัญญา
          </Button>
        </form>
      </Modal>
    </div>
  )
}
