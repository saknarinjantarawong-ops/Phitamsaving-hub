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
import { ROLE_LABELS } from '../types/database'
import { formatBaht, formatPeriodLabel, formatThaiDate } from '../lib/format'
import { Alert, Badge, Button, Card, PageHeader, StatCard } from '../components/ui'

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

  const isJanuary = activeBusinessDay?.month === 1
  const isDecember = activeBusinessDay?.month === 12
  const displayName = profile?.full_name || user?.email?.split('@')[0] || 'เจ้าหน้าที่'

  return (
    <div className="space-y-6">
      <PageHeader
        title={`สวัสดี, ${profile?.prefix || ''}${displayName}`}
        subtitle={
          roles.length > 0
            ? `บทบาทของคุณ: ${roles.map((r) => ROLE_LABELS[r]).join(' • ')}`
            : 'ยังไม่ได้กำหนดบทบาท กรุณาติดต่อ DevManager'
        }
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
        <Alert variant="info" title="ยังไม่พบบทบาทในเซสชันนี้">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span>
              เข้าสู่ระบบด้วยอีเมล <strong>{user?.email || '-'}</strong> หากเพิ่งเพิ่มสิทธิ์ในฐานข้อมูล
              กดปุ่มด้านขวาเพื่ออัปเดตสิทธิ์ล่าสุด
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={refreshUserData}
              disabled={refreshingRoles}
              className="shrink-0"
            >
              <RotateCw className={`h-4 w-4 ${refreshingRoles ? 'animate-spin' : ''}`} />
              ตรวจสอบสิทธิ์ล่าสุด
            </Button>
          </div>
        </Alert>
      )}

      {/* Business Day Status Banner */}
      {activeBusinessDay ? (
        <Card className="overflow-hidden border-[#1E3A8A]/20 bg-gradient-to-r from-[#0F172A] to-[#1E3A8A] p-5 text-white">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300">
                <CalendarClock className="h-6 w-6" />
              </div>
              <div>
                <p className="text-xs font-medium text-amber-300">รอบวันทำการที่เปิดใช้งานอยู่</p>
                <p className="text-lg font-bold">
                  เดือน{formatPeriodLabel(activeBusinessDay.year_be, activeBusinessDay.month, false)}
                </p>
                <p className="text-xs text-slate-200">
                  วันที่ทำการ: {formatThaiDate(activeBusinessDay.business_date, false)}
                  {activeBusinessDay.cremation_deaths > 0 &&
                    ` • ค่าฌาปนกิจ ${activeBusinessDay.cremation_deaths} ศพ (${formatBaht(
                      activeBusinessDay.cremation_deaths * activeBusinessDay.cremation_fee_per_death
                    )} บ./คน)`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {isJanuary && <Badge variant="gold">เดือนมกราคม: แก้ไขยอดฝากสัจจะ & จ่ายถอนบางส่วนได้</Badge>}
              {isDecember && <Badge variant="gold">เดือนธันวาคม: เปิดรับแจ้งถอนเงินบางส่วน</Badge>}
            </div>
          </div>
        </Card>
      ) : (
        <Alert variant="warning" title="ยังไม่มีรอบวันทำการที่เปิดอยู่">
          ระบบยังปิดรอบวันทำการอยู่ จึงไม่สามารถบันทึกรับชำระหรือรับฝากใหม่ได้จนกว่า <strong>DevManager</strong> จะเปิดรอบใหม่
        </Alert>
      )}

      {myOverdueContracts.length > 0 && (
        <Alert variant="error" title={`พบสัญญาค้างชำระดอกเบี้ยสะสม ${myOverdueContracts.length} สัญญา`}>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span>มีสัญญาในความดูแลของคุณค้างดอกเบี้ยตั้งแต่ 2 เดือนขึ้นไป</span>
            <Link to="/payments" className="inline-flex items-center gap-1 font-semibold underline">
              ไปหน้ารับชำระทันที <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </Alert>
      )}

      {/* Role-specific KPI cards */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {isLoanOfficer && (
          <>
            <StatCard
              label="สัญญาในความดูแล (Index พร้อมใช้)"
              value={`${myActiveContractsCount} สัญญา`}
              hint={`ครอบคลุม ${myContractIndexByMemberNo.size} สมาชิก`}
              icon={<Banknote className="h-5 w-5" />}
              tone="navy"
            />
            <StatCard
              label="ยอดหนี้คงเหลือที่ดูแล"
              value={`${formatBaht(myTotalDebt)} ฿`}
              hint={`รอรับชำระดอกเบี้ย ${myDueContracts.length} สัญญา`}
              icon={<AlertTriangle className="h-5 w-5" />}
              tone={myOverdueContracts.length > 0 ? 'red' : 'gold'}
            />
          </>
        )}
        {isSavingsOfficer && (
          <>
            <StatCard
              label="สมาชิกฝ่ายสัจจะที่คุณดูแล"
              value={`${mySavingsCount} คน`}
              hint="รับฝากคนเดิมทุกเดือน"
              icon={<Users className="h-5 w-5" />}
              tone="blue"
            />
            <StatCard
              label="ยอดเงินฝากสัจจะรวมในความดูแล"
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
            hint="รอประธานพิจารณา"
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
                <p className="text-xs text-[#64748B]">เปิด/ปิดรอบวันทำการ, ฌาปนกิจ, สร้างบัญชี & กำหนดบทบาท, อนุมัติ Void, นำเข้า CSV</p>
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
                <p className="text-xs text-[#64748B]">ภาพรวมกราฟการเงินของกลุ่ม & อนุมัติคำขอ</p>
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
                <p className="text-xs text-[#64748B]">ค้นหาจาก Index เลขสมาชิก พร้อมแจ้งเตือนค้างชำระอัตโนมัติ</p>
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
                <p className="text-xs text-[#64748B]">10 บ. = 1 หุ้น • ฌาปนกิจ 50 บ./ศพ • ถอนบางส่วน</p>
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
                <p className="font-bold text-[#0F172A]">สร้างคำขอสินเชื่อ & โอนสัญญา</p>
                <p className="text-xs text-[#64748B]">ดูสรุปสัจจะ หนี้คงเหลือ และภาระค้ำประกันทันที</p>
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
              <p className="text-xs text-[#64748B]">ค้นหา แก้ไขข้อมูล และตรวจสอบสถานะการลาออก</p>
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
              <p className="font-bold text-[#0F172A]">ตรวจสอบผู้ค้ำประกัน</p>
              <p className="text-xs text-[#64748B]">เช็กภาระค้ำประกันเต็มยอดก่อนลาออกหรือกู้เพิ่ม</p>
            </div>
            <ArrowRight className="h-4 w-4 text-[#64748B]" />
          </Card>
        </Link>
      </div>
    </div>
  )
}
