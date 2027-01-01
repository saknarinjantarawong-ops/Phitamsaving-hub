import React, { useState } from 'react'
import { Eye, EyeOff, KeyRound, LogOut } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useFeedbackModal } from '../contexts/FeedbackModalContext'
import { ROLE_LABELS } from '../types/database'
import { Badge, Button } from '../components/ui'

export function ForcePasswordChangePage() {
  const { user, profile, roles, changeMyPassword, signOut } = useAuth()
  const { showLoading, showSuccess, showError } = useFeedbackModal()
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (newPassword.length < 6) {
      showError('รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร')
      return
    }

    if (newPassword !== confirmPassword) {
      showError('รหัสผ่านใหม่และการยืนยันรหัสผ่านไม่ตรงกัน')
      return
    }

    setSubmitting(true)
    showLoading('กำลังบันทึกรหัสผ่านใหม่...')
    const { error: changeErr } = await changeMyPassword(newPassword)
    setSubmitting(false)

    if (changeErr) {
      showError(changeErr)
    } else {
      showSuccess('บันทึกรหัสผ่านใหม่เรียบร้อยแล้ว')
    }
  }

  const displayName = profile?.full_name
    ? `${profile.prefix || ''}${profile.full_name}`
    : (user?.user_metadata?.full_name as string | undefined) || user?.email || 'เจ้าหน้าที่'

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#0F172A] px-4 py-8">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-white shadow-2xl">
        {/* Banking Navy + Gold Header */}
        <div className="relative bg-gradient-to-br from-[#0F172A] via-[#1E3A8A] to-[#0F172A] px-6 py-7 text-center text-white">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#A16207] text-white shadow-lg ring-4 ring-amber-400/25">
            <KeyRound className="h-7 w-7" />
          </div>
          <h1 className="text-lg font-bold tracking-tight">ตั้งรหัสผ่านใหม่</h1>
        </div>

        <div className="space-y-4 p-6">
          {/* User Identity Card */}
          <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
            <p className="text-sm font-bold text-[#0F172A]">{displayName}</p>
            <p className="text-xs text-[#64748B]">{user?.email}</p>
            {roles.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {roles.map((r) => (
                  <Badge key={r} variant="gold">
                    {ROLE_LABELS[r]}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-[#334155]">
                  รหัสผ่านใหม่ *
                </label>
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A8A] hover:underline"
                >
                  {showPassword ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" />
                      ซ่อน
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" />
                      แสดง
                    </>
                  )}
                </button>
              </div>
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                className="min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-[#334155]">
                ยืนยันรหัสผ่านใหม่ *
              </label>
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                className="min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20"
              />
            </div>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full"
              disabled={submitting}
            >
              <KeyRound className="h-4 w-4" />
              {submitting ? 'กำลังบันทึก...' : 'บันทึกรหัสผ่านใหม่'}
            </Button>
          </form>

          <div className="border-t border-[#E2E8F0] pt-3 text-center">
            <button
              type="button"
              onClick={signOut}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A]"
            >
              <LogOut className="h-3.5 w-3.5" />
              ออกจากระบบ
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
