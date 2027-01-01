import React, { useState } from 'react'
import { Landmark, Lock } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useFeedbackModal } from '../contexts/FeedbackModalContext'
import { Alert, Button, InputField } from '../components/ui'

export function LoginPage() {
  const { signIn, schemaMissing } = useAuth()
  const { showLoading, showError, close } = useFeedbackModal()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    showLoading('กำลังเข้าสู่ระบบ...')
    const { error: loginErr } = await signIn(email, password)
    setSubmitting(false)
    if (loginErr) {
      showError(loginErr)
    } else {
      close()
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#0F172A] px-4 py-8">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-white shadow-2xl">
        {/* Banking Navy + Gold Header */}
        <div className="relative bg-gradient-to-br from-[#0F172A] via-[#1E3A8A] to-[#0F172A] px-6 py-8 text-center text-white">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#A16207] text-white shadow-lg ring-4 ring-amber-400/20">
            <Landmark className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold tracking-tight">Phitamsaving Hub</h1>
          <p className="mt-1 text-sm font-medium text-amber-300">กลุ่มออมทรัพย์เพื่อการผลิต บ้านพิตำ</p>
        </div>

        <div className="p-6">
          {schemaMissing && (
            <Alert variant="error" className="mb-4">
              ยังไม่ได้ตั้งค่าฐานข้อมูล
            </Alert>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <InputField
              label="อีเมล"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <InputField
              label="รหัสผ่าน"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />

            <Button type="submit" variant="primary" size="lg" className="w-full" disabled={submitting}>
              <Lock className="h-4 w-4" />
              {submitting ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ'}
            </Button>
          </form>
        </div>
      </div>
    </div>
  )
}
