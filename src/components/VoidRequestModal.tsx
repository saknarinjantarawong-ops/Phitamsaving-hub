import React, { useState } from 'react'
import { supabase } from '../lib/supabase'
import { voidTableLabel } from '../lib/format'
import { Alert, Button, Modal, TextareaField } from './ui'

export function VoidRequestModal({
  open,
  onClose,
  targetTable,
  targetId,
  targetLabel,
  onSuccess,
}: {
  open: boolean
  onClose: () => void
  targetTable: 'loan_payments' | 'savings_transactions' | 'contracts' | 'cremation_payments'
  targetId: string
  targetLabel: string
  onSuccess?: () => void
}) {
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (reason.trim().length < 3) {
      setError('กรุณาระบุเหตุผลอย่างน้อย 3 ตัวอักษร')
      return
    }
    setSubmitting(true)
    const { data: userData } = await supabase.auth.getUser()
    if (!userData.user) {
      setError('ไม่พบข้อมูลผู้ใช้')
      setSubmitting(false)
      return
    }
    const { error: insertErr } = await supabase.from('void_requests').insert({
      target_table: targetTable,
      target_id: targetId,
      reason: reason.trim(),
      requested_by: userData.user.id,
    })
    setSubmitting(false)
    if (insertErr) {
      setError(insertErr.message)
      return
    }
    setReason('')
    onSuccess?.()
    onClose()
  }

  return (
    <Modal open={open} onClose={onClose} title="ขอยกเลิกรายการ (Void Request)">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Alert variant="warning" title="ห้ามลบข้อมูลทางการเงินถาวร">
          ระบบจะส่งคำขอยกเลิกไปยัง <strong>DevManager</strong> เพื่อตรวจสอบและอนุมัติ
          เมื่อได้รับอนุมัติแล้วรายการจะแสดงสถานะ “ยกเลิกแล้ว (Voided)” และปรับยอดอัตโนมัติ
        </Alert>

        <div className="rounded-lg border border-[#E2E8F0] bg-slate-50 p-3 text-sm">
          <p className="text-xs text-[#64748B]">{voidTableLabel(targetTable)}</p>
          <p className="mt-0.5 font-semibold text-[#0F172A]">{targetLabel}</p>
        </div>

        <TextareaField
          label="เหตุผลการขอยกเลิก *"
          placeholder="เช่น คีย์ยอดเงินผิด ต้องการยกเลิกและบันทึกใหม่"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
        />

        {error && <Alert variant="error">{error}</Alert>}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onClose}>
            ยกเลิก
          </Button>
          <Button type="submit" variant="danger" disabled={submitting}>
            {submitting ? 'กำลังส่งคำขอ...' : 'ส่งคำขอยกเลิก'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
