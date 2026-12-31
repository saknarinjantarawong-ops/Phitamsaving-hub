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
  Banknote,
  CheckCircle2,
  Coins,
  FileCheck2,
  HeartHandshake,
  PiggyBank,
  RotateCcw,
  Users,
  XCircle,
} from 'lucide-react'
import { fetchAllMembers, supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import {
  formatBaht,
  formatBahtUnit,
  formatContractNo,
  formatPeriodLabel,
  loanTypeLabel,
} from '../lib/format'
import type {
  Contract,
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
  const [loading, setLoading] = useState(true)
  const [members, setMembers] = useState<Member[]>([])
  const [contracts, setContracts] = useState<Contract[]>([])
  const [payments, setPayments] = useState<LoanPayment[]>([])
  const [savingsTx, setSavingsTx] = useState<SavingsTransaction[]>([])
  const [pendingLoans, setPendingLoans] = useState<(LoanRequest & { member?: Member })[]>([])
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
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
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
    setMembers(allMembers)
    setContracts((cRes.data ?? []) as Contract[])
    setPayments((pRes.data ?? []) as LoanPayment[])
    setSavingsTx((sRes.data ?? []) as SavingsTransaction[])
    setPendingLoans((lrRes.data ?? []) as (LoanRequest & { member?: Member })[])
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
    setActionError(null)
    setActionSuccess(null)

    if (reviewModal.type === 'loan') {
      const { data, error } = await supabase.rpc('review_loan_request', {
        p_request_id: reviewModal.id,
        p_decision: reviewModal.decision,
        p_note: reviewNote.trim(),
      })
      if (error) setActionError(error.message)
      else {
        const createdNo = (data as { contract_no?: string } | null)?.contract_no
        setActionSuccess(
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
      if (error) setActionError(error.message)
      else setActionSuccess('ดำเนินการคำขอถอนสัจจะบางส่วนเรียบร้อยแล้ว')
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
        subtitle={
          activeBusinessDay
            ? `กลุ่มออมทรัพย์เพื่อการผลิต บ้านพิตำ • รอบที่เปิดอยู่: ${formatPeriodLabel(activeBusinessDay.year_be, activeBusinessDay.month, false)}`
            : 'กลุ่มออมทรัพย์เพื่อการผลิต บ้านพิตำ • ภาพรวมการเงินของกลุ่ม'
        }
        actions={
          <Button variant="outline" size="sm" onClick={loadData}>
            รีเฟรชข้อมูล
          </Button>
        }
      />

      {actionSuccess && <Alert variant="success">{actionSuccess}</Alert>}
      {actionError && <Alert variant="error">{actionError}</Alert>}

      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="เงินฝากสัจจะรวม"
          value={`${formatBaht(totalSavings)} ฿`}
          hint={`รวม ${formatBaht(totalShares)} หุ้น (10 บ./หุ้น)`}
          icon={<PiggyBank className="h-5 w-5" />}
          tone="blue"
        />
        <StatCard
          label="ยอดหนี้เงินกู้คงเหลือ"
          value={`${formatBaht(totalOutstanding)} ฿`}
          hint={`${contracts.length} สัญญาที่ยังผ่อนชำระ`}
          icon={<Banknote className="h-5 w-5" />}
          tone="navy"
        />
        <StatCard
          label="ดอกเบี้ยสะสมที่รับชำระ"
          value={`${formatBaht(totalInterestCollected)} ฿`}
          hint={`เงินต้นรับคืนแล้ว ${formatBaht(totalPrincipalCollected)} ฿`}
          icon={<Coins className="h-5 w-5" />}
          tone="gold"
        />
        <StatCard
          label="สมาชิกทั้งหมด (ปกติ)"
          value={`${formatBaht(activeMembers.length)} คน`}
          hint={`ฌาปนกิจปกติ ${cremationActive} • พ้นสิทธิ์ ${cremationForfeited}`}
          icon={<Users className="h-5 w-5" />}
          tone="green"
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="p-5 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">กระแสเงินสดรายเดือน (6 เดือนล่าสุด)</h2>
              <p className="text-xs text-[#64748B]">เปรียบเทียบเงินฝากสัจจะ, รับคืนเงินต้น และดอกเบี้ย</p>
            </div>
          </div>
          <div className="h-72 w-full">
            {monthlyChartData.length === 0 ? (
              <div className="flex h-full items-center justify-center rounded-lg bg-slate-50 text-sm text-[#64748B]">
                ยังไม่มีข้อมูลธุรกรรมรายเดือน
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
            <p className="text-xs text-[#64748B]">ยอดเงินต้นคงเหลือปัจจุบัน</p>
          </div>
          <div className="h-72 w-full">
            {totalOutstanding === 0 ? (
              <div className="flex h-full items-center justify-center rounded-lg bg-slate-50 text-sm text-[#64748B]">
                ยังไม่มีสัญญาเงินกู้ที่มียอดคงเหลือ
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
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-5 w-5 text-[#1E3A8A]" />
            <h2 className="text-base font-bold text-[#0F172A]">
              คำขอสินเชื่อรออนุมัติ ({pendingLoans.length})
            </h2>
          </div>
          {isPresident ? (
            <Badge variant="gold">คุณมีสิทธิ์อนุมัติ</Badge>
          ) : (
            <Badge variant="neutral">เฉพาะประธานอนุมัติ</Badge>
          )}
        </div>

        {pendingLoans.length === 0 ? (
          <p className="rounded-lg bg-slate-50 p-4 text-center text-sm text-[#64748B]">
            ไม่มีคำขอสินเชื่อที่รอการพิจารณา
          </p>
        ) : (
          <div className="space-y-3">
            {pendingLoans.map((req) => (
              <div
                key={req.id}
                className="flex flex-col gap-3 rounded-xl border border-[#E2E8F0] bg-slate-50/50 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#1E3A8A]">{req.request_no}</span>
                    <Badge variant="blue">{loanTypeLabel(req.loan_type_code)}</Badge>
                    <span className="text-sm font-bold text-[#0F172A]">
                      สมาชิก #{req.member?.member_no} {req.member?.prefix}{req.member?.full_name}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#475569] tabular-nums">
                    <span>ขอกู้: <strong className="text-[#0F172A]">{formatBahtUnit(req.requested_amount)}</strong></span>
                    <span>สัจจะปัจจุบัน: <strong>{formatBahtUnit(req.snapshot_savings)}</strong></span>
                    <span>หนี้เดิม ({req.snapshot_active_contracts} สัญญา): <strong>{formatBahtUnit(req.snapshot_active_debt)}</strong></span>
                    <span>ภาระค้ำประกัน: <strong>{formatBahtUnit(req.snapshot_guarantee_liability)}</strong></span>
                  </div>
                  {req.purpose && <p className="text-xs text-[#64748B]">วัตถุประสงค์: {req.purpose}</p>}
                </div>

                {isPresident && (
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() =>
                        setReviewModal({
                          type: 'loan',
                          id: req.id,
                          title: `อนุมัติคำขอ ${req.request_no} (${formatBahtUnit(req.requested_amount)})`,
                          decision: 'approved',
                        })
                      }
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      อนุมัติ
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
            ))}
          </div>
        )}
      </Card>

      {/* Pending Partial Withdrawal Approvals (President / DevManager) */}
      <Card className="p-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HeartHandshake className="h-5 w-5 text-[#A16207]" />
            <h2 className="text-base font-bold text-[#0F172A]">
              คำขอถอนเงินสัจจะบางส่วนรออนุมัติ ({pendingWithdrawals.length})
            </h2>
          </div>
          {isPresident || isDevManager ? (
            <Badge variant="gold">ประธาน/DevManager อนุมัติ</Badge>
          ) : (
            <Badge variant="neutral">อ่านอย่างเดียว</Badge>
          )}
        </div>

        {pendingWithdrawals.length === 0 ? (
          <p className="rounded-lg bg-slate-50 p-4 text-center text-sm text-[#64748B]">
            ไม่มีคำขอถอนบางส่วนที่รออนุมัติ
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
              return activeBusinessDay ? (
                <Alert variant="info">
                  เมื่อกดอนุมัติ ระบบจะสร้างสัญญาเงินกู้เลขที่{' '}
                  <code className="font-bold text-[#1E3A8A]">{previewNo ?? 'เลขสมาชิก-ดด/ปป'}</code>{' '}
                  (อ้างอิงรอบวันทำการที่เปิดอยู่ • กู้ได้ไม่เกิน 1 สัญญา/เดือน) พร้อมผูกผู้ดูแลและผู้ค้ำประกันให้อัตโนมัติทันที
                </Alert>
              ) : (
                <Alert variant="warning">
                  ยังไม่มีรอบวันทำการที่เปิดอยู่ กรุณาให้ DevManager เปิดรอบวันทำการก่อน จึงจะอนุมัติและออกเลขที่สัญญาประจำเดือนได้
                </Alert>
              )
            })()}
          <TextareaField
            label="หมายเหตุการพิจารณา (ไม่บังคับ)"
            placeholder="ระบุเหตุผลหรือข้อความเพิ่มเติม..."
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
              {submitting ? 'กำลังบันทึก...' : 'ยืนยันการตัดสินใจ'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
