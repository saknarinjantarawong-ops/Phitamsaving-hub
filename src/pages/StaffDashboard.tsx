import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  BarChart3,
  CalendarClock,
  FileCheck2,
  Landmark,
  PiggyBank,
  RotateCw,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { formatBaht, formatPeriodLabel, formatThaiDate } from '../lib/format'
import { Alert, Button, Card, PageHeader, StatCard } from '../components/ui'

export function StaffDashboard() {
  const {
    user,
    profile,
    roles,
    schemaMissing,
    schemaIncomplete,
    refreshingRoles,
    refreshUserData,
    activeBusinessDay,
    isDevManager,
    isLoanOfficer,
    isSavingsOfficer,
    isCreditOfficer,
    isExecutive,
    myContractIndexByMemberNo,
  } = useAuth()

  const [mySavingsCount, setMySavingsCount] = useState(0)
  const [mySavingsTotal, setMySavingsTotal] = useState(0)
  const [pendingLoanReqs, setPendingLoanReqs] = useState(0)

  useEffect(() => {
    if (!user) return
    if (isSavingsOfficer) {
      supabase
        .from('members')
        .select('savings_balance')
        .eq('savings_officer_id', user.id)
        .eq('status', 'active')
        .then(({ data }) => {
          const rows = data ?? []
          setMySavingsCount(rows.length)
          setMySavingsTotal(rows.reduce((s, r) => s + Number(r.savings_balance || 0), 0))
        })
    }
    if (isCreditOfficer || isExecutive) {
      supabase
        .from('loan_requests')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending')
        .then(({ count }) => setPendingLoanReqs(count ?? 0))
    }
  }, [user, isSavingsOfficer, isCreditOfficer, isExecutive])

  // Compute live metrics from auto-built contract index
  const allIndexedContracts = Array.from(myContractIndexByMemberNo.values()).flat()
  const myActiveContractsCount = allIndexedContracts.length
  const myTotalDebt = allIndexedContracts.reduce((s, c) => s + Number(c.remaining_principal || 0), 0)
  const myOverdueContracts = allIndexedContracts.filter((c) => c.unpaidDues.length >= 2)
  const myDueContracts = allIndexedContracts.filter((c) => c.unpaidDues.length >= 1)

  const displayName = profile?.full_name || user?.email?.split('@')[0] || 'เจ้าหน้าที่'

  return (
    <div className="space-y-6">
      <PageHeader
        title={`สวัสดี, ${profile?.prefix || ''}${displayName}`}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={refreshUserData}
            disabled={refreshingRoles}
          >
            <RotateCw className={`h-4 w-4 ${refreshingRoles ? 'animate-spin' : ''}`} />
            {refreshingRoles ? 'กำลังตรวจสอบ...' : 'รีเฟรชสิทธิ์'}
          </Button>
        }
      />

      {roles.length === 0 && !schemaIncomplete && !schemaMissing && (
        <Alert variant="warning">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span>ยังไม่ได้กำหนดบทบาท ({user?.email || '-'})</span>
            <Button
              variant="secondary"
              size="sm"
              onClick={refreshUserData}
              disabled={refreshingRoles}
              className="shrink-0"
            >
              <RotateCw className={`h-4 w-4 ${refreshingRoles ? 'animate-spin' : ''}`} />
              ตรวจสอบสิทธิ์
            </Button>
          </div>
        </Alert>
      )}

      {/* Business Day Status Banner */}
      {activeBusinessDay ? (
        <Card className="overflow-hidden border-[#1E3A8A]/20 bg-gradient-to-r from-[#0F172A] to-[#1E3A8A] p-5 text-white">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300">
              <CalendarClock className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xs font-medium text-amber-300">รอบวันทำการ</p>
              <p className="text-lg font-bold">
                เดือน{formatPeriodLabel(activeBusinessDay.year_be, activeBusinessDay.month, false)}
              </p>
              <p className="text-xs text-slate-200">
                {formatThaiDate(activeBusinessDay.business_date, false)}
                {activeBusinessDay.cremation_deaths > 0 &&
                  ` • ฌาปนกิจ ${activeBusinessDay.cremation_deaths} ศพ (${formatBaht(
                    activeBusinessDay.cremation_deaths * activeBusinessDay.cremation_fee_per_death
                  )} บ./คน)`}
              </p>
            </div>
          </div>
        </Card>
      ) : (
        <Alert variant="warning">ยังไม่มีรอบวันทำการที่เปิดอยู่</Alert>
      )}

      {myOverdueContracts.length > 0 && (
        <Alert variant="error">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="font-semibold">สัญญาค้างชำระดอกเบี้ย {myOverdueContracts.length} สัญญา</span>
            <Link to="/payments" className="inline-flex items-center gap-1 font-semibold underline">
              ไปหน้ารับชำระ <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </Alert>
      )}

      {/* Role-specific KPI cards */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {isLoanOfficer && (
          <>
            <StatCard
              label="สัญญาในความดูแล"
              value={`${myActiveContractsCount} สัญญา`}
              hint={`${myContractIndexByMemberNo.size} สมาชิก`}
              icon={<Banknote className="h-5 w-5" />}
              tone="navy"
            />
            <StatCard
              label="ยอดหนี้คงเหลือ"
              value={`${formatBaht(myTotalDebt)} ฿`}
              hint={`รอรับชำระ ${myDueContracts.length} สัญญา`}
              icon={<AlertTriangle className="h-5 w-5" />}
              tone={myOverdueContracts.length > 0 ? 'red' : 'gold'}
            />
          </>
        )}
        {isSavingsOfficer && (
          <>
            <StatCard
              label="สมาชิกฝ่ายสัจจะ"
              value={`${mySavingsCount} คน`}
              icon={<Users className="h-5 w-5" />}
              tone="blue"
            />
            <StatCard
              label="เงินฝากสัจจะรวม"
              value={`${formatBaht(mySavingsTotal)} ฿`}
              hint={`${formatBaht(Math.floor(mySavingsTotal / 10))} หุ้น`}
              icon={<PiggyBank className="h-5 w-5" />}
              tone="green"
            />
          </>
        )}
        {(isCreditOfficer || isExecutive) && (
          <StatCard
            label="คำขอสินเชื่อรออนุมัติ"
            value={`${pendingLoanReqs} รายการ`}
            icon={<FileCheck2 className="h-5 w-5" />}
            tone="gold"
          />
        )}
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {isDevManager && (
          <Link to="/devmanager" className="block">
            <Card className="flex h-full items-center gap-4 border-[#A16207]/40 bg-amber-50/40 p-4 transition-all hover:border-[#A16207] hover:shadow-md">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#A16207] text-white">
                <Landmark className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-bold text-[#0F172A]">จัดการระบบ (DevManager)</p>
              </div>
              <ArrowRight className="h-4 w-4 text-[#A16207]" />
            </Card>
          </Link>
        )}
        {isExecutive && (
          <Link to="/executive" className="block">
            <Card className="flex h-full items-center gap-4 border-[#1E3A8A]/30 bg-blue-50/40 p-4 transition-all hover:border-[#1E3A8A] hover:shadow-md">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#1E3A8A] text-white">
                <BarChart3 className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-bold text-[#0F172A]">แดชบอร์ดผู้บริหาร</p>
              </div>
              <ArrowRight className="h-4 w-4 text-[#1E3A8A]" />
            </Card>
          </Link>
        )}
        {isLoanOfficer && (
          <Link to="/payments" className="block">
            <Card className="flex h-full items-center gap-4 p-4 transition-all hover:border-[#1E3A8A] hover:shadow-md">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#0F172A] text-white">
                <Banknote className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-bold text-[#0F172A]">รับชำระเงินกู้</p>
              </div>
              <ArrowRight className="h-4 w-4 text-[#64748B]" />
            </Card>
          </Link>
        )}
        {isSavingsOfficer && (
          <Link to="/savings" className="block">
            <Card className="flex h-full items-center gap-4 p-4 transition-all hover:border-[#1E3A8A] hover:shadow-md">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#1E3A8A] text-white">
                <PiggyBank className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-bold text-[#0F172A]">รับฝากสัจจะ & ฌาปนกิจ</p>
              </div>
              <ArrowRight className="h-4 w-4 text-[#64748B]" />
            </Card>
          </Link>
        )}
        {isCreditOfficer && (
          <Link to="/loan-requests" className="block">
            <Card className="flex h-full items-center gap-4 p-4 transition-all hover:border-[#A16207] hover:shadow-md">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#A16207] text-white">
                <FileCheck2 className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-bold text-[#0F172A]">คำขอสินเชื่อ & โอนสัญญา</p>
              </div>
              <ArrowRight className="h-4 w-4 text-[#64748B]" />
            </Card>
          </Link>
        )}
        <Link to="/members" className="block">
          <Card className="flex h-full items-center gap-4 p-4 transition-all hover:border-[#1E3A8A] hover:shadow-md">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-[#0F172A]">
              <Users className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-[#0F172A]">ทะเบียนสมาชิก</p>
            </div>
            <ArrowRight className="h-4 w-4 text-[#64748B]" />
          </Card>
        </Link>
        <Link to="/guarantors" className="block">
          <Card className="flex h-full items-center gap-4 p-4 transition-all hover:border-[#1E3A8A] hover:shadow-md">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-[#A16207]">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-[#0F172A]">ผู้ค้ำประกัน</p>
            </div>
            <ArrowRight className="h-4 w-4 text-[#64748B]" />
          </Card>
        </Link>
      </div>
    </div>
  )
}
