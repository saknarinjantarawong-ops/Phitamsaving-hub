import React, { useCallback, useEffect, useState } from 'react'
import { ArrowRightLeft, FileCheck2, ShieldAlert, Send } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { fetchAllMembers, supabase } from '../lib/supabase'
import { formatBahtUnit, formatContractNo, formatThaiDate, loanTypeLabel } from '../lib/format'
import type {
  Contract,
  GuarantorLiability,
  LoanRequest,
  LoanType,
  Member,
  Profile,
} from '../types/database'
import {
  Alert,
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

export function LoanRequestsPage() {
  const { isCreditOfficer, activeBusinessDay } = useAuth()
  const [loading, setLoading] = useState(true)
  const [members, setMembers] = useState<Member[]>([])
  const [loanTypes, setLoanTypes] = useState<LoanType[]>([])
  const [officers, setOfficers] = useState<Profile[]>([])
  const [requests, setRequests] = useState<(LoanRequest & { member?: Member })[]>([])
  const [contracts, setContracts] = useState<(Contract & { member?: Member; officer?: Profile })[]>([])

  // Create Loan Request Form
  const [selectedMemberId, setSelectedMemberId] = useState('')
  const [snapshotLoading, setSnapshotLoading] = useState(false)
  const [memberSnapshot, setMemberSnapshot] = useState<{
    savings: number
    activeContracts: Contract[]
    totalDebt: number
    guarantees: GuarantorLiability[]
    totalGuarantee: number
  } | null>(null)
  const [loanTypeCode, setLoanTypeCode] = useState('general')
  const [amount, setAmount] = useState('')
  const [assignedOfficerId, setAssignedOfficerId] = useState('')
  const [guarantorIds, setGuarantorIds] = useState<string[]>([])
  const [purpose, setPurpose] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Transfer Contract Modal
  const [transferContract, setTransferContract] = useState<Contract | null>(null)
  const [newOfficerId, setNewOfficerId] = useState('')
  const [transferReason, setTransferReason] = useState('')

  const loadData = useCallback(async () => {
    setLoading(true)
    const [allMembers, ltRes, pRes, reqRes, cRes] = await Promise.all([
      fetchAllMembers({ onlyActive: true }),
      supabase.from('loan_types').select('*').eq('is_active', true),
      supabase.from('profiles').select('*').eq('is_active', true).order('full_name'),
      supabase.from('loan_requests').select('*, member:members(*)').order('created_at', { ascending: false }).limit(30),
      supabase.from('contracts').select('*, member:members(*), officer:profiles(*)').eq('status', 'active').order('created_at', { ascending: false }),
    ])
    setMembers(allMembers)
    setLoanTypes((ltRes.data ?? []) as LoanType[])
    setOfficers((pRes.data ?? []) as Profile[])
    setRequests((reqRes.data ?? []) as (LoanRequest & { member?: Member })[])
    setContracts((cRes.data ?? []) as (Contract & { member?: Member; officer?: Profile })[])
    setLoading(false)
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Load live member summary IMMEDIATELY when member is selected
  useEffect(() => {
    if (!selectedMemberId) {
      setMemberSnapshot(null)
      return
    }
    const targetMember = members.find((m) => m.id === selectedMemberId)
    setSnapshotLoading(true)
    Promise.all([
      supabase.from('contracts').select('*').eq('member_id', selectedMemberId).eq('status', 'active'),
      supabase.from('v_guarantor_liabilities').select('*').eq('guarantor_member_id', selectedMemberId),
    ]).then(([cRes, gRes]) => {
      const ac = (cRes.data ?? []) as Contract[]
      const gl = ((gRes.data ?? []) as GuarantorLiability[]).filter((g) => g.effective_liability > 0)
      setMemberSnapshot({
        savings: Number(targetMember?.savings_balance ?? 0),
        activeContracts: ac,
        totalDebt: ac.reduce((s, c) => s + Number(c.remaining_principal || 0), 0),
        guarantees: gl,
        totalGuarantee: gl.reduce((s, g) => s + Number(g.effective_liability || 0), 0),
      })
      setSnapshotLoading(false)
    })
  }, [selectedMemberId, members])

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    setFeedback(null)
    if (!selectedMemberId || !assignedOfficerId || !amount || Number(amount) <= 0) {
      setFeedback({ type: 'error', text: 'กรุณาเลือกสมาชิก เจ้าหน้าที่ผู้ดูแล และระบุจำนวนเงินกู้' })
      return
    }
    setSubmitting(true)
    const { error } = await supabase.rpc('create_loan_request', {
      p_member_id: selectedMemberId,
      p_loan_type_code: loanTypeCode,
      p_requested_amount: Number(amount),
      p_assigned_officer_id: assignedOfficerId,
      p_guarantor_member_ids: guarantorIds,
      p_purpose: purpose.trim(),
    })
    setSubmitting(false)
    if (error) {
      setFeedback({ type: 'error', text: error.message })
      return
    }
    setFeedback({ type: 'success', text: 'ส่งคำขอสินเชื่อไปยังประธานเพื่อพิจารณาเรียบร้อยแล้ว' })
    setSelectedMemberId('')
    setAmount('')
    setGuarantorIds([])
    setPurpose('')
    loadData()
  }

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!transferContract || !newOfficerId) return
    setSubmitting(true)
    const { error } = await supabase.rpc('transfer_contract', {
      p_contract_id: transferContract.id,
      p_new_officer_id: newOfficerId,
      p_reason: transferReason.trim(),
    })
    setSubmitting(false)
    if (error) setFeedback({ type: 'error', text: error.message })
    else {
      setFeedback({ type: 'success', text: `โอนย้ายสัญญา ${transferContract.contract_no} เรียบร้อยแล้ว` })
      setTransferContract(null)
      setTransferReason('')
      setNewOfficerId('')
      loadData()
    }
  }

  if (loading) return <Spinner label="กำลังโหลดข้อมูลฝ่ายสินเชื่อ..." />

  return (
    <div className="space-y-6">
      <PageHeader
        title="คำขอสินเชื่อ & โอนย้ายสัญญา"
        subtitle="สร้างคำขอส่งประธานอนุมัติ พร้อมสรุปสัจจะ หนี้เดิม และภาระค้ำประกันทันที"
      />

      {feedback && (
        <Alert variant={feedback.type === 'success' ? 'success' : 'error'}>{feedback.text}</Alert>
      )}

      {isCreditOfficer && (
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-2">
            <FileCheck2 className="h-5 w-5 text-[#1E3A8A]" />
            <h2 className="text-base font-bold text-[#0F172A]">สร้างคำขอสินเชื่อใหม่</h2>
          </div>

          <form onSubmit={handleCreateRequest} className="space-y-4">
            <SelectField
              label="1. เลือกสมาชิกผู้ขอกู้ *"
              value={selectedMemberId}
              onChange={(e) => {
                setSelectedMemberId(e.target.value)
                setGuarantorIds((prev) => prev.filter((id) => id !== e.target.value))
              }}
              required
            >
              <option value="">— เลือกสมาชิก —</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  #{m.member_no} {m.prefix}{m.full_name} {m.nickname ? `(${m.nickname})` : ''}
                </option>
              ))}
            </SelectField>

            {/* Instant 3-Point Credit Snapshot */}
            {snapshotLoading && <Spinner label="กำลังดึงข้อมูลสถานะการเงินของสมาชิก..." />}
            {memberSnapshot && (
              <div className="rounded-xl border border-[#1E3A8A]/30 bg-[#EFF6FF]/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wide text-[#1E3A8A]">
                    สรุปข้อมูลสมาชิกทันทีก่อนสร้างคำขอ
                  </p>
                  {(() => {
                    const selMember = members.find((m) => m.id === selectedMemberId)
                    if (!selMember || !activeBusinessDay) return null
                    const expectedNo = formatContractNo(
                      selMember.member_no,
                      activeBusinessDay.month,
                      activeBusinessDay.year_be
                    )
                    const alreadyThisMonth = memberSnapshot.activeContracts.some(
                      (c) => c.contract_no === expectedNo
                    )
                    return alreadyThisMonth ? (
                      <Badge variant="red">
                        มีสัญญารอบนี้แล้ว ({expectedNo}) — กู้ซ้ำในเดือนเดียวกันไม่ได้
                      </Badge>
                    ) : (
                      <Badge variant="gold">
                        เลขสัญญาเมื่ออนุมัติในรอบนี้: {expectedNo}
                      </Badge>
                    )
                  })()}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 tabular-nums">
                  <div className="rounded-lg bg-white p-3 border border-[#BFDBFE]">
                    <p className="text-xs text-[#64748B]">1. เงินฝากสัจจะปัจจุบัน</p>
                    <p className="mt-1 text-lg font-bold text-[#1E3A8A]">{formatBahtUnit(memberSnapshot.savings)}</p>
                  </div>
                  <div className="rounded-lg bg-white p-3 border border-[#BFDBFE]">
                    <p className="text-xs text-[#64748B]">2. สัญญาค้างชำระ ({memberSnapshot.activeContracts.length} สัญญา)</p>
                    <p className="mt-1 text-lg font-bold text-[#0F172A]">{formatBahtUnit(memberSnapshot.totalDebt)}</p>
                  </div>
                  <div className="rounded-lg bg-white p-3 border border-[#BFDBFE]">
                    <p className="text-xs text-[#64748B]">3. ภาระค้ำประกัน ({memberSnapshot.guarantees.length} สัญญา)</p>
                    <p className="mt-1 text-lg font-bold text-[#A16207]">{formatBahtUnit(memberSnapshot.totalGuarantee)}</p>
                  </div>
                </div>
                {memberSnapshot.guarantees.length > 0 && (
                  <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                    <p className="mb-1 flex items-center gap-1 font-bold">
                      <ShieldAlert className="h-4 w-4" />
                      รายชื่อสมาชิกที่กำลังค้ำประกันอยู่:
                    </p>
                    <ul className="list-disc pl-5 space-y-0.5">
                      {memberSnapshot.guarantees.map((g) => (
                        <li key={g.guarantee_id}>
                          #{g.borrower_member_no} {g.borrower_name} (สัญญา {g.contract_no}) — ภาระ{' '}
                          <strong>{formatBahtUnit(g.effective_liability)}</strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <SelectField
                label="ประเภทเงินกู้ *"
                value={loanTypeCode}
                onChange={(e) => setLoanTypeCode(e.target.value)}
              >
                {loanTypes.map((lt) => (
                  <option key={lt.code} value={lt.code}>
                    {lt.name_th} ({lt.interest_rate_percent}%/ด.)
                  </option>
                ))}
              </SelectField>
              <InputField
                label="จำนวนเงินที่ขอกู้ (บาท) *"
                type="number"
                min="1"
                step="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
              <SelectField
                label="เจ้าหน้าที่ผู้ดูแลสัญญา *"
                value={assignedOfficerId}
                onChange={(e) => setAssignedOfficerId(e.target.value)}
                required
              >
                <option value="">— เลือกเจ้าหน้าที่ —</option>
                {officers.map((o) => (
                  <option key={o.id} value={o.id}>{o.prefix}{o.full_name}</option>
                ))}
              </SelectField>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-semibold text-[#334155]">
                เลือกผู้ค้ำประกัน (เลือกได้หลายคน — นับเต็มยอดต่อคน)
              </span>
              <div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto rounded-lg border border-[#CBD5E1] bg-slate-50 p-2.5">
                {members
                  .filter((m) => m.id !== selectedMemberId)
                  .map((m) => {
                    const checked = guarantorIds.includes(m.id)
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          setGuarantorIds((prev) =>
                            checked ? prev.filter((id) => id !== m.id) : [...prev, m.id]
                          )
                        }
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          checked
                            ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                            : 'border-[#CBD5E1] bg-white text-[#334155]'
                        }`}
                      >
                        #{m.member_no} {m.full_name}
                      </button>
                    )
                  })}
              </div>
            </div>

            <TextareaField
              label="วัตถุประสงค์การกู้"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
            />

            <Button type="submit" variant="primary" disabled={submitting}>
              <Send className="h-4 w-4" />
              {submitting ? 'กำลังส่งคำขอ...' : 'ส่งคำขอให้ประธานอนุมัติ'}
            </Button>
          </form>
        </Card>
      )}

      {/* Loan Requests History */}
      <Card className="p-5">
        <h2 className="mb-3 text-base font-bold text-[#0F172A]">รายการคำขอสินเชื่อล่าสุด</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-[#E2E8F0] bg-slate-50 text-xs text-[#475569]">
              <tr>
                <th className="px-3 py-2">เลขคำขอ</th>
                <th className="px-3 py-2">สมาชิก</th>
                <th className="px-3 py-2">ประเภท</th>
                <th className="px-3 py-2 text-right">วงเงิน</th>
                <th className="px-3 py-2">วันที่</th>
                <th className="px-3 py-2">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
              {requests.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2 font-mono text-xs font-bold text-[#1E3A8A]">{r.request_no}</td>
                  <td className="px-3 py-2">#{r.member?.member_no} {r.member?.full_name}</td>
                  <td className="px-3 py-2 text-xs">{loanTypeLabel(r.loan_type_code)}</td>
                  <td className="px-3 py-2 text-right font-semibold">{formatBahtUnit(r.requested_amount)}</td>
                  <td className="px-3 py-2 text-xs">{formatThaiDate(r.created_at)}</td>
                  <td className="px-3 py-2">
                    {r.status === 'pending' && <Badge variant="gold">รออนุมัติ</Badge>}
                    {r.status === 'approved' && <Badge variant="green">อนุมัติแล้ว</Badge>}
                    {r.status === 'rejected' && <Badge variant="red">ปฏิเสธ</Badge>}
                    {r.status === 'returned' && <Badge variant="neutral">ตีกลับแก้ไข</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Contract Transfer Section */}
      {isCreditOfficer && (
        <Card className="p-5">
          <div className="mb-3 flex items-center gap-2">
            <ArrowRightLeft className="h-5 w-5 text-[#A16207]" />
            <h2 className="text-base font-bold text-[#0F172A]">โอนย้ายสัญญา (กรณีเจ้าหน้าที่ลาออก/พ้นสภาพ)</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="border-b border-[#E2E8F0] bg-slate-50 text-xs text-[#475569]">
                <tr>
                  <th className="px-3 py-2">เลขสัญญา</th>
                  <th className="px-3 py-2">ผู้กู้</th>
                  <th className="px-3 py-2 text-right">หนี้คงเหลือ</th>
                  <th className="px-3 py-2">ผู้ดูแลปัจจุบัน</th>
                  <th className="px-3 py-2 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                {contracts.map((c) => (
                  <tr key={c.id}>
                    <td className="px-3 py-2 font-mono text-xs font-bold text-[#1E3A8A]">{c.contract_no}</td>
                    <td className="px-3 py-2">#{c.member?.member_no} {c.member?.full_name}</td>
                    <td className="px-3 py-2 text-right font-semibold">{formatBahtUnit(c.remaining_principal)}</td>
                    <td className="px-3 py-2 text-xs">{c.officer?.prefix}{c.officer?.full_name}</td>
                    <td className="px-3 py-2 text-right">
                      <Button size="sm" variant="outline" onClick={() => setTransferContract(c)}>
                        <ArrowRightLeft className="h-3.5 w-3.5" />
                        โอนย้าย
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={Boolean(transferContract)}
        onClose={() => setTransferContract(null)}
        title={`โอนย้ายสัญญา ${transferContract?.contract_no ?? ''}`}
      >
        <form onSubmit={handleTransfer} className="space-y-4">
          <SelectField
            label="โอนย้ายไปยังเจ้าหน้าที่คนใหม่ *"
            value={newOfficerId}
            onChange={(e) => setNewOfficerId(e.target.value)}
            required
          >
            <option value="">— เลือกเจ้าหน้าที่ —</option>
            {officers.map((o) => (
              <option key={o.id} value={o.id}>{o.prefix}{o.full_name}</option>
            ))}
          </SelectField>
          <TextareaField
            label="เหตุผลการโอนย้าย *"
            placeholder="เช่น เจ้าหน้าที่เดิมลาออก/พ้นสภาพ"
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
