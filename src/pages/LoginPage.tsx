import React, { useState } from 'react'
import { Landmark, Lock, ShieldCheck, AlertTriangle } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { Alert, Button, InputField } from '../components/ui'

export function LoginPage() {
  const { signIn, schemaMissing } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setSubmitting(true)
    const { error: loginErr } = await signIn(email, password)
    setSubmitting(false)
    if (loginErr) setError(loginErr)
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
          <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[11px] text-slate-200">
            <ShieldCheck className="h-3.5 w-3.5 text-amber-300" />
            ระบบเฉพาะเจ้าหน้าที่และผู้บริหาร (ปิดสมัครสมาชิกเอง)
          </div>
        </div>

        <div className="p-6">
          {schemaMissing && (
            <Alert variant="warning" title="ยังไม่ได้รันโครงสร้างฐานข้อมูล SQL" className="mb-4">
              <div className="space-y-1 text-xs">
                <p>กรุณานำไฟล์ <code>supabase/migrations/0001_init_schema.sql</code> ไปรันใน Supabase SQL Editor 1 ครั้งก่อนเข้าใช้งาน</p>
              </div>
            </Alert>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <InputField
              label="อีเมลเจ้าหน้าที่ / ผู้บริหาร"
              type="email"
              placeholder="name@phitamsaving.org"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <InputField
              label="รหัสผ่าน"
              type="password"
              placeholder="กรอกรหัสผ่านของคุณ"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />

            {error && <Alert variant="error">{error}</Alert>}

            <Button type="submit" variant="primary" size="lg" className="w-full" disabled={submitting}>
              <Lock className="h-4 w-4" />
              {submitting ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ'}
            </Button>
          </form>

          <div className="mt-5 flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-[#475569]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#A16207]" />
            <p>
              ไม่มีหน้าสมัครบัญชีเองเพื่อความปลอดภัย หากยังไม่มีบัญชีหรือต้องการรีเซ็ตสิทธิ์
              กรุณาติดต่อ <strong>DevManager</strong> ของกลุ่มเท่านั้น
            </p>
          </div>
        </div>
      </div>
      <p className="mt-5 text-center text-xs text-slate-400">
        ป้องกันด้วย Supabase Auth + Row Level Security (RLS) + Audit Log
      </p>
    </div>
  )
}
