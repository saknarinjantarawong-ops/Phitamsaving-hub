import React, { useMemo, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import {
  BarChart3,
  Banknote,
  CalendarClock,
  ClipboardList,
  FileText,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  PiggyBank,
  ShieldCheck,
  UserCircle,
  Users,
  X,
  FileCheck2,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { ROLE_LABELS } from '../types/database'
import { formatPeriodLabel } from '../lib/format'
import { Alert, Badge, Button } from './ui'
import { DatabaseRepairBanner } from './DatabaseRepairBanner'

interface NavItem {
  to: string
  label: string
  shortLabel: string
  icon: React.ReactNode
  visible: boolean
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    user,
    profile,
    roles,
    authDataError,
    refreshingRoles,
    refreshUserData,
    activeBusinessDay,
    isExecutive,
    isDevManager,
    isLoanOfficer,
    isSavingsOfficer,
    isCreditOfficer,
    signOut,
  } = useAuth()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const location = useLocation()

  const navItems = useMemo<NavItem[]>(
    () => [
      {
        to: '/executive',
        label: 'แดชบอร์ดผู้บริหาร',
        shortLabel: 'ภาพรวม',
        icon: <BarChart3 className="h-5 w-5" />,
        visible: isExecutive,
      },
      {
        to: '/dashboard',
        label: 'แดชบอร์ดของฉัน',
        shortLabel: 'หน้าหลัก',
        icon: <LayoutDashboard className="h-5 w-5" />,
        visible: true,
      },
      {
        to: '/members',
        label: 'ทะเบียนสมาชิก',
        shortLabel: 'สมาชิก',
        icon: <Users className="h-5 w-5" />,
        visible: true,
      },
      {
        to: '/loan-requests',
        label: 'คำขอสินเชื่อ & โอนสัญญา',
        shortLabel: 'สินเชื่อ',
        icon: <FileCheck2 className="h-5 w-5" />,
        visible: isCreditOfficer || isExecutive,
      },
      {
        to: '/contracts',
        label: 'สัญญาเงินกู้',
        shortLabel: 'สัญญา',
        icon: <FileText className="h-5 w-5" />,
        visible: isLoanOfficer || isCreditOfficer || isExecutive,
      },
      {
        to: '/payments',
        label: 'รับชำระเงินกู้',
        shortLabel: 'รับชำระ',
        icon: <Banknote className="h-5 w-5" />,
        visible: isLoanOfficer,
      },
      {
        to: '/savings',
        label: 'ฝ่ายสัจจะ & ฌาปนกิจ',
        shortLabel: 'สัจจะ',
        icon: <PiggyBank className="h-5 w-5" />,
        visible: isSavingsOfficer || isExecutive,
      },
      {
        to: '/guarantors',
        label: 'ผู้ค้ำประกัน',
        shortLabel: 'ผู้ค้ำ',
        icon: <ShieldCheck className="h-5 w-5" />,
        visible: true,
      },
      {
        to: '/reports',
        label: 'รายงานวันทำการ/สิ้นปี',
        shortLabel: 'รายงาน',
        icon: <ClipboardList className="h-5 w-5" />,
        visible: isLoanOfficer || isSavingsOfficer || isDevManager,
      },
      {
        to: '/devmanager',
        label: 'จัดการระบบ (DevManager)',
        shortLabel: 'ตั้งค่า',
        icon: <Landmark className="h-5 w-5" />,
        visible: isDevManager,
      },
      {
        to: '/profile',
        label: 'โปรไฟล์ผู้ใช้',
        shortLabel: 'โปรไฟล์',
        icon: <UserCircle className="h-5 w-5" />,
        visible: true,
      },
    ],
    [isExecutive, isLoanOfficer, isSavingsOfficer, isCreditOfficer, isDevManager]
  )

  const visibleItems = navItems.filter((n) => n.visible)
  const devManagerNavItem = visibleItems.find((n) => n.to === '/devmanager')
  const mobileBottomItems =
    isDevManager && devManagerNavItem
      ? [...visibleItems.filter((n) => n.to !== '/devmanager').slice(0, 3), devManagerNavItem]
      : visibleItems.slice(0, 4)

  const displayName = profile?.full_name || user?.email?.split('@')[0] || 'ผู้ใช้'
  const avatarInitial = (displayName || 'U').slice(0, 1).toUpperCase()
  const roleSummary =
    roles.length > 0 ? roles.map((r) => ROLE_LABELS[r]).join(' • ') : 'รอการกำหนดบทบาท'

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#020617]">
      {/* Desktop Sidebar */}
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-[#0F172A] text-white lg:flex">
        <div className="flex h-16 items-center gap-3 border-b border-white/10 px-5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#A16207] text-white shadow-sm">
            <Landmark className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-tight text-white">Phitamsaving Hub</p>
            <p className="truncate text-[11px] text-amber-300">กลุ่มออมทรัพย์ฯ บ้านพิตำ</p>
          </div>
        </div>

        <div className="border-b border-white/10 px-4 py-3">
          {activeBusinessDay ? (
            <div className="flex items-center gap-2 rounded-lg bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200">
              <CalendarClock className="h-4 w-4 shrink-0" />
              <div className="min-w-0">
                <p className="font-semibold">รอบเปิด: {formatPeriodLabel(activeBusinessDay.year_be, activeBusinessDay.month)}</p>
                {activeBusinessDay.cremation_deaths > 0 && (
                  <p className="text-[11px] text-amber-200">
                    ฌาปนกิจ {activeBusinessDay.cremation_deaths} ศพ ({activeBusinessDay.cremation_deaths * activeBusinessDay.cremation_fee_per_death} บ.)
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-lg bg-amber-500/15 px-3 py-2 text-xs text-amber-200">
              <CalendarClock className="h-4 w-4 shrink-0" />
              <span>ยังไม่เปิดรอบวันทำการ</span>
            </div>
          )}
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3" aria-label="เมนูหลัก">
          {visibleItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex min-h-[42px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-[#1E3A8A] text-white shadow-sm ring-1 ring-amber-400/40'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                }`
              }
            >
              <span className="shrink-0">{item.icon}</span>
              <span className="truncate">{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-white/10 p-3">
          <div className="mb-2 flex items-center gap-2.5 rounded-lg bg-white/5 p-2.5">
            {profile?.avatar_url ? (
              <img
                src={profile.avatar_url}
                alt={displayName}
                className="h-9 w-9 shrink-0 rounded-full object-cover ring-2 ring-amber-400/50"
              />
            ) : (
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#1E3A8A] text-xs font-bold text-amber-300">
                {avatarInitial}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-white">
                {profile?.prefix || ''}{displayName}
              </p>
              <p className="truncate text-[11px] text-slate-300">{roleSummary}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-white/15 px-3 text-xs font-medium text-slate-200 transition-colors hover:bg-red-600/20 hover:text-red-200"
          >
            <LogOut className="h-4 w-4" />
            ออกจากระบบ
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[#0F172A]/10 bg-[#0F172A] px-3 text-white lg:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="เปิดเมนูทั้งหมด"
            className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-white/10"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">Phitamsaving Hub</p>
            <p className="truncate text-[11px] text-amber-300">
              {activeBusinessDay
                ? `รอบ ${formatPeriodLabel(activeBusinessDay.year_be, activeBusinessDay.month)}`
                : 'ยังไม่เปิดรอบ'}
            </p>
          </div>
        </div>
        <NavLink
          to="/profile"
          aria-label="โปรไฟล์ผู้ใช้"
          className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#1E3A8A] text-xs font-bold text-amber-300 ring-1 ring-amber-400/50"
        >
          {profile?.avatar_url ? (
            <img src={profile.avatar_url} alt={displayName} className="h-full w-full object-cover" />
          ) : (
            avatarInitial
          )}
        </NavLink>
      </header>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-[#0F172A]/60 backdrop-blur-[1px]" onClick={() => setDrawerOpen(false)} />
          <div className="relative flex w-72 max-w-[82vw] flex-col bg-[#0F172A] text-white shadow-2xl">
            <div className="flex h-14 items-center justify-between border-b border-white/10 px-4">
              <div className="flex items-center gap-2">
                <Landmark className="h-5 w-5 text-amber-400" />
                <span className="text-sm font-bold">กลุ่มออมทรัพย์ฯ บ้านพิตำ</span>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="ปิดเมนู"
                className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="border-b border-white/10 px-4 py-3">
              <p className="text-xs font-semibold text-white">
                {profile?.prefix || ''}{displayName}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {roles.map((r) => (
                  <Badge key={r} variant="gold">
                    {ROLE_LABELS[r]}
                  </Badge>
                ))}
              </div>
            </div>
            <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3">
              {visibleItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setDrawerOpen(false)}
                  className={({ isActive }) =>
                    `flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-[#1E3A8A] text-white ring-1 ring-amber-400/40'
                        : 'text-slate-200 hover:bg-white/10'
                    }`
                  }
                >
                  {item.icon}
                  <span>{item.label}</span>
                </NavLink>
              ))}
            </nav>
            <div className="border-t border-white/10 p-3">
              <button
                type="button"
                onClick={signOut}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-red-600/20 text-sm font-medium text-red-200"
              >
                <LogOut className="h-4 w-4" />
                ออกจากระบบ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="min-h-screen pb-20 lg:pb-8 lg:pl-64">
        <div className="mx-auto max-w-7xl px-3.5 py-4 sm:px-6 sm:py-6">
          <DatabaseRepairBanner />
          {authDataError && (
            <Alert variant="error" title="โหลดข้อมูลสิทธิ์ไม่สำเร็จ" className="mb-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span className="break-words text-xs">{authDataError}</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={refreshUserData}
                  disabled={refreshingRoles}
                  className="shrink-0"
                >
                  {refreshingRoles ? 'กำลังลองใหม่...' : 'ลองโหลดอีกครั้ง'}
                </Button>
              </div>
            </Alert>
          )}
          {children}
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        className="no-print fixed inset-x-0 bottom-0 z-30 flex h-16 items-stretch justify-around border-t border-[#E2E8F0] bg-white/95 backdrop-blur lg:hidden"
        aria-label="เมนูลัด"
      >
        {mobileBottomItems.map((item) => {
          const active = location.pathname === item.to
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={`flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                active ? 'text-[#1E3A8A]' : 'text-[#64748B]'
              }`}
            >
              <span className={active ? 'rounded-full bg-[#EFF6FF] px-3 py-0.5 text-[#1E3A8A]' : ''}>
                {item.icon}
              </span>
              <span className="truncate">{item.shortLabel}</span>
            </NavLink>
          )
        })}
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[#64748B]"
        >
          <Menu className="h-5 w-5" />
          <span>ทั้งหมด</span>
        </button>
      </nav>
    </div>
  )
}
