import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowRightLeft,
  Clock,
  Eye,
  FileText,
  Landmark,
  Minus,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Undo2,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useFeedbackModal } from '../contexts/FeedbackModalContext'
import { supabase } from '../lib/supabase'
import {
  calcMonthlyInterestCeil,
  collateralTypeLabel,
  formatBaht,
  formatBahtUnit,
  formatThaiDate,
  loanTypeLabel,
} from '../lib/format'
import type { Contract, LoanInterestDue, Member, Profile } from '../types/database'
import { Badge, Button, Card, Modal, PageHeader, Spinner } from '../components/ui'
import { VoidRequestModal } from '../components/VoidRequestModal'

interface ContractGuarantorRow {
  contract_id: string
  guarantor_member_id: string
  is_active: boolean
  guarantor?: Pick<Member, 'member_no' | 'prefix' | 'full_name'> | null
}

export function ContractsPage() {
  const { user, isExecutive, isCreditOfficer, isDevManager, refreshMyContractIndex } = useAuth()
  const { showLoading, showSuccess, showError } = useFeedbackModal()
  const [loading, setLoading] = useState(true)
  const [contracts, setContracts] = useState<
    (Contract & { member?: Member; officer?: Profile })[]
  >([])
  const [duesByContract, setDuesByContract] = useState<Map<string, LoanInterestDue[]>>(new Map())
  const [guarantorsByContract, setGuarantorsByContract] = useState<
    Map<string, ContractGuarantorRow[]>
  >(new Map())
  const [contractNoByIdMap, setContractNoByIdMap] = useState<Map<string, string>>(new Map())
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('active')
  const [detailTarget, setDetailTarget] = useState<
    (Contract & { member?: Member; officer?: Profile }) | null
  >(null)
  const [voidTarget, setVoidTarget] = useState<Contract | null>(null)
  const [overdueTarget, setOverdueTarget] = useState<(Contract & { member?: Member }) | null>(null)
  const [overdueMonthsInput, setOverdueMonthsInput] = useState(0)
  const [savingOverdue, setSavingOverdue] = useState(false)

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

    const cNoMap = new Map<string, string>()
    for (const c of list) {
      cNoMap.set(c.id, c.contract_no)
    }

    const missingRefiIds = Array.from(
      new Set(
        list
          .map((c) => c.refinance_contract_id)
          .filter((id): id is string => Boolean(id) && !cNoMap.has(id as string))
      )
    )
    if (missingRefiIds.length > 0) {
      const { data: extraRefi } = await supabase
        .from('contracts')
        .select('id, contract_no')
        .in('id', missingRefiIds)
      for (const r of (extraRefi ?? []) as { id: string; contract_no: string }[]) {
        cNoMap.set(r.id, r.contract_no)
      }
    }
    setContractNoByIdMap(cNoMap)

    const allContractIds = list.map((c) => c.id)
    const activeIds = list.filter((c) => c.status === 'active').map((c) => c.id)

    const dmap = new Map<string, LoanInterestDue[]>()
    const gmap = new Map<string, ContractGuarantorRow[]>()
    const chunkSize = 200

    const duesPromises: Promise<void>[] = []
    for (let i = 0; i < activeIds.length; i += chunkSize) {
      const chunk = activeIds.slice(i, i + chunkSize)
      duesPromises.push(
        (async () => {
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
        })()
      )
    }

    const guarPromises: Promise<void>[] = []
    for (let i = 0; i < allContractIds.length; i += chunkSize) {
      const chunk = allContractIds.slice(i, i + chunkSize)
      guarPromises.push(
        (async () => {
          const { data: guarData } = await supabase
            .from('contract_guarantors')
            .select(
              'contract_id, guarantor_member_id, is_active, guarantor:members(member_no, prefix, full_name)'
            )
            .in('contract_id', chunk)
          for (const row of (guarData ?? []) as unknown as ContractGuarantorRow[]) {
            const arr = gmap.get(row.contract_id) ?? []
            arr.push(row)
            gmap.set(row.contract_id, arr)
          }
        })()
      )
    }

    await Promise.all([...duesPromises, ...guarPromises])
    setDuesByContract(dmap)
    setGuarantorsByContract(gmap)
    setLoading(false)
  }, [user, isExecutive, isCreditOfficer, isDevManager])

  useEffect(() => {
    loadData()
  }, [loadData])

  const openOverdueModal = (c: Contract & { member?: Member }) => {
    const unpaid = duesByContract.get(c.id) ?? []
    const bfUnpaidCount = unpaid.filter(
      (d) => d.is_brought_forward || d.business_day_id === null
    ).length
    setOverdueTarget(c)
    setOverdueMonthsInput(bfUnpaidCount)
  }

  const handleSaveOverdue = async () => {
    if (!overdueTarget) return
    setSavingOverdue(true)
    showLoading(`กำลังบันทึกดอกเบี้ยค้างชำระสัญญา ${overdueTarget.contract_no}...`)
    const { error } = await supabase.rpc('set_contract_brought_forward_dues', {
      p_contract_id: overdueTarget.id,
      p_overdue_months: overdueMonthsInput,
    })
    setSavingOverdue(false)
    if (error) {
      showError(error.message)
      return
    }
    showSuccess(
      `บันทึกดอกเบี้ยค้างชำระยกมาของสัญญา ${overdueTarget.contract_no} จำนวน ${overdueMonthsInput} เดือน เรียบร้อยแล้ว`
    )
    setOverdueTarget(null)
    await Promise.all([loadData(), refreshMyContractIndex()])
  }

  const filtered = useMemo(
    () =>
      contracts.filter((c) => {
        if (statusFilter !== 'all' && c.status !== statusFilter) return false
        const q = search.trim().toLowerCase()
        if (!q) return true
        return (
          c.contract_no.toLowerCase().includes(q) ||
          String(c.member?.member_no ?? '').toLowerCase().includes(q) ||
          (c.member?.full_name ?? '').toLowerCase().includes(q)
        )
      }),
    [contracts, statusFilter, search]
  )

  if (loading) return <Spinner label="กำลังโหลดรายการสัญญาเงินกู้..." />

  return (
    <div className="space-y-5">
      <PageHeader title="สัญญาเงินกู้" />

      <Card className="p-4 sm:p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#64748B]" />
              <input
                type="text"
                placeholder="ค้นหาสัญญา..."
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
              <option value="voided">ยกเลิกแล้ว</option>
              <option value="all">ทั้งหมด</option>
            </select>
          </div>
          <Badge variant="blue">{filtered.length} สัญญา</Badge>
        </div>

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-sm text-[#64748B]">
            <FileText className="h-8 w-8 opacity-40" />
            <p>ไม่พบสัญญาเงินกู้</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-left text-sm">
              <thead className="border-b border-[#E2E8F0] bg-slate-50 text-xs text-[#475569]">
                <tr>
                  <th className="px-3 py-2.5">เลขสัญญา</th>
                  <th className="px-3 py-2.5">ผู้กู้</th>
                  <th className="px-3 py-2.5">ประเภท / หลักประกัน</th>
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
                  const guarantors = guarantorsByContract.get(c.id) ?? []
                  const oldRefiNo = c.refinance_contract_id
                    ? contractNoByIdMap.get(c.refinance_contract_id) ?? '-'
                    : null

                  const isSpecial =
                    Boolean(c.requires_special_approval) ||
                    c.collateral_type === 'guarantors_special'
                  const isAssetCollateral =
                    Boolean(c.collateral_type) &&
                    c.collateral_type !== 'savings_book' &&
                    c.collateral_type !== 'guarantors_special'
                  const isSavingsBook =
                    c.collateral_type === 'savings_book' ||
                    (!c.collateral_type &&
                      c.loan_type_code === 'general' &&
                      !isSpecial &&
                      guarantors.length === 0)

                  return (
                    <tr
                      key={c.id}
                      className={c.status === 'voided' ? 'bg-red-50/40 line-through opacity-70' : ''}
                    >
                      <td className="px-3 py-2.5 align-top">
                        <button
                          type="button"
                          onClick={() => setDetailTarget(c)}
                          className="font-mono text-xs font-bold text-[#1E3A8A] hover:underline"
                        >
                          {c.contract_no}
                        </button>
                        {c.refinance_contract_id && (
                          <div className="mt-1">
                            <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900 border border-amber-200">
                              <ArrowRightLeft className="h-3 w-3" />
                              รีไฟแนนซ์ ({oldRefiNo})
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-2.5 align-top">
                        #{c.member?.member_no}{' '}
                        {c.member?.prefix ? `${c.member.prefix}` : ''}
                        {c.member?.full_name}
                        <p className="text-[11px] text-[#64748B]">
                          เริ่ม {formatThaiDate(c.start_date)}
                        </p>
                      </td>

                      <td className="px-3 py-2.5 align-top text-xs space-y-1">
                        <div>
                          <span className="font-semibold text-[#0F172A]">
                            {loanTypeLabel(c.loan_type_code)}
                          </span>{' '}
                          <span className="text-[#64748B]">({c.interest_rate_percent}%/ด.)</span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {isSavingsBook && <Badge variant="green">สมุดสัจจะ</Badge>}
                          {isSpecial && <Badge variant="red">อนุมัติพิเศษ + ผู้ค้ำ</Badge>}
                          {isAssetCollateral && (
                            <Badge variant="gold">
                              หลักทรัพย์ ({collateralTypeLabel(c.collateral_type)})
                            </Badge>
                          )}
                          {!isSpecial && !isAssetCollateral && guarantors.length > 0 && (
                            <Badge variant="neutral">ผู้ค้ำ {guarantors.length} คน</Badge>
                          )}
                        </div>
                        {guarantors.length > 0 && (
                          <p className="text-[11px] text-[#475569]">
                            ค้ำ:{' '}
                            {guarantors
                              .map((g) =>
                                g.guarantor
                                  ? `#${g.guarantor.member_no} ${g.guarantor.full_name}`
                                  : ''
                              )
                              .filter(Boolean)
                              .join(', ')}
                          </p>
                        )}
                        {isAssetCollateral && c.collateral_description && (
                          <p className="max-w-[220px] truncate text-[11px] text-[#475569]">
                            {c.collateral_ref_no ? `[${c.collateral_ref_no}] ` : ''}
                            {c.collateral_description}
                          </p>
                        )}
                      </td>

                      <td className="px-3 py-2.5 align-top text-right">
                        <div>{formatBahtUnit(c.principal_amount)}</div>
                        {c.refinance_contract_id && c.net_disbursement_amount != null && (
                          <p className="text-[11px] font-semibold text-emerald-700">
                            สุทธิ {formatBaht(c.net_disbursement_amount)} ฿
                          </p>
                        )}
                      </td>

                      <td className="px-3 py-2.5 align-top text-right font-bold text-[#0F172A]">
                        {formatBahtUnit(c.remaining_principal)}
                      </td>

                      <td className="px-3 py-2.5 align-top text-xs">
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

                      <td className="px-3 py-2.5 align-top text-xs">
                        {c.officer?.prefix ? `${c.officer.prefix}` : ''}
                        {c.officer?.full_name}
                      </td>

                      <td className="px-3 py-2.5 align-top">
                        {c.status === 'active' && <Badge variant="blue">ปกติ</Badge>}
                        {c.status === 'paid_off' && <Badge variant="green">ปิดแล้ว</Badge>}
                        {c.status === 'voided' && <Badge variant="red">ยกเลิก</Badge>}
                      </td>

                      <td className="px-3 py-2.5 align-top text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label="รายละเอียดสัญญา"
                            onClick={() => setDetailTarget(c)}
                          >
                            <Eye className="h-3.5 w-3.5 text-[#1E3A8A]" />
                            รายละเอียด
                          </Button>
                          {c.status === 'active' && (c.officer_id === user?.id || isDevManager) && (
                            <>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => openOverdueModal(c)}
                              >
                                <Clock className="h-3.5 w-3.5 text-amber-700" />
                                ดอกเบี้ยค้างยกมา
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setVoidTarget(c)}>
                                <Undo2 className="h-3.5 w-3.5" />
                                ขอยกเลิก
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Contract Detail Modal (Collateral, Guarantors & Refinance Breakdown) */}
      <Modal
        open={Boolean(detailTarget)}
        onClose={() => setDetailTarget(null)}
        title={detailTarget ? `รายละเอียดสัญญา ${detailTarget.contract_no}` : ''}
      >
        {detailTarget &&
          (() => {
            const guarantors = guarantorsByContract.get(detailTarget.id) ?? []
            const oldRefiNo = detailTarget.refinance_contract_id
              ? contractNoByIdMap.get(detailTarget.refinance_contract_id) ?? '-'
              : null
            const isSpecial =
              Boolean(detailTarget.requires_special_approval) ||
              detailTarget.collateral_type === 'guarantors_special'
            const isAssetCollateral =
              Boolean(detailTarget.collateral_type) &&
              detailTarget.collateral_type !== 'savings_book' &&
              detailTarget.collateral_type !== 'guarantors_special'

            return (
              <div className="space-y-3.5 text-xs tabular-nums">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="blue">{loanTypeLabel(detailTarget.loan_type_code)}</Badge>
                  {detailTarget.status === 'active' && <Badge variant="blue">ปกติ</Badge>}
                  {detailTarget.status === 'paid_off' && <Badge variant="green">ปิดแล้ว</Badge>}
                  {detailTarget.status === 'voided' && <Badge variant="red">ยกเลิก</Badge>}
                  {isSpecial && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-bold text-white">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      อนุมัติพิเศษ (เกินสัจจะ)
                    </span>
                  )}
                  {!isSpecial && !isAssetCollateral && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                      สมุดสัจจะค้ำประกัน
                    </span>
                  )}
                </div>

                <div className="rounded-xl border border-[#E2E8F0] bg-slate-50 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[#64748B]">ผู้กู้</span>
                    <span className="font-bold text-[#0F172A]">
                      #{detailTarget.member?.member_no} {detailTarget.member?.prefix}
                      {detailTarget.member?.full_name}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#64748B]">วันที่เริ่มสัญญา</span>
                    <span className="font-semibold text-[#0F172A]">
                      {formatThaiDate(detailTarget.start_date)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#64748B]">วงเงินกู้</span>
                    <span className="font-bold text-[#0F172A]">
                      {formatBahtUnit(detailTarget.principal_amount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#64748B]">เงินต้นคงเหลือ</span>
                    <span className="font-bold text-[#1E3A8A]">
                      {formatBahtUnit(detailTarget.remaining_principal)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#64748B]">ผู้ดูแลสัญญา</span>
                    <span className="font-semibold text-[#0F172A]">
                      {detailTarget.officer?.prefix}
                      {detailTarget.officer?.full_name}
                    </span>
                  </div>
                </div>

                {/* Refinance Breakdown */}
                {detailTarget.refinance_contract_id && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-3.5 space-y-1.5 text-amber-950">
                    <div className="flex items-center gap-1.5 font-bold">
                      <ArrowRightLeft className="h-4 w-4 text-amber-700" />
                      <span>รีไฟแนนซ์ปิดสัญญาเดิม {oldRefiNo}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>หักปิดเงินต้นเดิม</span>
                      <span className="font-semibold">
                        -{formatBahtUnit(detailTarget.refinance_payoff_principal ?? 0)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>หักดอกเบี้ยค้างเดิม</span>
                      <span className="font-semibold">
                        -{formatBahtUnit(detailTarget.refinance_payoff_interest ?? 0)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t border-amber-200 pt-1.5">
                      <span className="font-bold">ยอดจ่ายเงินสดสุทธิ</span>
                      <span className="text-sm font-extrabold text-emerald-700">
                        {formatBahtUnit(
                          detailTarget.net_disbursement_amount ?? detailTarget.principal_amount
                        )}
                      </span>
                    </div>
                  </div>
                )}

                {/* Guarantors */}
                {guarantors.length > 0 && (
                  <div className="rounded-xl border border-[#CBD5E1] bg-white p-3.5 space-y-1.5">
                    <p className="font-bold text-[#0F172A]">
                      ผู้ค้ำประกัน ({guarantors.length} คน)
                    </p>
                    <ul className="space-y-1 text-[#334155]">
                      {guarantors.map((g) => (
                        <li
                          key={g.guarantor_member_id}
                          className="flex items-center justify-between"
                        >
                          <span className="font-medium text-[#0F172A]">
                            #{g.guarantor?.member_no} {g.guarantor?.prefix}
                            {g.guarantor?.full_name}
                          </span>
                          <Badge variant={g.is_active ? 'green' : 'neutral'}>
                            {g.is_active ? 'มีผลค้ำประกัน' : 'ปลดภาระแล้ว'}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Emergency / Asset Collateral */}
                {isAssetCollateral && (
                  <div className="rounded-xl border border-[#CBD5E1] bg-white p-3.5 space-y-1.5">
                    <div className="flex items-center gap-1.5 font-bold text-[#0F172A]">
                      <Landmark className="h-4 w-4 text-[#1E3A8A]" />
                      <span>หลักทรัพย์ค้ำประกัน</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#64748B]">ประเภท</span>
                      <span className="font-semibold text-[#0F172A]">
                        {collateralTypeLabel(detailTarget.collateral_type)}
                      </span>
                    </div>
                    {detailTarget.collateral_ref_no && (
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748B]">เลขที่เอกสารสิทธิ์ / ทะเบียน</span>
                        <span className="font-semibold text-[#0F172A]">
                          {detailTarget.collateral_ref_no}
                        </span>
                      </div>
                    )}
                    {detailTarget.collateral_estimated_value != null && (
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748B]">มูลค่าประเมิน</span>
                        <span className="font-semibold text-[#1E3A8A]">
                          {formatBahtUnit(detailTarget.collateral_estimated_value)}
                        </span>
                      </div>
                    )}
                    {detailTarget.collateral_description && (
                      <div className="border-t border-[#E2E8F0] pt-1.5">
                        <span className="text-[#64748B]">รายละเอียด: </span>
                        <span className="font-medium text-[#0F172A]">
                          {detailTarget.collateral_description}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {detailTarget.notes && (
                  <div className="rounded-lg bg-slate-50 px-3 py-2 text-[#475569]">
                    หมายเหตุ: {detailTarget.notes}
                  </div>
                )}

                <div className="flex justify-end pt-1">
                  <Button variant="outline" onClick={() => setDetailTarget(null)}>
                    ปิด
                  </Button>
                </div>
              </div>
            )
          })()}
      </Modal>

      {/* Brought-forward Overdue Interest Modal */}
      <Modal
        open={Boolean(overdueTarget)}
        onClose={() => setOverdueTarget(null)}
        title={overdueTarget ? `ดอกเบี้ยค้างยกมา — ${overdueTarget.contract_no}` : ''}
      >
        {overdueTarget &&
          (() => {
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
                    เงินต้นคงเหลือ:{' '}
                    <strong>{formatBahtUnit(overdueTarget.remaining_principal)}</strong> •
                    ดอกเบี้ยต่อเดือน: <strong>{formatBahtUnit(monthly)}</strong>
                  </p>
                </div>

                <div>
                  <p className="mb-2 text-xs font-semibold text-[#334155]">จำนวนเดือนค้างชำระ</p>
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
                      <p className="text-2xl font-bold text-[#1E3A8A]">
                        {overdueMonthsInput} เดือน
                      </p>
                      <p className="text-xs font-semibold text-amber-800">
                        {formatBahtUnit(monthly * overdueMonthsInput)}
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
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button variant="outline" onClick={() => setOverdueTarget(null)}>
                    ยกเลิก
                  </Button>
                  <Button variant="primary" onClick={handleSaveOverdue} disabled={savingOverdue}>
                    {savingOverdue ? 'กำลังบันทึก...' : 'บันทึก'}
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
        onSuccess={() => showSuccess('ส่งคำขอยกเลิกสัญญาไปยัง DevManager เรียบร้อยแล้ว')}
      />
    </div>
  )
}
