import React from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { ReceiptTemplate, RECEIPT_PRINT_STYLES } from '../components/ReceiptTemplate'

export type ReceiptPaperSize = '58mm' | '80mm' | 'A5'

export const DEFAULT_RECEIPT_PAPER_SIZE: ReceiptPaperSize = '80mm'

const PAPER_SIZE_STORAGE_KEY = 'phitam_receipt_paper_size'

export interface PaperSizeSpec {
  pageSizeCss: string
  widthCss: string
  paddingCss: string
  baseFontPx: number
}

export const RECEIPT_PAPER_SPECS: Record<ReceiptPaperSize, PaperSizeSpec> = {
  '58mm': {
    pageSizeCss: '58mm auto',
    widthCss: '52mm',
    paddingCss: '2.5mm',
    baseFontPx: 11,
  },
  '80mm': {
    pageSizeCss: '80mm auto',
    widthCss: '72mm',
    paddingCss: '3.5mm',
    baseFontPx: 12,
  },
  A5: {
    pageSizeCss: 'A5 portrait',
    widthCss: '132mm',
    paddingCss: '8mm',
    baseFontPx: 13,
  },
}

export interface ReceiptBaseData {
  refNo: string
  paidAt: string
  businessPeriodLabel: string
  memberNo: string
  memberName: string
  totalPaid: number
  cashReceived?: number | null
  changeAmount?: number | null
  officerName: string
  isReprint?: boolean
}

export interface LoanReceiptData extends ReceiptBaseData {
  kind: 'loan'
  contractNo: string
  loanTypeName?: string
  paidPeriods: string[]
  interestMonthsPaid: number
  interestPaid: number
  principalPaid: number
  remainingUnpaidCount: number
  remainingPrincipal: number
}

export interface SavingsReceiptData extends ReceiptBaseData {
  kind: 'savings'
  txTypeLabel?: string
  savingsAmount: number
  remainingSavingsBalance: number
  remainingShares?: number
  previousPledge?: number | null
  newPledge?: number | null
  cremationAmount?: number
  cremationDeaths?: number
  cremationFeePerDeath?: number
}

export type ReceiptData = LoanReceiptData | SavingsReceiptData

export function formatReceiptRefNo(rawId: string, prefix = 'LP'): string {
  const clean = String(rawId || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase()
  const short = clean.slice(0, 8) || '00000000'
  return `${prefix}-${short}`
}

export function getPreferredReceiptPaperSize(): ReceiptPaperSize {
  try {
    const saved = window.localStorage.getItem(PAPER_SIZE_STORAGE_KEY)
    if (saved === '58mm' || saved === '80mm' || saved === 'A5') {
      return saved
    }
  } catch {
    // Ignore storage access errors
  }
  return DEFAULT_RECEIPT_PAPER_SIZE
}

export function setPreferredReceiptPaperSize(size: ReceiptPaperSize): void {
  try {
    window.localStorage.setItem(PAPER_SIZE_STORAGE_KEY, size)
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Renders ReceiptTemplate inside an isolated hidden iframe and triggers browser print.
 * Errors are strictly caught so printing can never fail or rollback a financial transaction.
 */
export function printReceipt(
  data: ReceiptData,
  options?: { paperSize?: ReceiptPaperSize }
): boolean {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return false
    }

    const paperSize = options?.paperSize ?? getPreferredReceiptPaperSize()
    const spec = RECEIPT_PAPER_SPECS[paperSize]

    const iframe = document.createElement('iframe')
    iframe.setAttribute('aria-hidden', 'true')
    iframe.style.position = 'fixed'
    iframe.style.right = '0'
    iframe.style.bottom = '0'
    iframe.style.width = '0'
    iframe.style.height = '0'
    iframe.style.border = '0'
    iframe.style.opacity = '0'
    iframe.style.pointerEvents = 'none'
    document.body.appendChild(iframe)

    const doc = iframe.contentDocument
    const win = iframe.contentWindow
    if (!doc || !win) {
      iframe.remove()
      return false
    }

    doc.open()
    doc.write(`<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <title>ใบเสร็จ ${data.refNo}</title>
  <style>
    @page {
      size: ${spec.pageSizeCss};
      margin: 0;
    }
    ${RECEIPT_PRINT_STYLES}
  </style>
</head>
<body>
  <div id="receipt-print-root"></div>
</body>
</html>`)
    doc.close()

    const mountNode = doc.getElementById('receipt-print-root')
    if (!mountNode) {
      iframe.remove()
      return false
    }

    const root = createRoot(mountNode)
    flushSync(() => {
      root.render(React.createElement(ReceiptTemplate, { data, paperSize }))
    })

    let cleanedUp = false
    const cleanup = () => {
      if (cleanedUp) return
      cleanedUp = true
      window.setTimeout(() => {
        try {
          root.unmount()
        } catch {
          // Ignore unmount errors
        }
        try {
          iframe.remove()
        } catch {
          // Ignore DOM removal errors
        }
      }, 150)
    }

    win.addEventListener('afterprint', cleanup, { once: true })
    window.setTimeout(cleanup, 60_000)

    window.setTimeout(() => {
      try {
        win.focus()
        win.print()
      } catch (printErr) {
        console.error('[receipt] window.print failed:', printErr)
        cleanup()
      }
    }, 60)

    return true
  } catch (err) {
    console.error('[receipt] printReceipt failed:', err)
    return false
  }
}
