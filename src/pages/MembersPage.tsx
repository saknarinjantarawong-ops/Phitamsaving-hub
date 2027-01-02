import React, { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Edit3, Plus, Search, UserMinus, Users } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useFeedbackModal } from '../contexts/FeedbackModalContext'
import { fetchAllMembers, supabase } from '../lib/supabase'
import { formatBaht, formatBahtUnit } from '../lib/format'
import type { Member, Profile } from '../types/database'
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
} from '../components/ui'

const PAGE_SIZE = 100

export function MembersPage() {
  const { isMemberManager, memberImportPending } = useAuth()
  const { showLoading, showSuccess, showError } = useFeedbackModal()
  const [loading, setLoading] = useState(true)
  const [members, setMembers] = useState<Member[]>([])
  const [officers, setOfficers] = useState<Profile[]>([])
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [editMember, setEditMember] = useState<Partial<Member> | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [resignMember, setResignMember] = useState<Member | null>(null)
  const [resignPreview, setResignPreview] = useState<{
    debt: number
    interest: number
    guarantee: number
  } | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const loadData = useCallback(async () => {
    setLoading(true)
    const [allMembers, oRes] = await Promise.all([
      fetchAllMembers(),
      supabase.from('profiles').select('*').order('full_name', { ascending: true }),
    ])
    setMembers(allMembers)
    setOfficers((oRes.data ?? []) as Profile[])
    setLoading(false)
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData, memberImportPending])

  const openCreateModal = () => {
    const numericNos = members
      .map((m) => String(m.member_no).trim())
      .filter((s) => /^\d+$/.test(s))
      .map((s) => Number(s))
    const nextNo = numericNos.length > 0 ? String(Math.max(...numericNos) + 1) : '1'
    setIsCreating(true)
    setEditMember({
      member_no: nextNo,
      prefix: 'นาย',
      full_name: '',
      nickname: '',
      phone: '',
      address: '',
      monthly_savings_pledge: 100,
      savings_balance: 0,
      savings_officer_id: null,
      cremation_status: 'active',
    })
  }

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editMember) return
    setSubmitting(true)

    if (isCreating) {
      const cleanNo = String(editMember.member_no ?? '').trim()
      if (!cleanNo) {
        showError('กรุณาระบุเลขสมาชิก เช่น 1496 หรือ ส29')
        setSubmitting(false)
        return
      }
      const pledgeVal = Number(editMember.monthly_savings_pledge ?? 0)
      if (!Number.isInteger(pledgeVal) || pledgeVal < 100 || pledgeVal % 100 !== 0) {
        showError('ต้องลงท้ายด้วย 00')
        setSubmitting(false)
        return
      }
      showLoading('กำลังเพิ่มสมาชิกใหม่...')
      const { error } = await supabase.from('members').insert({
        member_no: cleanNo,
        prefix: editMember.prefix ?? '',
        full_name: editMember.full_name?.trim() ?? '',
        nickname: editMember.nickname?.trim() ?? '',
        phone: editMember.phone?.trim() ?? '',
        address: editMember.address?.trim() ?? '',
        monthly_savings_pledge: pledgeVal,
        savings_officer_id: editMember.savings_officer_id || null,
        cremation_status: editMember.cremation_status ?? 'active',
      })
      if (error) showError(error.message)
      else {
        showSuccess('เพิ่มสมาชิกใหม่สำเร็จ')
        setEditMember(null)
      }
    } else if (editMember.id) {
      showLoading('กำลังอัปเดตข้อมูลสมาชิก...')
      const { error } = await supabase
        .from('members')
        .update({
          prefix: editMember.prefix ?? '',
          full_name: editMember.full_name?.trim() ?? '',
          nickname: editMember.nickname?.trim() ?? '',
          phone: editMember.phone?.trim() ?? '',
          address: editMember.address?.trim() ?? '',
          updated_at: new Date().toISOString(),
        })
        .eq('id', editMember.id)
      if (error) showError(error.message)
      else {
        showSuccess('อัปเดตข้อมูลสมาชิกสำเร็จ')
        setEditMember(null)
      }
    }

    setSubmitting(false)
    loadData()
  }

  const openResignModal = async (m: Member) => {
    setResignMember(m)
    setResignPreview(null)
    const [dRes, gRes, cRes] = await Promise.all([
      supabase.from('v_member_debt_summary').select('total_active_debt').eq('member_id', m.id).maybeSingle(),
      supabase.from('v_guarantor_liabilities').select('effective_liability').eq('guarantor_member_id', m.id),
      supabase.from('contracts').select('id').eq('member_id', m.id).eq('status', 'active'),
    ])
    const contractIds = (cRes.data ?? []).map((c) => c.id)
    let interest = 0
    if (contractIds.length > 0) {
      const { data: dues } = await supabase
        .from('loan_interest_dues')
        .select('amount_due')
        .in('contract_id', contractIds)
        .eq('status', 'unpaid')
      interest = (dues ?? []).reduce((s, d) => s + Number(d.amount_due || 0), 0)
    }
    const debt = Number(dRes.data?.total_active_debt ?? 0)
    const guarantee = (gRes.data ?? []).reduce((s, r) => s + Number(r.effective_liability || 0), 0)
    setResignPreview({ debt, interest, guarantee })
  }

  const handleConfirmResign = async () => {
    if (!resignMember) return
    setSubmitting(true)
    showLoading('กำลังบันทึกการกลบหนี้และลาออก...')
    const { data, error } = await supabase.rpc('settle_and_resign_member', {
      p_member_id: resignMember.id,
      p_note: 'กลบหนี้และลาออกจากการเป็นสมาชิก',
    })
    setSubmitting(false)
    if (error) {
      showError(error.message)
    } else {
      const result = data as { refund_amount?: number }
      showSuccess(
        `กลบหนี้และบันทึกการลาออกสำเร็จ • เงินคืนสมาชิก ${formatBahtUnit(result?.refund_amount ?? 0)}`
      )
      setResignMember(null)
    }
    loadData()
  }

  const filtered = members.filter((m) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    const fullWithPrefix = `${m.prefix} ${m.full_name}`.toLowerCase()
    return (
      String(m.member_no).toLowerCase().includes(q) ||
      m.full_name.toLowerCase().includes(q) ||
      fullWithPrefix.includes(q) ||
      m.nickname.toLowerCase().includes(q) ||
      m.phone.includes(q)
    )
  })

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const pagedMembers = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  if (loading) return <Spinner label="กำลังโหลดทะเบียนสมาชิก..." />

  return (
    <div className="space-y-5">
      <PageHeader
        title="ทะเบียนสมาชิก"
        actions={
          isMemberManager && (
            <Button variant="primary" size="sm" onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              เพิ่มสมาชิกใหม่
            </Button>
          )
        }
      />

      <Card className="p-4 sm:p-5">
        <div className="mb-4 flex items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#64748B]" />
            <input
              type="text"
              placeholder="ค้นหาสมาชิก..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              className="min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 text-sm"
            />
          </div>
          <Badge variant="blue">
            <Users className="mr-1 h-3.5 w-3.5" />
            {filtered.length} คน
          </Badge>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="border-b border-[#E2E8F0] bg-slate-50 text-xs text-[#475569]">
              <tr>
                <th className="px-3 py-2.5">เลขสมาชิก</th>
                <th className="px-3 py-2.5">ชื่อ-สกุล</th>
                <th className="px-3 py-2.5">เบอร์โทร</th>
                <th className="px-3 py-2.5 text-right">สัจจะ / หุ้น</th>
                <th className="px-3 py-2.5">ฌาปนกิจ</th>
                <th className="px-3 py-2.5">สถานะ</th>
                <th className="px-3 py-2.5 text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {pagedMembers.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2.5 font-mono font-bold text-[#1E3A8A] tabular-nums">#{m.member_no}</td>
                  <td className="px-3 py-2.5">
                    <p className="font-semibold text-[#0F172A]">
                      {m.prefix ? `${m.prefix} ` : ''}{m.full_name}
                    </p>
                    {m.nickname && <p className="text-xs text-[#64748B]">ชื่อเล่น: {m.nickname}</p>}
                  </td>
                  <td className="px-3 py-2.5 text-xs tabular-nums">{m.phone || '-'}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    <p className="font-semibold">{formatBahtUnit(m.savings_balance)}</p>
                    <p className="text-xs text-[#64748B]">{formatBaht(m.shares)} หุ้น</p>
                  </td>
                  <td className="px-3 py-2.5">
                    {m.cremation_status === 'active' && <Badge variant="green">ปกติ</Badge>}
                    {m.cremation_status === 'forfeited' && <Badge variant="red">พ้นสิทธิ์</Badge>}
                    {m.cremation_status === 'exempt' && <Badge variant="neutral">ยกเว้น</Badge>}
                  </td>
                  <td className="px-3 py-2.5">
                    {m.status === 'active' ? (
                      <Badge variant="blue">สมาชิกปกติ</Badge>
                    ) : m.status === 'deceased' ? (
                      <Badge variant="red">สมาชิกเสียชีวิต</Badge>
                    ) : (
                      <Badge variant="neutral">ลาออกแล้ว</Badge>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <div className="inline-flex gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setIsCreating(false)
                          setEditMember(m)
                        }}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        แก้ไข
                      </Button>
                      {isMemberManager && m.status === 'active' && (
                        <Button size="sm" variant="ghost" onClick={() => openResignModal(m)}>
                          <UserMinus className="h-3.5 w-3.5 text-red-600" />
                          ลาออก
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3 text-xs text-[#475569]">
            <span>
              แสดง {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} จาก {filtered.length} คน
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
                ก่อนหน้า
              </Button>
              <span className="font-semibold text-[#0F172A]">
                หน้า {safePage} / {totalPages}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                ถัดไป
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Add / Edit Member Modal */}
      <Modal
        open={Boolean(editMember)}
        onClose={() => setEditMember(null)}
        title={isCreating ? 'เพิ่มสมาชิกใหม่' : `แก้ไขข้อมูลสมาชิก #${editMember?.member_no}`}
      >
        {editMember && (
          <form onSubmit={handleSaveMember} className="space-y-3.5">
            {isCreating && (
              <InputField
                label="เลขสมาชิก *"
                type="text"
                value={editMember.member_no ?? ''}
                onChange={(e) => setEditMember({ ...editMember, member_no: e.target.value })}
                required
              />
            )}
            <div className="grid grid-cols-3 gap-2.5">
              <InputField
                label="คำนำหน้า"
                value={editMember.prefix ?? ''}
                onChange={(e) => setEditMember({ ...editMember, prefix: e.target.value })}
              />
              <InputField
                label="ชื่อ-สกุล *"
                value={editMember.full_name ?? ''}
                onChange={(e) => setEditMember({ ...editMember, full_name: e.target.value })}
                className="col-span-2"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <InputField
                label="ชื่อเล่น"
                value={editMember.nickname ?? ''}
                onChange={(e) => setEditMember({ ...editMember, nickname: e.target.value })}
              />
              <InputField
                label="เบอร์โทรศัพท์"
                value={editMember.phone ?? ''}
                onChange={(e) => setEditMember({ ...editMember, phone: e.target.value })}
              />
            </div>
            <InputField
              label="ที่อยู่"
              value={editMember.address ?? ''}
              onChange={(e) => setEditMember({ ...editMember, address: e.target.value })}
            />
            {isCreating && (() => {
              const pledgeNum = Number(editMember.monthly_savings_pledge ?? 0)
              const pledgeInvalid =
                !Number.isInteger(pledgeNum) || pledgeNum < 100 || pledgeNum % 100 !== 0
              return (
                <>
                  <InputField
                    label="ยอดฝากประจำเดือน (บาท)"
                    type="number"
                    inputMode="numeric"
                    step={100}
                    min={100}
                    value={editMember.monthly_savings_pledge ?? ''}
                    error={pledgeInvalid ? 'ต้องลงท้ายด้วย 00' : undefined}
                    onChange={(e) =>
                      setEditMember({
                        ...editMember,
                        monthly_savings_pledge:
                          e.target.value === '' ? 0 : Number(e.target.value),
                      })
                    }
                  />
                  <SelectField
                    label="เจ้าหน้าที่ผู้ดูแล"
                    value={editMember.savings_officer_id ?? ''}
                    onChange={(e) =>
                      setEditMember({
                        ...editMember,
                        savings_officer_id: e.target.value || null,
                      })
                    }
                  >
                    <option value="">— เลือกภายหลัง —</option>
                    {officers.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.prefix}
                        {o.full_name}
                      </option>
                    ))}
                  </SelectField>
                </>
              )
            })()}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setEditMember(null)}>
                ยกเลิก
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={
                  submitting ||
                  (isCreating &&
                    (!Number.isInteger(Number(editMember.monthly_savings_pledge ?? 0)) ||
                      Number(editMember.monthly_savings_pledge ?? 0) < 100 ||
                      Number(editMember.monthly_savings_pledge ?? 0) % 100 !== 0))
                }
              >
                {submitting ? 'กำลังบันทึก...' : 'บันทึกข้อมูล'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Resign / Settle Debt Modal */}
      <Modal
        open={Boolean(resignMember)}
        onClose={() => setResignMember(null)}
        title={`ลาออก / กลบหนี้ — สมาชิก #${resignMember?.member_no}`}
      >
        {resignMember && (
          <div className="space-y-4">
            {!resignPreview ? (
              <Spinner label="กำลังตรวจสอบภาระค้ำประกันและยอดหนี้..." />
            ) : (
              <>
                {resignPreview.guarantee > 0 && (
                  <Alert variant="error" title="ไม่สามารถลาออกได้">
                    สมาชิกยังมีภาระค้ำประกันให้บุคคลอื่นอยู่ <strong>{formatBahtUnit(resignPreview.guarantee)}</strong> ต้องรอให้ผู้กู้มีเงินสัจจะ ≥ หนี้คงเหลือหรือปิดหนี้ก่อน
                  </Alert>
                )}
                <div className="space-y-2 rounded-xl border border-[#E2E8F0] bg-slate-50 p-4 text-sm tabular-nums">
                  <div className="flex justify-between"><span>เงินฝากสัจจะปัจจุบัน</span><strong>{formatBahtUnit(resignMember.savings_balance)}</strong></div>
                  <div className="flex justify-between text-red-700"><span>หัก เงินต้นหนี้คงเหลือ</span><strong>- {formatBahtUnit(resignPreview.debt)}</strong></div>
                  <div className="flex justify-between text-red-700"><span>หัก ดอกเบี้ยค้างชำระ</span><strong>- {formatBahtUnit(resignPreview.interest)}</strong></div>
                  <div className="flex justify-between border-t border-[#CBD5E1] pt-2 text-base font-bold text-[#1E3A8A]">
                    <span>ยอดเงินคืนสมาชิก</span>
                    <span>{formatBahtUnit(resignMember.savings_balance - resignPreview.debt - resignPreview.interest)}</span>
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setResignMember(null)}>ยกเลิก</Button>
                  <Button
                    variant="danger"
                    onClick={handleConfirmResign}
                    disabled={
                      submitting ||
                      resignPreview.guarantee > 0 ||
                      resignMember.savings_balance - resignPreview.debt - resignPreview.interest < 0
                    }
                  >
                    {submitting ? 'กำลังดำเนินการ...' : 'ยืนยันกลบหนี้และลาออก'}
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
