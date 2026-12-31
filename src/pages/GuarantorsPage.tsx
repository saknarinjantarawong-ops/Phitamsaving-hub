import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Search, ShieldCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { compareMemberNo, formatBahtUnit, loanTypeLabel } from '../lib/format'
import type { GuarantorLiability } from '../types/database'
import { Alert, Badge, Card, PageHeader, Spinner } from '../components/ui'

export function GuarantorsPage() {
  const [loading, setLoading] = useState(true)
  const [rows, setRows] = useState<GuarantorLiability[]>([])
  const [search, setSearch] = useState('')
  const [showReleased, setShowReleased] = useState(false)

  const loadData = useCallback(async () => {
    setLoading(true)
    const { data } = await supabase
      .from('v_guarantor_liabilities')
      .select('*')
    const sorted = ((data ?? []) as GuarantorLiability[]).sort((a, b) =>
      compareMemberNo(a.guarantor_member_no, b.guarantor_member_no)
    )
    setRows(sorted)
    setLoading(false)
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const filtered = rows.filter((r) => {
    if (!showReleased && r.is_released_by_savings) return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      String(r.guarantor_member_no).toLowerCase().includes(q) ||
      r.guarantor_name.toLowerCase().includes(q) ||
      String(r.borrower_member_no).toLowerCase().includes(q) ||
      r.borrower_name.toLowerCase().includes(q) ||
      r.contract_no.toLowerCase().includes(q)
    )
  })

  // Aggregate total liability per guarantor
  const summaryByGuarantor = new Map<string, { name: string; total: number; count: number }>()
  for (const r of filtered) {
    if (r.effective_liability <= 0) continue
    const key = String(r.guarantor_member_no)
    const cur = summaryByGuarantor.get(key) ?? {
      name: r.guarantor_name,
      total: 0,
      count: 0,
    }
    cur.total += Number(r.effective_liability)
    cur.count += 1
    summaryByGuarantor.set(key, cur)
  }

  if (loading) return <Spinner label="กำลังโหลดข้อมูลผู้ค้ำประกัน..." />

  return (
    <div className="space-y-5">
      <PageHeader
        title="ตรวจสอบผู้ค้ำประกัน"
        subtitle="นับภาระค้ำประกันเต็มยอดหนี้คงเหลือต่อผู้ค้ำทุกคน • หลุดภาระอัตโนมัติเมื่อสัจจะผู้กู้ ≥ หนี้รวมทุกสัญญา"
      />

      <Alert variant="info" title="เงื่อนไขการหลุดภาระค้ำประกัน">
        ภาระค้ำประกันจะหลุดก็ต่อเมื่อ <strong>สมาชิกผู้กู้มีเงินฝากสัจจะเท่ากับหรือมากกว่ายอดเงินกู้คงเหลือรวมทุกสัญญา</strong> (หรือชำระหนี้ครบ 0 บาท)
      </Alert>

      <Card className="p-4 sm:p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#64748B]" />
            <input
              type="text"
              placeholder="ค้นหาผู้ค้ำ, ผู้กู้ หรือเลขสัญญา..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 text-sm"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-[#334155]">
            <input
              type="checkbox"
              checked={showReleased}
              onChange={(e) => setShowReleased(e.target.checked)}
              className="h-4 w-4 rounded"
            />
            แสดงรายการที่หลุดภาระแล้วด้วย
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-[#E2E8F0] bg-slate-50 text-xs text-[#475569]">
              <tr>
                <th className="px-3 py-2.5">ผู้ค้ำประกัน</th>
                <th className="px-3 py-2.5">ค้ำให้ผู้กู้</th>
                <th className="px-3 py-2.5">สัญญา</th>
                <th className="px-3 py-2.5 text-right">สัจจะ / หนี้รวมผู้กู้</th>
                <th className="px-3 py-2.5 text-right">ภาระค้ำคงเหลือ</th>
                <th className="px-3 py-2.5">สถานะ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-[#64748B]">
                    <ShieldCheck className="mx-auto mb-2 h-8 w-8 opacity-40" />
                    ไม่พบรายการภาระค้ำประกัน
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.guarantee_id} className={r.is_released_by_savings ? 'bg-emerald-50/40' : ''}>
                    <td className="px-3 py-2.5 font-semibold text-[#0F172A]">
                      #{r.guarantor_member_no} {r.guarantor_name}
                    </td>
                    <td className="px-3 py-2.5">
                      #{r.borrower_member_no} {r.borrower_name}
                    </td>
                    <td className="px-3 py-2.5 text-xs">
                      <p className="font-mono font-bold text-[#1E3A8A]">{r.contract_no}</p>
                      <p className="text-[#64748B]">{loanTypeLabel(r.loan_type_code)}</p>
                    </td>
                    <td className="px-3 py-2.5 text-right text-xs">
                      <p>สัจจะ {formatBahtUnit(r.borrower_savings_balance)}</p>
                      <p className="text-[#64748B]">หนี้รวม {formatBahtUnit(r.borrower_total_debt)}</p>
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold text-[#A16207]">
                      {formatBahtUnit(r.effective_liability)}
                    </td>
                    <td className="px-3 py-2.5">
                      {r.is_released_by_savings ? (
                        <Badge variant="green">
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                          หลุดภาระแล้ว
                        </Badge>
                      ) : (
                        <Badge variant="gold">ยังมีภาระค้ำ</Badge>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
