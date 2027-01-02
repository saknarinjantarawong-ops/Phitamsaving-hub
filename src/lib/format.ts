const THAI_MONTHS = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
]

const THAI_MONTHS_SHORT = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
]

export function formatBaht(amount: number | null | undefined, showDecimals = false): string {
  const value = Number(amount ?? 0)
  return new Intl.NumberFormat('th-TH', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(value)
}

export function formatBahtUnit(amount: number | null | undefined, showDecimals = false): string {
  return `${formatBaht(amount, showDecimals)} บาท`
}

export function getThaiMonthName(month: number, short = false): string {
  const idx = Math.max(0, Math.min(11, month - 1))
  return short ? THAI_MONTHS_SHORT[idx] : THAI_MONTHS[idx]
}

export function formatThaiDate(dateStr: string | null | undefined, short = true): string {
  if (!dateStr) return '-'
  const d = new Date(dateStr)
  if (Number.isNaN(d.getTime())) return dateStr
  const day = d.getDate()
  const month = getThaiMonthName(d.getMonth() + 1, short)
  const yearBE = d.getFullYear() + 543
  return `${day} ${month} ${yearBE}`
}

export function formatThaiDateTime(dateStr: string | null | undefined): string {
  if (!dateStr) return '-'
  const d = new Date(dateStr)
  if (Number.isNaN(d.getTime())) return dateStr
  const day = d.getDate()
  const month = getThaiMonthName(d.getMonth() + 1, true)
  const yearBE = d.getFullYear() + 543
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${day} ${month} ${yearBE} ${hh}:${mm} น.`
}

/** Monthly interest rule: Round UP to nearest whole Baht (CEIL) */
export function calcMonthlyInterestCeil(principal: number, ratePercent: number): number {
  if (principal <= 0 || ratePercent <= 0) return 0
  return Math.ceil((principal * ratePercent) / 100)
}

export function formatPeriodLabel(yearBE: number, month: number, short = true): string {
  return `${getThaiMonthName(month, short)} ${yearBE}`
}

export function getCurrentYearBE(): number {
  return new Date().getFullYear() + 543
}

/** Contract number format: <member_no>-<MM>/<YY_BE>, e.g. 359-03/69 or ส1-03/69 */
export function formatContractNo(
  memberNo: string | number,
  month: number,
  yearBE: number
): string {
  return `${String(memberNo).trim()}-${String(month).padStart(2, '0')}/${String(yearBE).slice(-2)}`
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const escape = (val: string | number) => {
    const s = String(val ?? '')
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  // BOM ensures Excel opens Thai UTF-8 text correctly
  const csv = '\uFEFF' + [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export function loanTypeLabel(code: string): string {
  switch (code) {
    case 'general':
      return 'เงินกู้สามัญ'
    case 'emergency':
      return 'เงินกู้ฉุกเฉิน'
    case 'rubber_durian':
      return 'ไม้ยางพารา-ทุเรียน'
    default:
      return code
  }
}

export function collateralTypeLabel(code: string | null | undefined): string {
  switch (code) {
    case 'savings_book':
      return 'สมุดเงินฝากสัจจะ'
    case 'guarantors_special':
      return 'อนุมัติพิเศษ + ผู้ค้ำ 2 คน'
    case 'land_title':
      return 'โฉนดที่ดิน'
    case 'ns3':
      return 'น.ส.3 / น.ส.3 ก.'
    case 'vehicle_book':
      return 'เล่มทะเบียนรถ'
    case 'other':
      return 'อื่น ๆ'
    default:
      return code ? code : '-'
  }
}

export function voidTableLabel(table: string): string {
  switch (table) {
    case 'loan_payments':
      return 'รายการรับชำระเงินกู้'
    case 'savings_transactions':
      return 'รายการฝาก-ถอนสัจจะ'
    case 'contracts':
      return 'สัญญาเงินกู้'
    case 'cremation_payments':
      return 'รายการชำระฌาปนกิจ'
    default:
      return table
  }
}

/**
 * Natural sort for member_no:
 * - Pure numeric IDs first (1, 6, 9, 10, ..., 1495)
 * - Prefixed IDs next (ส1, ส6, ส8, ส10, ..., ส28) sorted by prefix then numeric suffix
 */
export function compareMemberNo(
  a: string | number | null | undefined,
  b: string | number | null | undefined
): number {
  const sa = String(a ?? '').trim()
  const sb = String(b ?? '').trim()
  if (sa === sb) return 0

  const numA = /^\d+$/.test(sa) ? Number(sa) : null
  const numB = /^\d+$/.test(sb) ? Number(sb) : null

  if (numA !== null && numB !== null) return numA - numB
  if (numA !== null) return -1
  if (numB !== null) return 1

  const matchA = sa.match(/^([^\d]+)(\d+)$/)
  const matchB = sb.match(/^([^\d]+)(\d+)$/)
  if (matchA && matchB) {
    const prefixCmp = matchA[1].localeCompare(matchB[1], 'th')
    if (prefixCmp !== 0) return prefixCmp
    return Number(matchA[2]) - Number(matchB[2])
  }

  return sa.localeCompare(sb, 'th', { numeric: true })
}

