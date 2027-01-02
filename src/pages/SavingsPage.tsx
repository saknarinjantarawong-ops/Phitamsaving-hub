import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  HeartHandshake,
  Lock,
  PiggyBank,
  Printer,
  Search,
  Undo2,
  X,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useFeedbackModal } from '../contexts/FeedbackModalContext'
import { isMissingFnError } from '../lib/autoUpdater'
import { fetchAllMembers, supabase } from '../lib/supabase'
import {
  compareMemberNo,
  formatBaht,
  formatBahtUnit,
  formatPeriodLabel,
  formatThaiDate,
  getThaiMonthName,
} from '../lib/format'
import {
  formatReceiptRefNo,
  printReceipt,
  type SavingsReceiptData,
} from '../lib/receipt'
import type {
  CremationPayment,
  Member,
  PartialWithdrawalRequest,
  SavingsPosBundleResult,
  SavingsTransaction,
} from '../types/database'
import {
  Alert,
  Badge,
  Button,
  Card,
  InputField,
  Modal,
  Spinner,
} from '../components/ui'
import { VoidRequestModal } from '../components/VoidRequestModal'

type SavingsMode = 'pos' | 'withdrawal'

interface MemberLivePosStatus {
  hasPaidThisSession: boolean
  paidReceiptNo: string | null
  hasActiveLoan: boolean
  activeLoanCount: number
  missedClosedDaysCount: number
}

type EnrichedRecentSavingsBill = SavingsTransaction & {
  member?: Pick<
    Member,
    'member_no' | 'prefix' | 'full_name' | 'savings_balance' | 'shares'
  > | null
  bundledCremation?: Pick<
    CremationPayment,
    'id' | 'amount' | 'deaths_count' | 'fee_per_death_snapshot'
  > | null
}

interface PosSuccessState {
  receipt: SavingsReceiptData
  changeAmount: number
  pledgeChanged: boolean
  previousPledge: number
  newPledge: number
  newSavingsBalance: number
  newShares: number
}

interface HighAmountConfirmState {
  memberLabel: string
  oldPledge: number
  newSavingsAmount: number
  cremationAmount: number
  netTotal: number
}

