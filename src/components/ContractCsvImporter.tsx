import React, { useEffect, useMemo, useState } from 'react'
import Papa from 'papaparse'
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Minus,
  Plus,
  RotateCw,
  Search,
  Upload,
  UserCheck,
  Zap,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { checkAutoUpdaterStatus, runMigrationsOneClick } from '../lib/autoUpdater'
import {
  autoMatchOfficerProfile,
  parseContractCsvMatrix,
  type ParsedContractImportRow,
} from '../lib/contractImport'
import { calcMonthlyInterestCeil, downloadCsv, formatBaht, formatBahtUnit } from '../lib/format'
import type { LoanType, Profile } from '../types/database'
import { Alert, Badge, Button, Card, SelectField } from './ui'

interface Props {
  profiles: Profile[]
  loanTypes: LoanType[]
  onImported?: () => void
}

export function ContractCsvImporter({ profiles, loanTypes, onImported }: Props) {
  const { refreshMyContractIndex, refreshProfile } = useAuth()
  const [rows, setRows] = useState<ParsedContractImportRow[]>([])
  const [parseErrors, setParseErrors] = useState<string[]>([])
  const [officerMapping, setOfficerMapping] = useState<Record<string, string>>({})
  const [search, setSearch] = useState('')
  const [onlyOverdue, setOnlyOverdue] = useState(false)
  const [loadingPreset, setLoadingPreset] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const rateByCode = useMemo(() => {
    const map: Record<string, number> = { general: 1.0, emergency: 1.2, rubber_durian: 1.0 }
    for (const lt of loanTypes) {
      map[lt.code] = Number(lt.interest_rate_percent)
    }
    return map
  }, [loanTypes])

  // Auto-populate officer mapping whenever rows or profiles change
  const distinctOfficers = useMemo(() => {
    const counts = new Map<string, number>()
    for (const r of rows) {
      counts.set(r.officer_name, (counts.get(r.officer_name) ?? 0) + 1)
    }
    return Array.from(counts.entries())
  }, [rows])

  useEffect(() => {
    if (distinctOfficers.length === 0) return
    setOfficerMapping((prev) => {
      const next = { ...prev }
      for (const [name] of distinctOfficers) {
        if (!next[name]) {
          next[name] = autoMatchOfficerProfile(name, profiles)
        }
      }
      return next
    })
  }, [distinctOfficers, profiles])

  const handleLoadSaknarin171 = async () => {
    setLoadingPreset(true)
    setFeedback(null)
    setParseErrors([])
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}contracts_2570_saknarin.json?v=${Date.now()}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as ParsedContractImportRow[]
      setRows(data)
    } catch (err) {
      setFeedback({ type: 'error', text: `โหลดชุดข้อมูล 171 สัญญาไม่สำเร็จ: ${String(err)}` })
    } finally {
      setLoadingPreset(false)
    }
  }

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setFeedback(null)
    Papa.parse<string[]>(file, {
      header: false,
      skipEmptyLines: true,
      complete: (results) => {
        const { rows: parsed, errors } = parseContractCsvMatrix(results.data)
        setRows(parsed)
        setParseErrors(errors)
        setOfficerMapping({})
      },
    })
  }

  const handleDownloadTemplate = () => {
    downloadCsv(
      'แม่แบบนำเข้าสัญญาเงินกู้_บ้านพิตำ.csv',
      [
        'เลขสมาชิก',
        'เลขที่สัญญา',
        'ชื่อ-สกุลผู้กู้',
        'วงเงินกู้',
        'คงเหลือ',
        'เลขสมาชิก',
        'ผู้ค้ำประกัน 1',
        'เลขสมาชิก',
        'ผู้ค้ำประกัน 2',
        'ประเภทเงินกู้',
        'ผู้รับผิดชอบสัญญา',
        'ค้างดอกเบี้ย (เดือน)',
      ],
      [
        [
          '36',
          '36-09/68',
          'นาง มณเฑียร เมืองไทย',
          25000,
          25000,
          '9',
          'นาง วรรณา สุขมี',
          '1384',
          'นาย จรัล เมืองไทย',
          'เงินกู้สามัญ',
          'ศักดิ์นรินทร์ จันทรวงศ์',
          0,
        ],
      ]
    )
  }

  const setRowOverdue = (contractNo: string, nextVal: number) => {
    const clamped = Math.max(0, Math.min(60, Math.floor(nextVal)))
    setRows((prev) =>
      prev.map((r) => (r.contract_no === contractNo ? { ...r, overdue_months: clamped } : r))
    )
  }

  const handleConfirmImport = async () => {
    if (rows.length === 0) return
    for (const [offName] of distinctOfficers) {
      if (!officerMapping[offName]) {
        setFeedback({
          type: 'error',
          text: `กรุณาเลือกผูกบัญชีผู้ใช้สำหรับผู้รับผิดชอบสัญญา "${offName}" ก่อนกดนำเข้า`,
        })
        return
      }
    }

    setSubmitting(true)
    setFeedback(null)

    try {
      // 1) Auto-apply 0006 migration if 1-click engine is installed and 0006 is pending
      setProgress('กำลังตรวจสอบความพร้อมของฟังก์ชันนำเข้าสัญญา...')
      const st = await checkAutoUpdaterStatus()
      if (st.engineInstalled && st.pending.length > 0) {
        const { error: migErr } = await runMigrationsOneClick(st.pending, (m) => setProgress(m))
        if (migErr) {
          setSubmitting(false)
          setProgress(null)
          setFeedback({ type: 'error', text: `อัปเดตฟังก์ชันฐานข้อมูลไม่สำเร็จ: ${migErr}` })
          return
        }
      }

      // 2) If Saknarin's profile still has default email-prefix full_name, update his Thai name cleanly
      for (const [offName, profileId] of Object.entries(officerMapping)) {
        const matchedProf = profiles.find((p) => p.id === profileId)
        if (
          matchedProf &&
          offName.includes('ศักดิ์นรินทร์') &&
          (!matchedProf.full_name || matchedProf.full_name.includes('saknarin'))
        ) {
          await supabase
            .from('profiles')
            .update({
              prefix: matchedProf.prefix || 'นาย',
              full_name: 'ศักดิ์นรินทร์ จันทรวงศ์',
              updated_at: new Date().toISOString(),
            })
            .eq('id', profileId)
        }
      }

      // 3) Build payload and import in batches of 100
      const payload = rows.map((r) => ({
        member_no: r.member_no,
        contract_no: r.contract_no,
        principal_amount: r.principal_amount,
        remaining_principal: r.remaining_principal,
        loan_type_code: r.loan_type_code,
        officer_id: officerMapping[r.officer_name],
        start_date: r.start_date,
        guarantor_member_nos: r.guarantor_member_nos,
        overdue_months: r.overdue_months,
      }))

      const batchSize = 100
      let totalContracts = 0
      let totalGuarantors = 0
      let totalOverdue = 0

      for (let i = 0; i < payload.length; i += batchSize) {
        const chunk = payload.slice(i, i + batchSize)
        setProgress(
          `กำลังนำเข้าสัญญา ${Math.min(i + chunk.length, payload.length)} / ${payload.length} รายการ...`
        )
        const { data, error } = await supabase.rpc('import_contracts_batch', {
          p_items: chunk,
        })
        if (error) {
          setSubmitting(false)
          setProgress(null)
          setFeedback({
            type: 'error',
            text:
              error.code === 'PGRST202'
                ? 'กรุณาเปิดใช้งานปุ่มอัปเดตอัตโนมัติ (แท็บแรก) ก่อนนำเข้าสัญญา'
                : error.message,
          })
          return
        }
        const res = (data ?? {}) as {
          imported_contracts?: number
          imported_guarantors?: number
          overdue_contracts?: number
        }
        totalContracts += Number(res.imported_contracts ?? chunk.length)
        totalGuarantors += Number(res.imported_guarantors ?? 0)
        totalOverdue += Number(res.overdue_contracts ?? 0)
      }

      await Promise.all([refreshMyContractIndex(), refreshProfile()])
      onImported?.()

      setProgress(null)
      setSubmitting(false)
      setFeedback({
        type: 'success',
        text: `นำเข้าสำเร็จครบ ${totalContracts} สัญญา • ผูกผู้ค้ำประกัน ${totalGuarantors} รายการ • ตั้งดอกเบี้ยค้างยกมา ${totalOverdue} สัญญา!`,
      })
    } catch (err) {
      setProgress(null)
      setSubmitting(false)
      setFeedback({ type: 'error', text: String(err) })
    }
  }

  const totalPrincipal = rows.reduce((s, r) => s + r.principal_amount, 0)
  const totalRemaining = rows.reduce((s, r) => s + r.remaining_principal, 0)
  const totalGuarantors = rows.reduce((s, r) => s + r.guarantor_member_nos.length, 0)
  const overdueRowsCount = rows.filter((r) => r.overdue_months > 0).length

  const filteredRows = rows.filter((r) => {
    if (onlyOverdue && r.overdue_months <= 0) return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      r.member_no.toLowerCase().includes(q) ||
      r.contract_no.toLowerCase().includes(q) ||
      r.raw_contract_no.toLowerCase().includes(q) ||
      r.borrower_name.toLowerCase().includes(q) ||
      r.guarantor_member_nos.some((g) => g.toLowerCase().includes(q))
    )
  })

  return (
    <div className="space-y-4">
      {feedback && (
        <Alert variant={feedback.type === 'success' ? 'success' : 'error'}>{feedback.text}</Alert>
      )}

      {progress && (
        <Alert variant="info">
          <div className="flex items-center gap-2 font-semibold">
            <RotateCw className="h-4 w-4 animate-spin" />
            <span>{progress}</span>
          </div>
        </Alert>
      )}

      {/* Quick Action Bar: Preset 171 contracts OR upload CSV */}
      <Card className="border-[#1E3A8A]/20 p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 className="text-base font-bold text-[#0F172A]">
              นำเข้าสัญญาเงินกู้ปัจจุบัน (รูปแบบไฟล์ สัญญา2570.csv)
            </h3>
            <p className="mt-1 text-xs text-[#475569]">
              รองรับ 11 คอลัมน์เดิม (ผู้กู้, วงเงิน, คงเหลือ, ผู้ค้ำ 1–2, ประเภทเงินกู้, ผู้รับผิดชอบ) •
              แปลงเลขสัญญาเดือนหลักเดียวเป็น 2 หลักให้อัตโนมัติ (เช่น <code>13-3/68</code> →{' '}
              <code>13-03/68</code>)
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="gold"
              onClick={handleLoadSaknarin171}
              disabled={loadingPreset || submitting}
            >
              <FileSpreadsheet className="h-4 w-4" />
              {loadingPreset
                ? 'กำลังโหลด...'
                : 'โหลดชุด 171 สัญญา (ศักดิ์นรินทร์) ทันที'}
            </Button>
            <Button variant="outline" size="sm" onClick={handleDownloadTemplate}>
              <Download className="h-4 w-4" />
              แม่แบบ CSV
            </Button>
          </div>
        </div>

        <div className="mt-4 border-t border-[#E2E8F0] pt-4">
          <label className="mb-1.5 block text-xs font-semibold text-[#334155]">
            หรืออัปโหลดไฟล์ .CSV ของเจ้าหน้าที่คนอื่น (สามัญ / ฉุกเฉิน / ไม้ยางพารา-ทุเรียน):
          </label>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={handleCsvUpload}
            className="block w-full rounded-lg border border-dashed border-[#94A3B8] bg-slate-50 p-3 text-sm"
          />
          <p className="mt-1.5 text-[11px] text-[#64748B]">
            * สามารถใช้ไฟล์ 11 คอลัมน์เดิมได้เลย (และถ้าต้องการใส่เดือนค้างดอกเบี้ยมาในไฟล์ สามารถเพิ่มคอลัมน์ที่ 12 ชื่อ{' '}
            <code>ค้างดอกเบี้ย</code> หรือกดบวก/ลบในตารางด้านล่างก่อนกดนำเข้า หรือไปตั้งทีหลังที่หน้าสัญญาเงินกู้ก็ได้ครับ)
          </p>
        </div>
      </Card>

      {parseErrors.length > 0 && (
        <Alert variant="error" title={`พบข้อผิดพลาดในไฟล์ ${parseErrors.length} รายการ`}>
          <ul className="list-disc pl-5 text-xs space-y-0.5">
            {parseErrors.slice(0, 10).map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </Alert>
      )}

      {rows.length > 0 && (
        <Card className="space-y-4 p-5">
          {/* Summary Stats */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 tabular-nums">
            <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3">
              <p className="text-xs text-[#475569]">จำนวนสัญญาทั้งหมด</p>
              <p className="mt-0.5 text-lg font-bold text-[#1E3A8A]">{rows.length} สัญญา</p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-slate-50 p-3">
              <p className="text-xs text-[#475569]">วงเงินกู้รวม</p>
              <p className="mt-0.5 text-base font-bold text-[#0F172A]">{formatBahtUnit(totalPrincipal)}</p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-slate-50 p-3">
              <p className="text-xs text-[#475569]">เงินต้นคงเหลือรวม</p>
              <p className="mt-0.5 text-base font-bold text-[#0F172A]">{formatBahtUnit(totalRemaining)}</p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="text-xs text-amber-900">ผู้ค้ำ / ค้างดอกเบี้ย</p>
              <p className="mt-0.5 text-sm font-bold text-amber-900">
                ผู้ค้ำ {totalGuarantors} คน • ค้าง {overdueRowsCount} สัญญา
              </p>
            </div>
          </div>

          {/* Officer Mapping Selector */}
          <div className="rounded-xl border border-[#CBD5E1] bg-slate-50 p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
              <UserCheck className="h-4 w-4 text-[#1E3A8A]" />
              <span>ผูกชื่อ "ผู้รับผิดชอบสัญญา" ในไฟล์ เข้ากับบัญชีเจ้าหน้าที่ในระบบ</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {distinctOfficers.map(([offName, count]) => (
                <SelectField
                  key={offName}
                  label={`ในไฟล์ระบุ: "${offName}" (${count} สัญญา)`}
                  value={officerMapping[offName] ?? ''}
                  onChange={(e) =>
                    setOfficerMapping((prev) => ({ ...prev, [offName]: e.target.value }))
                  }
                >
                  <option value="">— เลือกบัญชีเจ้าหน้าที่ผู้รับผิดชอบ —</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.prefix ? `${p.prefix} ` : ''}
                      {p.full_name} ({p.email})
                    </option>
                  ))}
                </SelectField>
              ))}
            </div>
          </div>

          {/* Search & Overdue Editor Toolbar */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#64748B]" />
              <input
                type="text"
                placeholder="ค้นหาเลขสมาชิก, ชื่อ หรือเลขสัญญา เพื่อระบุเดือนค้างดอกเบี้ย..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="min-h-[40px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 text-xs"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#334155]">
              <input
                type="checkbox"
                checked={onlyOverdue}
                onChange={(e) => setOnlyOverdue(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              แสดงเฉพาะที่ระบุค้างดอกเบี้ย ({overdueRowsCount})
            </label>
          </div>

          {/* Interactive Preview Table */}
          <div className="max-h-96 overflow-auto rounded-xl border border-[#E2E8F0]">
            <table className="w-full min-w-[780px] text-left text-xs tabular-nums">
              <thead className="sticky top-0 z-10 border-b border-[#E2E8F0] bg-slate-100 text-[#475569]">
                <tr>
                  <th className="px-2.5 py-2">เลขสัญญาใหม่</th>
                  <th className="px-2.5 py-2">ผู้กู้</th>
                  <th className="px-2.5 py-2 text-right">วงเงินกู้</th>
                  <th className="px-2.5 py-2 text-right">คงเหลือ</th>
                  <th className="px-2.5 py-2">ผู้ค้ำประกัน</th>
                  <th className="px-2.5 py-2">ประเภท</th>
                  <th className="px-2.5 py-2 text-center">เดือนค้างดอกเบี้ยยกมา</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] bg-white">
                {filteredRows.map((r) => {
                  const rate = rateByCode[r.loan_type_code] ?? 1.0
                  const monthlyDue = calcMonthlyInterestCeil(r.remaining_principal, rate)
                  const changedNo = r.raw_contract_no !== r.contract_no
                  return (
                    <tr
                      key={r.contract_no}
                      className={r.overdue_months > 0 ? 'bg-amber-50/60' : 'hover:bg-slate-50'}
                    >
                      <td className="px-2.5 py-2 font-mono font-bold text-[#1E3A8A]">
                        {r.contract_no}
                        {changedNo && (
                          <span className="ml-1 text-[10px] font-normal text-[#64748B]">
                            (เดิม {r.raw_contract_no})
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2">
                        <span className="font-bold text-[#0F172A]">#{r.member_no}</span>{' '}
                        {r.borrower_name}
                      </td>
                      <td className="px-2.5 py-2 text-right">{formatBaht(r.principal_amount)}</td>
                      <td className="px-2.5 py-2 text-right font-bold text-[#0F172A]">
                        {formatBaht(r.remaining_principal)}
                      </td>
                      <td className="px-2.5 py-2">
                        {r.guarantor_member_nos.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {r.guarantor_member_nos.map((g) => (
                              <Badge key={g} variant="neutral">
                                #{g}
                              </Badge>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[#94A3B8]">-</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2">{r.loan_type_label}</td>
                      <td className="px-2.5 py-1.5">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setRowOverdue(r.contract_no, r.overdue_months - 1)}
                            disabled={r.overdue_months <= 0}
                            className="flex h-7 w-7 items-center justify-center rounded border border-[#CBD5E1] bg-white text-[#334155] disabled:opacity-30"
                            aria-label="ลดเดือนค้าง"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span
                            className={`min-w-[54px] text-center font-bold ${
                              r.overdue_months > 0 ? 'text-red-700' : 'text-[#64748B]'
                            }`}
                          >
                            {r.overdue_months} เดือน
                          </span>
                          <button
                            type="button"
                            onClick={() => setRowOverdue(r.contract_no, r.overdue_months + 1)}
                            className="flex h-7 w-7 items-center justify-center rounded border border-[#CBD5E1] bg-white text-[#1E3A8A] hover:bg-blue-50"
                            aria-label="เพิ่มเดือนค้าง"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        {r.overdue_months > 0 && (
                          <p className="mt-0.5 text-center text-[10px] font-semibold text-red-700">
                            รวมค้าง {formatBahtUnit(monthlyDue * r.overdue_months)}
                          </p>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-3 border-t border-[#E2E8F0] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-[#475569]">
              <CheckCircle2 className="mr-1 inline h-4 w-4 text-emerald-600" />
              สามารถกดนำเข้าทั้งหมดได้เลยตอนนี้ และไปตั้ง/แก้ไขเดือนค้างดอกเบี้ยรายสัญญาเพิ่มเติมภายหลังได้ที่เมนู{' '}
              <strong>สัญญาเงินกู้</strong> ตลอดเวลาครับ
            </p>
            <Button
              variant="gold"
              onClick={handleConfirmImport}
              disabled={submitting}
              className="w-full justify-center py-3 sm:w-auto"
            >
              {submitting ? (
                <>
                  <RotateCw className="h-4 w-4 animate-spin" />
                  กำลังนำเข้าข้อมูล...
                </>
              ) : (
                <>
                  <Zap className="h-4 w-4" />
                  <Upload className="h-4 w-4" />
                  ยืนยันนำเข้าสัญญาทั้ง {rows.length} รายการทันที
                </>
              )}
            </Button>
          </div>
        </Card>
      )}
    </div>
  )
}
