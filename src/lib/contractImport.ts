import type { Profile } from '../types/database'

export interface ParsedContractImportRow {
  member_no: string
  borrower_name: string
  raw_contract_no: string
  contract_no: string
  principal_amount: number
  remaining_principal: number
  guarantor_member_nos: string[]
  loan_type_code: 'general' | 'emergency' | 'rubber_durian'
  loan_type_label: string
  officer_name: string
  start_date: string
  overdue_months: number
}

/**
 * Normalizes historical contract numbers so single-digit months become 2 digits:
 * e.g. "13-3/68" -> { contractNo: "13-03/68", startDate: "2025-03-01" }
 */
export function normalizeImportedContractNo(raw: string): {
  contractNo: string
  startDate: string
} {
  const clean = String(raw ?? '').trim()
  const match = clean.match(/^(.+)-(\d{1,2})\/(\d{2,4})$/)
  if (!match) {
    return {
      contractNo: clean,
      startDate: new Date().toISOString().slice(0, 10),
    }
  }
  const memberPart = match[1].trim()
  const mm = Math.max(1, Math.min(12, Number(match[2])))
  const rawYear = Number(match[3])
  const yearBE = rawYear < 100 ? 2500 + rawYear : rawYear
  const yearCE = yearBE - 543
  const mmPad = String(mm).padStart(2, '0')
  const yyShort = String(yearBE).slice(-2)

  return {
    contractNo: `${memberPart}-${mmPad}/${yyShort}`,
    startDate: `${String(yearCE).padStart(4, '0')}-${mmPad}-01`,
  }
}

export function mapThaiLoanType(raw: string): {
  code: 'general' | 'emergency' | 'rubber_durian'
  label: string
} {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s.includes('ฉุกเฉิน') || s === 'emergency') {
    return { code: 'emergency', label: 'เงินกู้ฉุกเฉิน' }
  }
  if (s.includes('ยาง') || s.includes('ทุเรียน') || s === 'rubber_durian') {
    return { code: 'rubber_durian', label: 'เงินกู้ไม้ยางพารา-ทุเรียน' }
  }
  return { code: 'general', label: 'เงินกู้สามัญ' }
}

const parseMoney = (val: string | undefined): number => {
  const cleaned = String(val ?? '')
    .replace(/[,\s฿]/g, '')
    .trim()
  const num = Number(cleaned)
  return Number.isFinite(num) ? num : 0
}

/**
 * Parses a raw CSV 2D matrix matching Phitamsaving's contract CSV layout:
 * เลขสมาชิก, เลขที่สัญญา, ชื่อ-สกุลผู้กู้, วงเงินกู้, คงเหลือ, เลขสมาชิก, ผู้ค้ำประกัน 1, เลขสมาชิก, ผู้ค้ำประกัน 2, ประเภทเงินกู้, ผู้รับผิดชอบสัญญา[, ค้างดอกเบี้ย]
 * Handles duplicate "เลขสมาชิก" column headers safely by position!
 */
