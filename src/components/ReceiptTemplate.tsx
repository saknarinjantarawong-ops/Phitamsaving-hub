import { formatBaht, formatThaiDateTime } from '../lib/format'
import type { ReceiptData, ReceiptPaperSize } from '../lib/receipt'

export const RECEIPT_PRINT_STYLES = `
  * {
    box-sizing: border-box;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #000000;
    font-family: "IBM Plex Sans Thai", "IBM Plex Sans", Tahoma, system-ui, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .tabular-nums {
    font-variant-numeric: tabular-nums;
  }
  .rcpt-sheet {
    margin: 0 auto;
    color: #000000;
    background: #ffffff;
    line-height: 1.42;
  }
  .rcpt-header {
    text-align: center;
    padding-bottom: 6px;
    border-bottom: 1px dashed #000000;
  }
  .rcpt-org {
    font-weight: 700;
    font-size: 1.08em;
    margin: 0;
  }
  .rcpt-doc-title {
    font-weight: 600;
    font-size: 0.92em;
    margin: 2px 0 0 0;
  }
  .rcpt-section {
    padding: 6px 0;
    border-bottom: 1px dashed #000000;
  }
  .rcpt-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
    margin: 2px 0;
  }
  .rcpt-label {
    color: #111111;
    flex-shrink: 0;
  }
  .rcpt-val {
    text-align: right;
    font-weight: 500;
    word-break: break-word;
  }
  .rcpt-val-bold {
    text-align: right;
    font-weight: 700;
  }
  .rcpt-total-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    padding: 4px 0 2px 0;
    font-weight: 700;
    font-size: 1.15em;
  }
  .rcpt-footer {
    padding-top: 6px;
    font-size: 0.9em;
  }
`

const PAPER_LAYOUT: Record<
  ReceiptPaperSize,
  { width: string; padding: string; fontSize: string }
> = {
  '58mm': { width: '52mm', padding: '2.5mm', fontSize: '11px' },
  '80mm': { width: '72mm', padding: '3.5mm', fontSize: '12px' },
  A5: { width: '132mm', padding: '8mm', fontSize: '13px' },
}

