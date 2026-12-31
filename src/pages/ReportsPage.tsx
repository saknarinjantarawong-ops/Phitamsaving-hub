import { useCallback, useEffect, useState } from 'react'
import { Download, Printer } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import {
  downloadCsv,
  formatBahtUnit,
  formatPeriodLabel,
  formatThaiDate,
  getCurrentYearBE,
  loanTypeLabel,
} from '../lib/format'
import type {
  BusinessDay,
  Contract,
  CremationPayment,
  LoanPayment,
  Member,
  SavingsTransaction,
} from '../types/database'
import { Alert, Badge, Button, Card, PageHeader, Spinner, StatCard } from '../components/ui'

export function ReportsPage() {
  const { user, profile, isLoanOfficer, isSavingsOfficer } = useAuth()
  const [loading, setLoading] = useState(true)
  const [mode, setMode] = useState<'bday' | 'yearly'>('bday')
  const [businessDays, setBusinessDays] = useState<BusinessDay[]>([])
  const [selectedBdayId, setSelectedBdayId] = useState('')
  const [selectedYearBE, setSelectedYearBE] = useState(getCurrentYearBE())
  const [loanPayments, setLoanPayments] = useState<(LoanPayment & { contract?: Contract; member?: Member })[]>([])
  const [savingsTx, setSavingsTx] = useState<(SavingsTransaction & { member?: Member })[]>([])
  const [cremationPayments, setCremationPayments] = useState<(CremationPayment & { member?: Member })[]>([])

  const loadBusinessDays = useCallback(async () => {
    const { data } = await supabase
      .from('business_days')
      .select('*')
      .order('business_date', { ascending: false })
    const list = (data ?? []) as BusinessDay[]
    setBusinessDays(list)
    if (list.length > 0 && !selectedBdayId) setSelectedBdayId(list[0].id)
  }, [selectedBdayId])

  useEffect(() => {
    loadBusinessDays()
  }, [loadBusinessDays])

  const loadReport = useCallback(async () => {
    if (!user) return
    setLoading(true)

    // STRICT ISOLATION: Reports ONLY pull records owned by the logged-in officer!
    // Never include another officer's contracts or members.
    let lpQ = supabase
      .from('loan_payments')
      .select('*, contract:contracts(*), member:members(*)')
      .eq('officer_id', user.id)
      .eq('status', 'active')
      .order('payment_date', { ascending: false })

    let stQ = supabase
      .from('savings_transactions')
      .select('*, member:members(*)')
      .eq('officer_id', user.id)
      .eq('status', 'active')
      .order('tx_date', { ascending: false })

    let cpQ = supabase
      .from('cremation_payments')
      .select('*, member:members(*)')
      .eq('officer_id', user.id)
      .eq('status', 'active')
      .order('payment_date', { ascending: false })

    if (mode === 'bday' && selectedBdayId) {
      lpQ = lpQ.eq('business_day_id', selectedBdayId)
      stQ = stQ.eq('business_day_id', selectedBdayId)
      cpQ = cpQ.eq('business_day_id', selectedBdayId)
    } else if (mode === 'yearly') {
      const yearCE = selectedYearBE - 543
      const from = `${yearCE}-01-01`
      const to = `${yearCE}-12-31`
      lpQ = lpQ.gte('payment_date', from).lte('payment_date', to)
      stQ = stQ.gte('tx_date', from).lte('tx_date', to)
      cpQ = cpQ.gte('payment_date', from).lte('payment_date', to)
    }

    const [lpRes, stRes, cpRes] = await Promise.all([lpQ, stQ, cpQ])
    setLoanPayments((lpRes.data ?? []) as (LoanPayment & { contract?: Contract; member?: Member })[])
    setSavingsTx((stRes.data ?? []) as (SavingsTransaction & { member?: Member })[])
    setCremationPayments((cpRes.data ?? []) as (CremationPayment & { member?: Member })[])
    setLoading(false)
  }, [user, mode, selectedBdayId, selectedYearBE])

  useEffect(() => {
    loadReport()
  }, [loadReport])

  const totalInterest = loanPayments.reduce((s, p) => s + Number(p.interest_paid || 0), 0)
  const totalPrincipal = loanPayments.reduce((s, p) => s + Number(p.principal_paid || 0), 0)
  const totalSavingsIn = savingsTx.filter((t) => t.amount > 0).reduce((s, t) => s + Number(t.amount), 0)
  const totalCremation = cremationPayments.reduce((s, c) => s + Number(c.amount || 0), 0)

  const handleExportCsv = () => {
    const label =
      mode === 'bday'
        ? selectedBdayId.slice(0, 8)
        : `year-${selectedYearBE}`
    const headers = ['ประเภท', 'วันที่', 'เลขสมาชิก', 'ชื่อสมาชิก', 'รายละเอียด', 'ดอกเบี้ย/ฌาปนกิจ', 'เงินต้น/สัจจะ', 'รวม']
    const rows: (string | number)[][] = [
      ...loanPayments.map((p) => [
        'รับชำระเงินกู้',
        formatThaiDate(p.payment_date),
        p.member?.member_no ?? '',
        p.member?.full_name ?? '',
        `${p.contract?.contract_no ?? ''} (${loanTypeLabel(p.contract?.loan_type_code ?? '')})`,
        p.interest_paid,
        p.principal_paid,
        p.total_paid,
      ]),
      ...savingsTx.map((t) => [
        'สัจจะ',
        formatThaiDate(t.tx_date),
        t.member?.member_no ?? '',
        t.member?.full_name ?? '',
        t.tx_type,
        0,
        t.amount,
        t.amount,
      ]),
      ...cremationPayments.map((c) => [
        'ฌาปนกิจ',
        formatThaiDate(c.payment_date),
        c.member?.member_no ?? '',
        c.member?.full_name ?? '',
        `${c.deaths_count} ศพ`,
        c.amount,
        0,
        c.amount,
      ]),
    ]
    downloadCsv(`phitamsaving-report-${label}.csv`, headers, rows)
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="รายงานวันทำการ / รายงานสิ้นปี"
        subtitle={`เฉพาะข้อมูลในความดูแลของ ${profile?.prefix || ''}${profile?.full_name || ''} เท่านั้น`}
        actions={
          <div className="no-print flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={handleExportCsv}>
              <Download className="h-4 w-4" />
              ส่งออก CSV
            </Button>
            <Button variant="primary" size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4" />
              พิมพ์รายงาน
            </Button>
          </div>
        }
      />

      <Alert variant="info">
        รายงานนี้แยกสิทธิ์อย่างเคร่งครัด — จะดึงเฉพาะสัญญาเงินกู้และสมาชิกที่ <strong>คุณเป็นผู้ดูแลเท่านั้น</strong> ไม่นำข้อมูลของเจ้าหน้าที่คนอื่นมารวม
      </Alert>

      <Card className="no-print flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <div className="inline-flex rounded-lg border border-[#CBD5E1] bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setMode('bday')}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              mode === 'bday' ? 'bg-[#0F172A] text-white' : 'text-[#475569]'
            }`}
          >
            รายงานวันทำการ
          </button>
          <button
            type="button"
            onClick={() => setMode('yearly')}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              mode === 'yearly' ? 'bg-[#0F172A] text-white' : 'text-[#475569]'
            }`}
          >
            รายงานสิ้นปี
          </button>
        </div>

        {mode === 'bday' ? (
          <select
            value={selectedBdayId}
            onChange={(e) => setSelectedBdayId(e.target.value)}
            className="min-h-[40px] rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm"
          >
            {businessDays.map((b) => (
              <option key={b.id} value={b.id}>
                รอบ {formatPeriodLabel(b.year_be, b.month, false)} ({b.status === 'open' ? 'เปิดอยู่' : 'ปิดแล้ว'})
              </option>
            ))}
          </select>
        ) : (
          <input
            type="number"
            value={selectedYearBE}
            onChange={(e) => setSelectedYearBE(Number(e.target.value))}
            className="min-h-[40px] w-32 rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm tabular-nums"
          />
        )}
      </Card>

      {loading ? (
        <Spinner label="กำลังจัดทำรายงาน..." />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="ดอกเบี้ยที่รับชำระ" value={formatBahtUnit(totalInterest)} tone="gold" />
            <StatCard label="เงินต้นรับคืน" value={formatBahtUnit(totalPrincipal)} tone="navy" />
            <StatCard label="เงินฝากสัจจะรับเข้า" value={formatBahtUnit(totalSavingsIn)} tone="blue" />
            <StatCard label="สวัสดิการฌาปนกิจ" value={formatBahtUnit(totalCremation)} tone="green" />
          </div>

          {isLoanOfficer && (
            <Card className="p-5">
              <h2 className="mb-3 text-base font-bold text-[#0F172A]">
                รายการรับชำระเงินกู้ ({loanPayments.length})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] text-left text-sm">
                  <thead className="border-b border-[#E2E8F0] bg-slate-50 text-xs text-[#475569]">
                    <tr>
                      <th className="px-3 py-2">วันที่</th>
                      <th className="px-3 py-2">เลขสัญญา</th>
                      <th className="px-3 py-2">สมาชิก</th>
                      <th className="px-3 py-2 text-right">ดอกเบี้ย</th>
                      <th className="px-3 py-2 text-right">เงินต้น</th>
                      <th className="px-3 py-2 text-right">รวม</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                    {loanPayments.map((p) => (
                      <tr key={p.id}>
                        <td className="px-3 py-2 text-xs">{formatThaiDate(p.payment_date)}</td>
                        <td className="px-3 py-2 font-mono text-xs">{p.contract?.contract_no}</td>
                        <td className="px-3 py-2">#{p.member?.member_no} {p.member?.full_name}</td>
                        <td className="px-3 py-2 text-right">{formatBahtUnit(p.interest_paid)}</td>
                        <td className="px-3 py-2 text-right">{formatBahtUnit(p.principal_paid)}</td>
                        <td className="px-3 py-2 text-right font-bold">{formatBahtUnit(p.total_paid)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {isSavingsOfficer && (
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-bold text-[#0F172A]">
                  รายการฝ่ายสัจจะ ({savingsTx.length}) & ฌาปนกิจ ({cremationPayments.length})
                </h2>
                <Badge variant="blue">เฉพาะสมาชิกของคุณ</Badge>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[540px] text-left text-sm">
                  <thead className="border-b border-[#E2E8F0] bg-slate-50 text-xs text-[#475569]">
                    <tr>
                      <th className="px-3 py-2">วันที่</th>
                      <th className="px-3 py-2">สมาชิก</th>
                      <th className="px-3 py-2">รายการ</th>
                      <th className="px-3 py-2 text-right">จำนวนเงิน</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] tabular-nums">
                    {savingsTx.map((t) => (
                      <tr key={t.id}>
                        <td className="px-3 py-2 text-xs">{formatThaiDate(t.tx_date)}</td>
                        <td className="px-3 py-2">#{t.member?.member_no} {t.member?.full_name}</td>
                        <td className="px-3 py-2 text-xs">{t.tx_type}</td>
                        <td className="px-3 py-2 text-right font-semibold">{formatBahtUnit(t.amount)}</td>
                      </tr>
                    ))}
                    {cremationPayments.map((c) => (
                      <tr key={c.id} className="bg-amber-50/40">
                        <td className="px-3 py-2 text-xs">{formatThaiDate(c.payment_date)}</td>
                        <td className="px-3 py-2">#{c.member?.member_no} {c.member?.full_name}</td>
                        <td className="px-3 py-2 text-xs">ฌาปนกิจ ({c.deaths_count} ศพ)</td>
                        <td className="px-3 py-2 text-right font-semibold">{formatBahtUnit(c.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
