import { useCallback, useEffect, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  ArrowRightLeft,
  Banknote,
  CheckCircle2,
  Coins,
  FileCheck2,
  HeartHandshake,
  Landmark,
  PiggyBank,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react'
import { fetchAllMembers, supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { useFeedbackModal } from '../contexts/FeedbackModalContext'
import {
  collateralTypeLabel,
  formatBaht,
  formatBahtUnit,
  formatContractNo,
  loanTypeLabel,
} from '../lib/format'
import type {
  Contract,
  GuarantorLiability,
  LoanPayment,
  LoanRequest,
  Member,
  PartialWithdrawalRequest,
  SavingsTransaction,
} from '../types/database'
import {
  Alert,
  Badge,
  Button,
  Card,
  Modal,
  PageHeader,
  Spinner,
  StatCard,
  TextareaField,
} from '../components/ui'

const PIE_COLORS = ['#1E3A8A', '#D97706', '#059669']

export function ExecutiveDashboard() {
  const { isPresident, isDevManager, activeBusinessDay } = useAuth()
  const { showLoading, showSuccess, showError } = useFeedbackModal()
  const [loading, setLoading] = useState(true)
  const [members, setMembers] = useState<Member[]>([])
  const [contracts, setContracts] = useState<Contract[]>([])
  const [payments, setPayments] = useState<LoanPayment[]>([])
  const [savingsTx, setSavingsTx] = useState<SavingsTransaction[]>([])
  const [pendingLoans, setPendingLoans] = useState<(LoanRequest & { member?: Member })[]>([])
  const [guarantorLiabilityMap, setGuarantorLiabilityMap] = useState<Map<string, number>>(new Map())
  const [contractNoMap, setContractNoMap] = useState<Map<string, string>>(new Map())
  const [pendingWithdrawals, setPendingWithdrawals] = useState<
    (PartialWithdrawalRequest & { member?: Member })[]
  >([])
  const [reviewModal, setReviewModal] = useState<{
    type: 'loan' | 'withdrawal'
    id: string
    title: string
    decision: 'approved' | 'rejected' | 'returned'
  } | null>(null)
  const [reviewNote, setReviewNote] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const loadData = useCallback(async () => {
    setLoading(true)
    const [allMembers, cRes, pRes, sRes, lrRes, pwRes] = await Promise.all([
      fetchAllMembers(),
      supabase.from('contracts').select('*').eq('status', 'active'),
      supabase.from('loan_payments').select('*').eq('status', 'active'),
      supabase.from('savings_transactions').select('*').eq('status', 'active'),
      supabase
        .from('loan_requests')
        .select('*, member:members(*)')
        .eq('status', 'pending')
        .order('created_at', { ascending: false }),
      supabase
        .from('partial_withdrawal_requests')
        .select('*, member:members(*)')
        .eq('status', 'pending')
        .order('created_at', { ascending: false }),
    ])
    const activeContractList = (cRes.data ?? []) as Contract[]
    const pendingLoanList = (lrRes.data ?? []) as (LoanRequest & { member?: Member })[]

    const cMap = new Map<string, string>()
    for (const c of activeContractList) {
      cMap.set(c.id, c.contract_no)
    }

    const missingRefiIds = Array.from(
      new Set(
        pendingLoanList
          .map((r) => r.refinance_contract_id)
          .filter((id): id is string => Boolean(id) && !cMap.has(id as string))
      )
    )
    if (missingRefiIds.length > 0) {
      const { data: refiContracts } = await supabase
        .from('contracts')
        .select('id, contract_no')
        .in('id', missingRefiIds)
      for (const rc of (refiContracts ?? []) as { id: string; contract_no: string }[]) {
        cMap.set(rc.id, rc.contract_no)
      }
    }

    const allGuarantorIds = Array.from(
      new Set(pendingLoanList.flatMap((r) => r.guarantor_member_ids ?? []).filter(Boolean))
    )
    const gMap = new Map<string, number>()
    if (allGuarantorIds.length > 0) {
      const { data: glRows } = await supabase
        .from('v_guarantor_liabilities')
        .select('guarantor_member_id, effective_liability')
        .in('guarantor_member_id', allGuarantorIds)
      for (const gl of (glRows ?? []) as Pick<
        GuarantorLiability,
        'guarantor_member_id' | 'effective_liability'
      >[]) {
        gMap.set(
          gl.guarantor_member_id,
          (gMap.get(gl.guarantor_member_id) ?? 0) + Number(gl.effective_liability || 0)
        )
      }
    }

    setMembers(allMembers)
    setContracts(activeContractList)
    setPayments((pRes.data ?? []) as LoanPayment[])
    setSavingsTx((sRes.data ?? []) as SavingsTransaction[])
    setPendingLoans(pendingLoanList)
    setGuarantorLiabilityMap(gMap)
    setContractNoMap(cMap)
    setPendingWithdrawals(
      (pwRes.data ?? []) as (PartialWithdrawalRequest & { member?: Member })[]
    )
    setLoading(false)
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const handleConfirmReview = async () => {
    if (!reviewModal) return
    setSubmitting(true)
    showLoading('กำลังบันทึกผลการพิจารณา...')

    if (reviewModal.type === 'loan') {
      const { data, error } = await supabase.rpc('review_loan_request', {
        p_request_id: reviewModal.id,
        p_decision: reviewModal.decision,
        p_note: reviewNote.trim(),
      })
      if (error) showError(error.message)
      else {
        const createdNo = (data as { contract_no?: string } | null)?.contract_no
        showSuccess(
          createdNo
            ? `อนุมัติคำขอและออกสัญญาเงินกู้เลขที่ ${createdNo} เรียบร้อยแล้ว`
            : 'ดำเนินการคำขอสินเชื่อเรียบร้อยแล้ว'
        )
      }
    } else {
      const { error } = await supabase.rpc('review_partial_withdrawal', {
        p_request_id: reviewModal.id,
        p_decision: reviewModal.decision === 'approved' ? 'approved' : 'rejected',
        p_note: reviewNote.trim(),
      })
      if (error) showError(error.message)
      else showSuccess('ดำเนินการคำขอถอนสัจจะบางส่วนเรียบร้อยแล้ว')
    }

    setSubmitting(false)
    setReviewModal(null)
    setReviewNote('')
    loadData()
  }

  if (loading) return <Spinner label="กำลังสรุปภาพรวมผู้บริหาร..." />

  const activeMembers = members.filter((m) => m.status === 'active')
  const totalSavings = activeMembers.reduce((sum, m) => sum + Number(m.savings_balance || 0), 0)
  const totalShares = activeMembers.reduce((sum, m) => sum + Number(m.shares || 0), 0)
  const totalOutstanding = contracts.reduce((sum, c) => sum + Number(c.remaining_principal || 0), 0)
  const totalInterestCollected = payments.reduce((sum, p) => sum + Number(p.interest_paid || 0), 0)
  const totalPrincipalCollected = payments.reduce((sum, p) => sum + Number(p.principal_paid || 0), 0)
  const cremationActive = activeMembers.filter((m) => m.cremation_status === 'active').length
  const cremationForfeited = activeMembers.filter((m) => m.cremation_status === 'forfeited').length

  const loanByTypeMap = new Map<string, number>()
  for (const c of contracts) {
    loanByTypeMap.set(c.loan_type_code, (loanByTypeMap.get(c.loan_type_code) ?? 0) + Number(c.remaining_principal))
  }
  const loanPieData = ['general', 'emergency', 'rubber_durian'].map((code) => ({
    name: loanTypeLabel(code),
    value: loanByTypeMap.get(code) ?? 0,
  }))

  // Aggregate cashflow by month (YYYY-MM)
  const monthlyMap = new Map<string, { label: string; interest: number; principal: number; savings: number }>()
  for (const p of payments) {
    const key = (p.payment_date || p.created_at).slice(0, 7)
    const entry = monthlyMap.get(key) ?? { label: key, interest: 0, principal: 0, savings: 0 }
    entry.interest += Number(p.interest_paid || 0)
    entry.principal += Number(p.principal_paid || 0)
    monthlyMap.set(key, entry)
  }
  for (const s of savingsTx) {
    if (s.tx_type !== 'deposit') continue
    const key = (s.tx_date || s.created_at).slice(0, 7)
    const entry = monthlyMap.get(key) ?? { label: key, interest: 0, principal: 0, savings: 0 }
    entry.savings += Number(s.amount || 0)
    monthlyMap.set(key, entry)
  }
  const monthlyChartData = Array.from(monthlyMap.values())
    .sort((a, b) => a.label.localeCompare(b.label))
    .slice(-6)

  return (
    <div className="space-y-6">
      <PageHeader
        title="แดชบอร์ดผู้บริหาร"
        actions={
          <Button variant="outline" size="sm" onClick={loadData}>
            รีเฟรชข้อมูล
          </Button>
        }
      />

      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="เงินฝากสัจจะรวม"
          value={`${formatBaht(totalSavings)} ฿`}
          hint={`${formatBaht(totalShares)} หุ้น`}
          icon={<PiggyBank className="h-5 w-5" />}
          tone="blue"
        />
        <StatCard
          label="ยอดหนี้เงินกู้คงเหลือ"
          value={`${formatBaht(totalOutstanding)} ฿`}
          hint={`${contracts.length} สัญญา`}
          icon={<Banknote className="h-5 w-5" />}
          tone="navy"
        />
        <StatCard
          label="ดอกเบี้ยสะสมที่รับชำระ"
          value={`${formatBaht(totalInterestCollected)} ฿`}
          hint={`เงินต้นรับคืน ${formatBaht(totalPrincipalCollected)} ฿`}
          icon={<Coins className="h-5 w-5" />}
          tone="gold"
        />
        <StatCard
          label="สมาชิกทั้งหมด"
          value={`${formatBaht(activeMembers.length)} คน`}
          hint={`ฌาปนกิจ ${cremationActive} • พ้นสิทธิ์ ${cremationForfeited}`}
          icon={<Users className="h-5 w-5" />}
          tone="green"
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="p-5 lg:col-span-7">
          <div className="mb-4">
            <h2 className="text-base font-bold text-[#0F172A]">กระแสเงินสดรายเดือน</h2>
          </div>
          <div className="h-72 w-full">
            {monthlyChartData.length === 0 ? (
              <div className="flex h-full items-center justify-center rounded-lg bg-slate-50 text-sm text-[#64748B]">
                ยังไม่มีข้อมูล
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                  <Tooltip
                    formatter={(v) => formatBahtUnit(Number(v))}
                    contentStyle={{ borderRadius: 10, borderColor: '#CBD5E1', fontSize: 12 }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="savings" name="เงินฝากสัจจะ" fill="#1E3A8A" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="principal" name="รับคืนเงินต้น" fill="#059669" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="interest" name="รับชำระดอกเบี้ย" fill="#D97706" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card className="p-5 lg:col-span-5">
          <div className="mb-4">
            <h2 className="text-base font-bold text-[#0F172A]">สัดส่วนยอดหนี้แยกตามประเภทเงินกู้</h2>
          </div>
          <div className="h-72 w-full">
            {totalOutstanding === 0 ? (
              <div className="flex h-full items-center justify-center rounded-lg bg-slate-50 text-sm text-[#64748B]">
                ยังไม่มีข้อมูล
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={loanPieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="48%"
                    innerRadius={52}
                    outerRadius={88}
                    paddingAngle={3}
                  >
                    {loanPieData.map((_, i) => (
                      <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v) => formatBahtUnit(Number(v))} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      {/* Pending Loan Approvals (President) */}
      <Card className="p-5">
        <div className="mb-4 flex items-center gap-2">
          <FileCheck2 className="h-5 w-5 text-[#1E3A8A]" />
          <h2 className="text-base font-bold text-[#0F172A]">
            คำขอสินเชื่อรออนุมัติ ({pendingLoans.length})
          </h2>
        </div>

        {pendingLoans.length === 0 ? (
          <p className="rounded-lg bg-slate-50 p-4 text-center text-sm text-[#64748B]">
            ไม่มีรายการรออนุมัติ
          </p>
        ) : (
          <div className="space-y-3">
            {pendingLoans.map((req) => {
              const oldContractNo = req.refinance_contract_id
                ? contractNoMap.get(req.refinance_contract_id) ?? '-'
                : null
              const payoffPrincipal = Number(req.refinance_payoff_principal || 0)
              const payoffInterest = Number(req.refinance_payoff_interest || 0)
              const netDisbursement =
                req.net_disbursement_amount != null
                  ? Number(req.net_disbursement_amount)
                  : Number(req.requested_amount) - payoffPrincipal - payoffInterest

              const guarantorsInfo = (req.guarantor_member_ids ?? []).map((gid) => {
                const gm = members.find((m) => m.id === gid)
                const gSavings = Number(gm?.savings_balance ?? 0)
                const gDebt = contracts
                  .filter((c) => c.member_id === gid)
                  .reduce((s, c) => s + Number(c.remaining_principal || 0), 0)
                const gLiab = guarantorLiabilityMap.get(gid) ?? 0
                const gNet = gSavings - gDebt - gLiab
                return {
                  id: gid,
                  label: gm ? `#${gm.member_no} ${gm.prefix}${gm.full_name}` : gid,
                  netSavings: gNet,
                }
              })

              const isGeneralSelfCovered =
                req.loan_type_code === 'general' && !req.requires_special_approval

              return (
                <div
                  key={req.id}
                  className="flex flex-col gap-3.5 rounded-xl border border-[#E2E8F0] bg-slate-50/50 p-4 lg:flex-row lg:items-start lg:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#1E3A8A]">
                        {req.request_no}
                      </span>
                      <Badge variant="blue">{loanTypeLabel(req.loan_type_code)}</Badge>
                      {req.requires_special_approval && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-red-300 bg-red-600 px-2.5 py-0.5 text-xs font-bold text-white">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          ขออนุมัติพิเศษ (เกินสัจจะ)
                        </span>
                      )}
                      {isGeneralSelfCovered && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                          สมุดสัจจะค้ำประกัน
                        </span>
                      )}
                      <span className="text-sm font-bold text-[#0F172A]">
                        สมาชิก #{req.member?.member_no} {req.member?.prefix}
                        {req.member?.full_name}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#475569] tabular-nums">
                      <span>
                        ขอกู้:{' '}
                        <strong className="text-[#0F172A]">
                          {formatBahtUnit(req.requested_amount)}
                        </strong>
                      </span>
                      <span>
                        สัจจะ: <strong>{formatBahtUnit(req.snapshot_savings)}</strong>
                      </span>
                      <span>
                        หนี้เดิม ({req.snapshot_active_contracts} สัญญา):{' '}
                        <strong>{formatBahtUnit(req.snapshot_active_debt)}</strong>
                      </span>
                      <span>
                        ภาระค้ำ: <strong>{formatBahtUnit(req.snapshot_guarantee_liability)}</strong>
                      </span>
                    </div>

                    {/* Special Approval + 2 Guarantors Net Savings */}
                    {(req.requires_special_approval || guarantorsInfo.length > 0) && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50/90 px-3 py-2 text-xs text-amber-950 space-y-1 tabular-nums">
                        {req.requires_special_approval && (
                          <p className="font-bold text-red-700">
                            เกินสัจจะสะสม +
                            {formatBahtUnit(
                              Math.max(0, Number(req.requested_amount) - Number(req.snapshot_savings))
                            )}
                          </p>
                        )}
                        {guarantorsInfo.length > 0 && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="font-semibold">ผู้ค้ำประกัน ({guarantorsInfo.length} คน):</span>
                            {guarantorsInfo.map((g) => (
                              <span
                                key={g.id}
                                className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 border border-amber-200 font-medium text-[#0F172A]"
                              >
                                {g.label}{' '}
                                <span
                                  className={`font-bold ${
                                    g.netSavings < 0 ? 'text-red-600' : 'text-emerald-700'
                                  }`}
                                >
                                  (สัจจะสุทธิ {formatBaht(g.netSavings)} ฿)
                                </span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Refinance Summary Box */}
                    {req.refinance_contract_id && (
                      <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/90 px-3 py-2 text-xs text-[#0F172A] tabular-nums">
                        <div className="flex flex-wrap items-center gap-2 font-bold text-[#1E3A8A]">
                          <ArrowRightLeft className="h-3.5 w-3.5" />
                          <span>กู้เพิ่มวงเงิน (ปิดสัญญาเดิม {oldContractNo})</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span>วงเงินใหม่ {formatBaht(req.requested_amount)} ฿</span>
                          <span>− ปิดต้นเดิม {formatBaht(payoffPrincipal)} ฿</span>
                          <span>− ดอกเบี้ยค้างเดิม {formatBaht(payoffInterest)} ฿</span>
                          <span className="font-extrabold text-emerald-700">
                            = ยอดจ่ายเงินสดสุทธิ {formatBahtUnit(netDisbursement)}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Emergency Collateral Box */}
                    {(req.loan_type_code === 'emergency' ||
                      (req.collateral_type &&
                        req.collateral_type !== 'savings_book' &&
                        req.collateral_type !== 'guarantors_special')) && (
                      <div className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#334155] tabular-nums">
                        <div className="flex flex-wrap items-center gap-2 font-bold text-[#0F172A]">
                          <Landmark className="h-3.5 w-3.5 text-[#1E3A8A]" />
                          <span>หลักทรัพย์ค้ำประกัน: {collateralTypeLabel(req.collateral_type)}</span>
                          {req.collateral_ref_no && (
                            <Badge variant="neutral">เลขที่ {req.collateral_ref_no}</Badge>
                          )}
                          {req.collateral_estimated_value != null && (
                            <Badge variant="blue">
                              ประเมิน {formatBahtUnit(req.collateral_estimated_value)}
                            </Badge>
                          )}
                        </div>
                        {req.collateral_description && (
                          <p className="mt-1 text-[#475569]">
                            รายละเอียด: {req.collateral_description}
                          </p>
                        )}
                      </div>
                    )}

                    {req.purpose && (
                      <p className="text-xs text-[#64748B]">วัตถุประสงค์: {req.purpose}</p>
                    )}
                  </div>

                  {isPresident && (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant={req.requires_special_approval ? 'gold' : 'primary'}
                        onClick={() =>
                          setReviewModal({
                            type: 'loan',
                            id: req.id,
                            title: req.requires_special_approval
                              ? `อนุมัติพิเศษ ${req.request_no} (${formatBahtUnit(req.requested_amount)})`
                              : `อนุมัติคำขอ ${req.request_no} (${formatBahtUnit(req.requested_amount)})`,
                            decision: 'approved',
                          })
                        }
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        {req.requires_special_approval ? 'อนุมัติพิเศษ' : 'อนุมัติ'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setReviewModal({
                            type: 'loan',
                            id: req.id,
                            title: `ตีกลับคำขอ ${req.request_no}`,
                            decision: 'returned',
                          })
                        }
                      >
                        <RotateCcw className="h-4 w-4" />
                        ตีกลับ
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() =>
                          setReviewModal({
                            type: 'loan',
                            id: req.id,
                            title: `ปฏิเสธคำขอ ${req.request_no}`,
                            decision: 'rejected',
                          })
                        }
                      >
                        <XCircle className="h-4 w-4" />
                        ปฏิเสธ
                      </Button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </Card>

      {/* Pending Partial Withdrawal Approvals (President / DevManager) */}
      <Card className="p-5">
        <div className="mb-4 flex items-center gap-2">
          <HeartHandshake className="h-5 w-5 text-[#A16207]" />
          <h2 className="text-base font-bold text-[#0F172A]">
            คำขอถอนเงินสัจจะบางส่วนรออนุมัติ ({pendingWithdrawals.length})
          </h2>
        </div>

        {pendingWithdrawals.length === 0 ? (
          <p className="rounded-lg bg-slate-50 p-4 text-center text-sm text-[#64748B]">
            ไม่มีรายการรออนุมัติ
          </p>
        ) : (
          <div className="space-y-3">
            {pendingWithdrawals.map((pw) => {
              const remain = pw.check_savings_at_request - pw.requested_amount
              const required = pw.check_debt_at_request + pw.check_guarantee_at_request
              return (
                <div
                  key={pw.id}
                  className="flex flex-col gap-3 rounded-xl border border-[#E2E8F0] p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1 text-sm">
                    <p className="font-bold text-[#0F172A]">
                      สมาชิก #{pw.member?.member_no} {pw.member?.prefix}{pw.member?.full_name} — ขอถอน{' '}
                      <span className="text-[#1E3A8A] tabular-nums">{formatBahtUnit(pw.requested_amount)}</span>
                    </p>
                    <p className="text-xs text-[#475569] tabular-nums">
                      คงเหลือหลังถอน {formatBahtUnit(remain)} • หนี้+ภาระค้ำ {formatBahtUnit(required)}
                    </p>
                  </div>
                  {(isPresident || isDevManager) && (
                    <div className="flex shrink-0 gap-2">
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() =>
                          setReviewModal({
                            type: 'withdrawal',
                            id: pw.id,
                            title: `อนุมัติถอนบางส่วน ${formatBahtUnit(pw.requested_amount)}`,
                            decision: 'approved',
                          })
                        }
                      >
                        อนุมัติ
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() =>
                          setReviewModal({
                            type: 'withdrawal',
                            id: pw.id,
                            title: `ปฏิเสธถอนบางส่วน ${formatBahtUnit(pw.requested_amount)}`,
                            decision: 'rejected',
                          })
                        }
                      >
                        ปฏิเสธ
                      </Button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(reviewModal)}
        onClose={() => setReviewModal(null)}
        title={reviewModal?.title ?? ''}
      >
        <div className="space-y-4">
          {reviewModal?.type === 'loan' &&
            reviewModal.decision === 'approved' &&
            (() => {
              const targetReq = pendingLoans.find((r) => r.id === reviewModal.id)
              const mNo = targetReq?.member?.member_no
              const previewNo =
                activeBusinessDay && mNo
                  ? formatContractNo(mNo, activeBusinessDay.month, activeBusinessDay.year_be)
                  : null
              const oldNo = targetReq?.refinance_contract_id
                ? contractNoMap.get(targetReq.refinance_contract_id) ?? '-'
                : null
              const payoffSum =
                Number(targetReq?.refinance_payoff_principal || 0) +
                Number(targetReq?.refinance_payoff_interest || 0)
              const netAmt =
                targetReq?.net_disbursement_amount != null
                  ? Number(targetReq.net_disbursement_amount)
                  : Number(targetReq?.requested_amount || 0) - payoffSum

              return activeBusinessDay ? (
                <div className="space-y-2 tabular-nums">
                  {previewNo && (
                    <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs font-semibold text-[#0F172A]">
                      เลขที่สัญญาใหม่: <span className="font-mono text-[#1E3A8A]">{previewNo}</span>
                    </div>
                  )}
                  {targetReq?.refinance_contract_id && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 space-y-1">
                      <p className="font-bold">
                        ปิดสัญญาเดิม {oldNo} อัตโนมัติ (หัก {formatBahtUnit(payoffSum)})
                      </p>
                      <p className="font-extrabold text-emerald-700">
                        ยอดจ่ายเงินสดสุทธิ: {formatBahtUnit(netAmt)}
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <Alert variant="error">ยังไม่มีรอบวันทำการที่เปิดอยู่</Alert>
              )
            })()}
          <TextareaField
            label="หมายเหตุ"
            value={reviewNote}
            onChange={(e) => setReviewNote(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReviewModal(null)}>
              ยกเลิก
            </Button>
            <Button
              variant={reviewModal?.decision === 'rejected' ? 'danger' : 'primary'}
              onClick={handleConfirmReview}
              disabled={
                submitting ||
                (reviewModal?.type === 'loan' &&
                  reviewModal.decision === 'approved' &&
                  !activeBusinessDay)
              }
            >
              {submitting ? 'กำลังบันทึก...' : 'ยืนยัน'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