function formatTimeHHMM(isoStr: string | null | undefined): string {
  if (!isoStr) return '--:--'
  const d = new Date(isoStr)
  if (Number.isNaN(d.getTime())) return '--:--'
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function getSmartCashOptions(total: number): number[] {
  if (total <= 0) return []
  const steps =
    total < 1000
      ? [20, 50, 100, 500, 1000]
      : total < 5000
      ? [50, 100, 500, 1000, 5000]
      : [100, 500, 1000, 5000, 10000]

  const seen = new Set<number>()
  for (const step of steps) {
    const rounded = Math.ceil(total / step) * step
    if (rounded > total) {
      seen.add(rounded)
    } else if (rounded === total && step >= 100 && total + step <= total * 3) {
      seen.add(total + step)
    }
  }

  return Array.from(seen)
    .sort((a, b) => a - b)
    .slice(0, 4)
}

export function SavingsPage() {
  const { user, profile, activeBusinessDay, isDevManager, isExecutive } = useAuth()
  const {
    isOpen: isFeedbackOpen,
    showLoading,
    showSuccess,
    showError,
    close: closeFeedback,
  } = useFeedbackModal()

  // Mode & Global Data
  const [mode, setMode] = useState<SavingsMode>('pos')
  const [loading, setLoading] = useState(true)
  const [allMembers, setAllMembers] = useState<Member[]>([])
  const [autoPrint, setAutoPrint] = useState(false)

  // POS Omnibox & Selected Member
  const [searchQuery, setSearchQuery] = useState('')
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [highlightedIdx, setHighlightedIdx] = useState(0)
  const [selectedMember, setSelectedMember] = useState<Member | null>(null)
  const [memberStatus, setMemberStatus] = useState<MemberLivePosStatus | null>(null)
  const [statusLoading, setStatusLoading] = useState(false)

  // POS Form State
  const [savingsInput, setSavingsInput] = useState<string>('')
  const [cashInput, setCashInput] = useState<string>('')
  const [submitting, setSubmitting] = useState(false)

  // POS Recent Strip & Modals
  const [recentBills, setRecentBills] = useState<EnrichedRecentSavingsBill[]>([])
  const [pendingVoidTxIds, setPendingVoidTxIds] = useState<Set<string>>(new Set())
  const [voidTarget, setVoidTarget] = useState<EnrichedRecentSavingsBill | null>(null)
  const [highAmountConfirm, setHighAmountConfirm] =
    useState<HighAmountConfirmState | null>(null)
  const [confirmResetOpen, setConfirmResetOpen] = useState(false)
  const [posSuccessModal, setPosSuccessModal] = useState<PosSuccessState | null>(null)

  // Partial Withdrawal Tab State (Preserved)
  const [withdrawSearch, setWithdrawSearch] = useState('')
  const [withdrawals, setWithdrawals] = useState<
    (PartialWithdrawalRequest & { member?: Member })[]
  >([])
  const [withdrawMember, setWithdrawMember] = useState<Member | null>(null)
  const [withdrawAmount, setWithdrawAmount] = useState('')
  const [withdrawCheck, setWithdrawCheck] = useState<{
    debt: number
    guarantee: number
  } | null>(null)

  // Refs
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const searchContainerRef = useRef<HTMLDivElement | null>(null)
  const savingsInputRef = useRef<HTMLInputElement | null>(null)
  const cashInputRef = useRef<HTMLInputElement | null>(null)
  const memberReqSeqRef = useRef(0)

  const isBusinessDayOpen = Boolean(
    activeBusinessDay && activeBusinessDay.status === 'open'
  )
  const isJan = Boolean(isBusinessDayOpen && activeBusinessDay?.month === 1)
  const isDec = Boolean(isBusinessDayOpen && activeBusinessDay?.month === 12)
  const cremationDeaths = activeBusinessDay?.cremation_deaths ?? 0
  const cremationFeePerDeath = Number(activeBusinessDay?.cremation_fee_per_death ?? 50)
  const roundCremationTotal = cremationDeaths * cremationFeePerDeath

  const officerDisplayName = useMemo(() => {
    const full = `${profile?.prefix || ''}${profile?.full_name || ''}`.trim()
    return full || user?.email?.split('@')[0] || 'เจ้าหน้าที่'
  }, [profile, user])

  const focusOmnibox = useCallback(() => {
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus()
      searchInputRef.current?.select()
    })
  }, [])

  // Close Omnibox dropdown on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [])

  // Fetch 3 latest deposit bills in current business day
  const fetchRecentBillsData = useCallback(async () => {
    if (!user || !activeBusinessDay) {
      return {
        bills: [] as EnrichedRecentSavingsBill[],
        pendingIds: new Set<string>(),
      }
    }

    let q = supabase
      .from('savings_transactions')
      .select(
        '*, member:members(member_no, prefix, full_name, savings_balance, shares)'
      )
      .eq('business_day_id', activeBusinessDay.id)
      .eq('tx_type', 'deposit')
      .order('created_at', { ascending: false })
      .limit(3)

    if (!isDevManager && !isExecutive) {
      q = q.eq('officer_id', user.id)
    }

    const { data: txData } = await q
    const txRows = (txData ?? []) as EnrichedRecentSavingsBill[]

    if (txRows.length === 0) {
      return { bills: [], pendingIds: new Set<string>() }
    }

    const txIds = txRows.map((t) => t.id)
    const memberIds = Array.from(new Set(txRows.map((t) => t.member_id)))

    const [{ data: cpData }, { data: voidData }] = await Promise.all([
      supabase
        .from('cremation_payments')
        .select('id, member_id, amount, deaths_count, fee_per_death_snapshot, bundle_id, status')
        .eq('business_day_id', activeBusinessDay.id)
        .in('member_id', memberIds),
      supabase
        .from('void_requests')
        .select('target_id')
        .eq('target_table', 'savings_transactions')
        .eq('status', 'pending')
        .in('target_id', txIds),
    ])

    const cpRows = (cpData ?? []) as CremationPayment[]
    const cpByBundle = new Map<string, CremationPayment>()
    const activeCpByMember = new Map<string, CremationPayment>()
    for (const cp of cpRows) {
      if (cp.bundle_id) {
        cpByBundle.set(cp.bundle_id, cp)
      }
      if (cp.status === 'active') {
        activeCpByMember.set(cp.member_id, cp)
      }
    }

    const enriched: EnrichedRecentSavingsBill[] = txRows.map((tx) => {
      const matchedCp = tx.bundle_id
        ? (cpByBundle.get(tx.bundle_id) ?? null)
        : tx.status === 'active'
        ? (activeCpByMember.get(tx.member_id) ?? null)
        : null
      return {
        ...tx,
        bundledCremation: matchedCp,
      }
    })

    const pendingIds = new Set<string>(
      ((voidData ?? []) as { target_id: string }[]).map((v) => v.target_id)
    )

    return { bills: enriched, pendingIds }
  }, [user, activeBusinessDay, isDevManager, isExecutive])

  // Fetch initial directory + withdrawals + recent bills
  const fetchPageData = useCallback(async () => {
    if (!user) {
      return {
        membersList: [] as Member[],
        withdrawList: [] as (PartialWithdrawalRequest & { member?: Member })[],
        recent: {
          bills: [] as EnrichedRecentSavingsBill[],
          pendingIds: new Set<string>(),
        },
      }
    }

    const [membersList, pwRes, recent] = await Promise.all([
      fetchAllMembers(),
      supabase
        .from('partial_withdrawal_requests')
        .select('*, member:members(*)')
        .order('created_at', { ascending: false })
        .limit(30),
      fetchRecentBillsData(),
    ])

    return {
      membersList,
      withdrawList: (pwRes.data ?? []) as (PartialWithdrawalRequest & {
        member?: Member
      })[],
      recent,
    }
  }, [user, fetchRecentBillsData])

  const reloadAllData = useCallback(async () => {
    const { membersList, withdrawList, recent } = await fetchPageData()
    setAllMembers(membersList)
    setWithdrawals(withdrawList)
    setRecentBills(recent.bills)
    setPendingVoidTxIds(recent.pendingIds)
  }, [fetchPageData])

  useEffect(() => {
    let cancelled = false
    void fetchPageData().then(({ membersList, withdrawList, recent }) => {
      if (cancelled) return
      setAllMembers(membersList)
      setWithdrawals(withdrawList)
      setRecentBills(recent.bills)
      setPendingVoidTxIds(recent.pendingIds)
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [fetchPageData])

  // Auto-focus Omnibox once loaded in POS mode
  useEffect(() => {
    if (!loading && mode === 'pos') {
      focusOmnibox()
    }
  }, [loading, mode, focusOmnibox])

  // Omnibox search results (sorted naturally via compareMemberNo, prioritizing own assigned members when empty)
  const filteredSearchMembers = useMemo<Member[]>(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) {
      const ownActive = allMembers.filter(
        (m) =>
          m.status === 'active' &&
          (isDevManager || m.savings_officer_id === user?.id)
      )
      return (ownActive.length > 0 ? ownActive : allMembers).slice(0, 15)
    }

    const exactNo: Member[] = []
    const prefixNo: Member[] = []
    const nameOrContains: Member[] = []

    for (const m of allMembers) {
      const mNo = String(m.member_no).trim()
      const mNoLower = mNo.toLowerCase()
      const fullWithPrefix = `${m.prefix || ''}${m.full_name || ''}`.toLowerCase()
      const fullWithSpace = `${m.prefix || ''} ${m.full_name || ''}`.toLowerCase()
      const nickLower = (m.nickname || '').toLowerCase()

      if (mNoLower === q) {
        exactNo.push(m)
      } else if (mNoLower.startsWith(q)) {
        prefixNo.push(m)
      } else if (
        mNoLower.includes(q) ||
        fullWithPrefix.includes(q) ||
        fullWithSpace.includes(q) ||
        (nickLower && nickLower.includes(q))
      ) {
        nameOrContains.push(m)
      }
    }

    const sortFn = (a: Member, b: Member) => compareMemberNo(a.member_no, b.member_no)
    return [
      ...exactNo.sort(sortFn),
      ...prefixNo.sort(sortFn),
      ...nameOrContains.sort(sortFn),
    ].slice(0, 15)
  }, [allMembers, searchQuery, isDevManager, user])

  // Fetch live member POS status (RPC with client-side fallback)
  const fetchMemberPosStatus = useCallback(
    async (memberId: string): Promise<MemberLivePosStatus> => {
      const rpcRes = await supabase.rpc('get_member_savings_pos_status', {
        p_member_id: memberId,
      })

      if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
        const d = rpcRes.data as {
          has_paid_this_session?: boolean
          paid_receipt_no?: string | null
          has_active_loan?: boolean
          active_loan_count?: number
          missed_closed_days_count?: number
        }
        return {
          hasPaidThisSession: Boolean(d.has_paid_this_session),
          paidReceiptNo: d.paid_receipt_no ?? null,
          hasActiveLoan: Boolean(d.has_active_loan),
          activeLoanCount: Number(d.active_loan_count ?? 0),
          missedClosedDaysCount: Number(d.missed_closed_days_count ?? 0),
        }
      }

      // Fallback before migration 0009 is applied
      if (!rpcRes.error || isMissingFnError(rpcRes.error)) {
        const [paidRes, loanRes, closedDaysRes, allDepositsRes] = await Promise.all([
          activeBusinessDay
            ? supabase
                .from('savings_transactions')
                .select('id, receipt_no')
                .eq('member_id', memberId)
                .eq('business_day_id', activeBusinessDay.id)
                .eq('tx_type', 'deposit')
                .eq('status', 'active')
                .limit(1)
            : Promise.resolve({
                data: [] as { id: string; receipt_no?: string | null }[],
              }),
          supabase
            .from('contracts')
            .select('id', { count: 'exact', head: true })
            .eq('member_id', memberId)
            .eq('status', 'active')
            .gt('remaining_principal', 0),
          supabase.from('business_days').select('id').eq('status', 'closed'),
          supabase
            .from('savings_transactions')
            .select('business_day_id')
            .eq('member_id', memberId)
            .eq('tx_type', 'deposit')
            .eq('status', 'active'),
        ])

        const paidRow = (
          (paidRes.data ?? []) as { id: string; receipt_no?: string | null }[]
        )[0]
        const closedIds = ((closedDaysRes.data ?? []) as { id: string }[]).map(
          (b) => b.id
        )
        const paidDaySet = new Set(
          (
            (allDepositsRes.data ?? []) as { business_day_id: string | null }[]
          )
            .map((t) => t.business_day_id)
            .filter(Boolean)
        )
        const missed = closedIds.filter((id) => !paidDaySet.has(id)).length
        const loanCount = loanRes.count ?? 0

        return {
          hasPaidThisSession: Boolean(paidRow),
          paidReceiptNo: paidRow
            ? paidRow.receipt_no || formatReceiptRefNo(paidRow.id, 'SV')
            : null,
          hasActiveLoan: loanCount > 0,
          activeLoanCount: loanCount,
          missedClosedDaysCount: missed,
        }
      }

      return {
        hasPaidThisSession: false,
        paidReceiptNo: null,
        hasActiveLoan: false,
        activeLoanCount: 0,
        missedClosedDaysCount: 0,
      }
    },
    [activeBusinessDay]
  )

  // Select member into POS screen
  const handleSelectMember = useCallback(
    async (member: Member) => {
      const reqId = ++memberReqSeqRef.current
      const defaultPledge =
        member.monthly_savings_pledge >= 100
          ? member.monthly_savings_pledge
          : 100

      setSelectedMember(member)
      setSearchQuery('')
      setDropdownOpen(false)
      setSavingsInput(String(defaultPledge))
      setCashInput('')
      setMemberStatus(null)
      setStatusLoading(true)

      const [{ data: freshMemberRow }, liveStatus] = await Promise.all([
        supabase.from('members').select('*').eq('id', member.id).maybeSingle(),
        fetchMemberPosStatus(member.id),
      ])

      if (reqId !== memberReqSeqRef.current) return

      const resolvedMember = (freshMemberRow as Member | null) ?? member
      const resolvedPledge =
        resolvedMember.monthly_savings_pledge > 0
          ? resolvedMember.monthly_savings_pledge
          : 100

      setSelectedMember(resolvedMember)
      setSavingsInput(String(resolvedPledge))
      setMemberStatus(liveStatus)
      setStatusLoading(false)

      // Update local directory cache with fresh member row
      setAllMembers((prev) =>
        prev.map((m) => (m.id === resolvedMember.id ? resolvedMember : m))
      )

      const eligibleToPay =
        isBusinessDayOpen &&
        resolvedMember.status === 'active' &&
        (isDevManager || resolvedMember.savings_officer_id === user?.id) &&
        !liveStatus.hasPaidThisSession

      if (eligibleToPay && !isJan) {
        // Feb-Dec: savings amount is fixed read-only, immediately focus Cash Received (F4)
        window.requestAnimationFrame(() => {
          cashInputRef.current?.focus()
          cashInputRef.current?.select()
        })
      }
    },
    [fetchMemberPosStatus, isBusinessDayOpen, isDevManager, user, isJan]
  )

  const clearPosQueueAndFocusSearch = useCallback(() => {
    memberReqSeqRef.current += 1
    setSelectedMember(null)
    setMemberStatus(null)
    setStatusLoading(false)
    setSavingsInput('')
    setCashInput('')
    setSearchQuery('')
    setDropdownOpen(false)
    setHighAmountConfirm(null)
    setConfirmResetOpen(false)
    setPosSuccessModal(null)
    focusOmnibox()
  }, [focusOmnibox])

  // Derived Member Permissions & Financial Calculations
  const canManageMember = Boolean(
    user &&
      selectedMember &&
      (selectedMember.savings_officer_id === user.id || isDevManager)
  )
  const isWrongOfficer = Boolean(selectedMember && !canManageMember)
  const isDeceased = selectedMember?.status === 'deceased'
  const isResigned = selectedMember?.status === 'resigned'
  const hasPaidThisSession = Boolean(memberStatus?.hasPaidThisSession)
  const paidReceiptNo = memberStatus?.paidReceiptNo ?? ''
  const hasActiveLoan = Boolean(memberStatus?.hasActiveLoan)
  const missedRoundsCount = memberStatus?.missedClosedDaysCount ?? 0

  const canCollectFromMember = Boolean(
    isBusinessDayOpen &&
      selectedMember &&
      selectedMember.status === 'active' &&
      canManageMember &&
      !hasPaidThisSession &&
      !statusLoading
  )

  const basePledge = Number(selectedMember?.monthly_savings_pledge ?? 0)
  const minAllowedSavings = useMemo(() => {
    if (!selectedMember) return 100
    if (!isJan) return Math.max(100, basePledge)
    return hasActiveLoan ? Math.max(100, basePledge) : 100
  }, [selectedMember, isJan, hasActiveLoan, basePledge])

  const effectiveSavingsValue = useMemo(() => {
    if (!selectedMember) return 0
    if (!isJan) return basePledge
    return savingsInput.trim() === '' ? NaN : Number(savingsInput)
  }, [selectedMember, isJan, basePledge, savingsInput])

  const savingsValidationError = useMemo<string | null>(() => {
    if (!selectedMember) return null
    if (!Number.isFinite(effectiveSavingsValue)) {
      return `ห้ามต่ำกว่า ${formatBaht(minAllowedSavings)}฿`
    }
    if (effectiveSavingsValue < minAllowedSavings) {
      return `ห้ามต่ำกว่า ${formatBaht(minAllowedSavings)}฿`
    }
    if (
      !Number.isInteger(effectiveSavingsValue) ||
      effectiveSavingsValue % 100 !== 0
    ) {
      return 'ต้องลงท้ายด้วย 00'
    }
    return null
  }, [selectedMember, effectiveSavingsValue, minAllowedSavings])

  const validSavingsAmount =
    selectedMember && savingsValidationError === null ? effectiveSavingsValue : 0

  const pledgeChangedInJan = Boolean(
    selectedMember &&
      isJan &&
      savingsValidationError === null &&
      validSavingsAmount !== basePledge
  )

  const newSavingsBalancePreview =
    Number(selectedMember?.savings_balance ?? 0) + validSavingsAmount
  const newSharesPreview = Math.floor(newSavingsBalancePreview / 10)

  // Bundled Cremation (Mandatory when cremation_status === 'active' and cremationDeaths > 0)
  const cremationAmount = useMemo(() => {
    if (!selectedMember) return 0
    if (cremationDeaths > 0 && selectedMember.cremation_status === 'active') {
      return cremationDeaths * cremationFeePerDeath
    }
    return 0
  }, [selectedMember, cremationDeaths, cremationFeePerDeath])

  const totalPayable =
    selectedMember && savingsValidationError === null
      ? validSavingsAmount + cremationAmount
      : 0

  // Cash & Change
  const hasCashEntered = cashInput.trim() !== ''
  const parsedCash = hasCashEntered ? Number(cashInput) : 0
  const isCashValidNumber = Number.isFinite(parsedCash) && parsedCash >= 0
  const isCashSufficient =
    hasCashEntered &&
    isCashValidNumber &&
    totalPayable > 0 &&
    parsedCash >= totalPayable
  const cashShortfall =
    hasCashEntered &&
    isCashValidNumber &&
    totalPayable > 0 &&
    parsedCash < totalPayable
      ? totalPayable - parsedCash
      : 0
  const changeAmount = isCashSufficient ? parsedCash - totalPayable : 0

  const smartCashButtons = useMemo(
    () => getSmartCashOptions(totalPayable),
    [totalPayable]
  )

  const canSubmitPos = Boolean(
    canCollectFromMember &&
      savingsValidationError === null &&
      totalPayable > 0 &&
      isCashSufficient &&
      !submitting
  )

  const handleAdjustJanSavings = (delta: number) => {
    if (!isJan || !canCollectFromMember) return
    const current = Number.isFinite(effectiveSavingsValue)
      ? Math.round(effectiveSavingsValue / 100) * 100
      : minAllowedSavings
    const next = Math.max(minAllowedSavings, current + delta)
    setSavingsInput(String(next))
  }

  // Execute Atomic RPC record_savings_pos_bundle
  const executeRecordBundle = useCallback(async () => {
    if (
      !selectedMember ||
      !activeBusinessDay ||
      !user ||
      submitting ||
      savingsValidationError !== null
    ) {
      return
    }

    setHighAmountConfirm(null)
    setSubmitting(true)
    showLoading('กำลังบันทึก...')

    const snapMemberNo = String(selectedMember.member_no).trim()
    const snapMemberName = `${selectedMember.prefix || ''}${
      selectedMember.full_name || ''
    }`.trim()
    const snapCashReceived = parsedCash
    const snapBusinessPeriod = formatPeriodLabel(
      activeBusinessDay.year_be,
      activeBusinessDay.month
    )

    const { data, error } = await supabase.rpc('record_savings_pos_bundle', {
      p_member_id: selectedMember.id,
      p_savings_amount: validSavingsAmount,
      p_notes: null,
    })

    if (error) {
      setSubmitting(false)
      if (isMissingFnError(error)) {
        showError(
          'ยังไม่ได้ติดตั้งชุดอัปเดตฐานข้อมูล 0009 กรุณาให้ DevManager กดอัปเดตระบบ 1 คลิกก่อนใช้งาน'
        )
      } else {
        showError(error.message)
      }
      return
    }

    const res = data as SavingsPosBundleResult
    const netPaid = Number(res.total_amount ?? validSavingsAmount + cremationAmount)
    const snapChange = Math.max(0, snapCashReceived - netPaid)

    const receipt: SavingsReceiptData = {
      kind: 'savings',
      refNo: res.receipt_no,
      paidAt: new Date().toISOString(),
      businessPeriodLabel: snapBusinessPeriod,
      memberNo: snapMemberNo,
      memberName: snapMemberName,
      txTypeLabel: 'เงินฝากสัจจะ',
      savingsAmount: Number(res.savings_amount),
      remainingSavingsBalance: Number(res.new_savings_balance),
      remainingShares: Number(res.new_shares),
      previousPledge: res.pledge_changed
        ? Number(res.previous_monthly_pledge)
        : null,
      newPledge: res.pledge_changed ? Number(res.new_monthly_pledge) : null,
      cremationAmount: Number(res.cremation_amount ?? 0),
      cremationDeaths: Number(res.cremation_deaths ?? 0),
      cremationFeePerDeath: Number(res.cremation_fee_per_death ?? 0),
      totalPaid: netPaid,
      cashReceived: snapCashReceived,
      changeAmount: snapChange,
      officerName: officerDisplayName,
      isReprint: false,
    }

    // Update member in local list + recent bills immediately
    setAllMembers((prev) =>
      prev.map((m) =>
        m.id === selectedMember.id
          ? {
              ...m,
              savings_balance: Number(res.new_savings_balance),
              shares: Number(res.new_shares),
              monthly_savings_pledge: Number(res.new_monthly_pledge),
            }
          : m
      )
    )
    setSelectedMember((prev) =>
      prev && prev.id === selectedMember.id
        ? {
            ...prev,
            savings_balance: Number(res.new_savings_balance),
            shares: Number(res.new_shares),
            monthly_savings_pledge: Number(res.new_monthly_pledge),
          }
        : prev
    )
    setMemberStatus((prev) =>
      prev
        ? {
            ...prev,
            hasPaidThisSession: true,
            paidReceiptNo: res.receipt_no,
          }
        : prev
    )

    const freshRecent = await fetchRecentBillsData()
    setRecentBills(freshRecent.bills)
    setPendingVoidTxIds(freshRecent.pendingIds)

    closeFeedback()
    setSubmitting(false)

    setPosSuccessModal({
      receipt,
      changeAmount: snapChange,
      pledgeChanged: Boolean(res.pledge_changed),
      previousPledge: Number(res.previous_monthly_pledge),
      newPledge: Number(res.new_monthly_pledge),
      newSavingsBalance: Number(res.new_savings_balance),
      newShares: Number(res.new_shares),
    })

    if (autoPrint) {
      printReceipt(receipt)
    }
  }, [
    selectedMember,
    activeBusinessDay,
    user,
    submitting,
    savingsValidationError,
    showLoading,
    parsedCash,
    validSavingsAmount,
    cremationAmount,
    officerDisplayName,
    fetchRecentBillsData,
    closeFeedback,
    autoPrint,
    showError,
  ])

  const handleAttemptSubmitPos = useCallback(() => {
    if (submitting) return
    if (!isBusinessDayOpen || !activeBusinessDay) {
      showError('ยังไม่เปิดรอบวันทำการ')
      return
    }
    if (!selectedMember) return
    if (!canManageMember) {
      showError('ไม่ใช่ผู้ดูแล')
      return
    }
    if (selectedMember.status === 'deceased') {
      showError('สมาชิกเสียชีวิต')
      return
    }
    if (selectedMember.status !== 'active') {
      showError('ลาออกแล้ว')
      return
    }
    if (hasPaidThisSession) {
      showError(`จ่ายรอบนี้แล้ว #${paidReceiptNo}`)
      return
    }
    if (savingsValidationError) {
      showError(savingsValidationError)
      return
    }
    if (!isCashSufficient) {
      cashInputRef.current?.focus()
      cashInputRef.current?.select()
      return
    }

    // Sanity check: > monthly_savings_pledge * 5 in January
    const referencePledge = Math.max(100, basePledge)
    if (isJan && validSavingsAmount > referencePledge * 5) {
      setHighAmountConfirm({
        memberLabel: `#${selectedMember.member_no} ${
          selectedMember.prefix || ''
        }${selectedMember.full_name || ''}`.trim(),
        oldPledge: basePledge,
        newSavingsAmount: validSavingsAmount,
        cremationAmount,
        netTotal: totalPayable,
      })
      return
    }

    void executeRecordBundle()
  }, [
    submitting,
    isBusinessDayOpen,
    activeBusinessDay,
    selectedMember,
    canManageMember,
    hasPaidThisSession,
    paidReceiptNo,
    savingsValidationError,
    isCashSufficient,
    basePledge,
    isJan,
    validSavingsAmount,
    cremationAmount,
    totalPayable,
    showError,
    executeRecordBundle,
  ])

  // Reprint from Recent Strip (hides cashReceived & changeAmount)
  const handleReprintRecentBill = useCallback(
    async (bill: EnrichedRecentSavingsBill) => {
      let resolvedOfficerName = officerDisplayName
      if (bill.officer_id && bill.officer_id !== user?.id) {
        const { data: prof } = await supabase
          .from('profiles')
          .select('prefix, full_name')
          .eq('id', bill.officer_id)
          .maybeSingle()
        if (prof) {
          const p = prof as { prefix?: string; full_name?: string }
          resolvedOfficerName =
            `${p.prefix || ''}${p.full_name || ''}`.trim() || officerDisplayName
        }
      }

      const cpAmount = Number(bill.bundledCremation?.amount ?? 0)
      const cpDeaths = Number(bill.bundledCremation?.deaths_count ?? 0)
      const cpFee = Number(
        bill.bundledCremation?.fee_per_death_snapshot ??
          activeBusinessDay?.cremation_fee_per_death ??
          50
      )
      const savAmount = Number(bill.amount ?? 0)
      const currentBalance = Number(bill.member?.savings_balance ?? savAmount)
      const currentShares = Number(
        bill.member?.shares ?? Math.floor(currentBalance / 10)
      )

      const receipt: SavingsReceiptData = {
        kind: 'savings',
        refNo: bill.receipt_no || formatReceiptRefNo(bill.id, 'SV'),
        paidAt: bill.created_at || bill.tx_date,
        businessPeriodLabel: activeBusinessDay
          ? formatPeriodLabel(activeBusinessDay.year_be, activeBusinessDay.month)
          : '-',
        memberNo: String(bill.member?.member_no ?? '-').trim(),
        memberName: `${bill.member?.prefix || ''}${
          bill.member?.full_name || ''
        }`.trim(),
        txTypeLabel: 'เงินฝากสัจจะ',
        savingsAmount: savAmount,
        remainingSavingsBalance: currentBalance,
        remainingShares: currentShares,
        previousPledge: bill.previous_monthly_pledge ?? null,
        newPledge: bill.new_monthly_pledge ?? null,
        cremationAmount: cpAmount,
        cremationDeaths: cpDeaths,
        cremationFeePerDeath: cpFee,
        totalPaid: savAmount + cpAmount,
        cashReceived: null,
        changeAmount: null,
        officerName: resolvedOfficerName,
        isReprint: true,
      }

      printReceipt(receipt)
    },
    [officerDisplayName, user, activeBusinessDay]
  )

  const handleEscapeReset = useCallback(() => {
    if (dropdownOpen) {
      setDropdownOpen(false)
      return
    }
    const hasUnsaved =
      cashInput.trim() !== '' ||
      (isJan &&
        selectedMember &&
        !hasPaidThisSession &&
        savingsInput.trim() !== '' &&
        Number(savingsInput) !== basePledge)
    if (selectedMember && hasUnsaved) {
      setConfirmResetOpen(true)
      return
    }
    clearPosQueueAndFocusSearch()
  }, [
    dropdownOpen,
    cashInput,
    isJan,
    selectedMember,
    hasPaidThisSession,
    savingsInput,
    basePledge,
    clearPosQueueAndFocusSearch,
  ])

  // Global POS Keyboard Shortcuts (only active in 'pos' mode and when no modal blocks)
  useEffect(() => {
    if (mode !== 'pos') return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isFeedbackOpen || Boolean(voidTarget) || submitting) {
        return
      }

      // 1) Centered POS Success Modal shortcuts
      if (posSuccessModal) {
        if (e.key === 'p' || e.key === 'P' || e.code === 'KeyP') {
          e.preventDefault()
          printReceipt(posSuccessModal.receipt)
          return
        }
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault()
          clearPosQueueAndFocusSearch()
          return
        }
        return
      }

      // 2) High Amount Sanity Confirmation Modal shortcuts
      if (highAmountConfirm) {
        if (e.key === 'Enter' || e.key === 'F9') {
          e.preventDefault()
          void executeRecordBundle()
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          setHighAmountConfirm(null)
          return
        }
        return
      }

      // 3) Reset Confirmation Modal shortcuts
      if (confirmResetOpen) {
        if (e.key === 'Enter') {
          e.preventDefault()
          clearPosQueueAndFocusSearch()
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          setConfirmResetOpen(false)
          return
        }
        return
      }

      // 4) Main POS Workspace shortcuts
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      const isEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable)

      if (e.key === 'F2' || (e.key === '/' && !isEditable)) {
        e.preventDefault()
        focusOmnibox()
        setDropdownOpen(true)
        return
      }

      if (e.key === 'F6') {
        e.preventDefault()
        if (isJan && canCollectFromMember) {
          savingsInputRef.current?.focus()
          savingsInputRef.current?.select()
        }
        return
      }

      if (e.key === 'F4') {
        e.preventDefault()
        if (canCollectFromMember) {
          cashInputRef.current?.focus()
          cashInputRef.current?.select()
        }
        return
      }

      if (e.key === 'F8') {
        e.preventDefault()
        if (canCollectFromMember && totalPayable > 0) {
          setCashInput(String(totalPayable))
        }
        return
      }

      if (e.key === 'F9') {
        e.preventDefault()
        handleAttemptSubmitPos()
        return
      }

      if (e.key === 'Escape') {
        e.preventDefault()
        handleEscapeReset()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    mode,
    isFeedbackOpen,
    voidTarget,
    submitting,
    posSuccessModal,
    highAmountConfirm,
    confirmResetOpen,
    isJan,
    canCollectFromMember,
    totalPayable,
    focusOmnibox,
    handleAttemptSubmitPos,
    handleEscapeReset,
    clearPosQueueAndFocusSearch,
    executeRecordBundle,
  ])

  const handleOmniboxKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!dropdownOpen) {
        setDropdownOpen(true)
        setHighlightedIdx(0)
      } else if (filteredSearchMembers.length > 0) {
        setHighlightedIdx((prev) => (prev + 1) % filteredSearchMembers.length)
      }
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (!dropdownOpen) {
        setDropdownOpen(true)
        setHighlightedIdx(0)
      } else if (filteredSearchMembers.length > 0) {
        setHighlightedIdx(
          (prev) =>
            (prev - 1 + filteredSearchMembers.length) %
            filteredSearchMembers.length
        )
      }
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      const picked =
        filteredSearchMembers[highlightedIdx] ?? filteredSearchMembers[0]
      if (picked) {
        void handleSelectMember(picked)
      } else if (searchQuery.trim() !== '') {
        showError(`ไม่พบสมาชิก "${searchQuery.trim()}"`)
      }
    }
  }

  // Partial Withdrawal Handlers (Preserved)
  const withdrawalEligibleMembers = useMemo(() => {
    const q = withdrawSearch.trim().toLowerCase()
    const base = allMembers.filter(
      (m) =>
        m.status === 'active' &&
        (isDevManager || isExecutive || m.savings_officer_id === user?.id)
    )
    if (!q) return base.slice(0, 24)
    return base
      .filter((m) => {
        const full = `${m.prefix || ''}${m.full_name || ''}`.toLowerCase()
        return (
          String(m.member_no).toLowerCase().includes(q) ||
          full.includes(q) ||
          (m.nickname || '').toLowerCase().includes(q)
        )
      })
      .slice(0, 24)
  }, [allMembers, withdrawSearch, isDevManager, isExecutive, user])

  const openWithdrawModal = async (m: Member) => {
    setWithdrawMember(m)
    setWithdrawAmount('')
    setWithdrawCheck(null)
    const [dRes, gRes] = await Promise.all([
      supabase
        .from('v_member_debt_summary')
        .select('total_active_debt')
        .eq('member_id', m.id)
        .maybeSingle(),
      supabase
        .from('v_guarantor_liabilities')
        .select('effective_liability')
        .eq('guarantor_member_id', m.id),
    ])
    const debt = Number(dRes.data?.total_active_debt ?? 0)
    const guarantee = (gRes.data ?? []).reduce(
      (s, r) => s + Number(r.effective_liability || 0),
      0
    )
    setWithdrawCheck({ debt, guarantee })
  }

  const handleCreateWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!withdrawMember) return
    setSubmitting(true)
    showLoading('กำลังส่งคำขอถอนเงินบางส่วน...')
    const { error } = await supabase.rpc('create_partial_withdrawal_request', {
      p_member_id: withdrawMember.id,
      p_amount: Number(withdrawAmount),
      p_note: 'แจ้งถอนรอบเดือนธันวาคม',
    })
    setSubmitting(false)
    if (error) {
      showError(error.message)
      return
    }
    setWithdrawMember(null)
    showSuccess('ส่งคำขอถอนเงินบางส่วนเรียบร้อยแล้ว')
    await reloadAllData()
  }

  const handlePayoutWithdrawal = async (id: string) => {
    setSubmitting(true)
    showLoading('กำลังบันทึกการจ่ายเงินถอนบางส่วน...')
    const { error } = await supabase.rpc('payout_partial_withdrawal', {
      p_request_id: id,
    })
    setSubmitting(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess('จ่ายเงินถอนบางส่วนสำเร็จ')
    await reloadAllData()
  }

  if (loading) {
    return <Spinner label="กำลังโหลดข้อมูลฝ่ายสัจจะ..." />
  }

  return (
    <div
      className={
        mode === 'pos'
          ? 'no-print flex flex-col gap-2.5 lg:-mt-2 lg:-mb-10 lg:h-[calc(100vh-2.25rem)] lg:overflow-hidden'
          : 'no-print space-y-4'
      }
    >
      {/* Top POS Header & Mode Switch */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        {mode === 'pos' ? (
          <div ref={searchContainerRef} className="relative min-w-[230px] flex-1">
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#64748B]" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                aria-label="ค้นหาสมาชิก"
                placeholder="รหัสสมาชิก / ชื่อ-สกุล"
                onFocus={() => setDropdownOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setHighlightedIdx(0)
                  setDropdownOpen(true)
                }}
                onKeyDown={handleOmniboxKeyDown}
                className="h-10 w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] pr-16 pl-9 text-sm font-medium text-[#0F172A] transition-colors placeholder:text-slate-400 focus:border-[#1E3A8A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/15"
              />
              <div className="absolute right-2 flex items-center gap-1">
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="ล้างคำค้นหา"
                    onClick={() => {
                      setSearchQuery('')
                      setHighlightedIdx(0)
                      focusOmnibox()
                    }}
                    className="flex h-6 w-6 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                <kbd className="rounded border border-[#CBD5E1] bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#475569]">
                  F2
                </kbd>
              </div>
            </div>

            {dropdownOpen && (
              <div
                role="listbox"
                className="absolute right-0 left-0 z-40 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-[#CBD5E1] bg-white py-1 shadow-xl"
              >
                {filteredSearchMembers.length === 0 ? (
                  <div className="px-3.5 py-2.5 text-xs text-[#64748B]">
                    ไม่พบสมาชิก
                  </div>
                ) : (
                  filteredSearchMembers.map((m, idx) => {
                    const isHighlighted = idx === highlightedIdx
                    const isOwn =
                      isDevManager || m.savings_officer_id === user?.id
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="option"
                        aria-selected={isHighlighted}
                        onMouseEnter={() => setHighlightedIdx(idx)}
                        onClick={() => void handleSelectMember(m)}
                        className={`flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-sm transition-colors ${
                          isHighlighted
                            ? 'bg-[#EFF6FF] text-[#0F172A]'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 rounded bg-[#0F172A] px-2 py-0.5 font-mono text-xs font-bold text-white tabular-nums">
                            #{m.member_no}
                          </span>
                          <span className="truncate font-semibold text-[#0F172A]">
                            {m.prefix}
                            {m.full_name}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                          {m.status === 'deceased' ? (
                            <Badge variant="red">สมาชิกเสียชีวิต</Badge>
                          ) : m.status === 'resigned' ? (
                            <Badge variant="neutral">ลาออกแล้ว</Badge>
                          ) : !isOwn ? (
                            <Badge variant="gold">ไม่ใช่ผู้ดูแล</Badge>
                          ) : (
                            <Badge variant="blue">
                              {formatBaht(m.monthly_savings_pledge)} ฿
                            </Badge>
                          )}
                        </div>
                      </button>
                    )
                  })
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-1 items-center gap-2">
            <HeartHandshake className="h-5 w-5 text-[#A16207]" />
            <h1 className="text-base font-bold text-[#0F172A]">
              ถอนเงินสัจจะบางส่วน
            </h1>
          </div>
        )}

        {/* Business Day + Cremation Status + Auto-Print + Mode Switch */}
        <div className="flex flex-wrap items-center gap-2">
          {isBusinessDayOpen && activeBusinessDay ? (
            <>
              <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-bold text-emerald-800 tabular-nums">
                <CalendarClock className="h-4 w-4 text-emerald-600" />
                {getThaiMonthName(activeBusinessDay.month, true)}{' '}
                {String(activeBusinessDay.year_be).slice(-2)} | ศพ:{' '}
                {cremationDeaths} ({formatBaht(roundCremationTotal)}฿)
              </span>
              {isJan && (
                <span className="inline-flex h-9 items-center rounded-lg bg-[#A16207] px-2.5 text-xs font-bold text-white">
                  ปรับยอดได้
                </span>
              )}
            </>
          ) : (
            <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-bold text-red-700">
              <AlertTriangle className="h-4 w-4 text-red-600" />
              ยังไม่เปิดรอบวันทำการ
            </span>
          )}

          {mode === 'pos' && (
            <button
              type="button"
              role="switch"
              aria-checked={autoPrint}
              onClick={() => setAutoPrint((v) => !v)}
              className={`inline-flex h-9 items-center gap-2 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                autoPrint
                  ? 'border-[#1E3A8A] bg-[#EFF6FF] text-[#1E3A8A]'
                  : 'border-[#CBD5E1] bg-white text-[#475569] hover:bg-slate-50'
              }`}
            >
              <Printer className="h-3.5 w-3.5" />
              <span>พิมพ์อัตโนมัติ</span>
              <span
                className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                  autoPrint ? 'bg-[#1E3A8A]' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`h-3 w-3 rounded-full bg-white transition-transform ${
                    autoPrint ? 'translate-x-3' : 'translate-x-0'
                  }`}
                />
              </span>
            </button>
          )}

          {/* Compact Top-Right Mode Switch Tabs */}
          <div
            role="tablist"
            aria-label="โหมดฝ่ายสัจจะ"
            className="inline-flex h-9 items-center rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'pos'}
              onClick={() => setMode('pos')}
              className={`h-8 rounded-md px-2.5 text-xs font-bold transition-colors ${
                mode === 'pos'
                  ? 'bg-[#0F172A] text-white shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              รับชำระ POS
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'withdrawal'}
              onClick={() => setMode('withdrawal')}
              className={`h-8 rounded-md px-2.5 text-xs font-bold transition-colors ${
                mode === 'withdrawal'
                  ? 'bg-[#0F172A] text-white shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              ถอนบางส่วน
            </button>
          </div>
        </div>
      </div>

      {mode === 'pos' ? (
        /* ==================== POS MODE (100vh Split Layout) ==================== */
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,62fr)_minmax(0,38fr)]">
          {/* LEFT COLUMN (~62%) */}
          <div className="flex min-h-0 flex-col gap-2.5">
            {!selectedMember ? (
              <div className="flex min-h-[220px] flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[#CBD5E1] bg-white/80 p-6 text-center">
                <div className="mb-2.5 flex h-11 w-11 items-center justify-center rounded-full bg-[#EFF6FF] text-[#1E3A8A]">
                  <PiggyBank className="h-5 w-5" />
                </div>
                <p className="text-sm font-bold text-[#0F172A]">
                  ค้นหาสมาชิก (F2)
                </p>
              </div>
            ) : (
              <>
                {/* Identity Strip */}
                <div className="shrink-0 rounded-xl border border-[#E2E8F0] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="rounded-md bg-[#0F172A] px-2 py-0.5 font-mono text-xs font-bold text-white tabular-nums">
                        #{selectedMember.member_no}
                      </span>
                      <h1 className="truncate text-base font-bold text-[#0F172A]">
                        {selectedMember.prefix}
                        {selectedMember.full_name}
                      </h1>

                      {isDeceased && (
                        <Badge variant="red">สมาชิกเสียชีวิต</Badge>
                      )}
                      {isResigned && <Badge variant="neutral">ลาออกแล้ว</Badge>}
                      {isWrongOfficer && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-red-300 bg-red-100 px-2.5 py-0.5 text-xs font-bold text-red-800">
                          <Lock className="h-3 w-3" />
                          ไม่ใช่ผู้ดูแล
                        </span>
                      )}
                      {hasPaidThisSession && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-900 tabular-nums">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                          จ่ายรอบนี้แล้ว #{paidReceiptNo}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                      {!statusLoading && memberStatus && (
                        <>
                          {hasActiveLoan && (
                            <Badge variant="blue">มีสัญญากู้</Badge>
                          )}
                          <Badge
                            variant={missedRoundsCount > 0 ? 'gold' : 'neutral'}
                          >
                            ขาดส่งสะสม: {missedRoundsCount}
                          </Badge>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={handleEscapeReset}
                        aria-label="ล้างหน้าจอ (Esc)"
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-[#CBD5E1] bg-slate-50 px-2 text-[11px] font-semibold text-[#475569] transition-colors hover:bg-slate-100 hover:text-[#0F172A]"
                      >
                        <span>ล้างคิว</span>
                        <kbd className="font-mono text-[10px]">Esc</kbd>
                      </button>
                    </div>
                  </div>

                  {/* Savings & Pledge Summary Row */}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-100 pt-2 text-xs tabular-nums">
                    <div>
                      <span className="text-[#64748B]">สัจจะสะสม </span>
                      <span className="text-sm font-bold text-[#1E3A8A]">
                        {formatBahtUnit(selectedMember.savings_balance)}
                      </span>
                      <span className="ml-1.5 font-semibold text-[#475569]">
                        ({formatBaht(Math.floor(selectedMember.savings_balance / 10))} หุ้น)
                      </span>
                    </div>
                    <div>
                      <span className="text-[#64748B]">ส่งประจำ/รอบ </span>
                      <span className="text-sm font-bold text-[#0F172A]">
                        {formatBahtUnit(basePledge)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Section 1: Current Round Savings Deposit */}
                <div className="flex flex-1 flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-[#0F172A]">
                        1. เงินฝากสัจจะ
                      </span>
                      {isJan && (
                        <kbd className="rounded border border-[#CBD5E1] bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#475569]">
                          F6
                        </kbd>
                      )}
                    </div>

                    {!isJan ? (
                      <Badge variant="neutral">ยอดคงที่ประจำปี</Badge>
                    ) : hasActiveLoan ? (
                      <Badge variant="gold">มีสัญญากู้: เพิ่มได้เท่านั้น</Badge>
                    ) : (
                      <Badge variant="blue">ปรับยอด ม.ค.</Badge>
                    )}
                  </div>

                  {!isJan ? (
                    /* Feb-Dec Read-Only Savings Box */
                    <div className="my-2 flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 tabular-nums">
                      <span className="text-xs font-semibold text-[#475569]">
                        ยอดฝากรอบนี้
                      </span>
                      <span className="text-2xl font-bold text-[#0F172A]">
                        {formatBahtUnit(basePledge)}
                      </span>
                    </div>
                  ) : (
                    /* January Editable Savings Input + Stepper Shortcuts */
                    <div className="my-2 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={savingsInputRef}
                          type="number"
                          inputMode="numeric"
                          step={100}
                          min={minAllowedSavings}
                          disabled={!canCollectFromMember}
                          value={savingsInput}
                          onChange={(e) => setSavingsInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              cashInputRef.current?.focus()
                              cashInputRef.current?.select()
                            }
                          }}
                          className={`h-11 min-w-[140px] flex-1 rounded-lg border px-3.5 text-right text-xl font-bold text-[#0F172A] transition-colors tabular-nums focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 ${
                            savingsValidationError
                              ? 'border-red-500 bg-white focus:ring-red-500/20'
                              : 'border-[#CBD5E1] bg-white focus:border-[#1E3A8A] focus:ring-[#1E3A8A]/15'
                          }`}
                        />

                        <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                          <button
                            type="button"
                            disabled={
                              !canCollectFromMember ||
                              !Number.isFinite(effectiveSavingsValue) ||
                              effectiveSavingsValue <= minAllowedSavings
                            }
                            onClick={() => handleAdjustJanSavings(-100)}
                            className="h-11 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs font-bold text-[#0F172A] transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            -100
                          </button>
                          <button
                            type="button"
                            disabled={!canCollectFromMember}
                            onClick={() => handleAdjustJanSavings(100)}
                            className="h-11 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs font-bold text-[#0F172A] transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            +100
                          </button>
                          <button
                            type="button"
                            disabled={!canCollectFromMember}
                            onClick={() => handleAdjustJanSavings(500)}
                            className="h-11 rounded-lg border border-[#1E3A8A] bg-[#EFF6FF] px-3 text-xs font-bold text-[#1E3A8A] transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            +500
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs tabular-nums">
                    <div>
                      {savingsValidationError ? (
                        <span className="font-bold text-red-600">
                          {savingsValidationError}
                        </span>
                      ) : pledgeChangedInJan ? (
                        <Badge variant="gold">
                          ปรับประจำ: {formatBaht(basePledge)} -&gt;{' '}
                          {formatBaht(validSavingsAmount)}
                        </Badge>
                      ) : (
                        <span className="font-medium text-[#64748B]">
                          +{formatBaht(Math.floor(validSavingsAmount / 10))} หุ้น
                        </span>
                      )}
                    </div>

                    <div>
                      <span className="text-[#64748B]">สะสมใหม่หลังฝาก </span>
                      <span className="font-bold text-[#1E3A8A]">
                        {formatBahtUnit(newSavingsBalancePreview)}
                      </span>
                      <span className="ml-1 text-[#64748B]">
                        ({formatBaht(newSharesPreview)} หุ้น)
                      </span>
                    </div>
                  </div>
                </div>

                {/* Section 2: Member Cremation Welfare (4 Read-Only States) */}
                {cremationDeaths === 0 ? (
                  <div className="flex shrink-0 items-center justify-between rounded-xl border border-[#E2E8F0] bg-slate-100 px-4 py-2.5 text-xs font-semibold text-[#475569]">
                    <span>2. ฌาปนกิจ: รอบนี้ 0 ศพ</span>
                    <span className="tabular-nums">0 บาท</span>
                  </div>
                ) : selectedMember.cremation_status === 'exempt' ? (
                  <div className="flex shrink-0 items-center justify-between rounded-xl border border-[#E2E8F0] bg-slate-100 px-4 py-2.5 text-xs font-semibold text-[#475569]">
                    <span>2. ไม่ร่วมฌาปนกิจ</span>
                    <span className="tabular-nums">0 บาท</span>
                  </div>
                ) : selectedMember.cremation_status === 'forfeited' ? (
                  <div className="flex shrink-0 items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-900">
                    <span className="flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                      2. ฌาปนกิจ: ถูกตัดสิทธิ์
                    </span>
                    <span className="tabular-nums">0 บาท</span>
                  </div>
                ) : (
                  <div className="shrink-0 rounded-xl border border-amber-300 bg-amber-50/70 px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-[#0F172A]">
                          2. ฌาปนกิจสมาชิก
                        </span>
                        <Badge variant="gold">บังคับร่วม</Badge>
                      </div>
                      <span className="text-sm font-bold text-[#92400E] tabular-nums">
                        {cremationDeaths} ศพ × {formatBaht(cremationFeePerDeath)}฿ ={' '}
                        {formatBahtUnit(cremationAmount)}
                      </span>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Recent Strip: 3 Latest Bills in Current Business Day */}
            <div className="shrink-0 rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-bold text-[#0F172A]">
                  3 บิลล่าสุดรอบนี้
                </span>
                <span className="text-[11px] font-medium text-[#64748B] tabular-nums">
                  {recentBills.length} รายการ
                </span>
              </div>

              {recentBills.length === 0 ? (
                <p className="py-1 text-xs text-[#64748B]">ยังไม่มีรายการในรอบนี้</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {recentBills.map((bill) => {
                    const isVoided = bill.status === 'voided'
                    const isPendingVoid = pendingVoidTxIds.has(bill.id)
                    const refLabel =
                      bill.receipt_no || formatReceiptRefNo(bill.id, 'SV')
                    const mLabel = `#${bill.member?.member_no ?? '-'} ${
                      bill.member?.prefix || ''
                    }${bill.member?.full_name || ''}`.trim()
                    const billTotal =
                      Number(bill.amount ?? 0) +
                      Number(bill.bundledCremation?.amount ?? 0)

                    return (
                      <div
                        key={bill.id}
                        className={`flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs ${
                          isVoided ? 'opacity-60' : ''
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 font-mono text-[11px] font-semibold text-[#64748B] tabular-nums">
                            {refLabel} • {formatTimeHHMM(bill.created_at)}
                          </span>
                          <span
                            className={`truncate font-semibold text-[#0F172A] ${
                              isVoided ? 'line-through' : ''
                            }`}
                          >
                            {mLabel}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                          <span
                            className={`mr-1 font-bold text-[#0F172A] ${
                              isVoided ? 'line-through' : ''
                            }`}
                          >
                            {formatBaht(billTotal)} ฿
                          </span>
                          {!isVoided && (
                            <button
                              type="button"
                              onClick={() => void handleReprintRecentBill(bill)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2 text-[11px] font-semibold text-[#0F172A] transition-colors hover:bg-slate-50"
                            >
                              <Printer className="h-3 w-3" />
                              พิมพ์ซ้ำ
                            </button>
                          )}
                          {isVoided ? (
                            <Badge variant="red">ยกเลิกแล้ว</Badge>
                          ) : isPendingVoid ? (
                            <Badge variant="gold">รอยกเลิก</Badge>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setVoidTarget(bill)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-100"
                            >
                              <Undo2 className="h-3 w-3" />
                              ยกเลิก
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN (~38%) — Cash Only Checkout Panel */}
          <div className="flex min-h-0 flex-col justify-between gap-3 rounded-xl border border-[#CBD5E1] bg-white p-4 shadow-[0_2px_6px_rgba(15,23,42,0.05)]">
            {/* Top: Net Total & Breakdown */}
            <div className="rounded-xl bg-[#0F172A] p-4 text-white">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-semibold text-slate-300">
                  ยอดรวมสุทธิ
                </span>
                <div className="text-right tabular-nums">
                  <span className="text-3xl font-bold tracking-tight text-amber-300 sm:text-4xl">
                    {formatBaht(totalPayable, !Number.isInteger(totalPayable))}
                  </span>
                  <span className="ml-1.5 text-sm font-semibold text-slate-300">
                    บาท
                  </span>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-white/15 pt-2.5 text-xs text-slate-300 tabular-nums">
                <span>
                  สัจจะ:{' '}
                  <strong className="text-white">
                    {formatBaht(validSavingsAmount)} ฿
                  </strong>
                </span>
                <span>
                  ฌาปนกิจ:{' '}
                  <strong className="text-white">
                    {formatBaht(cremationAmount)} ฿
                  </strong>
                </span>
              </div>
            </div>

            {/* Middle: Cash Received (F4) + Smart Thai Banknotes */}
            <div className="flex flex-1 flex-col justify-center gap-3">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="sav-pos-cash-input"
                    className="text-xs font-bold text-[#0F172A]"
                  >
                    รับเงินสด
                  </label>
                  <kbd className="rounded border border-[#CBD5E1] bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#475569]">
                    F4
                  </kbd>
                </div>
                <input
                  id="sav-pos-cash-input"
                  ref={cashInputRef}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  disabled={!canCollectFromMember || totalPayable <= 0}
                  placeholder="0"
                  value={cashInput}
                  onChange={(e) => setCashInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                    }
                  }}
                  className="h-12 w-full rounded-xl border-2 border-[#CBD5E1] bg-[#F8FAFC] px-4 text-right text-2xl font-bold text-[#0F172A] transition-colors tabular-nums focus:border-[#1E3A8A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/15 disabled:cursor-not-allowed disabled:opacity-50"
                />

                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={!canCollectFromMember || totalPayable <= 0}
                    onClick={() => setCashInput(String(totalPayable))}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#1E3A8A] bg-[#EFF6FF] px-3 text-xs font-bold text-[#1E3A8A] transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span>พอดี</span>
                    <kbd className="rounded bg-[#1E3A8A]/10 px-1 font-mono text-[10px]">
                      F8
                    </kbd>
                  </button>
                  {smartCashButtons.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      disabled={!canCollectFromMember || totalPayable <= 0}
                      onClick={() => setCashInput(String(amt))}
                      className="h-9 flex-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-bold text-[#0F172A] transition-colors tabular-nums hover:border-[#0F172A] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {formatBaht(amt)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Change / Shortfall Display */}
              <div
                className={`rounded-xl border p-4 transition-colors ${
                  cashShortfall > 0
                    ? 'border-red-300 bg-red-50'
                    : isCashSufficient
                    ? 'border-emerald-300 bg-emerald-50'
                    : 'border-[#E2E8F0] bg-[#F8FAFC]'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className={`text-xs font-bold ${
                      cashShortfall > 0
                        ? 'text-red-700'
                        : isCashSufficient
                        ? 'text-emerald-800'
                        : 'text-[#64748B]'
                    }`}
                  >
                    เงินทอน
                  </span>
                  {cashShortfall > 0 ? (
                    <span className="text-xl font-bold text-[#DC2626] tabular-nums sm:text-2xl">
                      ขาดอีก {formatBaht(cashShortfall, true)}
                    </span>
                  ) : isCashSufficient ? (
                    <div className="text-right tabular-nums">
                      <span className="text-3xl font-bold text-emerald-700 sm:text-4xl">
                        {formatBaht(
                          changeAmount,
                          !Number.isInteger(changeAmount)
                        )}
                      </span>
                      <span className="ml-1.5 text-xs font-bold text-emerald-700">
                        บาท
                      </span>
                    </div>
                  ) : (
                    <span className="text-2xl font-bold text-slate-400 tabular-nums">
                      -
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom: Primary POS Submit Button (F9) */}
            <button
              type="button"
              disabled={!canSubmitPos}
              onClick={handleAttemptSubmitPos}
              className="flex min-h-[56px] w-full items-center justify-center gap-2.5 rounded-xl bg-[#A16207] px-5 py-3 text-base font-bold text-white shadow-sm transition-all hover:bg-[#854D0E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A16207] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500"
            >
              <CheckCircle2 className="h-5 w-5" />
              <span>รับชำระเงิน</span>
              <kbd className="rounded bg-black/20 px-2 py-0.5 font-mono text-xs">
                F9
              </kbd>
            </button>
          </div>
        </div>
      ) : (
        /* ==================== PARTIAL WITHDRAWAL TAB (Preserved Dec/Jan Workflow) ==================== */
        <div className="space-y-4">
          <Card className="p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="relative max-w-md flex-1">
                <Search className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-[#64748B]" />
                <input
                  type="text"
                  placeholder="ค้นหาสมาชิก..."
                  value={withdrawSearch}
                  onChange={(e) => setWithdrawSearch(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white pr-3 pl-9 text-sm"
                />
              </div>
              <Badge variant={isDec || isDevManager ? 'green' : 'neutral'}>
                {isDec ? 'รอบ ธ.ค.: เปิดรับแจ้งถอน' : 'แจ้งถอนรอบ ธ.ค.'}
              </Badge>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {withdrawalEligibleMembers.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-[#0F172A]">
                      #{m.member_no} {m.prefix}
                      {m.full_name}
                    </p>
                    <p className="mt-0.5 text-xs text-[#475569] tabular-nums">
                      สัจจะสะสม:{' '}
                      <strong className="text-[#1E3A8A]">
                        {formatBahtUnit(m.savings_balance)}
                      </strong>{' '}
                      ({formatBaht(Math.floor(m.savings_balance / 10))} หุ้น)
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void openWithdrawModal(m)}
                    disabled={!isDec && !isDevManager}
                    className="shrink-0"
                  >
                    <ArrowDownCircle className="h-3.5 w-3.5" />
                    แจ้งถอนบางส่วน
                  </Button>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-5">
            <div className="mb-3 flex items-center gap-2">
              <HeartHandshake className="h-5 w-5 text-[#A16207]" />
              <h2 className="text-base font-bold text-[#0F172A]">
                รายการแจ้งถอนสัจจะบางส่วน
              </h2>
            </div>
            {withdrawals.length === 0 ? (
              <p className="text-sm text-[#64748B]">ยังไม่มีคำขอถอนบางส่วน</p>
            ) : (
              <div className="space-y-2.5">
                {withdrawals.map((pw) => (
                  <div
                    key={pw.id}
                    className="flex flex-col gap-2 rounded-xl border border-[#E2E8F0] p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="text-sm">
                      <p className="font-semibold text-[#0F172A]">
                        #{pw.member?.member_no} {pw.member?.prefix}
                        {pw.member?.full_name} —{' '}
                        <span className="tabular-nums">
                          {formatBahtUnit(pw.requested_amount)}
                        </span>
                      </p>
                      <p className="text-xs text-[#64748B] tabular-nums">
                        ปี พ.ศ. {pw.request_year_be} •{' '}
                        {formatThaiDate(pw.created_at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        variant={
                          pw.status === 'paid_out'
                            ? 'green'
                            : pw.status === 'approved'
                            ? 'blue'
                            : pw.status === 'rejected'
                            ? 'red'
                            : 'gold'
                        }
                      >
                        {pw.status === 'pending' && 'รออนุมัติ'}
                        {pw.status === 'approved' && 'อนุมัติแล้ว'}
                        {pw.status === 'paid_out' && 'จ่ายเงินแล้ว'}
                        {pw.status === 'rejected' && 'ปฏิเสธ'}
                        {pw.status === 'cancelled' && 'ยกเลิก'}
                      </Badge>
                      {pw.status === 'approved' && (isJan || isDevManager) && (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => void handlePayoutWithdrawal(pw.id)}
                          disabled={submitting}
                        >
                          จ่ายเงิน
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* High Amount Sanity Confirmation Modal (> monthly_savings_pledge * 5) */}
      <Modal
        open={Boolean(highAmountConfirm)}
        onClose={() => setHighAmountConfirm(null)}
        title="ยืนยันยอดฝากสัจจะสูงผิดปกติ"
        maxWidth="max-w-md"
      >
        {highAmountConfirm && (
          <div className="space-y-4">
            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm tabular-nums">
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">สมาชิก</span>
                <span className="font-bold text-[#0F172A]">
                  {highAmountConfirm.memberLabel}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">ส่งประจำเดิม</span>
                <span className="font-semibold text-[#0F172A]">
                  {formatBahtUnit(highAmountConfirm.oldPledge)}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">ยอดสัจจะใหม่</span>
                <span className="font-bold text-[#1E3A8A]">
                  {formatBahtUnit(highAmountConfirm.newSavingsAmount)}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-t border-amber-200 pt-2">
                <span className="font-semibold text-[#0F172A]">ยอดรวมสุทธิ</span>
                <span className="text-base font-bold text-[#A16207]">
                  {formatBahtUnit(highAmountConfirm.netTotal)}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setHighAmountConfirm(null)}
              >
                ยกเลิก (Esc)
              </Button>
              <Button
                type="button"
                variant="gold"
                disabled={submitting}
                onClick={() => void executeRecordBundle()}
              >
                ยืนยันรับชำระ (Enter)
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Escape Unsaved Amounts Confirmation Modal */}
      <Modal
        open={confirmResetOpen}
        onClose={() => setConfirmResetOpen(false)}
        title="ล้างรายการที่กรอกค้างไว้"
        maxWidth="max-w-sm"
      >
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setConfirmResetOpen(false)}
          >
            ทำต่อ (Esc)
          </Button>
          <Button
            type="button"
            variant="danger"
            onClick={clearPosQueueAndFocusSearch}
          >
            ล้างหน้าจอ (Enter)
          </Button>
        </div>
      </Modal>

      {/* Centered POS Success Modal (never auto-closes) */}
      {posSuccessModal && (
        <div
          className="fixed inset-0 z-[9990] flex items-center justify-center bg-[#0F172A]/65 p-4 backdrop-blur-[3px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sav-pos-success-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <div>
                  <h2
                    id="sav-pos-success-title"
                    className="text-base font-bold text-[#0F172A]"
                  >
                    รับชำระสำเร็จ
                  </h2>
                  <p className="font-mono text-xs font-bold text-[#1E3A8A] tabular-nums">
                    {posSuccessModal.receipt.refNo}
                  </p>
                </div>
              </div>
              {posSuccessModal.pledgeChanged && (
                <Badge variant="gold">ปรับยอด ม.ค.</Badge>
              )}
            </div>

            {/* Big Change Box */}
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center tabular-nums">
              <p className="text-xs font-bold text-emerald-800">เงินทอน</p>
              <p className="mt-0.5 text-4xl font-bold tracking-tight text-emerald-700">
                {formatBaht(
                  posSuccessModal.changeAmount,
                  !Number.isInteger(posSuccessModal.changeAmount)
                )}{' '}
                <span className="text-base font-bold">บาท</span>
              </p>
            </div>

            {/* Transaction Summary */}
            <div className="mt-4 space-y-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs tabular-nums">
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">สมาชิก</span>
                <span className="font-bold text-[#0F172A]">
                  #{posSuccessModal.receipt.memberNo}{' '}
                  {posSuccessModal.receipt.memberName}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">ยอดรับชำระสุทธิ</span>
                <span className="font-bold text-[#0F172A]">
                  {formatBahtUnit(posSuccessModal.receipt.totalPaid)}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-t border-[#E2E8F0] pt-2">
                <span className="text-[#64748B]">สัจจะสะสมใหม่</span>
                <span className="font-bold text-[#1E3A8A]">
                  {formatBahtUnit(posSuccessModal.newSavingsBalance)} (
                  {formatBaht(posSuccessModal.newShares)} หุ้น)
                </span>
              </div>
              {posSuccessModal.pledgeChanged && (
                <div className="flex justify-between gap-2">
                  <span className="text-[#64748B]">ปรับยอดประจำ</span>
                  <span className="font-bold text-[#A16207]">
                    {formatBaht(posSuccessModal.previousPledge)} -&gt;{' '}
                    {formatBaht(posSuccessModal.newPledge)} บาท
                  </span>
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="mt-5 space-y-2">
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => printReceipt(posSuccessModal.receipt)}
              >
                <Printer className="h-4 w-4" />
                <span>พิมพ์ใบเสร็จ (P)</span>
              </Button>
              <Button
                type="button"
                variant="primary"
                size="lg"
                className="w-full"
                onClick={clearPosQueueAndFocusSearch}
              >
                <span>คิวถัดไป (Enter)</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Partial Withdrawal Request Modal */}
      <Modal
        open={Boolean(withdrawMember)}
        onClose={() => setWithdrawMember(null)}
        title="แจ้งถอนเงินสัจจะบางส่วน"
      >
        {withdrawMember && (
          <form onSubmit={handleCreateWithdrawal} className="space-y-4">
            <p className="text-sm font-bold text-[#0F172A]">
              #{withdrawMember.member_no} {withdrawMember.prefix}
              {withdrawMember.full_name}
            </p>
            {withdrawCheck ? (
              <div className="space-y-1.5 rounded-xl border border-[#E2E8F0] bg-slate-50 p-3 text-xs tabular-nums">
                <div className="flex justify-between">
                  <span>เงินฝากสัจจะปัจจุบัน</span>
                  <strong>{formatBahtUnit(withdrawMember.savings_balance)}</strong>
                </div>
                <div className="flex justify-between">
                  <span>ยอดหนี้คงเหลือ</span>
                  <strong>{formatBahtUnit(withdrawCheck.debt)}</strong>
                </div>
                <div className="flex justify-between">
                  <span>ภาระค้ำประกัน</span>
                  <strong>{formatBahtUnit(withdrawCheck.guarantee)}</strong>
                </div>
                <div className="flex justify-between border-t border-[#CBD5E1] pt-1.5 font-bold text-[#1E3A8A]">
                  <span>ถอนได้สูงสุด</span>
                  <span>
                    {formatBahtUnit(
                      Math.max(
                        0,
                        Math.floor(
                          (withdrawMember.savings_balance -
                            withdrawCheck.debt -
                            withdrawCheck.guarantee) /
                            10
                        ) * 10
                      )
                    )}
                  </span>
                </div>
              </div>
            ) : (
              <Spinner label="กำลังโหลด..." />
            )}

            <InputField
              label="ยอดที่ต้องการถอน (บาท)"
              type="number"
              inputMode="numeric"
              step={10}
              min={10}
              value={withdrawAmount}
              onChange={(e) => setWithdrawAmount(e.target.value)}
              required
            />
            {withdrawCheck &&
              withdrawAmount &&
              withdrawMember.savings_balance - Number(withdrawAmount) <
                withdrawCheck.debt + withdrawCheck.guarantee && (
                <Alert variant="error" title="ยอดถอนเกินเงื่อนไข">
                  <div className="flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>สัจจะคงเหลือต้องไม่น้อยกว่าหนี้รวมภาระค้ำประกัน</span>
                  </div>
                </Alert>
              )}
            <Button
              type="submit"
              variant="primary"
              className="w-full"
              disabled={submitting || !withdrawCheck}
            >
              ส่งคำขอถอนบางส่วน
            </Button>
          </form>
        )}
      </Modal>

      {/* Void Request Modal (No Hard Delete) */}
      <VoidRequestModal
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        targetTable="savings_transactions"
        targetId={voidTarget?.id ?? ''}
        targetLabel={
          voidTarget
            ? `${
                voidTarget.receipt_no || formatReceiptRefNo(voidTarget.id, 'SV')
              } • #${voidTarget.member?.member_no ?? ''} ${formatBahtUnit(
                Number(voidTarget.amount) +
                  Number(voidTarget.bundledCremation?.amount ?? 0)
              )}`
            : ''
        }
        onSuccess={() => {
          showSuccess('ส่งคำขอยกเลิกเรียบร้อยแล้ว')
          void reloadAllData()
        }}
      />
    </div>
  )
}