export function ReceiptTemplate({
  data,
  paperSize = '80mm',
}: {
  data: ReceiptData
  paperSize?: ReceiptPaperSize
}) {
  const layout = PAPER_LAYOUT[paperSize]
  const showCashAndChange =
    data.cashReceived !== undefined &&
    data.cashReceived !== null &&
    Number.isFinite(data.cashReceived)
  const computedChange = showCashAndChange
    ? (data.changeAmount ?? Math.max(0, Number(data.cashReceived) - data.totalPaid))
    : null

  const docTitle =
    data.kind === 'loan' ? 'ใบเสร็จรับชำระเงินกู้' : 'ใบเสร็จรับเงินสัจจะ/ฌาปนกิจ'

  return (
    <div
      className="rcpt-sheet"
      style={{
        width: layout.width,
        padding: layout.padding,
        fontSize: layout.fontSize,
      }}
    >
      <div className="rcpt-header">
        <p className="rcpt-org">กลุ่มออมทรัพย์เพื่อการผลิต บ้านพิตำ</p>
        <p className="rcpt-doc-title">
          {docTitle}
          {data.isReprint ? ' (พิมพ์ซ้ำ)' : ''}
        </p>
      </div>

      <div className="rcpt-section">
        <div className="rcpt-row">
          <span className="rcpt-label">
            {data.kind === 'savings' ? 'เลขที่ใบเสร็จ' : 'เลขที่อ้างอิง'}
          </span>
          <span className="rcpt-val-bold tabular-nums">{data.refNo}</span>
        </div>
        <div className="rcpt-row">
          <span className="rcpt-label">วันที่/เวลา</span>
          <span className="rcpt-val tabular-nums">{formatThaiDateTime(data.paidAt)}</span>
        </div>
        <div className="rcpt-row">
          <span className="rcpt-label">รอบวันทำการ</span>
          <span className="rcpt-val">{data.businessPeriodLabel}</span>
        </div>
        <div className="rcpt-row">
          <span className="rcpt-label">สมาชิก</span>
          <span className="rcpt-val">
            #{data.memberNo} {data.memberName}
          </span>
        </div>
        {data.kind === 'loan' && (
          <div className="rcpt-row">
            <span className="rcpt-label">เลขที่สัญญา</span>
            <span className="rcpt-val-bold tabular-nums">{data.contractNo}</span>
          </div>
        )}
      </div>

      {data.kind === 'loan' ? (
        <>
          <div className="rcpt-section">
            <div className="rcpt-row">
              <span className="rcpt-label">รอบดอกเบี้ยที่ตัด</span>
              <span className="rcpt-val">
                {data.paidPeriods.length > 0
                  ? data.paidPeriods.join(', ')
                  : data.interestMonthsPaid > 0
                  ? `${data.interestMonthsPaid} ครั้ง`
                  : '-'}
              </span>
            </div>
            <div className="rcpt-row">
              <span className="rcpt-label">ยอดดอกเบี้ย</span>
              <span className="rcpt-val tabular-nums">{formatBaht(data.interestPaid)} บาท</span>
            </div>
            {data.principalPaid > 0 && (
              <div className="rcpt-row">
                <span className="rcpt-label">เงินต้นที่จ่าย</span>
                <span className="rcpt-val tabular-nums">{formatBaht(data.principalPaid)} บาท</span>
              </div>
            )}
          </div>

          <div className="rcpt-section">
            <div className="rcpt-row">
              <span className="rcpt-label">ดอกเบี้ยคงเหลือ</span>
              <span className="rcpt-val">
                {data.remainingUnpaidCount <= 0
                  ? 'เป็นปัจจุบัน'
                  : `ค้างเหลือ ${data.remainingUnpaidCount} ครั้ง`}
              </span>
            </div>
            <div className="rcpt-row">
              <span className="rcpt-label">เงินต้นคงเหลือ</span>
              <span className="rcpt-val-bold tabular-nums">
                {formatBaht(data.remainingPrincipal)} บาท
              </span>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="rcpt-section">
            <div className="rcpt-row">
              <span className="rcpt-label">{data.txTypeLabel || 'เงินฝากสัจจะ'}</span>
              <span className="rcpt-val-bold tabular-nums">
                {formatBaht(data.savingsAmount)} บาท
              </span>
            </div>
            {typeof data.cremationAmount === 'number' && data.cremationAmount > 0 && (
              <div className="rcpt-row">
                <span className="rcpt-label tabular-nums">
                  {data.cremationDeaths && data.cremationFeePerDeath
                    ? `ฌาปนกิจ (${data.cremationDeaths} ศพ × ${formatBaht(data.cremationFeePerDeath)}฿)`
                    : 'ฌาปนกิจ'}
                </span>
                <span className="rcpt-val-bold tabular-nums">
                  {formatBaht(data.cremationAmount)} บาท
                </span>
              </div>
            )}
          </div>

          <div className="rcpt-section">
            <div className="rcpt-row">
              <span className="rcpt-label">สัจจะสะสมล่าสุด</span>
              <span className="rcpt-val-bold tabular-nums">
                {formatBaht(data.remainingSavingsBalance)} บาท
              </span>
            </div>
            <div className="rcpt-row">
              <span className="rcpt-label">จำนวนหุ้น</span>
              <span className="rcpt-val tabular-nums">
                {formatBaht(
                  data.remainingShares ??
                    Math.floor(Number(data.remainingSavingsBalance ?? 0) / 10)
                )}{' '}
                หุ้น
              </span>
            </div>
            {data.previousPledge != null &&
              data.newPledge != null &&
              Number(data.previousPledge) !== Number(data.newPledge) && (
                <div className="rcpt-row">
                  <span className="rcpt-label">ปรับยอดประจำ</span>
                  <span className="rcpt-val-bold tabular-nums">
                    {formatBaht(data.previousPledge)} -&gt; {formatBaht(data.newPledge)} บาท
                  </span>
                </div>
              )}
          </div>
        </>
      )}

      <div className="rcpt-section">
        <div className="rcpt-total-row">
          <span>ยอดรวมสุทธิ</span>
          <span className="tabular-nums">{formatBaht(data.totalPaid)} บาท</span>
        </div>
        {showCashAndChange && (
          <>
            <div className="rcpt-row">
              <span className="rcpt-label">เงินรับ</span>
              <span className="rcpt-val tabular-nums">
                {formatBaht(data.cashReceived, !Number.isInteger(Number(data.cashReceived)))} บาท
              </span>
            </div>
            <div className="rcpt-row">
              <span className="rcpt-label">เงินทอน</span>
              <span className="rcpt-val-bold tabular-nums">
                {formatBaht(computedChange, !Number.isInteger(Number(computedChange)))} บาท
              </span>
            </div>
          </>
        )}
      </div>

      <div className="rcpt-footer">
        <div className="rcpt-row">
          <span className="rcpt-label">ผู้รับชำระ</span>
          <span className="rcpt-val">{data.officerName || '-'}</span>
        </div>
      </div>
    </div>
  )
}
