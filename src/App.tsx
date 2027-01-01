import React from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { FeedbackModalProvider } from './contexts/FeedbackModalContext'
import { AppShell } from './components/AppShell'
import { Spinner } from './components/ui'
import { LoginPage } from './pages/LoginPage'
import { ExecutiveDashboard } from './pages/ExecutiveDashboard'
import { StaffDashboard } from './pages/StaffDashboard'
import { MembersPage } from './pages/MembersPage'
import { LoanRequestsPage } from './pages/LoanRequestsPage'
import { ContractsPage } from './pages/ContractsPage'
import { PaymentsPage } from './pages/PaymentsPage'
import { SavingsPage } from './pages/SavingsPage'
import { GuarantorsPage } from './pages/GuarantorsPage'
import { ReportsPage } from './pages/ReportsPage'
import { ProfilePage } from './pages/ProfilePage'
import { DevManagerPage } from './pages/DevManagerPage'
import { ForcePasswordChangePage } from './pages/ForcePasswordChangePage'

function ProtectedRoute({
  allowed,
  children,
}: {
  allowed: boolean
  children: React.ReactNode
}) {
  if (!allowed) return <Navigate to="/dashboard" replace />
  return <>{children}</>
}

function AppRoutes() {
  const {
    user,
    loading,
    mustChangePassword,
    isExecutive,
    isDevManager,
    isLoanOfficer,
    isSavingsOfficer,
    isCreditOfficer,
  } = useAuth()

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC]">
        <Spinner label="กำลังตรวจสอบสิทธิ์การเข้าใช้งาน..." />
      </div>
    )
  }

  if (!user) return <LoginPage />

  if (mustChangePassword) return <ForcePasswordChangePage />

  return (
    <AppShell>
      <Routes>
        <Route
          path="/"
          element={<Navigate to={isExecutive ? '/executive' : '/dashboard'} replace />}
        />
        <Route
          path="/executive"
          element={
            <ProtectedRoute allowed={isExecutive}>
              <ExecutiveDashboard />
            </ProtectedRoute>
          }
        />
        <Route path="/dashboard" element={<StaffDashboard />} />
        <Route path="/members" element={<MembersPage />} />
        <Route
          path="/loan-requests"
          element={
            <ProtectedRoute allowed={isCreditOfficer || isExecutive}>
              <LoanRequestsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/contracts"
          element={
            <ProtectedRoute allowed={isLoanOfficer || isCreditOfficer || isExecutive}>
              <ContractsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/payments"
          element={
            <ProtectedRoute allowed={isLoanOfficer}>
              <PaymentsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/savings"
          element={
            <ProtectedRoute allowed={isSavingsOfficer || isExecutive}>
              <SavingsPage />
            </ProtectedRoute>
          }
        />
        <Route path="/guarantors" element={<GuarantorsPage />} />
        <Route
          path="/reports"
          element={
            <ProtectedRoute allowed={isLoanOfficer || isSavingsOfficer || isDevManager}>
              <ReportsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/devmanager"
          element={
            <ProtectedRoute allowed={isDevManager}>
              <DevManagerPage />
            </ProtectedRoute>
          }
        />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  )
}

export default function App() {
  return (
    <HashRouter>
      <FeedbackModalProvider>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </FeedbackModalProvider>
    </HashRouter>
  )
}
