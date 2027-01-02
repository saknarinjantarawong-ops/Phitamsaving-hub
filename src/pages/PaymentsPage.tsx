import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  CalendarClock,
  Check,
  CheckCircle2,
  Circle,
  Lock,
  Minus,
  Plus,
  Printer,
  Search,
  Undo2,
  X,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useFeedbackModal } from '../contexts/FeedbackModalContext'
import { supabase } from '../lib/supabase'
import {
  calcMonthlyInterestCeil,
  compareMemberNo,
  formatBaht,
  formatBahtUnit,
  formatPeriodLabel,
  loanTypeLabel,
} from '../lib/format'
import {
  formatReceiptRefNo,
  printReceipt,
  type LoanReceiptData,
} from '../lib/receipt'
import type { Contract, LoanInterestDue, LoanPayment, Member } from '../types/database'
import { Badge, Button, Modal, Spinner } from '../components/ui'
import { VoidRequestModal } from '../components/VoidRequestModal'

type IndexedContract = Contract & { unpaidDues: LoanInterestDue[] }

interface MemberSearchEntry {
  memberNo: string
  memberId: string
  fullName: string
  nickname: string
  contracts: IndexedContract[]
  matchedContractNo?: string
}

type RecentLoanPayment = LoanPayment & {
  contract?: Pick<
    Contract,
    'id' | 'contract_no' | 'loan_type_code' | 'remaining_principal'
  > | null
  member?: Pick<Member, 'member_no' | 'prefix' | 'full_name'> | null
}

interface PosSuccessSnapshot {
  receipt: LoanReceiptData
  changeAmount: number
  nextPendingContract: IndexedContract | null
  remainingPendingCount: number
  doneCount: number
  totalQueueCount: number
}

interface RiskConfirmState {
  isFullPayoff: boolean
  isDuplicateInRound: boolean
  borrowerLabel: string
  contractNo: string
  netTotal: number
}

function sortContractsByNo<T extends { contract_no: string }>(list: T[]): T[] {
  return [...list].sort((a, b) =>
    a.contract_no.localeCompare(b.contract_no, 'th', { numeric: true })
  )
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
      // Also suggest next clean bill tier when total already lands on a smaller multiple
      seen.add(total + step)
    }
  }

  return Array.from(seen)
    .sort((a, b) => a - b)
    .slice(0, 4)
}

