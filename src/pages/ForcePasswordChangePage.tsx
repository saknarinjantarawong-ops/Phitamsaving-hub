import React, { useState } from 'react'
import { CheckCircle2, Eye, EyeOff, KeyRound, LogOut, ShieldAlert } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { ROLE_LABELS } from '../types/database'
import { Alert, Badge, Button } from '../components/ui'

export function ForcePasswordChangePage() {
  const { user, profile, roles, changeMyPassword, signOut } = useAuth()
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const minLenOk = newPassword.length >= 6
  const matchOk = newPassword.length > 0 && newPassword === confirmPassword

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (newPassword.length < 6) {
      setError('รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร')
      return
    }

    if (newPassword !== confirmPassword) {
      setError('รหัสผ่านใหม่และการยืนยันรหัสผ่านไม่ตรงกัน')
      return
    }

    setSubmitting(true)
    const { error: changeErr } = await changeMyPassword(newPassword)
    setSubmitting(false)

    if (changeErr) {
      setError(changeErr)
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
          <h1 className="text-lg font-bold tracking-tight">ตั้งรหัสผ่านใหม่ก่อนเข้าใช้งาน</h1>
          <p className="mt-1 text-xs font-medium text-amber-300">
            การเข้าสู่ระบบครั้งแรก • บังคับเปลี่ยนรหัสผ่านเพื่อความปลอดภัย
          </p>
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

          <Alert variant="warning" title="กำหนดรหัสผ่านส่วนตัวของคุณ">
            บัญชีของคุณยังใช้รหัสผ่านเริ่มต้นอยู่ กรุณาตั้งรหัสผ่านใหม่ที่{' '}
            <strong>ไม่ซ้ำกับรหัสผ่านเดิม</strong> จึงจะเข้าใช้งานระบบได้
          </Alert>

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
                      ซ่อนรหัสผ่าน
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" />
                      แสดงรหัสผ่าน
                    </>
                  )}
                </button>
              </div>
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder="ตั้งรหัสผ่านใหม่อย่างน้อย 6 ตัวอักษร"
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
                placeholder="กรอกรหัสผ่านใหม่อีกครั้งให้ตรงกัน"
                autoComplete="new-password"
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                className="min-h-[42px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20"
              />
            </div>

            {/* Password rules checklist */}
            <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
              <div
                className={`flex items-center gap-2 ${
                  minLenOk ? 'font-semibold text-emerald-700' : 'text-[#475569]'
                }`}
              >
                <CheckCircle2
                  className={`h-4 w-4 shrink-0 ${
                    minLenOk ? 'text-emerald-600' : 'text-slate-300'
                  }`}
                />
                <span>ความยาวอย่างน้อย 6 ตัวอักษร</span>
              </div>
              <div
                className={`flex items-center gap-2 ${
                  matchOk ? 'font-semibold text-emerald-700' : 'text-[#475569]'
                }`}
              >
                <CheckCircle2
                  className={`h-4 w-4 shrink-0 ${
                    matchOk ? 'text-emerald-600' : 'text-slate-300'
                  }`}
                />
                <span>รหัสผ่านใหม่ทั้ง 2 ช่องตรงกัน</span>
              </div>
              <div className="flex items-center gap-2 text-[#475569]">
                <ShieldAlert className="h-4 w-4 shrink-0 text-[#A16207]" />
                <span>รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเริ่มต้นเดิม</span>
              </div>
            </div>

            {error && <Alert variant="error">{error}</Alert>}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full"
              disabled={submitting}
            >
              <KeyRound className="h-4 w-4" />
              {submitting ? 'กำลังบันทึกรหัสผ่านใหม่...' : 'บันทึกรหัสผ่านใหม่และเข้าสู่ระบบ'}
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
