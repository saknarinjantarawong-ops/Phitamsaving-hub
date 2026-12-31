import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  History,
  Lock,
  Search,
  Undo2,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import {
  compareMemberNo,
  formatBaht,
  formatBahtUnit,
  formatPeriodLabel,
  formatThaiDate,
  loanTypeLabel,
} from '../lib/format'
import type { Contract, LoanInterestDue, LoanPayment } from '../types/database'
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  InputField,
  Modal,
  PageHeader,
  Spinner,
} from '../components/ui'
import { VoidRequestModal } from '../components/VoidRequestModal'

type IndexedContract = Contract & { unpaidDues: LoanInterestDue[] }

export function PaymentsPage() {
  const {
    user,
    activeBusinessDay,
    myContractIndexByMemberNo,
    myIndexLoaded,
    isDevManager,
    refreshMyContractIndex,
  } = useAuth()

  const [memberNoInput, setMemberNoInput] = useState('')
  const [selectedMemberNo, setSelectedMemberNo] = useState<string | null>(null)
  const [selectedContractId, setSelectedContractId] = useState<string | null>(null)
  const [interestMonths, setInterestMonths] = useState<number>(0)
  const [principalPaid, setPrincipalPaid] = useState<string>('')
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [overduePopup, setOverduePopup] = useState<{
    memberNo: string
    memberName: string
    contractNo: string
    overdueMonths: number
    totalMonthsDue: number
    totalDueAmount: number
  } | null>(null)
  const [recentPayments, setRecentPayments] = useState<LoanPayment[]>([])
  const [voidTarget, setVoidTarget] = useState<LoanPayment | null>(null)

  const loadRecentPayments = useCallback(async () => {
    if (!user) return
    let q = supabase
      .from('loan_payments')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(20)
    if (!isDevManager) q = q.eq('officer_id', user.id)
    const { data } = await q
    setRecentPayments((data ?? []) as LoanPayment[])
  }, [user, isDevManager])

  useEffect(() => {
    loadRecentPayments()
  }, [loadRecentPayments])

  // Sorted list of member numbers from auto-built index
  const indexedEntries = useMemo(() => {
    return Array.from(myContractIndexByMemberNo.entries()).sort((a, b) =>
      compareMemberNo(a[0], b[0])
    )
  }, [myContractIndexByMemberNo])

  const selectedContracts: IndexedContract[] = useMemo(() => {
    if (selectedMemberNo == null) return []
    return myContractIndexByMemberNo.get(selectedMemberNo) ?? []
  }, [selectedMemberNo, myContractIndexByMemberNo])

  const activeContract: IndexedContract | null = useMemo(() => {
    if (!selectedContractId) return selectedContracts[0] ?? null
    return selectedContracts.find((c) => c.id === selectedContractId) ?? selectedContracts[0] ?? null
  }, [selectedContractId, selectedContracts])

  const selectMemberByNo = (code: string) => {
    const clean = code.trim()
    setFeedback(null)
    setSelectedMemberNo(clean)
    setMemberNoInput(clean)
    const list = myContractIndexByMemberNo.get(clean) ?? []
    if (list.length > 0) {
      const first = list[0]
      setSelectedContractId(first.id)
      const dueCount = first.unpaidDues.length
      setInterestMonths(dueCount)
      setPrincipalPaid('')

      // Check overdue popup: if ANY contract has >= 2 unpaid months (1+ overdue month + current month)
      const worst = list.reduce((a, b) => (b.unpaidDues.length > a.unpaidDues.length ? b : a), first)
      if (worst.unpaidDues.length >= 2) {
        const overdue = worst.unpaidDues.length - 1
        const sumDue = worst.unpaidDues.reduce((s, d) => s + Number(d.amount_due), 0)
        setOverduePopup({
          memberNo: clean,
          memberName: `${worst.member?.prefix || ''}${worst.member?.full_name || ''}`,
          contractNo: worst.contract_no,
          overdueMonths: overdue,
          totalMonthsDue: worst.unpaidDues.length,
          totalDueAmount: sumDue,
        })
      }
    } else {
      setSelectedContractId(null)
      setInterestMonths(0)
      setPrincipalPaid('')
    }
  }

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const code = memberNoInput.trim()
    if (!code) {
      setFeedback({ type: 'error', text: 'กรุณากรอกเลขสมาชิก เช่น 1, 359 หรือ ส1' })
      return
    }
    selectMemberByNo(code)
  }

  const totalUnpaidMonths = activeContract?.unpaidDues.length ?? 0
  const selectedDues = activeContract ? activeContract.unpaidDues.slice(0, interestMonths) : []
  const interestTotalToPay = selectedDues.reduce((s, d) => s + Number(d.amount_due), 0)
  const allInterestCleared = interestMonths === totalUnpaidMonths
  const parsedPrincipal = Number(principalPaid || 0)
  const totalPayNow = interestTotalToPay + (allInterestCleared ? parsedPrincipal : 0)

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeContract) return
    setFeedback(null)

    if (!activeBusinessDay) {
      setFeedback({ type: 'error', text: 'ยังไม่มีรอบวันทำการที่เปิดอยู่ กรุณาติดต่อ DevManager' })
      return
    }
    if (parsedPrincipal > 0 && !allInterestCleared) {
      setFeedback({
        type: 'error',
        text: `ต้องชำระดอกเบี้ยที่ค้างทั้งหมด (${totalUnpaidMonths} เดือน) ก่อน จึงจะชำระเงินต้นได้`,
      })
      return
    }
    if (interestMonths === 0 && parsedPrincipal <= 0) {
      setFeedback({ type: 'error', text: 'กรุณาเลือกชำระดอกเบี้ยหรือกรอกยอดเงินต้นอย่างน้อย 1 รายการ' })
      return
    }

    setSubmitting(true)
    const { error } = await supabase.rpc('record_loan_payment', {
      p_contract_id: activeContract.id,
      p_interest_months: interestMonths,
      p_principal_paid: allInterestCleared ? parsedPrincipal : 0,
      p_notes: notes.trim(),
    })
    setSubmitting(false)

    if (error) {
      setFeedback({ type: 'error', text: error.message })
      return
    }

    setFeedback({
      type: 'success',
      text: `บันทึกรับชำระสัญญา ${activeContract.contract_no} รวม ${formatBahtUnit(totalPayNow)} สำเร็จ (เขียนลงสมุดสมาชิกได้เลย)`,
    })
    setNotes('')
    setPrincipalPaid('')
    await Promise.all([refreshMyContractIndex(), loadRecentPayments()])
    setInterestMonths(0)
  }

  if (!myIndexLoaded) return <Spinner label="กำลังสร้าง Index สัญญาจากเลขสมาชิก..." />

  return (
    <div className="space-y-5">
      <PageHeader
        title="รับชำระเงินกู้"
        subtitle={`Index สัญญาของคุณพร้อมใช้งาน (${indexedEntries.length} สมาชิก) • ยังไม่ต้องพิมพ์ใบเสร็จ (เขียนลงสมุดสมาชิก)`}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              await refreshMyContractIndex()
              await loadRecentPayments()
            }}
          >
            อัปเดต Index
          </Button>
        }
      />

      {!activeBusinessDay && (
        <Alert variant="warning" title="รอบวันทำการยังไม่เปิด">
          ไม่สามารถบันทึกรับชำระได้จนกว่า DevManager จะเปิดรอบวันทำการใหม่
        </Alert>
      )}

      {feedback && (
        <Alert variant={feedback.type === 'success' ? 'success' : 'error'}>{feedback.text}</Alert>
      )}

      {/* Search by Member No */}
      <Card className="p-4 sm:p-5">
        <form onSubmit={handleLookupSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <InputField
            label="กรอกเลขสมาชิก (Member No.)"
            type="text"
            placeholder="เช่น 1, 359 หรือ ส1"
            value={memberNoInput}
            onChange={(e) => setMemberNoInput(e.target.value)}
            className="flex-1"
          />
          <Button type="submit" variant="primary" className="sm:w-40">
            <Search className="h-4 w-4" />
            ค้นหาจาก Index
          </Button>
        </form>

        {indexedEntries.length > 0 && (
          <div className="mt-4">
            <p className="mb-2 text-xs font-medium text-[#64748B]">เลือกด่วนจากสมาชิกที่คุณดูแล:</p>
            <div className="flex flex-wrap gap-2">
              {indexedEntries.slice(0, 24).map(([mNo, list]) => {
                const maxDue = Math.max(0, ...list.map((c) => c.unpaidDues.length))
                const selected = selectedMemberNo === mNo
                return (
                  <button
                    key={mNo}
                    type="button"
                    onClick={() => selectMemberByNo(mNo)}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors tabular-nums ${
                      selected
                        ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                        : maxDue >= 2
                        ? 'border-red-300 bg-red-50 text-red-800 hover:bg-red-100'
                        : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-slate-50'
                    }`}
                  >
                    <span>#{mNo}</span>
                    {maxDue >= 2 && (
                      <span className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] text-white">
                        ค้าง {maxDue - 1}ด.
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </Card>

      {/* Active Member Contract Payment Form */}
      {selectedMemberNo != null && selectedContracts.length === 0 ? (
        <EmptyState
          icon={<Banknote className="h-6 w-6" />}
          title={`ไม่พบสัญญาในความดูแลของคุณสำหรับสมาชิก #${selectedMemberNo}`}
          description="กฎของกลุ่ม: สมาชิกต้องชำระเงินกู้กับเจ้าหน้าที่ผู้ดูแลสัญญาคนเดิมเสมอ"
        />
      ) : activeContract ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Contract switcher + summary */}
          <div className="space-y-3 lg:col-span-5">
            {selectedContracts.map((c) => {
              const isSelected = c.id === activeContract.id
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelectedContractId(c.id)
                    setInterestMonths(c.unpaidDues.length)
                    setPrincipalPaid('')
                  }}
                  className={`w-full rounded-xl border p-4 text-left transition-all ${
                    isSelected
                      ? 'border-[#1E3A8A] bg-[#EFF6FF]/60 ring-2 ring-[#1E3A8A]/20'
                      : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs font-bold text-[#1E3A8A]">{c.contract_no}</p>
                      <p className="mt-0.5 text-sm font-bold text-[#0F172A]">
                        #{c.member?.member_no} {c.member?.prefix}{c.member?.full_name}
                      </p>
                      <p className="text-xs text-[#64748B]">
                        {loanTypeLabel(c.loan_type_code)} • ดอกเบี้ย {c.interest_rate_percent}% / เดือน (ปัดขึ้น)
                      </p>
                    </div>
                    {c.unpaidDues.length >= 2 ? (
                      <Badge variant="red">ค้าง {c.unpaidDues.length - 1} เดือน</Badge>
                    ) : c.unpaidDues.length === 1 ? (
                      <Badge variant="gold">รอบนี้ 1 เดือน</Badge>
                    ) : (
                      <Badge variant="green">ไม่ค้างดอกเบี้ย</Badge>
                    )}
                  </div>
                  <div className="mt-3 flex justify-between border-t border-[#E2E8F0] pt-2.5 text-xs tabular-nums">
                    <span className="text-[#475569]">เงินต้นคงเหลือ</span>
                    <span className="text-sm font-bold text-[#0F172A]">{formatBahtUnit(c.remaining_principal)}</span>
                  </div>
                </button>
              )
            })}
          </div>

          {/* Payment Form */}
          <Card className="p-5 lg:col-span-7">
            <h2 className="text-base font-bold text-[#0F172A]">
              บันทึกรับชำระ — {activeContract.contract_no}
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              ตัดชำระดอกเบี้ยทีละเต็มเดือนตามลำดับเก่าสุดก่อน (FIFO) • ไม่มีค่าปรับ
            </p>

            <form onSubmit={handleRecordPayment} className="mt-4 space-y-4">
              {totalUnpaidMonths > 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
                  <p className="text-xs font-bold text-amber-900">
                    รายการดอกเบี้ยที่ยังไม่ชำระ ({totalUnpaidMonths} เดือน)
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {activeContract.unpaidDues.map((d, idx) => (
                      <div
                        key={d.id}
                        className={`flex items-center justify-between rounded-lg px-3 py-2 text-xs tabular-nums ${
                          idx < interestMonths
                            ? 'bg-[#1E3A8A] text-white'
                            : 'bg-white text-[#334155] border border-amber-200'
                        }`}
                      >
                        <span>
                          {idx + 1}. รอบ {formatPeriodLabel(d.period_year_be, d.period_month, false)}
                        </span>
                        <span className="font-bold">{formatBahtUnit(d.amount_due)}</span>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3">
                    <label className="mb-1 block text-xs font-semibold text-[#334155]">
                      เลือกจำนวนเดือนดอกเบี้ยที่จะชำระรอบนี้ (เต็มเดือน FIFO)
                    </label>
                    <select
                      value={interestMonths}
                      onChange={(e) => {
                        const val = Number(e.target.value)
                        setInterestMonths(val)
                        if (val < totalUnpaidMonths) setPrincipalPaid('')
                      }}
                      className="min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm font-medium"
                    >
                      {Array.from({ length: totalUnpaidMonths + 1 }, (_, i) => i).map((m) => (
                        <option key={m} value={m}>
                          {m === 0
                            ? 'ยังไม่ชำระดอกเบี้ยรอบนี้ (0 เดือน)'
                            : `ชำระ ${m} เดือนเก่าสุด (${formatBahtUnit(
                                activeContract.unpaidDues
                                  .slice(0, m)
                                  .reduce((s, d) => s + Number(d.amount_due), 0)
                              )})`}
                          {m === totalUnpaidMonths ? ' — ครบทั้งหมด' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : (
                <Alert variant="success" title="ไม่มีดอกเบี้ยค้างชำระ">
                  สามารถเลือกชำระเงินต้นได้ทันที
                </Alert>
              )}

              {/* Principal Input (Locked until ALL interest cleared!) */}
              <div className="relative">
                <InputField
                  label="ชำระเงินต้น (บาท)"
                  type="number"
                  min={0}
                  max={activeContract.remaining_principal}
                  step="1"
                  disabled={!allInterestCleared}
                  placeholder={
                    allInterestCleared
                      ? `สูงสุด ${formatBaht(activeContract.remaining_principal)} บาท (เว้นว่างได้)`
                      : 'ต้องชำระดอกเบี้ยให้ครบทุกเดือนก่อน'
                  }
                  value={allInterestCleared ? principalPaid : ''}
                  onChange={(e) => setPrincipalPaid(e.target.value)}
                />
                {!allInterestCleared && (
                  <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-red-700">
                    <Lock className="h-3.5 w-3.5" />
                    เงื่อนไขกลุ่ม: ต้องชำระดอกเบี้ยที่ค้างทั้งหมด ({totalUnpaidMonths} เดือน) ก่อนจึงจะชำระเงินต้นได้
                  </p>
                )}
              </div>

              <InputField
                label="หมายเหตุ (ไม่บังคับ)"
                placeholder="เช่น จ่ายเงินสด เขียนลงสมุดแล้ว"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />

              <div className="flex items-center justify-between rounded-xl bg-[#0F172A] px-4 py-3 text-white tabular-nums">
                <span className="text-sm font-medium text-slate-200">รวมยอดที่ต้องรับชำระ</span>
                <span className="text-xl font-bold text-amber-300">{formatBahtUnit(totalPayNow)}</span>
              </div>

              <Button type="submit" variant="primary" size="lg" className="w-full" disabled={submitting || !activeBusinessDay}>
                <CheckCircle2 className="h-5 w-5" />
                {submitting ? 'กำลังบันทึก...' : 'ยืนยันรับชำระ'}
              </Button>
            </form>
          </Card>
        </div>
      ) : null}

      {/* Recent Payments History + Void Request */}
      <Card className="p-5">
        <div className="mb-3 flex items-center gap-2">
          <History className="h-5 w-5 text-[#1E3A8A]" />
          <h2 className="text-base font-bold text-[#0F172A]">ประวัติรับชำระล่าสุดของคุณ</h2>
        </div>
        {recentPayments.length === 0 ? (
          <p className="text-sm text-[#64748B]">ยังไม่มีรายการรับชำระ</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="border-b border-[#E2E8F0] bg-slate-50 text-xs text-[#475569]">
                <tr>
                  <th className="px-3 py-2.5">วันที่</th>
                  <th className="px-3 py-2.5 text-right">ดอกเบี้ย</th>
                  <th className="px-3 py-2.5 text-right">เงินต้น</th>
                  <th className="px-3 py-2.5 text-right">รวมรับชำระ</th>
                  <th className="px-3 py-2.5">สถานะ</th>
                  <th className="px-3 py-2.5 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                {recentPayments.map((p) => (
                  <tr key={p.id} className={p.status === 'voided' ? 'bg-red-50/40 line-through opacity-70' : ''}>
                    <td className="px-3 py-2.5 text-xs">{formatThaiDate(p.payment_date)}</td>
                    <td className="px-3 py-2.5 text-right">{formatBaht(p.interest_paid)} ฿ ({p.interest_months_paid}ด.)</td>
                    <td className="px-3 py-2.5 text-right">{formatBaht(p.principal_paid)} ฿</td>
                    <td className="px-3 py-2.5 text-right font-bold">{formatBaht(p.total_paid)} ฿</td>
                    <td className="px-3 py-2.5">
                      {p.status === 'voided' ? (
                        <Badge variant="red">ยกเลิกแล้ว</Badge>
                      ) : (
                        <Badge variant="green">ปกติ</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {p.status === 'active' && (
                        <Button size="sm" variant="ghost" onClick={() => setVoidTarget(p)}>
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
        )}
      </Card>

      {/* Overdue Interest Popup Modal */}
      <Modal
        open={Boolean(overduePopup)}
        onClose={() => setOverduePopup(null)}
        title="แจ้งเตือนค้างชำระดอกเบี้ย!"
      >
        {overduePopup && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">
              <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-red-600" />
              <div>
                <p className="font-bold">
                  สมาชิก #{overduePopup.memberNo} {overduePopup.memberName}
                </p>
                <p className="mt-1 text-sm">
                  สัญญา <strong>{overduePopup.contractNo}</strong> มีดอกเบี้ยค้างชำระ{' '}
                  <strong className="text-red-700">{overduePopup.overdueMonths} เดือน</strong>{' '}
                  (รวมเดือนปัจจุบันเป็น <strong>{overduePopup.totalMonthsDue} เดือน</strong>)
                </p>
                <p className="mt-1 text-sm font-bold tabular-nums">
                  รวมดอกเบี้ยทั้งหมด {formatBahtUnit(overduePopup.totalDueAmount)}
                </p>
              </div>
            </div>
            <p className="text-xs text-[#475569]">
              หมายเหตุ: สามารถเลือกชำระดอกเบี้ยทีละเต็มเดือนก่อนได้ แต่จะต้องชำระดอกเบี้ยที่ค้างทั้งหมดให้ครบก่อน จึงจะสามารถชำระเงินต้นได้
            </p>
            <Button variant="primary" className="w-full" onClick={() => setOverduePopup(null)}>
              รับทราบและดำเนินการต่อ
            </Button>
          </div>
        )}
      </Modal>

      <VoidRequestModal
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        targetTable="loan_payments"
        targetId={voidTarget?.id ?? ''}
        targetLabel={
          voidTarget
            ? `รับชำระวันที่ ${formatThaiDate(voidTarget.payment_date)} จำนวน ${formatBahtUnit(voidTarget.total_paid)}`
            : ''
        }
        onSuccess={() => setFeedback({ type: 'success', text: 'ส่งคำขอยกเลิกไปยัง DevManager เรียบร้อยแล้ว' })}
      />
    </div>
  )
}