export function PaymentsPage() {
  const {
    user,
    profile,
    activeBusinessDay,
    myContractIndexByMemberNo,
    myIndexLoaded,
    isDevManager,
    refreshMyContractIndex,
  } = useAuth()
  const {
    isOpen: isFeedbackOpen,
    showLoading,
    showSuccess,
    showError,
    close: closeFeedback,
  } = useFeedbackModal()

  // Header & Omnibox state
  const [searchQuery, setSearchQuery] = useState('')
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [highlightedIdx, setHighlightedIdx] = useState(0)
  const [autoPrint, setAutoPrint] = useState(false)

  // Active member multi-contract queue state
  const [selectedMemberNo, setSelectedMemberNo] = useState<string | null>(null)
  const [memberQueue, setMemberQueue] = useState<IndexedContract[]>([])
  const [selectedContractId, setSelectedContractId] = useState<string | null>(null)
  const [paidTodayContractIds, setPaidTodayContractIds] = useState<Set<string>>(new Set())
  const [processedContractIds, setProcessedContractIds] = useState<Set<string>>(new Set())
  const [queueSyncing, setQueueSyncing] = useState(false)

  // POS form inputs
  const [rawSelectedCount, setSelectedCount] = useState<number>(0)
  const [principalInput, setPrincipalInput] = useState<string>('')
  const [cashInput, setCashInput] = useState<string>('')
  const [submitting, setSubmitting] = useState(false)

  // Recent strip & modals
  const [recentPayments, setRecentPayments] = useState<RecentLoanPayment[]>([])
  const [pendingVoidPaymentIds, setPendingVoidPaymentIds] = useState<Set<string>>(new Set())
  const [voidTarget, setVoidTarget] = useState<RecentLoanPayment | null>(null)
  const [riskConfirmModal, setRiskConfirmModal] = useState<RiskConfirmState | null>(null)
  const [confirmResetOpen, setConfirmResetOpen] = useState(false)
  const [posSuccessModal, setPosSuccessModal] = useState<PosSuccessSnapshot | null>(null)

  // Refs
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const searchContainerRef = useRef<HTMLDivElement | null>(null)
  const principalInputRef = useRef<HTMLInputElement | null>(null)
  const cashInputRef = useRef<HTMLInputElement | null>(null)
  const sessionReceiptsRef = useRef<Map<string, LoanReceiptData>>(new Map())
  const queueReqSeqRef = useRef(0)

  const isBusinessDayOpen = Boolean(activeBusinessDay && activeBusinessDay.status === 'open')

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

  // Auto-focus Omnibox on initial load
  useEffect(() => {
    if (myIndexLoaded) {
      focusOmnibox()
    }
  }, [myIndexLoaded, focusOmnibox])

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

  // Load 3 latest payments in current business day
  const fetchRecentPaymentsRows = useCallback(async () => {
    if (!user || !activeBusinessDay) {
      return { rows: [] as RecentLoanPayment[], pendingIds: new Set<string>() }
    }

    let q = supabase
      .from('loan_payments')
      .select(
        '*, contract:contracts(id, contract_no, loan_type_code, remaining_principal), member:members(member_no, prefix, full_name)'
      )
      .eq('business_day_id', activeBusinessDay.id)
      .order('created_at', { ascending: false })
      .limit(3)

    if (!isDevManager) {
      q = q.eq('officer_id', user.id)
    }

    const { data } = await q
    const rows = (data ?? []) as RecentLoanPayment[]

    if (rows.length > 0) {
      const ids = rows.map((r) => r.id)
      const { data: voidReqs } = await supabase
        .from('void_requests')
        .select('target_id')
        .eq('target_table', 'loan_payments')
        .eq('status', 'pending')
        .in('target_id', ids)
      return {
        rows,
        pendingIds: new Set(
          ((voidReqs ?? []) as { target_id: string }[]).map((v) => v.target_id)
        ),
      }
    }

    return { rows, pendingIds: new Set<string>() }
  }, [user, activeBusinessDay, isDevManager])

  const loadRecentPayments = useCallback(async () => {
    const { rows, pendingIds } = await fetchRecentPaymentsRows()
    setRecentPayments(rows)
    setPendingVoidPaymentIds(pendingIds)
  }, [fetchRecentPaymentsRows])

  useEffect(() => {
    let cancelled = false
    void fetchRecentPaymentsRows().then(({ rows, pendingIds }) => {
      if (cancelled) return
      setRecentPayments(rows)
      setPendingVoidPaymentIds(pendingIds)
    })
    return () => {
      cancelled = true
    }
  }, [fetchRecentPaymentsRows])

  // Build sorted member search directory from myContractIndexByMemberNo
  const allSearchEntries = useMemo<MemberSearchEntry[]>(() => {
    const entries: MemberSearchEntry[] = []
    for (const [memberNo, rawContracts] of myContractIndexByMemberNo.entries()) {
      if (rawContracts.length === 0) continue
      const sorted = sortContractsByNo(rawContracts)
      const firstMember = sorted[0].member
      const fullName = `${firstMember?.prefix || ''}${firstMember?.full_name || ''}`.trim()
      entries.push({
        memberNo,
        memberId: sorted[0].member_id,
        fullName,
        nickname: firstMember?.nickname?.trim() || '',
        contracts: sorted,
      })
    }
    return entries.sort((a, b) => compareMemberNo(a.memberNo, b.memberNo))
  }, [myContractIndexByMemberNo])

  // Filtered Omnibox results
  const filteredEntries = useMemo<MemberSearchEntry[]>(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return allSearchEntries.slice(0, 12)

    const exactMatches: MemberSearchEntry[] = []
    const prefixMatches: MemberSearchEntry[] = []
    const containsMatches: MemberSearchEntry[] = []

    for (const entry of allSearchEntries) {
      const mNoLower = entry.memberNo.toLowerCase()
      const nameLower = entry.fullName.toLowerCase()
      const nickLower = entry.nickname.toLowerCase()
      const exactContract = entry.contracts.find(
        (c) => c.contract_no.toLowerCase() === q
      )
      const prefixContract = entry.contracts.find((c) =>
        c.contract_no.toLowerCase().startsWith(q)
      )
      const containsContract = entry.contracts.find((c) =>
        c.contract_no.toLowerCase().includes(q)
      )

      if (mNoLower === q || exactContract) {
        exactMatches.push({
          ...entry,
          matchedContractNo: exactContract?.contract_no,
        })
      } else if (mNoLower.startsWith(q) || prefixContract) {
        prefixMatches.push({
          ...entry,
          matchedContractNo: prefixContract?.contract_no,
        })
      } else if (
        mNoLower.includes(q) ||
        nameLower.includes(q) ||
        (nickLower && nickLower.includes(q)) ||
        containsContract
      ) {
        containsMatches.push({
          ...entry,
          matchedContractNo: containsContract?.contract_no,
        })
      }
    }

    return [...exactMatches, ...prefixMatches, ...containsMatches].slice(0, 15)
  }, [allSearchEntries, searchQuery])

  // Apply initial form defaults when switching to a contract
  const applyContractFormDefaults = useCallback((contract: IndexedContract | null) => {
    setPrincipalInput('')
    setCashInput('')
    if (!contract) {
      setSelectedCount(0)
      return
    }
    const dueLen = contract.unpaidDues.length
    setSelectedCount(dueLen === 0 ? 0 : 1)
  }, [])

  // Fetch fresh queue data (unpaid dues + current round bills) for a member's contracts
  const fetchFreshMemberQueueState = useCallback(
    async (
      memberId: string,
      officerFilterId: string | null,
      preservePaidOffFromQueue?: IndexedContract[]
    ): Promise<{
      queue: IndexedContract[]
      paidTodaySet: Set<string>
    }> => {
      let cq = supabase
        .from('contracts')
        .select('*, member:members(*), loan_type:loan_types(*)')
        .eq('member_id', memberId)
        .eq('status', 'active')

      if (officerFilterId) {
        cq = cq.eq('officer_id', officerFilterId)
      }

      const { data: contractRows } = await cq
      const activeList = sortContractsByNo((contractRows ?? []) as Contract[])

      // Keep contracts that were paid off earlier during the same queue session so N/M counter stays consistent
      const mergedContracts: Contract[] = [...activeList]
      if (preservePaidOffFromQueue && preservePaidOffFromQueue.length > 0) {
        const activeIds = new Set(activeList.map((c) => c.id))
        for (const prev of preservePaidOffFromQueue) {
          if (!activeIds.has(prev.id)) {
            mergedContracts.push({
              ...prev,
              remaining_principal: 0,
              status: 'paid_off',
            })
          }
        }
      }

      const sortedMerged = sortContractsByNo(mergedContracts)
      const contractIds = sortedMerged.map((c) => c.id)

      if (contractIds.length === 0) {
        return { queue: [], paidTodaySet: new Set() }
      }

      const duesPromise = supabase
        .from('loan_interest_dues')
        .select('*')
        .in('contract_id', contractIds)
        .eq('status', 'unpaid')
        .order('period_year_be', { ascending: true })
        .order('period_month', { ascending: true })

      const paymentsPromise = activeBusinessDay
        ? supabase
            .from('loan_payments')
            .select('contract_id')
            .in('contract_id', contractIds)
            .eq('business_day_id', activeBusinessDay.id)
            .eq('status', 'active')
        : Promise.resolve({ data: [] as { contract_id: string }[] })

      const [{ data: duesRows }, { data: payRows }] = await Promise.all([
        duesPromise,
        paymentsPromise,
      ])

      const duesByContract = new Map<string, LoanInterestDue[]>()
      for (const d of (duesRows ?? []) as LoanInterestDue[]) {
        const list = duesByContract.get(d.contract_id) ?? []
        list.push(d)
        duesByContract.set(d.contract_id, list)
      }

      const paidTodaySet = new Set<string>(
        ((payRows ?? []) as { contract_id: string }[]).map((p) => p.contract_id)
      )

      const queue: IndexedContract[] = sortedMerged.map((c) => ({
        ...c,
        unpaidDues: c.status === 'active' ? (duesByContract.get(c.id) ?? []) : [],
      }))

      return { queue, paidTodaySet }
    },
    [activeBusinessDay]
  )

  // Open a member's contract queue
  const openMemberQueue = useCallback(
    async (
      entry: {
        memberNo: string
        memberId: string
        initialContracts: IndexedContract[]
        officerFilterId: string | null
      },
      preferredContractNo?: string
    ) => {
      const reqId = ++queueReqSeqRef.current
      const initialSorted = sortContractsByNo(entry.initialContracts)

      setSelectedMemberNo(entry.memberNo)
      setSearchQuery('')
      setDropdownOpen(false)
      setProcessedContractIds(new Set())
      setMemberQueue(initialSorted)

      // Temporary optimistic selection before fresh DB check completes
      if (initialSorted.length > 0) {
        const exactMatch = preferredContractNo
          ? initialSorted.find(
              (c) => c.contract_no.toLowerCase() === preferredContractNo.toLowerCase()
            )
          : undefined
        const firstUnpaid = initialSorted.find((c) => c.unpaidDues.length > 0)
        const optimistic = exactMatch ?? firstUnpaid ?? initialSorted[0]
        setSelectedContractId(optimistic.id)
        applyContractFormDefaults(optimistic)
      } else {
        setSelectedContractId(null)
        applyContractFormDefaults(null)
      }

      setQueueSyncing(true)
      const { queue, paidTodaySet } = await fetchFreshMemberQueueState(
        entry.memberId,
        entry.officerFilterId
      )
      if (reqId !== queueReqSeqRef.current) return
      setQueueSyncing(false)

      setMemberQueue(queue)
      setPaidTodayContractIds(paidTodaySet)

      if (queue.length === 0) {
        setSelectedContractId(null)
        applyContractFormDefaults(null)
        return
      }

      // Pick first pending contract (has unpaid dues or has not paid in current business day)
      // unless user explicitly searched a specific contract_no that is in queue
      const exactSearched = preferredContractNo
        ? queue.find(
            (c) => c.contract_no.toLowerCase() === preferredContractNo.toLowerCase()
          )
        : undefined
      const firstPending = queue.find(
        (c) => c.unpaidDues.length > 0 || !paidTodaySet.has(c.id)
      )
      const chosen = exactSearched ?? firstPending ?? queue[0]
      setSelectedContractId(chosen.id)
      applyContractFormDefaults(chosen)
    },
    [applyContractFormDefaults, fetchFreshMemberQueueState]
  )

  // Fallback DB search when query is not in myContractIndexByMemberNo (e.g. contract under another officer)
  const handleDirectLookupFallback = useCallback(
    async (rawQuery: string) => {
      if (!user) return
      const q = rawQuery.trim()
      if (!q) return

      // 1) Try exact contract_no match across active contracts
      const { data: byContract } = await supabase
        .from('contracts')
        .select('*, member:members(*), loan_type:loan_types(*)')
        .eq('status', 'active')
        .ilike('contract_no', q)
        .limit(1)

      if (byContract && byContract.length > 0) {
        const matched = byContract[0] as Contract
        const mNo = String(matched.member?.member_no ?? '').trim()
        const officerFilter = isDevManager ? null : matched.officer_id
        await openMemberQueue(
          {
            memberNo: mNo || q,
            memberId: matched.member_id,
            initialContracts: [{ ...matched, unpaidDues: [] }],
            officerFilterId: officerFilter,
          },
          matched.contract_no
        )
        return
      }

      // 2) Try exact member_no match
      const { data: memberRow } = await supabase
        .from('members')
        .select('id, member_no')
        .eq('member_no', q)
        .maybeSingle()

      if (memberRow) {
        const { data: memberContracts } = await supabase
          .from('contracts')
          .select('*, member:members(*), loan_type:loan_types(*)')
          .eq('member_id', (memberRow as { id: string }).id)
          .eq('status', 'active')

        const list = (memberContracts ?? []) as Contract[]
        if (list.length > 0) {
          const ownContracts = list.filter((c) => c.officer_id === user.id)
          const targetOfficerId = isDevManager
            ? null
            : ownContracts.length > 0
            ? user.id
            : list[0].officer_id

          const filtered = targetOfficerId
            ? list.filter((c) => c.officer_id === targetOfficerId)
            : list

          await openMemberQueue({
            memberNo: (memberRow as { member_no: string }).member_no,
            memberId: (memberRow as { id: string }).id,
            initialContracts: filtered.map((c) => ({ ...c, unpaidDues: [] })),
            officerFilterId: targetOfficerId,
          })
          return
        }
      }

      setDropdownOpen(false)
      showError(`ไม่พบสัญญาของ "${q}"`)
    },
    [user, isDevManager, openMemberQueue, showError]
  )

  const handleSelectSearchEntry = useCallback(
    (entry: MemberSearchEntry) => {
      if (!user) return
      const rawTrimmed = searchQuery.trim().toLowerCase()
      const exactContractTyped = entry.contracts.find(
        (c) => c.contract_no.toLowerCase() === rawTrimmed
      )?.contract_no
      void openMemberQueue(
        {
          memberNo: entry.memberNo,
          memberId: entry.memberId,
          initialContracts: entry.contracts,
          officerFilterId: isDevManager ? null : user.id,
        },
        exactContractTyped
      )
    },
    [user, isDevManager, openMemberQueue, searchQuery]
  )

  const clearQueueAndFocusSearch = useCallback(() => {
    queueReqSeqRef.current += 1
    setSelectedMemberNo(null)
    setMemberQueue([])
    setSelectedContractId(null)
    setPaidTodayContractIds(new Set())
    setProcessedContractIds(new Set())
    setSelectedCount(0)
    setPrincipalInput('')
    setCashInput('')
    setSearchQuery('')
    setDropdownOpen(false)
    setConfirmResetOpen(false)
    setPosSuccessModal(null)
    setRiskConfirmModal(null)
    focusOmnibox()
  }, [focusOmnibox])

  // Switch contract manually within the current member's queue
  const handleSelectQueueContract = useCallback(
    (contract: IndexedContract) => {
      setSelectedContractId(contract.id)
      applyContractFormDefaults(contract)
    },
    [applyContractFormDefaults]
  )

  // Active contract & derived FIFO / Principal Gate variables
  const activeContract = useMemo<IndexedContract | null>(() => {
    if (memberQueue.length === 0) return null
    if (!selectedContractId) return memberQueue[0]
    return memberQueue.find((c) => c.id === selectedContractId) ?? memberQueue[0]
  }, [memberQueue, selectedContractId])

  const currentQueueIndex = useMemo(() => {
    if (!activeContract) return -1
    return memberQueue.findIndex((c) => c.id === activeContract.id)
  }, [activeContract, memberQueue])

  const unpaidDues = useMemo<LoanInterestDue[]>(
    () => activeContract?.unpaidDues ?? [],
    [activeContract]
  )

  const isCurrentPeriodDue = useCallback(
    (d: LoanInterestDue): boolean => {
      if (!activeBusinessDay) return false
      if (d.is_brought_forward) return false
      return (
        d.business_day_id === activeBusinessDay.id ||
        (d.period_year_be === activeBusinessDay.year_be &&
          d.period_month === activeBusinessDay.month)
      )
    },
    [activeBusinessDay]
  )

  const overdueCount = useMemo(
    () => unpaidDues.filter((d) => !isCurrentPeriodDue(d)).length,
    [unpaidDues, isCurrentPeriodDue]
  )
  const currentDue = useMemo(
    () => (unpaidDues.some(isCurrentPeriodDue) ? 1 : 0),
    [unpaidDues, isCurrentPeriodDue]
  )
  const totalDueCount = unpaidDues.length
  const selectedCount =
    totalDueCount === 0
      ? 0
      : Math.max(1, Math.min(totalDueCount, rawSelectedCount))

  const updateSelectedCount = useCallback(
    (nextVal: number) => {
      if (totalDueCount === 0) {
        setSelectedCount(0)
        return
      }
      const clamped = Math.max(1, Math.min(totalDueCount, nextVal))
      setSelectedCount(clamped)
      if (clamped < totalDueCount) {
        setPrincipalInput('')
      }
    },
    [totalDueCount]
  )

  const selectedDues = useMemo(
    () => unpaidDues.slice(0, selectedCount),
    [unpaidDues, selectedCount]
  )

  const interestAmount = useMemo(
    () => selectedDues.reduce((sum, d) => sum + Number(d.amount_due), 0),
    [selectedDues]
  )

  const canPayPrincipal = selectedCount === totalDueCount

  const remainingPrincipalBefore = Number(activeContract?.remaining_principal ?? 0)
  const monthlyInterestEstimate = activeContract
    ? calcMonthlyInterestCeil(
        remainingPrincipalBefore,
        Number(activeContract.interest_rate_percent)
      )
    : 0

  const rawPrincipalNumber =
    !canPayPrincipal || principalInput.trim() === '' ? 0 : Number(principalInput)
  const principalError = useMemo<string | null>(() => {
    if (!canPayPrincipal || principalInput.trim() === '') return null
    if (!Number.isFinite(rawPrincipalNumber) || rawPrincipalNumber < 0) {
      return 'ยอดเงินต้นต้องไม่ติดลบ'
    }
    if (rawPrincipalNumber > remainingPrincipalBefore) {
      return `เกินเงินต้นคงเหลือ (${formatBaht(remainingPrincipalBefore)})`
    }
    return null
  }, [canPayPrincipal, principalInput, rawPrincipalNumber, remainingPrincipalBefore])

  const principalPaid =
    canPayPrincipal && principalError === null ? rawPrincipalNumber : 0
  const remainingPrincipalAfter = Math.max(0, remainingPrincipalBefore - principalPaid)
  const totalPayable = interestAmount + principalPaid

  // Cash calculation
  const hasCashEntered = cashInput.trim() !== ''
  const parsedCash = hasCashEntered ? Number(cashInput) : 0
  const isCashValidNumber = Number.isFinite(parsedCash) && parsedCash >= 0
  const isCashSufficient =
    hasCashEntered && isCashValidNumber && parsedCash >= totalPayable && totalPayable > 0
  const cashShortfall =
    hasCashEntered && isCashValidNumber && parsedCash < totalPayable
      ? totalPayable - parsedCash
      : 0
  const changeAmount = isCashSufficient ? parsedCash - totalPayable : 0

  const smartCashButtons = useMemo(
    () => getSmartCashOptions(totalPayable),
    [totalPayable]
  )

  // Ownership & Guardrails
  const canManageContract = Boolean(
    user &&
      activeContract &&
      activeContract.status === 'active' &&
      (activeContract.officer_id === user.id || isDevManager)
  )
  const isWrongOfficer = Boolean(
    user && activeContract && activeContract.officer_id !== user.id && !isDevManager
  )
  const hasActiveBillInCurrentDay = Boolean(
    activeContract && paidTodayContractIds.has(activeContract.id)
  )

  const canSubmitPayment = Boolean(
    isBusinessDayOpen &&
      activeContract &&
      activeContract.status === 'active' &&
      canManageContract &&
      principalError === null &&
      totalPayable > 0 &&
      isCashSufficient &&
      !submitting
  )

  // Execute RPC record_loan_payment
  const executeRecordPayment = useCallback(async () => {
    if (!activeContract || !activeBusinessDay || !user || submitting) return

    setRiskConfirmModal(null)
    setSubmitting(true)
    showLoading('กำลังบันทึก...')

    const targetContractId = activeContract.id
    const targetContractNo = activeContract.contract_no
    const targetMemberId = activeContract.member_id
    const targetMemberNo =
      String(activeContract.member?.member_no ?? selectedMemberNo ?? '').trim()
    const targetMemberName = `${activeContract.member?.prefix || ''}${
      activeContract.member?.full_name || ''
    }`.trim()
    const targetLoanType = loanTypeLabel(activeContract.loan_type_code)
    const cutPeriods = selectedDues.map((d) =>
      formatPeriodLabel(d.period_year_be, d.period_month)
    )
    const snapInterestPaid = interestAmount
    const snapInterestMonths = selectedCount
    const snapPrincipalPaid = canPayPrincipal ? principalPaid : 0
    const snapTotalPaid = snapInterestPaid + snapPrincipalPaid
    const snapRemainingUnpaid = Math.max(0, totalDueCount - selectedCount)
    const snapRemainingPrincipal = Math.max(
      0,
      remainingPrincipalBefore - snapPrincipalPaid
    )
    const snapCashReceived = parsedCash
    const snapChangeAmount = Math.max(0, parsedCash - snapTotalPaid)
    const snapBusinessPeriod = formatPeriodLabel(
      activeBusinessDay.year_be,
      activeBusinessDay.month
    )

    const { data: paymentId, error } = await supabase.rpc('record_loan_payment', {
      p_contract_id: targetContractId,
      p_interest_months: snapInterestMonths,
      p_principal_paid: snapPrincipalPaid,
      p_notes: '',
    })

    if (error) {
      setSubmitting(false)
      showError(error.message)
      return
    }

    const rawPaymentId = String(paymentId ?? '')
    const refNo = formatReceiptRefNo(rawPaymentId, 'LP')
    const receipt: LoanReceiptData = {
      kind: 'loan',
      refNo,
      paidAt: new Date().toISOString(),
      businessPeriodLabel: snapBusinessPeriod,
      memberNo: targetMemberNo,
      memberName: targetMemberName,
      contractNo: targetContractNo,
      loanTypeName: targetLoanType,
      paidPeriods: cutPeriods,
      interestMonthsPaid: snapInterestMonths,
      interestPaid: snapInterestPaid,
      principalPaid: snapPrincipalPaid,
      remainingUnpaidCount: snapRemainingUnpaid,
      remainingPrincipal: snapRemainingPrincipal,
      totalPaid: snapTotalPaid,
      cashReceived: snapCashReceived,
      changeAmount: snapChangeAmount,
      officerName: officerDisplayName,
      isReprint: false,
    }

    if (rawPaymentId) {
      sessionReceiptsRef.current.set(rawPaymentId, receipt)
    }

    const nextProcessed = new Set(processedContractIds)
    nextProcessed.add(targetContractId)
    setProcessedContractIds(nextProcessed)

    const officerFilter = isDevManager ? null : activeContract.officer_id
    const [{ queue: updatedQueue, paidTodaySet: updatedPaidToday }] = await Promise.all([
      fetchFreshMemberQueueState(targetMemberId, officerFilter, memberQueue),
      refreshMyContractIndex(),
      loadRecentPayments(),
    ])

    updatedPaidToday.add(targetContractId)
    setMemberQueue(updatedQueue)
    setPaidTodayContractIds(updatedPaidToday)

    // Compute nextPendingContract without looping back to already processed contracts
    const curIdx = updatedQueue.findIndex((c) => c.id === targetContractId)
    const orderedCandidates =
      curIdx >= 0
        ? [...updatedQueue.slice(curIdx + 1), ...updatedQueue.slice(0, curIdx)]
        : updatedQueue

    const isPending = (c: IndexedContract) =>
      !nextProcessed.has(c.id) &&
      c.status === 'active' &&
      (c.unpaidDues.length > 0 || !updatedPaidToday.has(c.id))

    const pendingList = orderedCandidates.filter(isPending)
    const nextPending = pendingList[0] ?? null
    const doneCount = updatedQueue.length - pendingList.length

    closeFeedback()
    setSubmitting(false)

    setPosSuccessModal({
      receipt,
      changeAmount: snapChangeAmount,
      nextPendingContract: nextPending,
      remainingPendingCount: pendingList.length,
      doneCount,
      totalQueueCount: updatedQueue.length,
    })

    if (autoPrint) {
      printReceipt(receipt)
    }
  }, [
    activeContract,
    activeBusinessDay,
    user,
    submitting,
    showLoading,
    selectedMemberNo,
    selectedDues,
    interestAmount,
    selectedCount,
    canPayPrincipal,
    principalPaid,
    totalDueCount,
    remainingPrincipalBefore,
    parsedCash,
    officerDisplayName,
    processedContractIds,
    isDevManager,
    fetchFreshMemberQueueState,
    memberQueue,
    refreshMyContractIndex,
    loadRecentPayments,
    closeFeedback,
    autoPrint,
    showError,
  ])

  // Validate & check risk guardrails before executing RPC
  const handleAttemptSubmit = useCallback(() => {
    if (submitting) return
    if (!isBusinessDayOpen || !activeBusinessDay) {
      showError('ยังไม่เปิดรอบวันทำการ')
      return
    }
    if (!activeContract) return
    if (!canManageContract) {
      showError('ไม่ใช่ผู้ดูแลสัญญา')
      return
    }
    if (principalError) {
      showError(principalError)
      return
    }
    if (totalPayable <= 0) {
      showError('ยอดชำระรวมต้องมากกว่า 0 บาท')
      return
    }
    if (!isCashSufficient) {
      cashInputRef.current?.focus()
      cashInputRef.current?.select()
      return
    }

    const isFullPayoff =
      canPayPrincipal &&
      principalPaid > 0 &&
      principalPaid === remainingPrincipalBefore
    const isDuplicateInRound = hasActiveBillInCurrentDay

    if (isFullPayoff || isDuplicateInRound) {
      const borrowerLabel = `#${
        activeContract.member?.member_no ?? selectedMemberNo ?? ''
      } ${activeContract.member?.prefix || ''}${
        activeContract.member?.full_name || ''
      }`.trim()
      setRiskConfirmModal({
        isFullPayoff,
        isDuplicateInRound,
        borrowerLabel,
        contractNo: activeContract.contract_no,
        netTotal: totalPayable,
      })
      return
    }

    void executeRecordPayment()
  }, [
    submitting,
    isBusinessDayOpen,
    activeBusinessDay,
    activeContract,
    canManageContract,
    principalError,
    totalPayable,
    isCashSufficient,
    canPayPrincipal,
    principalPaid,
    remainingPrincipalBefore,
    hasActiveBillInCurrentDay,
    selectedMemberNo,
    showError,
    executeRecordPayment,
  ])

  // Advance to next pending contract in member queue
  const handleAdvanceToNextContract = useCallback(() => {
    if (!posSuccessModal?.nextPendingContract) {
      clearQueueAndFocusSearch()
      return
    }
    const next = posSuccessModal.nextPendingContract
    setPosSuccessModal(null)
    setSelectedContractId(next.id)
    applyContractFormDefaults(next)
    window.requestAnimationFrame(() => {
      cashInputRef.current?.focus()
    })
  }, [posSuccessModal, clearQueueAndFocusSearch, applyContractFormDefaults])

  // Reprint from Recent Strip
  const handleReprintRecent = useCallback(
    async (payment: RecentLoanPayment) => {
      // If recorded in this browser session, use cached receipt; otherwise build from DB history (hiding cash/change)
      const cached = sessionReceiptsRef.current.get(payment.id)
      if (cached) {
        printReceipt({
          ...cached,
          cashReceived: null,
          changeAmount: null,
          isReprint: true,
        })
        return
      }

      let paidPeriods: string[] = []
      if (Array.isArray(payment.paid_due_ids) && payment.paid_due_ids.length > 0) {
        const { data: duesData } = await supabase
          .from('loan_interest_dues')
          .select('period_year_be, period_month')
          .in('id', payment.paid_due_ids)
          .order('period_year_be', { ascending: true })
          .order('period_month', { ascending: true })
        paidPeriods = (
          (duesData ?? []) as { period_year_be: number; period_month: number }[]
        ).map((d) => formatPeriodLabel(d.period_year_be, d.period_month))
      }

      const [{ count: unpaidRemaining }, { data: contractFresh }, officerRes] =
        await Promise.all([
          supabase
            .from('loan_interest_dues')
            .select('id', { count: 'exact', head: true })
            .eq('contract_id', payment.contract_id)
            .eq('status', 'unpaid'),
          supabase
            .from('contracts')
            .select('contract_no, loan_type_code, remaining_principal')
            .eq('id', payment.contract_id)
            .maybeSingle(),
          payment.officer_id === user?.id
            ? Promise.resolve({ data: null })
            : supabase
                .from('profiles')
                .select('prefix, full_name')
                .eq('id', payment.officer_id)
                .maybeSingle(),
        ])

      const officerProf = officerRes.data as {
        prefix?: string
        full_name?: string
      } | null
      const resolvedOfficerName =
        payment.officer_id === user?.id
          ? officerDisplayName
          : `${officerProf?.prefix || ''}${officerProf?.full_name || ''}`.trim() ||
            officerDisplayName

      const cInfo = (contractFresh as Pick<
        Contract,
        'contract_no' | 'loan_type_code' | 'remaining_principal'
      > | null) ?? payment.contract

      const memberNo = String(payment.member?.member_no ?? '').trim()
      const memberName = `${payment.member?.prefix || ''}${
        payment.member?.full_name || ''
      }`.trim()
      const businessPeriodLabel = activeBusinessDay
        ? formatPeriodLabel(activeBusinessDay.year_be, activeBusinessDay.month)
        : '-'

      const historyReceipt: LoanReceiptData = {
        kind: 'loan',
        refNo: formatReceiptRefNo(payment.id, 'LP'),
        paidAt: payment.created_at || payment.payment_date,
        businessPeriodLabel,
        memberNo,
        memberName,
        contractNo: cInfo?.contract_no ?? '-',
        loanTypeName: cInfo?.loan_type_code
          ? loanTypeLabel(cInfo.loan_type_code)
          : undefined,
        paidPeriods,
        interestMonthsPaid: Number(payment.interest_months_paid ?? 0),
        interestPaid: Number(payment.interest_paid ?? 0),
        principalPaid: Number(payment.principal_paid ?? 0),
        remainingUnpaidCount: unpaidRemaining ?? 0,
        remainingPrincipal: Number(cInfo?.remaining_principal ?? 0),
        totalPaid: Number(payment.total_paid ?? 0),
        cashReceived: null,
        changeAmount: null,
        officerName: resolvedOfficerName,
        isReprint: true,
      }

      printReceipt(historyReceipt)
    },
    [user, officerDisplayName, activeBusinessDay]
  )

  // Request Escape / Reset queue (prompts only if principal or cash has unsaved input)
  const handleEscapeResetRequest = useCallback(() => {
    if (dropdownOpen) {
      setDropdownOpen(false)
      return
    }
    const hasUnsavedAmounts =
      (canPayPrincipal && principalInput.trim() !== '') ||
      cashInput.trim() !== ''
    if (activeContract && hasUnsavedAmounts) {
      setConfirmResetOpen(true)
      return
    }
    clearQueueAndFocusSearch()
  }, [
    dropdownOpen,
    canPayPrincipal,
    principalInput,
    cashInput,
    activeContract,
    clearQueueAndFocusSearch,
  ])

  // Global POS Keyboard Shortcuts (strictly isolated when any modal is open)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 1) Block all POS shortcuts if FeedbackModal or VoidRequestModal is open or while submitting
      if (isFeedbackOpen || Boolean(voidTarget) || submitting) {
        return
      }

      // 2) POS Success Modal keyboard controls
      if (posSuccessModal) {
        if (e.key === 'p' || e.key === 'P' || e.code === 'KeyP') {
          e.preventDefault()
          printReceipt(posSuccessModal.receipt)
          return
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          if (posSuccessModal.nextPendingContract) {
            handleAdvanceToNextContract()
          } else {
            clearQueueAndFocusSearch()
          }
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          clearQueueAndFocusSearch()
          return
        }
        return
      }

      // 3) Risk Confirmation Modal keyboard controls
      if (riskConfirmModal) {
        if (e.key === 'Enter' || e.key === 'F9') {
          e.preventDefault()
          void executeRecordPayment()
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          setRiskConfirmModal(null)
          return
        }
        return
      }

      // 4) Reset Confirmation Modal keyboard controls
      if (confirmResetOpen) {
        if (e.key === 'Enter') {
          e.preventDefault()
          clearQueueAndFocusSearch()
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          setConfirmResetOpen(false)
          return
        }
        return
      }

      // 5) Main POS Workspace shortcuts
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

      if (e.key === 'F4') {
        e.preventDefault()
        if (activeContract) {
          cashInputRef.current?.focus()
          cashInputRef.current?.select()
        }
        return
      }

      if (e.key === 'F6') {
        e.preventDefault()
        if (activeContract && canPayPrincipal) {
          principalInputRef.current?.focus()
          principalInputRef.current?.select()
        }
        return
      }

      if (e.key === 'F7') {
        e.preventDefault()
        if (activeContract && totalDueCount > 0) {
          updateSelectedCount(totalDueCount)
        }
        return
      }

      if (e.key === 'F8') {
        e.preventDefault()
        if (activeContract && totalPayable > 0) {
          setCashInput(String(totalPayable))
        }
        return
      }

      if (e.key === 'F9') {
        e.preventDefault()
        handleAttemptSubmit()
        return
      }

      if (e.key === 'Escape') {
        e.preventDefault()
        handleEscapeResetRequest()
        return
      }

      // Outside inputs: ArrowUp/ArrowDown or +/- adjusts selectedCount
      if (!isEditable && activeContract && totalDueCount > 0) {
        if (e.key === 'ArrowUp' || e.key === '+' || e.code === 'NumpadAdd') {
          e.preventDefault()
          updateSelectedCount(selectedCount + 1)
          return
        }
        if (e.key === 'ArrowDown' || e.key === '-' || e.code === 'NumpadSubtract') {
          e.preventDefault()
          updateSelectedCount(selectedCount - 1)
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    isFeedbackOpen,
    voidTarget,
    submitting,
    posSuccessModal,
    riskConfirmModal,
    confirmResetOpen,
    activeContract,
    canPayPrincipal,
    totalDueCount,
    totalPayable,
    selectedCount,
    focusOmnibox,
    updateSelectedCount,
    handleAttemptSubmit,
    handleEscapeResetRequest,
    handleAdvanceToNextContract,
    clearQueueAndFocusSearch,
    executeRecordPayment,
  ])

  // Omnibox input keyboard handler (ArrowUp / ArrowDown / Enter)
  const handleOmniboxKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!dropdownOpen) {
        setDropdownOpen(true)
        setHighlightedIdx(0)
      } else if (filteredEntries.length > 0) {
        setHighlightedIdx((prev) => (prev + 1) % filteredEntries.length)
      }
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (!dropdownOpen) {
        setDropdownOpen(true)
        setHighlightedIdx(0)
      } else if (filteredEntries.length > 0) {
        setHighlightedIdx(
          (prev) => (prev - 1 + filteredEntries.length) % filteredEntries.length
        )
      }
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      const picked = filteredEntries[highlightedIdx] ?? filteredEntries[0]
      if (picked && (dropdownOpen || searchQuery.trim() !== '')) {
        handleSelectSearchEntry(picked)
      } else if (searchQuery.trim() !== '') {
        void handleDirectLookupFallback(searchQuery)
      }
    }
  }

  if (!myIndexLoaded) {
    return <Spinner label="กำลังโหลดข้อมูลสัญญา..." />
  }

  return (
    <div className="no-print flex flex-col gap-2.5 lg:-mt-2 lg:-mb-10 lg:h-[calc(100vh-2.25rem)] lg:overflow-hidden">
      {/* 1. POS Header Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        {/* Omnibox Search */}
        <div ref={searchContainerRef} className="relative min-w-[240px] flex-1">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#64748B]" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              aria-label="ค้นหาสมาชิกหรือเลขสัญญา"
              placeholder="รหัสสมาชิก / เลขสัญญา / ชื่อ"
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

          {/* Omnibox Dropdown */}
          {dropdownOpen && (
            <div
              role="listbox"
              className="absolute right-0 left-0 z-40 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-[#CBD5E1] bg-white py-1 shadow-xl"
            >
              {filteredEntries.length === 0 ? (
                <div className="flex items-center justify-between px-3.5 py-2.5 text-xs text-[#64748B]">
                  <span>ไม่พบในรายชื่อที่ดูแล</span>
                  {searchQuery.trim() !== '' && (
                    <button
                      type="button"
                      onClick={() => void handleDirectLookupFallback(searchQuery)}
                      className="rounded-md bg-[#EFF6FF] px-2.5 py-1 font-semibold text-[#1E3A8A] hover:bg-blue-100"
                    >
                      ค้นทั้งระบบ (Enter)
                    </button>
                  )}
                </div>
              ) : (
                filteredEntries.map((entry, idx) => {
                  const isHighlighted = idx === highlightedIdx
                  const totalUnpaidAcross = entry.contracts.reduce(
                    (s, c) => s + c.unpaidDues.length,
                    0
                  )
                  return (
                    <button
                      key={entry.memberNo}
                      type="button"
                      role="option"
                      aria-selected={isHighlighted}
                      onMouseEnter={() => setHighlightedIdx(idx)}
                      onClick={() => handleSelectSearchEntry(entry)}
                      className={`flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-sm transition-colors ${
                        isHighlighted ? 'bg-[#EFF6FF] text-[#0F172A]' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 rounded bg-[#0F172A] px-2 py-0.5 font-mono text-xs font-bold text-white tabular-nums">
                          #{entry.memberNo}
                        </span>
                        <span className="truncate font-semibold text-[#0F172A]">
                          {entry.fullName || '-'}
                        </span>
                        <span className="hidden truncate font-mono text-xs text-[#64748B] sm:inline">
                          {entry.matchedContractNo ??
                            entry.contracts.map((c) => c.contract_no).join(', ')}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                        {entry.contracts.length > 1 && (
                          <Badge variant="blue">{entry.contracts.length} สัญญา</Badge>
                        )}
                        {totalUnpaidAcross > 0 ? (
                          <Badge variant={totalUnpaidAcross > entry.contracts.length ? 'red' : 'gold'}>
                            ค้าง {totalUnpaidAcross}
                          </Badge>
                        ) : (
                          <Badge variant="green">ปกติ</Badge>
                        )}
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          )}
        </div>

        {/* Business Day Period Badge + Auto-Print Toggle */}
        <div className="flex shrink-0 items-center gap-2.5">
          {isBusinessDayOpen && activeBusinessDay ? (
            <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-bold text-emerald-800">
              <CalendarClock className="h-4 w-4 text-emerald-600" />
              รอบ {formatPeriodLabel(activeBusinessDay.year_be, activeBusinessDay.month)}
            </span>
          ) : (
            <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-bold text-red-700">
              <AlertTriangle className="h-4 w-4 text-red-600" />
              ยังไม่เปิดรอบวันทำการ
            </span>
          )}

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
        </div>
      </div>

      {/* 2. Main Split POS Workspace (~62% Left / ~38% Right) */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,62fr)_minmax(0,38fr)]">
        {/* LEFT COLUMN (~62%) */}
        <div className="flex min-h-0 flex-col gap-2.5">
          {!activeContract ? (
            <div className="flex min-h-[220px] flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[#CBD5E1] bg-white/80 p-6 text-center">
              <div className="mb-2.5 flex h-11 w-11 items-center justify-center rounded-full bg-[#EFF6FF] text-[#1E3A8A]">
                <Banknote className="h-5 w-5" />
              </div>
              <p className="text-sm font-bold text-[#0F172A]">
                {selectedMemberNo
                  ? `ไม่พบสัญญา #${selectedMemberNo}`
                  : 'ค้นหาสมาชิก (F2)'}
              </p>
            </div>
          ) : (
            <>
              {/* Identity Strip + Multi-Contract Strip */}
              <div className="shrink-0 rounded-xl border border-[#E2E8F0] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[#0F172A] px-2 py-0.5 font-mono text-xs font-bold text-white tabular-nums">
                      #{activeContract.member?.member_no ?? selectedMemberNo}
                    </span>
                    <h1 className="truncate text-base font-bold text-[#0F172A]">
                      {activeContract.member?.prefix || ''}
                      {activeContract.member?.full_name || '-'}
                    </h1>
                    {hasActiveBillInCurrentDay && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-900">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
                        มีบิลรอบนี้แล้ว
                      </span>
                    )}
                    {isWrongOfficer && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-red-300 bg-red-100 px-2.5 py-0.5 text-xs font-bold text-red-800">
                        <Lock className="h-3.5 w-3.5" />
                        ไม่ใช่ผู้ดูแลสัญญา
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                    {overdueCount > 0 && currentDue > 0 ? (
                      <Badge variant="red">
                        ค้าง {overdueCount} + งวดนี้ {currentDue}
                      </Badge>
                    ) : overdueCount > 0 ? (
                      <Badge variant="red">ค้าง {overdueCount} ครั้ง</Badge>
                    ) : currentDue > 0 ? (
                      <Badge variant="gold">งวดนี้ 1 ครั้ง</Badge>
                    ) : (
                      <Badge variant="green">ไม่ค้างดอกเบี้ย</Badge>
                    )}
                    <button
                      type="button"
                      onClick={handleEscapeResetRequest}
                      aria-label="ล้างหน้าจอ (Esc)"
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-[#CBD5E1] bg-slate-50 px-2 text-[11px] font-semibold text-[#475569] transition-colors hover:bg-slate-100 hover:text-[#0F172A]"
                    >
                      <span>ล้างคิว</span>
                      <kbd className="font-mono text-[10px]">Esc</kbd>
                    </button>
                  </div>
                </div>

                {/* Contract Metrics Row */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-100 pt-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-sm font-bold text-[#1E3A8A] tabular-nums">
                      {activeContract.contract_no}
                    </span>
                    <Badge variant="neutral">
                      {loanTypeLabel(activeContract.loan_type_code)}
                    </Badge>
                    {queueSyncing && (
                      <span className="text-[11px] text-[#64748B]">ซิงก์...</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-4 tabular-nums">
                    <div>
                      <span className="text-[#64748B]">เงินต้นคงเหลือ </span>
                      <span className="text-sm font-bold text-[#0F172A]">
                        {formatBahtUnit(remainingPrincipalBefore)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#64748B]">ดอก/ครั้ง </span>
                      <span className="text-sm font-bold text-[#A16207]">
                        {formatBaht(monthlyInterestEstimate)} ฿
                      </span>
                      <span className="ml-1 text-[11px] text-[#64748B]">
                        ({activeContract.interest_rate_percent}%)
                      </span>
                    </div>
                  </div>
                </div>

                {/* Multi-Contract Queue Strip (when > 1 contract) */}
                {memberQueue.length > 1 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#E2E8F0] pt-2.5">
                    <span className="mr-1 rounded bg-slate-100 px-2 py-1 text-xs font-bold text-[#0F172A] tabular-nums">
                      สัญญา {currentQueueIndex + 1}/{memberQueue.length}
                    </span>
                    {memberQueue.map((c) => {
                      const isCurrent = c.id === activeContract.id
                      const isDone =
                        processedContractIds.has(c.id) ||
                        paidTodayContractIds.has(c.id) ||
                        c.status === 'paid_off'
                      const dueCnt = c.unpaidDues.length

                      return (
                        <button
                          key={c.id}
                          type="button"
                          title={
                            isCurrent
                              ? 'กำลังทำ'
                              : isDone
                              ? 'จ่ายรอบนี้แล้ว'
                              : `ค้าง ${dueCnt}`
                          }
                          onClick={() => handleSelectQueueContract(c)}
                          className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors tabular-nums ${
                            isCurrent
                              ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white shadow-xs'
                              : isDone
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                              : dueCnt > 0
                              ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                              : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-slate-50'
                          }`}
                        >
                          {isCurrent ? (
                            <Circle className="h-2.5 w-2.5 fill-current" />
                          ) : isDone ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : null}
                          <span className="font-mono">{c.contract_no}</span>
                          {isCurrent && isDone ? (
                            <Check className="h-3.5 w-3.5 text-emerald-300" />
                          ) : !isDone && dueCnt > 0 ? (
                            <span
                              className={`rounded px-1 text-[10px] ${
                                isCurrent
                                  ? 'bg-white/20 text-white'
                                  : 'bg-amber-200/70 text-amber-950'
                              }`}
                            >
                              ค้าง {dueCnt}
                            </span>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Section 1: FIFO Interest */}
              <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-[#E2E8F0] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-[#0F172A]">1. ดอกเบี้ย</span>
                    {totalDueCount > 0 && (
                      <span className="text-xs font-medium text-[#64748B] tabular-nums">
                        ({selectedCount}/{totalDueCount} ครั้ง)
                      </span>
                    )}
                  </div>
                  <div className="text-base font-bold text-[#1E3A8A] tabular-nums">
                    {formatBahtUnit(interestAmount)}
                  </div>
                </div>

                {totalDueCount > 0 ? (
                  <>
                    {/* Stepper + Number Shortcuts + F7 All Button */}
                    <div className="mt-2.5 flex shrink-0 flex-wrap items-center gap-2">
                      <div className="inline-flex items-center rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] p-0.5">
                        <button
                          type="button"
                          aria-label="ลดจำนวนงวดดอกเบี้ย"
                          disabled={selectedCount <= 1}
                          onClick={() => updateSelectedCount(selectedCount - 1)}
                          className="flex h-8 w-8 items-center justify-center rounded-md text-[#0F172A] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                        <span className="min-w-[40px] text-center text-sm font-bold text-[#0F172A] tabular-nums">
                          {selectedCount}
                        </span>
                        <button
                          type="button"
                          aria-label="เพิ่มจำนวนงวดดอกเบี้ย"
                          disabled={selectedCount >= totalDueCount}
                          onClick={() => updateSelectedCount(selectedCount + 1)}
                          className="flex h-8 w-8 items-center justify-center rounded-md text-[#0F172A] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>

                      {totalDueCount <= 5 && (
                        <div className="flex items-center gap-1">
                          {Array.from({ length: totalDueCount }, (_, i) => i + 1).map(
                            (num) => (
                              <button
                                key={num}
                                type="button"
                                onClick={() => updateSelectedCount(num)}
                                className={`h-8 min-w-[34px] rounded-lg border px-2 text-xs font-bold transition-colors tabular-nums ${
                                  selectedCount === num
                                    ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                                    : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-slate-50'
                                }`}
                              >
                                {num}
                              </button>
                            )
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => updateSelectedCount(totalDueCount)}
                        className={`ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-bold transition-colors tabular-nums ${
                          selectedCount === totalDueCount
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-[#1E3A8A] bg-[#EFF6FF] text-[#1E3A8A] hover:bg-blue-100'
                        }`}
                      >
                        <span>ครบ {totalDueCount} ครั้ง</span>
                        <kbd className="rounded bg-black/15 px-1.5 py-0.5 font-mono text-[10px]">
                          F7
                        </kbd>
                      </button>
                    </div>

                    {/* Real-time FIFO Period List */}
                    <div className="mt-2.5 min-h-0 flex-1 overflow-y-auto pr-0.5">
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {unpaidDues.map((due, idx) => {
                          const isCut = idx < selectedCount
                          const isCurrent = isCurrentPeriodDue(due)
                          return (
                            <button
                              key={due.id}
                              type="button"
                              onClick={() => updateSelectedCount(idx + 1)}
                              className={`flex items-center justify-between rounded-lg border px-3 py-1.5 text-left text-xs transition-colors tabular-nums ${
                                isCut
                                  ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                                  : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:border-[#CBD5E1]'
                              }`}
                            >
                              <span className="flex items-center gap-1.5 font-medium">
                                {isCut ? (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                                ) : (
                                  <span className="inline-block w-3.5 text-center text-[11px] opacity-70">
                                    {idx + 1}.
                                  </span>
                                )}
                                <span>
                                  {formatPeriodLabel(due.period_year_be, due.period_month)}
                                </span>
                                {!isCurrent && (
                                  <span
                                    className={`rounded px-1 text-[10px] ${
                                      isCut
                                        ? 'bg-white/20 text-amber-200'
                                        : 'bg-red-100 text-red-700'
                                    }`}
                                  >
                                    ค้าง
                                  </span>
                                )}
                              </span>
                              <span className="font-bold">
                                {formatBaht(due.amount_due)} ฿
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="mt-2 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    <span>ไม่ค้างดอกเบี้ย</span>
                  </div>
                )}
              </div>

              {/* Section 2: Principal Gate */}
              <div className="shrink-0 rounded-xl border border-[#E2E8F0] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-[#0F172A]">2. เงินต้น</span>
                    <kbd className="rounded border border-[#CBD5E1] bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#475569]">
                      F6
                    </kbd>
                  </div>

                  {!canPayPrincipal ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-900 tabular-nums">
                      <Lock className="h-3 w-3" />
                      จ่ายครบ {totalDueCount} ครั้งก่อน
                    </span>
                  ) : (
                    <div className="text-xs tabular-nums">
                      <span className="text-[#64748B]">คงเหลือหลังตัด </span>
                      <span
                        className={`text-sm font-bold ${
                          remainingPrincipalAfter === 0 && remainingPrincipalBefore > 0
                            ? 'text-emerald-700'
                            : 'text-[#0F172A]'
                        }`}
                      >
                        {formatBahtUnit(remainingPrincipalAfter)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="mt-2 flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      ref={principalInputRef}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={remainingPrincipalBefore}
                      step="any"
                      disabled={!canPayPrincipal || activeContract.status !== 'active'}
                      placeholder={canPayPrincipal ? '0' : ''}
                      value={canPayPrincipal ? principalInput : ''}
                      onChange={(e) => setPrincipalInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          cashInputRef.current?.focus()
                          cashInputRef.current?.select()
                        }
                      }}
                      className={`h-10 w-full rounded-lg border px-3 text-right text-base font-bold text-[#0F172A] transition-colors tabular-nums focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 ${
                        principalError
                          ? 'border-red-500 bg-white focus:ring-red-500/20'
                          : 'border-[#CBD5E1] bg-white focus:border-[#1E3A8A] focus:ring-[#1E3A8A]/15'
                      }`}
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!canPayPrincipal || remainingPrincipalBefore <= 0}
                    onClick={() => setPrincipalInput(String(remainingPrincipalBefore))}
                    className="h-10 shrink-0 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs font-bold text-[#0F172A] transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    ปิดยอดเต็ม
                  </button>
                </div>

                {principalError && (
                  <p className="mt-1 text-xs font-semibold text-red-600 tabular-nums">
                    {principalError}
                  </p>
                )}
              </div>
            </>
          )}

          {/* Recent Strip: 3 Latest Bills in Current Business Day */}
          <div className="shrink-0 rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-bold text-[#0F172A]">
                3 บิลล่าสุดรอบนี้
              </span>
              <span className="text-[11px] font-medium text-[#64748B] tabular-nums">
                {recentPayments.length} รายการ
              </span>
            </div>

            {recentPayments.length === 0 ? (
              <p className="py-1 text-xs text-[#64748B]">ยังไม่มีรายการในรอบนี้</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentPayments.map((p) => {
                  const isVoided = p.status === 'voided'
                  const isPendingVoid = pendingVoidPaymentIds.has(p.id)
                  const shortRef = formatReceiptRefNo(p.id, 'LP')
                  const mLabel = `#${p.member?.member_no ?? '-'} ${
                    p.member?.prefix || ''
                  }${p.member?.full_name || ''}`.trim()

                  return (
                    <div
                      key={p.id}
                      className={`flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs ${
                        isVoided ? 'opacity-60' : ''
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 font-mono text-[11px] font-semibold text-[#64748B] tabular-nums">
                          {shortRef} • {formatTimeHHMM(p.created_at)}
                        </span>
                        <span
                          className={`truncate font-semibold text-[#0F172A] ${
                            isVoided ? 'line-through' : ''
                          }`}
                        >
                          {mLabel}
                        </span>
                        <span className="shrink-0 font-mono font-semibold text-[#1E3A8A] tabular-nums">
                          {p.contract?.contract_no ?? '-'}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                        <span
                          className={`mr-1 font-bold text-[#0F172A] ${
                            isVoided ? 'line-through' : ''
                          }`}
                        >
                          {formatBaht(p.total_paid)} ฿
                        </span>
                        {!isVoided && (
                          <button
                            type="button"
                            onClick={() => void handleReprintRecent(p)}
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
                            onClick={() => setVoidTarget(p)}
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
          {/* Top: Net Total & Sub-breakdown */}
          <div className="rounded-xl bg-[#0F172A] p-4 text-white">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold text-slate-300">ยอดรวมสุทธิ</span>
              <div className="text-right tabular-nums">
                <span className="text-3xl font-bold tracking-tight text-amber-300 sm:text-4xl">
                  {formatBaht(totalPayable, !Number.isInteger(totalPayable))}
                </span>
                <span className="ml-1.5 text-sm font-semibold text-slate-300">บาท</span>
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-white/15 pt-2.5 text-xs text-slate-300 tabular-nums">
              <span>
                ดอกเบี้ย:{' '}
                <strong className="text-white">{formatBaht(interestAmount)} ฿</strong>
              </span>
              <span>
                เงินต้น:{' '}
                <strong className="text-white">{formatBaht(principalPaid)} ฿</strong>
              </span>
            </div>
          </div>

          {/* Middle: Cash Received (F4) + Smart Thai Banknotes */}
          <div className="flex flex-1 flex-col justify-center gap-3">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="pos-cash-input"
                  className="text-xs font-bold text-[#0F172A]"
                >
                  รับเงินสด
                </label>
                <kbd className="rounded border border-[#CBD5E1] bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#475569]">
                  F4
                </kbd>
              </div>
              <input
                id="pos-cash-input"
                ref={cashInputRef}
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                disabled={!activeContract || totalPayable <= 0}
                placeholder="0"
                value={cashInput}
                onChange={(e) => setCashInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    // Explicitly prevent accidental submit via Enter; F9 is required
                    e.preventDefault()
                  }
                }}
                className="h-13 w-full rounded-xl border-2 border-[#CBD5E1] bg-[#F8FAFC] px-4 text-right text-2xl font-bold text-[#0F172A] transition-colors tabular-nums focus:border-[#1E3A8A] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/15 disabled:cursor-not-allowed disabled:opacity-50"
              />

              {/* Smart Rounding Thai Banknote Buttons */}
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={!activeContract || totalPayable <= 0}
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
                    disabled={!activeContract || totalPayable <= 0}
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
                      {formatBaht(changeAmount, !Number.isInteger(changeAmount))}
                    </span>
                    <span className="ml-1.5 text-xs font-bold text-emerald-700">บาท</span>
                  </div>
                ) : (
                  <span className="text-2xl font-bold text-slate-400 tabular-nums">-</span>
                )}
              </div>
            </div>
          </div>

          {/* Bottom: Primary POS Submit Button (F9) */}
          <button
            type="button"
            disabled={!canSubmitPayment}
            onClick={handleAttemptSubmit}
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

      {/* Risk Confirmation Modal (Full Payoff or Duplicate Bill in Current Round) */}
      <Modal
        open={Boolean(riskConfirmModal)}
        onClose={() => setRiskConfirmModal(null)}
        title="ยืนยันการรับชำระ"
        maxWidth="max-w-md"
      >
        {riskConfirmModal && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {riskConfirmModal.isFullPayoff && (
                <Badge variant="gold">ปิดบัญชีเงินกู้</Badge>
              )}
              {riskConfirmModal.isDuplicateInRound && (
                <Badge variant="red">มีบิลซ้ำในรอบเดียวกัน</Badge>
              )}
            </div>

            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm">
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">ผู้กู้</span>
                <span className="font-bold text-[#0F172A]">
                  {riskConfirmModal.borrowerLabel}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">เลขสัญญา</span>
                <span className="font-mono font-bold text-[#1E3A8A] tabular-nums">
                  {riskConfirmModal.contractNo}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-t border-amber-200 pt-2">
                <span className="font-semibold text-[#0F172A]">ยอดสุทธิ</span>
                <span className="text-base font-bold text-[#A16207] tabular-nums">
                  {formatBahtUnit(riskConfirmModal.netTotal)}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setRiskConfirmModal(null)}
              >
                ยกเลิก (Esc)
              </Button>
              <Button
                type="button"
                variant="gold"
                disabled={submitting}
                onClick={() => void executeRecordPayment()}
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
        <div className="space-y-4">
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
              onClick={clearQueueAndFocusSearch}
            >
              ล้างหน้าจอ (Enter)
            </Button>
          </div>
        </div>
      </Modal>

      {/* Centered POS Success Modal (position: fixed; inset: 0; never auto-closes) */}
      {posSuccessModal && (
        <div
          className="fixed inset-0 z-[9990] flex items-center justify-center bg-[#0F172A]/65 p-4 backdrop-blur-[3px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pos-success-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <div>
                  <h2
                    id="pos-success-title"
                    className="text-base font-bold text-[#0F172A]"
                  >
                    รับชำระสำเร็จ
                  </h2>
                  <p className="font-mono text-xs font-semibold text-[#64748B] tabular-nums">
                    {posSuccessModal.receipt.refNo}
                  </p>
                </div>
              </div>

              {posSuccessModal.nextPendingContract ? (
                <Badge variant="gold">
                  เหลืออีก {posSuccessModal.remainingPendingCount} สัญญา
                </Badge>
              ) : posSuccessModal.totalQueueCount > 1 ? (
                <Badge variant="green">
                  ครบทุกสัญญาแล้ว ({posSuccessModal.doneCount}/
                  {posSuccessModal.totalQueueCount})
                </Badge>
              ) : null}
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

            {/* Summary Details */}
            <div className="mt-4 space-y-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs tabular-nums">
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">เลขสัญญา</span>
                <span className="font-mono font-bold text-[#1E3A8A]">
                  {posSuccessModal.receipt.contractNo}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">รอบดอกเบี้ยที่ตัด</span>
                <span className="text-right font-semibold text-[#0F172A]">
                  {posSuccessModal.receipt.paidPeriods.length > 0
                    ? posSuccessModal.receipt.paidPeriods.join(', ')
                    : '-'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-[#64748B]">ยอดรับชำระสุทธิ</span>
                <span className="font-bold text-[#0F172A]">
                  {formatBahtUnit(posSuccessModal.receipt.totalPaid)}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-t border-[#E2E8F0] pt-2">
                <span className="text-[#64748B]">เงินต้นคงเหลือ</span>
                <span className="font-bold text-[#0F172A]">
                  {formatBahtUnit(posSuccessModal.receipt.remainingPrincipal)}
                </span>
              </div>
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

              {posSuccessModal.nextPendingContract ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    className="w-full"
                    onClick={handleAdvanceToNextContract}
                  >
                    <span>
                      สัญญาถัดไป: {posSuccessModal.nextPendingContract.contract_no} (Enter)
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="w-full"
                    onClick={clearQueueAndFocusSearch}
                  >
                    จบคิวสมาชิกนี้ (Esc)
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  size="lg"
                  className="w-full"
                  onClick={clearQueueAndFocusSearch}
                >
                  <span>คิวถัดไป (Enter)</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Void Request Modal (No Hard Delete) */}
      <VoidRequestModal
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        targetTable="loan_payments"
        targetId={voidTarget?.id ?? ''}
        targetLabel={
          voidTarget
            ? `${voidTarget.contract?.contract_no ?? ''} • ${formatBahtUnit(
                voidTarget.total_paid
              )}`
            : ''
        }
        onSuccess={() => {
          showSuccess('ส่งคำขอยกเลิกเรียบร้อยแล้ว')
          void loadRecentPayments()
        }}
      />
    </div>
  )
}