export function parseContractCsvMatrix(matrix: string[][]): {
  rows: ParsedContractImportRow[]
  errors: string[]
} {
  const nonEmpty = matrix.filter((r) => r.some((c) => String(c ?? '').trim() !== ''))
  if (nonEmpty.length < 2) {
    return { rows: [], errors: ['ไม่พบข้อมูลในไฟล์ CSV'] }
  }

  const header = nonEmpty[0].map((h) => String(h ?? '').trim())
  const findCol = (pred: (h: string, idx: number) => boolean, fallback: number) => {
    const idx = header.findIndex(pred)
    return idx >= 0 ? idx : fallback
  }

  const contractNoIdx = findCol(
    (h) => h.includes('เลขที่สัญญา') || h.includes('เลขสัญญา') || h.toLowerCase() === 'contract_no',
    1
  )
  const borrowerNoIdx = findCol(
    (h, i) => i < contractNoIdx && (h.includes('เลขสมาชิก') || h.toLowerCase() === 'member_no'),
    0
  )
  const borrowerNameIdx = findCol(
    (h, i) => i > contractNoIdx && (h.includes('ผู้กู้') || h.includes('ชื่อ')),
    2
  )
  const principalIdx = findCol(
    (h) => h.includes('วงเงิน') || h.includes('เงินต้น') || h.toLowerCase().includes('principal'),
    3
  )
  const remainingIdx = findCol(
    (h) => h.includes('คงเหลือ') || h.toLowerCase().includes('remaining'),
    4
  )
  const loanTypeIdx = findCol(
    (h) => h.includes('ประเภท') || h.toLowerCase().includes('loan_type'),
    9
  )
  const officerIdx = findCol(
    (h) =>
      h.includes('ผู้รับผิดชอบ') ||
      h.includes('ผู้ดูแล') ||
      h.includes('เจ้าหน้าที่') ||
      h.toLowerCase().includes('officer'),
    10
  )
  const overdueIdx = header.findIndex(
    (h) => h.includes('ค้าง') || h.toLowerCase().includes('overdue')
  )

  // Every "เลขสมาชิก" or guarantor-ID column between remainingIdx and loanTypeIdx
  const guarantorNoIndices: number[] = []
  for (let i = remainingIdx + 1; i < loanTypeIdx; i++) {
    const h = header[i] || ''
    const nextH = header[i + 1] || ''
    if (
      h.includes('เลขสมาชิก') ||
      h.includes('รหัสผู้ค้ำ') ||
      h.includes('เลขผู้ค้ำ') ||
      nextH.includes('ผู้ค้ำ')
    ) {
      guarantorNoIndices.push(i)
    }
  }
  if (guarantorNoIndices.length === 0 && loanTypeIdx >= 9) {
    guarantorNoIndices.push(5, 7)
  }

  const parsed: ParsedContractImportRow[] = []
  const errors: string[] = []

  for (let rIdx = 1; rIdx < nonEmpty.length; rIdx++) {
    const row = nonEmpty[rIdx]
    const memberNo = String(row[borrowerNoIdx] ?? '').trim()
    const rawContractNo = String(row[contractNoIdx] ?? '').trim()
    if (!memberNo && !rawContractNo) continue

    if (!memberNo || !rawContractNo) {
      errors.push(`แถวที่ ${rIdx + 1}: ขาดเลขสมาชิกผู้กู้หรือเลขที่สัญญา`)
      continue
    }

    const principal = parseMoney(row[principalIdx])
    const remaining = parseMoney(row[remainingIdx])
    if (principal <= 0 || remaining < 0 || remaining > principal) {
      errors.push(
        `แถวที่ ${rIdx + 1} (สัญญา ${rawContractNo}): วงเงินกู้ (${principal}) หรือยอดคงเหลือ (${remaining}) ไม่ถูกต้อง`
      )
      continue
    }

    const { contractNo, startDate } = normalizeImportedContractNo(rawContractNo)
    const lt = mapThaiLoanType(row[loanTypeIdx] ?? '')
    const officerName = String(row[officerIdx] ?? '').trim() || 'ไม่ระบุชื่อผู้ดูแล'
    const borrowerName = String(row[borrowerNameIdx] ?? '').trim()

    const gNos: string[] = []
    for (const gCol of guarantorNoIndices) {
      const gVal = String(row[gCol] ?? '').trim()
      if (gVal && gVal !== memberNo && !gNos.includes(gVal)) {
        gNos.push(gVal)
      }
    }

    const overdueRaw = overdueIdx >= 0 ? Number(String(row[overdueIdx] ?? '0').trim() || '0') : 0
    const overdueMonths =
      Number.isFinite(overdueRaw) && overdueRaw > 0 ? Math.min(60, Math.floor(overdueRaw)) : 0

    parsed.push({
      member_no: memberNo,
      borrower_name: borrowerName,
      raw_contract_no: rawContractNo,
      contract_no: contractNo,
      principal_amount: principal,
      remaining_principal: remaining,
      guarantor_member_nos: gNos,
      loan_type_code: lt.code,
      loan_type_label: lt.label,
      officer_name: officerName,
      start_date: startDate,
      overdue_months: overdueMonths,
    })
  }

  return { rows: parsed, errors }
}

const stripThaiPrefix = (name: string) =>
  name
    .replace(/^(นาย|นางสาว|นาง|ด\.ต\.|ร\.ต\.ต\.|เด็กชาย|เด็กหญิง)\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/**
 * Automatically matches a Thai officer name from CSV (e.g. "ศักดิ์นรินทร์ จันทรวงศ์")
 * to an existing staff Profile ID if possible.
 */
export function autoMatchOfficerProfile(officerName: string, profiles: Profile[]): string {
  const cleanTarget = stripThaiPrefix(officerName)
  if (!cleanTarget) return ''

  for (const p of profiles) {
    const pClean = stripThaiPrefix(p.full_name || '')
    if (pClean && (pClean === cleanTarget || pClean.includes(cleanTarget) || cleanTarget.includes(pClean))) {
      return p.id
    }
  }

  // Smart fallback for Saknarin's initial DevManager account before profile full_name is edited
  if (officerName.includes('ศักดิ์นรินทร์')) {
    const sakProfile = profiles.find((p) => p.email.toLowerCase().startsWith('saknarin'))
    if (sakProfile) return sakProfile.id
  }

  return profiles.length === 1 ? profiles[0].id : ''
}
