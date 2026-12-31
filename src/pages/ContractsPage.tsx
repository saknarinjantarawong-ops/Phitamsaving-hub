import { useCallback, useEffect, useState } from 'react'
import { Clock, FileText, Minus, Plus, Search, Undo2 } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import {
  calcMonthlyInterestCeil,
  formatBahtUnit,
  formatThaiDate,
  loanTypeLabel,
} from '../lib/format'
import type { Contract, LoanInterestDue, Member, Profile } from '../types/database'
import { Alert, Badge, Button, Card, Modal, PageHeader, Spinner } from '../components/ui'
import { VoidRequestModal } from '../components/VoidRequestModal'

export function ContractsPage() {
  const { user, isExecutive, isCreditOfficer, isDevManager, refreshMyContractIndex } = useAuth()
  const [loading, setLoading] = useState(true)
  const [contracts, setContracts] = useState<(Contract & { member?: Member; officer?: Profile })[]>([])
  const [duesByContract, setDuesByContract] = useState<Map<string, LoanInterestDue[]>>(new Map())
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('active')
  const [voidTarget, setVoidTarget] = useState<Contract | null>(null)
  const [overdueTarget, setOverdueTarget] = useState<(Contract & { member?: Member }) | null>(null)
  const [overdueMonthsInput, setOverdueMonthsInput] = useState(0)
  const [savingOverdue, setSavingOverdue] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const loadData = useCallback(async () => {
    if (!user) return
    setLoading(true)
    let q = supabase
      .from('contracts')
      .select('*, member:members(*), officer:profiles(*)')
      .order('created_at', { ascending: false })

    if (!isExecutive && !isCreditOfficer && !isDevManager) {
      q = q.eq('officer_id', user.id)
    }
    const { data } = await q
    const list = (data ?? []) as (Contract & { member?: Member; officer?: Profile })[]
    setContracts(list)

    const activeIds = list.filter((c) => c.status === 'active').map((c) => c.id)
    if (activeIds.length > 0) {
      const dmap = new Map<string, LoanInterestDue[]>()
      const chunkSize = 200
      for (let i = 0; i < activeIds.length; i += chunkSize) {
        const chunk = activeIds.slice(i, i + chunkSize)
        const { data: duesData } = await supabase
          .from('loan_interest_dues')
          .select('*')
          .in('contract_id', chunk)
          .eq('status', 'unpaid')
          .order('period_year_be', { ascending: true })
          .order('period_month', { ascending: true })
        for (const d of (duesData ?? []) as LoanInterestDue[]) {
          const arr = dmap.get(d.contract_id) ?? []
          arr.push(d)
          dmap.set(d.contract_id, arr)
        }
      }
      setDuesByContract(dmap)
    } else {
      setDuesByContract(new Map())
    }

    setLoading(false)
  }, [user, isExecutive, isCreditOfficer, isDevManager])

  useEffect(() => {
    loadData()
  }, [loadData])

  const openOverdueModal = (c: Contract & { member?: Member }) => {
    const unpaid = duesByContract.get(c.id) ?? []
    const bfUnpaidCount = unpaid.filter((d) => d.is_brought_forward || d.business_day_id === null).length
    setOverdueTarget(c)
    setOverdueMonthsInput(bfUnpaidCount)
  }

  const handleSaveOverdue = async () => {
    if (!overdueTarget) return
    setSavingOverdue(true)
    setFeedback(null)
    const { error } = await supabase.rpc('set_contract_brought_forward_dues', {
      p_contract_id: overdueTarget.id,
      p_overdue_months: overdueMonthsInput,
    })
    setSavingOverdue(false)
    if (error) {
      setFeedback({ type: 'error', text: error.message })
      return
    }
    setFeedback({
      type: 'success',
      text: `บันทึกดอกเบี้ยค้างชำระยกมาของสัญญา ${overdueTarget.contract_no} จำนวน ${overdueMonthsInput} เดือน เรียบร้อยแล้ว`,
    })
    setOverdueTarget(null)
    await Promise.all([loadData(), refreshMyContractIndex()])
  }

  const filtered = contracts.filter((c) => {
    if (statusFilter !== 'all' && c.status !== statusFilter) return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      c.contract_no.toLowerCase().includes(q) ||
      String(c.member?.member_no ?? '').toLowerCase().includes(q) ||
      (c.member?.full_name ?? '').toLowerCase().includes(q)
    )
  })

  if (loading) return <Spinner label="กำลังโหลดรายการสัญญาเงินกู้..." />

  return (
    <div className="space-y-5">
      <PageHeader
        title="สัญญาเงินกู้ (Contracts)"
        subtitle="รูปแบบเลขที่สัญญา: เลขสมาชิก-ดด/ปป (เช่น 359-03/69) • เจ้าหน้าที่ผู้ดูแลสัญญารับผิดชอบจนกว่าหนี้จะเป็น 0"
      />

      {feedback && (
        <Alert variant={feedback.type === 'success' ? 'success' : 'error'}>{feedback.text}</Alert>
      )}

      <Card className="p-4 sm:p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#64748B]" />
              <input
                type="text"
                placeholder="ค้นหาเลขสัญญา (เช่น 359-03/69), เลขสมาชิก หรือชื่อ..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 text-sm"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[42px] rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm"
            >
              <option value="active">กำลังผ่อนชำระ</option>
              <option value="paid_off">ปิดสัญญาแล้ว</option>
              <option value="voided">ยกเลิกแล้ว (Voided)</option>
              <option value="all">ทั้งหมด</option>
            </select>
          </div>
          <Badge variant="blue">{filtered.length} สัญญา</Badge>
        </div>

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-sm text-[#64748B]">
            <FileText className="h-8 w-8 opacity-40" />
            <p>ไม่พบสัญญาเงินกู้ตามเงื่อนไขที่ค้นหา</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="border-b border-[#E2E8F0] bg-slate-50 text-xs text-[#475569]">
                <tr>
                  <th className="px-3 py-2.5">เลขสัญญา</th>
                  <th className="px-3 py-2.5">ผู้กู้</th>
                  <th className="px-3 py-2.5">ประเภท / ดอกเบี้ย</th>
                  <th className="px-3 py-2.5 text-right">วงเงินกู้</th>
                  <th className="px-3 py-2.5 text-right">คงเหลือ</th>
                  <th className="px-3 py-2.5">ดอกเบี้ยค้าง</th>
                  <th className="px-3 py-2.5">ผู้ดูแล</th>
                  <th className="px-3 py-2.5">สถานะ</th>
                  <th className="px-3 py-2.5 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                {filtered.map((c) => {
                  const unpaidDues = duesByContract.get(c.id) ?? []
                  const totalDueBaht = unpaidDues.reduce((s, d) => s + Number(d.amount_due), 0)
                  return (
                    <tr
                      key={c.id}
                      className={c.status === 'voided' ? 'bg-red-50/40 line-through opacity-70' : ''}
                    >
                      <td className="px-3 py-2.5 font-mono text-xs font-bold text-[#1E3A8A]">
                        {c.contract_no}
                      </td>
                      <td className="px-3 py-2.5">
                        #{c.member?.member_no}{' '}
                        {c.member?.prefix ? `${c.member.prefix} ` : ''}
                        {c.member?.full_name}
                        <p className="text-[11px] text-[#64748B]">เริ่ม {formatThaiDate(c.start_date)}</p>
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        {loanTypeLabel(c.loan_type_code)}
                        <p className="text-[#64748B]">{c.interest_rate_percent}% / เดือน</p>
                      </td>
                      <td className="px-3 py-2.5 text-right">{formatBahtUnit(c.principal_amount)}</td>
                      <td className="px-3 py-2.5 text-right font-bold text-[#0F172A]">
                        {formatBahtUnit(c.remaining_principal)}
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        {unpaidDues.length > 0 ? (
                          <div>
                            <Badge variant={unpaidDues.length >= 2 ? 'red' : 'gold'}>
                              ค้าง {unpaidDues.length} เดือน
                            </Badge>
                            <p className="mt-0.5 text-[11px] font-semibold text-red-700">
                              {formatBahtUnit(totalDueBaht)}
                            </p>
                          </div>
                        ) : (
                          <span className="text-[#94A3B8]">ไม่ค้าง</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        {c.officer?.prefix ? `${c.officer.prefix} ` : ''}
                        {c.officer?.full_name}
                      </td>
                      <td className="px-3 py-2.5">
                        {c.status === 'active' && <Badge variant="blue">ปกติ</Badge>}
                        {c.status === 'paid_off' && <Badge variant="green">ปิดแล้ว</Badge>}
                        {c.status === 'voided' && <Badge variant="red">ยกเลิก</Badge>}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {c.status === 'active' && (c.officer_id === user?.id || isDevManager) && (
                          <div className="inline-flex flex-wrap justify-end gap-1">
                            <Button size="sm" variant="ghost" onClick={() => openOverdueModal(c)}>
                              <Clock className="h-3.5 w-3.5 text-amber-700" />
                              ดอกเบี้ยค้างยกมา
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setVoidTarget(c)}>
                              <Undo2 className="h-3.5 w-3.5" />
                              ขอยกเลิก
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Brought-forward Overdue Interest Modal */}
      <Modal
        open={Boolean(overdueTarget)}
        onClose={() => setOverdueTarget(null)}
        title={
          overdueTarget
            ? `ตั้งค่าดอกเบี้ยค้างชำระยกมา — สัญญา ${overdueTarget.contract_no}`
            : ''
        }
      >
        {overdueTarget && (() => {
          const monthly = calcMonthlyInterestCeil(
            overdueTarget.remaining_principal,
            overdueTarget.interest_rate_percent
          )
          return (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#E2E8F0] bg-slate-50 p-3.5 text-xs space-y-1">
                <p>
                  ผู้กู้:{' '}
                  <strong>
                    #{overdueTarget.member?.member_no} {overdueTarget.member?.prefix}{' '}
                    {overdueTarget.member?.full_name}
                  </strong>
                </p>
                <p>
                  เงินต้นคงเหลือ: <strong>{formatBahtUnit(overdueTarget.remaining_principal)}</strong> •
                  ดอกเบี้ยต่อเดือน (ปัดขึ้นบาทเต็ม): <strong>{formatBahtUnit(monthly)}</strong>
                </p>
              </div>

              <div>
                <p className="mb-2 text-xs font-semibold text-[#334155]">
                  จำนวนเดือนที่ค้างชำระดอกเบี้ยยกมาก่อนเริ่มระบบ:
                </p>
                <div className="flex items-center justify-center gap-4 rounded-xl border border-[#CBD5E1] bg-white p-4">
                  <button
                    type="button"
                    onClick={() => setOverdueMonthsInput((v) => Math.max(0, v - 1))}
                    disabled={overdueMonthsInput <= 0}
                    className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#CBD5E1] bg-slate-50 text-[#0F172A] disabled:opacity-30"
                  >
                    <Minus className="h-5 w-5" />
                  </button>
                  <div className="min-w-[120px] text-center tabular-nums">
                    <p className="text-2xl font-bold text-[#1E3A8A]">{overdueMonthsInput} เดือน</p>
                    <p className="text-xs font-semibold text-amber-800">
                      รวม {formatBahtUnit(monthly * overdueMonthsInput)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOverdueMonthsInput((v) => Math.min(60, v + 1))}
                    className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#CBD5E1] bg-[#EFF6FF] text-[#1E3A8A]"
                  >
                    <Plus className="h-5 w-5" />
                  </button>
                </div>
                <p className="mt-2 text-[11px] text-[#64748B]">
                  * ระบบจะสร้างงวดดอกเบี้ยค้างย้อนหลังตามลำดับเดือนเก่าสุดก่อน (FIFO) เพื่อให้สมาชิกต้องเคลียร์ดอกเบี้ยค้างทั้งหมดก่อนตัดเงินต้นตามกฎของกลุ่มครับ
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" onClick={() => setOverdueTarget(null)}>
                  ยกเลิก
                </Button>
                <Button variant="primary" onClick={handleSaveOverdue} disabled={savingOverdue}>
                  {savingOverdue ? 'กำลังบันทึก...' : 'บันทึกดอกเบี้ยค้างยกมา'}
                </Button>
              </div>
            </div>
          )
        })()}
      </Modal>

      <VoidRequestModal
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        targetTable="contracts"
        targetId={voidTarget?.id ?? ''}
        targetLabel={
          voidTarget
            ? `สัญญา ${voidTarget.contract_no} (${formatBahtUnit(voidTarget.principal_amount)})`
            : ''
        }
        onSuccess={() =>
          setFeedback({
            type: 'success',
            text: 'ส่งคำขอยกเลิกสัญญาไปยัง DevManager เรียบร้อยแล้ว',
          })
        }
      />
    </div>
  )
}
