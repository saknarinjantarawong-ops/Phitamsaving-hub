import React, { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  ArrowDownCircle,
  CheckCircle2,
  Edit3,
  HeartHandshake,
  PiggyBank,
  Search,
  Undo2,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { formatBaht, formatBahtUnit, formatThaiDate } from '../lib/format'
import type {
  CremationPayment,
  Member,
  PartialWithdrawalRequest,
  SavingsTransaction,
} from '../types/database'
import {
  Alert,
  Badge,
  Button,
  Card,
  InputField,
  Modal,
  PageHeader,
  Spinner,
} from '../components/ui'
import { VoidRequestModal } from '../components/VoidRequestModal'

export function SavingsPage() {
  const { user, activeBusinessDay, isDevManager, isExecutive } = useAuth()
  const [loading, setLoading] = useState(true)
  const [members, setMembers] = useState<Member[]>([])
  const [search, setSearch] = useState('')
  const [paidCremationMemberIds, setPaidCremationMemberIds] = useState<Set<string>>(new Set())
  const [transactions, setTransactions] = useState<SavingsTransaction[]>([])
  const [withdrawals, setWithdrawals] = useState<(PartialWithdrawalRequest & { member?: Member })[]>([])
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Modals
  const [depositMember, setDepositMember] = useState<Member | null>(null)
  const [depositAmount, setDepositAmount] = useState('')
  const [payCremationToo, setPayCremationToo] = useState(true)
  const [pledgeMember, setPledgeMember] = useState<Member | null>(null)
  const [newPledge, setNewPledge] = useState('')
  const [withdrawMember, setWithdrawMember] = useState<Member | null>(null)
  const [withdrawAmount, setWithdrawAmount] = useState('')
  const [withdrawCheck, setWithdrawCheck] = useState<{ debt: number; guarantee: number } | null>(null)
  const [voidTarget, setVoidTarget] = useState<SavingsTransaction | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const loadData = useCallback(async () => {
    if (!user) return
    setLoading(true)
    let mq = supabase.from('members').select('*').eq('status', 'active').order('member_no', { ascending: true })
    if (!isDevManager && !isExecutive) {
      mq = mq.eq('savings_officer_id', user.id)
    }

    const [mRes, txRes, pwRes] = await Promise.all([
      mq,
      supabase
        .from('savings_transactions')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('partial_withdrawal_requests')
        .select('*, member:members(*)')
        .order('created_at', { ascending: false })
        .limit(20),
    ])

    setMembers((mRes.data ?? []) as Member[])
    setTransactions((txRes.data ?? []) as SavingsTransaction[])
    setWithdrawals((pwRes.data ?? []) as (PartialWithdrawalRequest & { member?: Member })[])

    if (activeBusinessDay) {
      const { data: cpData } = await supabase
        .from('cremation_payments')
        .select('member_id')
        .eq('business_day_id', activeBusinessDay.id)
        .eq('status', 'active')
      setPaidCremationMemberIds(new Set(((cpData ?? []) as CremationPayment[]).map((c) => c.member_id)))
    } else {
      setPaidCremationMemberIds(new Set())
    }
    setLoading(false)
  }, [user, isDevManager, isExecutive, activeBusinessDay])

  useEffect(() => {
    loadData()
  }, [loadData])

  const openDepositModal = (m: Member) => {
    setDepositMember(m)
    setDepositAmount(m.monthly_savings_pledge > 0 ? String(m.monthly_savings_pledge) : '')
    setPayCremationToo(
      Boolean(activeBusinessDay && activeBusinessDay.cremation_deaths > 0 && m.cremation_status === 'active' && !paidCremationMemberIds.has(m.id))
    )
    setFeedback(null)
  }

  const handleDeposit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!depositMember) return
    const amt = Number(depositAmount)
    if (!amt || amt <= 0 || amt % 10 !== 0) {
      setFeedback({ type: 'error', text: 'ยอดฝากต้องมากกว่า 0 และเป็นพหุคูณของ 10 บาท (10 บาท = 1 หุ้น)' })
      return
    }
    setSubmitting(true)
    const { error } = await supabase.rpc('record_savings_deposit', {
      p_member_id: depositMember.id,
      p_amount: amt,
      p_notes: '',
    })
    if (error) {
      setSubmitting(false)
      setFeedback({ type: 'error', text: error.message })
      return
    }
    if (
      payCremationToo &&
      activeBusinessDay &&
      activeBusinessDay.cremation_deaths > 0 &&
      depositMember.cremation_status === 'active' &&
      !paidCremationMemberIds.has(depositMember.id)
    ) {
      const { error: cpErr } = await supabase.rpc('record_cremation_payment', {
        p_member_id: depositMember.id,
        p_notes: 'ชำระพร้อมเงินฝากสัจจะ',
      })
      if (cpErr) {
        setFeedback({ type: 'error', text: `รับฝากสัจจะสำเร็จ แต่ฌาปนกิจไม่สำเร็จ: ${cpErr.message}` })
        setSubmitting(false)
        setDepositMember(null)
        loadData()
        return
      }
    }
    setSubmitting(false)
    setDepositMember(null)
    setFeedback({ type: 'success', text: `รับฝากสัจจะสมาชิก #${depositMember.member_no} สำเร็จ` })
    loadData()
  }

  const handleUpdatePledge = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pledgeMember) return
    setSubmitting(true)
    const { error } = await supabase.rpc('update_monthly_pledge', {
      p_member_id: pledgeMember.id,
      p_new_pledge: Number(newPledge),
    })
    setSubmitting(false)
    if (error) {
      setFeedback({ type: 'error', text: error.message })
      return
    }
    setPledgeMember(null)
    setFeedback({ type: 'success', text: 'อัปเดตยอดฝากประจำเดือนเรียบร้อยแล้ว' })
    loadData()
  }

  const openWithdrawModal = async (m: Member) => {
    setWithdrawMember(m)
    setWithdrawAmount('')
    setWithdrawCheck(null)
    const [dRes, gRes] = await Promise.all([
      supabase.from('v_member_debt_summary').select('total_active_debt').eq('member_id', m.id).maybeSingle(),
      supabase.from('v_guarantor_liabilities').select('effective_liability').eq('guarantor_member_id', m.id),
    ])
    const debt = Number(dRes.data?.total_active_debt ?? 0)
    const guarantee = (gRes.data ?? []).reduce((s, r) => s + Number(r.effective_liability || 0), 0)
    setWithdrawCheck({ debt, guarantee })
  }

  const handleCreateWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!withdrawMember) return
    setSubmitting(true)
    const { error } = await supabase.rpc('create_partial_withdrawal_request', {
      p_member_id: withdrawMember.id,
      p_amount: Number(withdrawAmount),
      p_note: 'แจ้งถอนรอบเดือนธันวาคม',
    })
    setSubmitting(false)
    if (error) {
      setFeedback({ type: 'error', text: error.message })
      return
    }
    setWithdrawMember(null)
    setFeedback({ type: 'success', text: 'ส่งคำขอถอนเงินบางส่วนรอประธาน/DevManager อนุมัติแล้ว' })
    loadData()
  }

  const handlePayoutWithdrawal = async (id: string) => {
    setSubmitting(true)
    const { error } = await supabase.rpc('payout_partial_withdrawal', { p_request_id: id })
    setSubmitting(false)
    if (error) setFeedback({ type: 'error', text: error.message })
    else setFeedback({ type: 'success', text: 'บันทึกการจ่ายเงินถอนบางส่วน (รอบ ม.ค.) สำเร็จ' })
    loadData()
  }

  const isJan = activeBusinessDay?.month === 1
  const isDec = activeBusinessDay?.month === 12
  const cremationFee = activeBusinessDay ? activeBusinessDay.cremation_deaths * activeBusinessDay.cremation_fee_per_death : 0

  const filteredMembers = members.filter((m) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return String(m.member_no).includes(q) || m.full_name.toLowerCase().includes(q) || m.nickname.toLowerCase().includes(q)
  })

  if (loading) return <Spinner label="กำลังโหลดข้อมูลฝ่ายสัจจะ..." />

  return (
    <div className="space-y-5">
      <PageHeader
        title="ฝ่ายสัจจะ & สวัสดิการฌาปนกิจ"
        subtitle="10 บาท = 1 หุ้น • เพิ่ม/ลดยอดฝากเฉพาะเดือนมกราคม • แจ้งถอนธันวาคม รับเงินมกราคม"
      />

      {activeBusinessDay && activeBusinessDay.cremation_deaths > 0 && (
        <Alert variant="warning" title={`ฌาปนกิจรอบนี้: ${activeBusinessDay.cremation_deaths} ศพ (${formatBahtUnit(cremationFee)}/คน)`}>
          บังคับสมาชิกสวัสดิการที่ยังไม่พ้นสิทธิ์ทุกคนจ่ายตรงรอบ <strong>หากไม่จ่ายภายในรอบนี้ ระบบจะตัดออกจากสวัสดิการฌาปนกิจทันทีเมื่อปิดรอบ</strong>
        </Alert>
      )}

      {feedback && (
        <Alert variant={feedback.type === 'success' ? 'success' : 'error'}>{feedback.text}</Alert>
      )}

      <Card className="p-4 sm:p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#64748B]" />
            <input
              type="text"
              placeholder="ค้นหาเลขสมาชิก หรือชื่อ..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 text-sm"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant={isJan ? 'green' : 'neutral'}>
              {isJan ? 'ม.ค.: ปรับยอดฝาก/จ่ายถอนได้' : 'ปรับยอดฝากได้เฉพาะ ม.ค.'}
            </Badge>
            <Badge variant={isDec ? 'gold' : 'neutral'}>
              {isDec ? 'ธ.ค.: เปิดแจ้งถอนบางส่วน' : 'แจ้งถอนได้เฉพาะ ธ.ค.'}
            </Badge>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredMembers.map((m) => {
            const paidCremation = paidCremationMemberIds.has(m.id)
            return (
              <div key={m.id} className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#0F172A]">
                      #{m.member_no} {m.prefix}{m.full_name}{' '}
                      {m.nickname && <span className="text-xs font-normal text-[#64748B]">({m.nickname})</span>}
                    </p>
                    <p className="mt-1 text-xs text-[#475569] tabular-nums">
                      สัจจะสะสม: <strong className="text-[#1E3A8A]">{formatBahtUnit(m.savings_balance)}</strong> ({formatBaht(m.shares)} หุ้น) • ประจำเดือน {formatBahtUnit(m.monthly_savings_pledge)}
                    </p>
                  </div>
                  <div>
                    {m.cremation_status === 'forfeited' ? (
                      <Badge variant="red">พ้นสิทธิ์ฌาปนกิจ</Badge>
                    ) : paidCremation ? (
                      <Badge variant="green">จ่ายฌาปนกิจแล้ว</Badge>
                    ) : cremationFee > 0 ? (
                      <Badge variant="gold">รอจ่าย {cremationFee} บ.</Badge>
                    ) : null}
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="primary" onClick={() => openDepositModal(m)} disabled={!activeBusinessDay}>
                    <PiggyBank className="h-3.5 w-3.5" />
                    รับฝากสัจจะ
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setPledgeMember(m)
                      setNewPledge(String(m.monthly_savings_pledge))
                    }}
                    disabled={!isJan && !isDevManager}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    แก้ยอดประจำ
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openWithdrawModal(m)}
                    disabled={!isDec && !isDevManager}
                  >
                    <ArrowDownCircle className="h-3.5 w-3.5" />
                    แจ้งถอนบางส่วน
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      </Card>

      {/* Partial Withdrawal Requests Queue */}
      <Card className="p-5">
        <div className="mb-3 flex items-center gap-2">
          <HeartHandshake className="h-5 w-5 text-[#A16207]" />
          <h2 className="text-base font-bold text-[#0F172A]">รายการแจ้งถอนสัจจะบางส่วน</h2>
        </div>
        {withdrawals.length === 0 ? (
          <p className="text-sm text-[#64748B]">ยังไม่มีคำขอถอนบางส่วน</p>
        ) : (
          <div className="space-y-2.5">
            {withdrawals.map((pw) => (
              <div key={pw.id} className="flex flex-col gap-2 rounded-xl border border-[#E2E8F0] p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-sm">
                  <p className="font-semibold text-[#0F172A]">
                    #{pw.member?.member_no} {pw.member?.full_name} — <span className="tabular-nums">{formatBahtUnit(pw.requested_amount)}</span>
                  </p>
                  <p className="text-xs text-[#64748B]">ปี พ.ศ. {pw.request_year_be} • สร้างเมื่อ {formatThaiDate(pw.created_at)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={pw.status === 'paid_out' ? 'green' : pw.status === 'approved' ? 'blue' : pw.status === 'rejected' ? 'red' : 'gold'}>
                    {pw.status === 'pending' && 'รออนุมัติ'}
                    {pw.status === 'approved' && 'อนุมัติแล้ว (รอจ่าย ม.ค.)'}
                    {pw.status === 'paid_out' && 'จ่ายเงินแล้ว'}
                    {pw.status === 'rejected' && 'ปฏิเสธ'}
                  </Badge>
                  {pw.status === 'approved' && (isJan || isDevManager) && (
                    <Button size="sm" variant="primary" onClick={() => handlePayoutWithdrawal(pw.id)} disabled={submitting}>
                      จ่ายเงิน (ม.ค.)
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Recent Savings Transactions */}
      <Card className="p-5">
        <h2 className="mb-3 text-base font-bold text-[#0F172A]">ประวัติรายการสัจจะล่าสุด</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[540px] text-left text-sm">
            <thead className="border-b border-[#E2E8F0] bg-slate-50 text-xs text-[#475569]">
              <tr>
                <th className="px-3 py-2">วันที่</th>
                <th className="px-3 py-2">ประเภท</th>
                <th className="px-3 py-2 text-right">จำนวนเงิน</th>
                <th className="px-3 py-2">สถานะ</th>
                <th className="px-3 py-2 text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
              {transactions.map((tx) => (
                <tr key={tx.id} className={tx.status === 'voided' ? 'bg-red-50/40 line-through opacity-70' : ''}>
                  <td className="px-3 py-2 text-xs">{formatThaiDate(tx.tx_date)}</td>
                  <td className="px-3 py-2 text-xs">
                    {tx.tx_type === 'deposit' && 'รับฝากสัจจะ'}
                    {tx.tx_type === 'partial_withdrawal' && 'ถอนบางส่วน'}
                    {tx.tx_type === 'resignation_settlement' && 'กลบหนี้ลาออก'}
                    {tx.tx_type === 'opening_balance' && 'ยอดยกมา'}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold">{formatBahtUnit(tx.amount)}</td>
                  <td className="px-3 py-2">
                    {tx.status === 'voided' ? <Badge variant="red">ยกเลิกแล้ว</Badge> : <Badge variant="green">ปกติ</Badge>}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {tx.status === 'active' && (
                      <Button size="sm" variant="ghost" onClick={() => setVoidTarget(tx)}>
                        <Undo2 className="h-3.5 w-3.5" />
                        ขอยกเลิก
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Deposit Modal */}
      <Modal open={Boolean(depositMember)} onClose={() => setDepositMember(null)} title="รับฝากเงินสัจจะ">
        {depositMember && (
          <form onSubmit={handleDeposit} className="space-y-4">
            <p className="text-sm font-semibold text-[#0F172A]">
              #{depositMember.member_no} {depositMember.prefix}{depositMember.full_name}
            </p>
            <InputField
              label="ยอดฝากสัจจะ (พหุคูณของ 10 บาท = 1 หุ้น)"
              type="number"
              step="10"
              min="10"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              required
            />
            {depositAmount && Number(depositAmount) >= 10 && (
              <p className="text-xs text-[#1E3A8A]">คิดเป็นจำนวน +{Math.floor(Number(depositAmount) / 10)} หุ้น</p>
            )}
            {cremationFee > 0 && depositMember.cremation_status === 'active' && !paidCremationMemberIds.has(depositMember.id) && (
              <label className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
                <input
                  type="checkbox"
                  checked={payCremationToo}
                  onChange={(e) => setPayCremationToo(e.target.checked)}
                  className="mt-1 h-4 w-4"
                />
                <span>
                  เก็บค่าสวัสดิการฌาปนกิจพร้อมกัน <strong>{formatBahtUnit(cremationFee)}</strong> ({activeBusinessDay?.cremation_deaths} ศพ)
                </span>
              </label>
            )}
            <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
              <CheckCircle2 className="h-4 w-4" />
              {submitting ? 'กำลังบันทึก...' : 'ยืนยันรับฝาก'}
            </Button>
          </form>
        )}
      </Modal>

      {/* Update Pledge Modal */}
      <Modal open={Boolean(pledgeMember)} onClose={() => setPledgeMember(null)} title="เพิ่ม/ลดยอดเงินฝากประจำเดือน (ม.ค.)">
        {pledgeMember && (
          <form onSubmit={handleUpdatePledge} className="space-y-4">
            <Alert variant="info">เปลี่ยนแปลงยอดฝากสัจจะประจำเดือนได้เฉพาะวันทำการเดือนมกราคมเท่านั้น</Alert>
            <InputField
              label="ยอดฝากประจำเดือนใหม่ (บาท — พหุคูณของ 10)"
              type="number"
              step="10"
              min="0"
              value={newPledge}
              onChange={(e) => setNewPledge(e.target.value)}
              required
            />
            <Button type="submit" variant="primary" className="w-full" disabled={submitting}>
              บันทึกการเปลี่ยนแปลง
            </Button>
          </form>
        )}
      </Modal>

      {/* Partial Withdrawal Modal */}
      <Modal open={Boolean(withdrawMember)} onClose={() => setWithdrawMember(null)} title="แจ้งถอนเงินสัจจะบางส่วน (ธ.ค. → ม.ค.)">
        {withdrawMember && (
          <form onSubmit={handleCreateWithdrawal} className="space-y-4">
            <p className="text-sm font-bold text-[#0F172A]">
              #{withdrawMember.member_no} {withdrawMember.prefix}{withdrawMember.full_name}
            </p>
            {withdrawCheck ? (
              <div className="space-y-1.5 rounded-xl border border-[#E2E8F0] bg-slate-50 p-3 text-xs tabular-nums">
                <div className="flex justify-between"><span>เงินฝากสัจจะปัจจุบัน</span><strong>{formatBahtUnit(withdrawMember.savings_balance)}</strong></div>
                <div className="flex justify-between"><span>ยอดหนี้คงเหลือของตัวเอง</span><strong>{formatBahtUnit(withdrawCheck.debt)}</strong></div>
                <div className="flex justify-between"><span>ยอดภาระค้ำประกันให้ผู้อื่น</span><strong>{formatBahtUnit(withdrawCheck.guarantee)}</strong></div>
                <div className="flex justify-between border-t border-[#CBD5E1] pt-1.5 font-bold text-[#1E3A8A]">
                  <span>ถอนได้สูงสุด</span>
                  <span>{formatBahtUnit(Math.max(0, Math.floor((withdrawMember.savings_balance - withdrawCheck.debt - withdrawCheck.guarantee) / 10) * 10))}</span>
                </div>
              </div>
            ) : (
              <Spinner label="กำลังตรวจสอบหนี้และภาระค้ำประกัน..." />
            )}

            <InputField
              label="ยอดที่ต้องการแจ้งถอน (บาท — พหุคูณของ 10)"
              type="number"
              step="10"
              min="10"
              value={withdrawAmount}
              onChange={(e) => setWithdrawAmount(e.target.value)}
              required
            />
            {withdrawCheck && withdrawAmount && withdrawMember.savings_balance - Number(withdrawAmount) < withdrawCheck.debt + withdrawCheck.guarantee && (
              <Alert variant="error" title="ยอดถอนเกินเงื่อนไข">
                <div className="flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>สัจจะที่เหลือต้องมากกว่าหรือเท่ากับ (หนี้คงเหลือ + ภาระค้ำประกัน)</span>
                </div>
              </Alert>
            )}
            <Button type="submit" variant="primary" className="w-full" disabled={submitting || !withdrawCheck}>
              ส่งคำขอถอนบางส่วน
            </Button>
          </form>
        )}
      </Modal>

      <VoidRequestModal
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        targetTable="savings_transactions"
        targetId={voidTarget?.id ?? ''}
        targetLabel={
          voidTarget
            ? `รายการสัจจะวันที่ ${formatThaiDate(voidTarget.tx_date)} จำนวน ${formatBahtUnit(voidTarget.amount)}`
            : ''
        }
        onSuccess={() => setFeedback({ type: 'success', text: 'ส่งคำขอยกเลิกไปยัง DevManager เรียบร้อยแล้ว' })}
      />
    </div>
  )
}
