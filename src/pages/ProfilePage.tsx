import React, { useState } from 'react'
import { Camera, KeyRound, Mail, Save } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { ROLE_LABELS } from '../types/database'
import { Alert, Badge, Button, Card, InputField, PageHeader } from '../components/ui'

export function ProfilePage() {
  const { user, profile, roles, refreshProfile, changeMyPassword } = useAuth()
  const [prefix, setPrefix] = useState(profile?.prefix ?? '')
  const [fullName, setFullName] = useState(profile?.full_name ?? '')
  const [nickname, setNickname] = useState(profile?.nickname ?? '')
  const [phone, setPhone] = useState(profile?.phone ?? '')
  const [newEmail, setNewEmail] = useState(user?.email ?? '')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [changingPw, setChangingPw] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !user) return
    setUploading(true)
    setFeedback(null)
    const ext = file.name.split('.').pop() || 'jpg'
    const path = `${user.id}/avatar-${Date.now()}.${ext}`
    const { error: upErr } = await supabase.storage.from('avatars').upload(path, file, { upsert: true })
    if (upErr) {
      setFeedback({ type: 'error', text: upErr.message })
      setUploading(false)
      return
    }
    const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path)
    await supabase.from('profiles').update({ avatar_url: pub.publicUrl }).eq('id', user.id)
    await refreshProfile()
    setUploading(false)
    setFeedback({ type: 'success', text: 'อัปโหลดรูปประจำตัวสำเร็จ' })
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user) return
    setSaving(true)
    setFeedback(null)
    const { error } = await supabase
      .from('profiles')
      .update({
        prefix: prefix.trim(),
        full_name: fullName.trim(),
        nickname: nickname.trim(),
        phone: phone.trim(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', user.id)
    setSaving(false)
    if (error) setFeedback({ type: 'error', text: error.message })
    else {
      await refreshProfile()
      setFeedback({ type: 'success', text: 'บันทึกข้อมูลส่วนตัวสำเร็จ' })
    }
  }

  const handleChangeEmail = async (e: React.FormEvent) => {
    e.preventDefault()
    setFeedback(null)
    const { error } = await supabase.auth.updateUser({ email: newEmail.trim() })
    if (error) setFeedback({ type: 'error', text: error.message })
    else setFeedback({ type: 'success', text: 'ส่งลิงก์ยืนยันการเปลี่ยนอีเมลแล้ว กรุณาตรวจสอบกล่องจดหมาย' })
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setFeedback(null)
    if (newPassword.length < 6) {
      setFeedback({ type: 'error', text: 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร' })
      return
    }
    if (newPassword !== confirmPassword) {
      setFeedback({ type: 'error', text: 'รหัสผ่านทั้งสองช่องไม่ตรงกัน' })
      return
    }
    setChangingPw(true)
    const { error } = await changeMyPassword(newPassword)
    setChangingPw(false)
    if (error) setFeedback({ type: 'error', text: error })
    else {
      setNewPassword('')
      setConfirmPassword('')
      setFeedback({ type: 'success', text: 'เปลี่ยนรหัสผ่านสำเร็จ' })
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title="โปรไฟล์ผู้ใช้" subtitle="จัดการรูปประจำตัว ข้อมูลส่วนตัว อีเมล และรหัสผ่าน" />

      {feedback && (
        <Alert variant={feedback.type === 'success' ? 'success' : 'error'}>{feedback.text}</Alert>
      )}

      {/* Avatar & Roles */}
      <Card className="flex flex-col items-center gap-4 p-5 sm:flex-row">
        <div className="relative">
          {profile?.avatar_url ? (
            <img
              src={profile.avatar_url}
              alt={profile.full_name}
              className="h-20 w-20 rounded-full object-cover ring-4 ring-[#1E3A8A]/15"
            />
          ) : (
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[#0F172A] text-2xl font-bold text-amber-300">
              {(profile?.full_name || 'U').slice(0, 1)}
            </div>
          )}
          <label className="absolute -bottom-1 -right-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-[#1E3A8A] text-white shadow hover:bg-[#1E40AF]">
            <Camera className="h-4 w-4" />
            <input type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} disabled={uploading} />
          </label>
        </div>
        <div className="text-center sm:text-left">
          <p className="text-lg font-bold text-[#0F172A]">{profile?.prefix}{profile?.full_name}</p>
          <p className="text-xs text-[#64748B]">{user?.email}</p>
          <div className="mt-2 flex flex-wrap justify-center gap-1.5 sm:justify-start">
            {roles.map((r) => (
              <Badge key={r} variant="gold">{ROLE_LABELS[r]}</Badge>
            ))}
          </div>
        </div>
      </Card>

      {/* Personal Info */}
      <Card className="p-5">
        <h2 className="mb-4 text-base font-bold text-[#0F172A]">ข้อมูลส่วนตัว</h2>
        <form onSubmit={handleSaveProfile} className="space-y-3.5">
          <div className="grid grid-cols-3 gap-2.5">
            <InputField label="คำนำหน้า" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
            <InputField label="ชื่อ-สกุล *" value={fullName} onChange={(e) => setFullName(e.target.value)} className="col-span-2" required />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <InputField label="ชื่อเล่น" value={nickname} onChange={(e) => setNickname(e.target.value)} />
            <InputField label="เบอร์โทรศัพท์" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <Button type="submit" variant="primary" disabled={saving}>
            <Save className="h-4 w-4" />
            {saving ? 'กำลังบันทึก...' : 'บันทึกข้อมูลส่วนตัว'}
          </Button>
        </form>
      </Card>

      {/* Email & Password */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-[#0F172A]">
            <Mail className="h-4 w-4 text-[#1E3A8A]" />
            เปลี่ยนอีเมล
          </h2>
          <form onSubmit={handleChangeEmail} className="space-y-3">
            <InputField label="อีเมลใหม่" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} required />
            <Button type="submit" variant="outline" className="w-full">ส่งคำขอเปลี่ยนอีเมล</Button>
          </form>
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-[#0F172A]">
            <KeyRound className="h-4 w-4 text-[#A16207]" />
            เปลี่ยนรหัสผ่าน
          </h2>
          <form onSubmit={handleChangePassword} className="space-y-3">
            <InputField
              label="รหัสผ่านใหม่ (ต้องไม่ซ้ำกับรหัสเดิม)"
              type="password"
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
            />
            <InputField
              label="ยืนยันรหัสผ่านใหม่"
              type="password"
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
            />
            <Button type="submit" variant="secondary" className="w-full" disabled={changingPw}>
              {changingPw ? 'กำลังบันทึกรหัสผ่าน...' : 'บันทึกรหัสผ่านใหม่'}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  )
}
