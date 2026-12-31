import { useCallback, useEffect, useState } from 'react'
import { FileText, Search, Undo2 } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { formatBahtUnit, formatThaiDate, loanTypeLabel } from '../lib/format'
import type { Contract, Member, Profile } from '../types/database'
import { Alert, Badge, Button, Card, PageHeader, Spinner } from '../components/ui'
import { VoidRequestModal } from '../components/VoidRequestModal'

export function ContractsPage() {
  const { user, isExecutive, isCreditOfficer, isDevManager } = useAuth()
  const [loading, setLoading] = useState(true)
  const [contracts, setContracts] = useState<(Contract & { member?: Member; officer?: Profile })[]>([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('active')
  const [voidTarget, setVoidTarget] = useState<Contract | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)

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
    setContracts((data ?? []) as (Contract & { member?: Member; officer?: Profile })[])
    setLoading(false)
  }, [user, isExecutive, isCreditOfficer, isDevManager])

  useEffect(() => {
    loadData()
  }, [loadData])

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

      {feedback && <Alert variant="success">{feedback}</Alert>}

      <Card className="p-4 sm:p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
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

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-sm text-[#64748B]">
            <FileText className="h-8 w-8 opacity-40" />
            <p>ไม่พบสัญญาเงินกู้ตามเงื่อนไขที่ค้นหา</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] text-left text-sm">
              <thead className="border-b border-[#E2E8F0] bg-slate-50 text-xs text-[#475569]">
                <tr>
                  <th className="px-3 py-2.5">เลขสัญญา</th>
                  <th className="px-3 py-2.5">ผู้กู้</th>
                  <th className="px-3 py-2.5">ประเภท / ดอกเบี้ย</th>
                  <th className="px-3 py-2.5 text-right">วงเงินกู้</th>
                  <th className="px-3 py-2.5 text-right">คงเหลือ</th>
                  <th className="px-3 py-2.5">ผู้ดูแล</th>
                  <th className="px-3 py-2.5">สถานะ</th>
                  <th className="px-3 py-2.5 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                {filtered.map((c) => (
                  <tr key={c.id} className={c.status === 'voided' ? 'bg-red-50/40 line-through opacity-70' : ''}>
                    <td className="px-3 py-2.5 font-mono text-xs font-bold text-[#1E3A8A]">{c.contract_no}</td>
                    <td className="px-3 py-2.5">
                      #{c.member?.member_no} {c.member?.prefix}{c.member?.full_name}
                      <p className="text-[11px] text-[#64748B]">เริ่ม {formatThaiDate(c.start_date)}</p>
                    </td>
                    <td className="px-3 py-2.5 text-xs">
                      {loanTypeLabel(c.loan_type_code)}
                      <p className="text-[#64748B]">{c.interest_rate_percent}% / เดือน</p>
                    </td>
                    <td className="px-3 py-2.5 text-right">{formatBahtUnit(c.principal_amount)}</td>
                    <td className="px-3 py-2.5 text-right font-bold text-[#0F172A]">{formatBahtUnit(c.remaining_principal)}</td>
                    <td className="px-3 py-2.5 text-xs">{c.officer?.prefix}{c.officer?.full_name}</td>
                    <td className="px-3 py-2.5">
                      {c.status === 'active' && <Badge variant="blue">ปกติ</Badge>}
                      {c.status === 'paid_off' && <Badge variant="green">ปิดแล้ว</Badge>}
                      {c.status === 'voided' && <Badge variant="red">ยกเลิก</Badge>}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {c.status === 'active' && (c.officer_id === user?.id || isDevManager) && (
                        <Button size="sm" variant="ghost" onClick={() => setVoidTarget(c)}>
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

      <VoidRequestModal
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        targetTable="contracts"
        targetId={voidTarget?.id ?? ''}
        targetLabel={voidTarget ? `สัญญา ${voidTarget.contract_no} (${formatBahtUnit(voidTarget.principal_amount)})` : ''}
        onSuccess={() => setFeedback('ส่งคำขอยกเลิกสัญญาไปยัง DevManager เรียบร้อยแล้ว')}
      />
    </div>
  )
}
