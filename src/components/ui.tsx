import React from 'react'
import { X, AlertCircle, CheckCircle2, Info, AlertTriangle } from 'lucide-react'

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string
  subtitle?: string
  actions?: React.ReactNode
}) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-[#0F172A] sm:text-2xl">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-[#475569]">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Card({
  children,
  className = '',
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={`rounded-xl border border-[#E2E8F0] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${className}`}
    >
      {children}
    </div>
  )
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'navy',
}: {
  label: string
  value: string | number
  hint?: string
  icon?: React.ReactNode
  tone?: 'navy' | 'blue' | 'gold' | 'green' | 'red'
}) {
  const iconStyles: Record<string, string> = {
    navy: 'bg-[#0F172A] text-white',
    blue: 'bg-[#1E3A8A] text-white',
    gold: 'bg-[#FEF3C7] text-[#A16207] border border-[#FDE68A]',
    green: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    red: 'bg-red-50 text-red-700 border border-red-200',
  }

  return (
    <Card className="p-4 transition-colors hover:border-[#CBD5E1]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-[#475569]">{label}</p>
          <p className="mt-1.5 text-xl font-bold tracking-tight text-[#0F172A] tabular-nums sm:text-2xl">
            {value}
          </p>
          {hint && <p className="mt-1 text-xs text-[#64748B]">{hint}</p>}
        </div>
        {icon && (
          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${iconStyles[tone]}`}>
            {icon}
          </div>
        )}
      </div>
    </Card>
  )
}

export function Badge({
  children,
  variant = 'neutral',
}: {
  children: React.ReactNode
  variant?: 'navy' | 'blue' | 'gold' | 'green' | 'red' | 'neutral'
}) {
  const styles: Record<string, string> = {
    navy: 'bg-[#0F172A] text-white',
    blue: 'bg-[#EFF6FF] text-[#1E3A8A] border border-[#BFDBFE]',
    gold: 'bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A]',
    green: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    red: 'bg-red-50 text-red-700 border border-red-200',
    neutral: 'bg-slate-100 text-slate-700 border border-slate-200',
  }
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${styles[variant]}`}>
      {children}
    </span>
  )
}

export function Alert({
  variant = 'info',
  title,
  children,
  className = '',
}: {
  variant?: 'info' | 'success' | 'warning' | 'error'
  title?: string
  children: React.ReactNode
  className?: string
}) {
  const map = {
    info: { box: 'bg-blue-50 border-blue-200 text-blue-900', icon: <Info className="h-4 w-4 shrink-0 text-[#1E3A8A]" /> },
    success: { box: 'bg-emerald-50 border-emerald-200 text-emerald-900', icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> },
    warning: { box: 'bg-amber-50 border-amber-200 text-amber-900', icon: <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" /> },
    error: { box: 'bg-red-50 border-red-200 text-red-900', icon: <AlertCircle className="h-4 w-4 shrink-0 text-red-600" /> },
  }
  const style = map[variant]
  return (
    <div className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${style.box} ${className}`}>
      <div className="mt-0.5">{style.icon}</div>
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        <div className={title ? 'mt-0.5 opacity-95' : ''}>{children}</div>
      </div>
    </div>
  )
}

export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean
  onClose: () => void
  title: string
  children: React.ReactNode
  maxWidth?: string
}) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#0F172A]/60 p-0 backdrop-blur-[2px] sm:items-center sm:p-4">
      <div
        className={`relative max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-[#E2E8F0] bg-white shadow-2xl sm:rounded-2xl ${maxWidth}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#E2E8F0] bg-white px-5 py-3.5">
          <h2 className="text-base font-bold text-[#0F172A]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#475569] transition-colors hover:bg-slate-100 hover:text-[#0F172A]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'gold' | 'outline' | 'danger' | 'ghost'
  size?: 'sm' | 'md' | 'lg'
}) {
  const variants = {
    primary: 'bg-[#0F172A] text-white hover:bg-[#1E293B] focus-visible:ring-[#0F172A]',
    secondary: 'bg-[#1E3A8A] text-white hover:bg-[#1E40AF] focus-visible:ring-[#1E3A8A]',
    gold: 'bg-[#A16207] text-white hover:bg-[#854D0E] focus-visible:ring-[#A16207]',
    outline: 'border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-slate-50 focus-visible:ring-[#0F172A]',
    danger: 'bg-[#DC2626] text-white hover:bg-[#B91C1C] focus-visible:ring-[#DC2626]',
    ghost: 'text-[#475569] hover:bg-slate-100 hover:text-[#0F172A] focus-visible:ring-[#0F172A]',
  }
  const sizes = {
    sm: 'min-h-[36px] px-3 py-1.5 text-xs',
    md: 'min-h-[44px] px-4 py-2 text-sm',
    lg: 'min-h-[48px] px-5 py-2.5 text-base',
  }
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

export function InputField({
  label,
  hint,
  error,
  className = '',
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
  label: string
  hint?: string
  error?: string
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-semibold text-[#334155]">{label}</span>
      <input
        className={`min-h-[44px] w-full rounded-lg border bg-white px-3.5 text-sm text-[#0F172A] transition-colors placeholder:text-slate-400 focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/15 ${
          error ? 'border-red-500' : 'border-[#CBD5E1]'
        }`}
        {...props}
      />
      {hint && !error && <span className="mt-1 block text-xs text-[#64748B]">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-red-600">{error}</span>}
    </label>
  )
}

export function SelectField({
  label,
  hint,
  className = '',
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & {
  label: string
  hint?: string
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-semibold text-[#334155]">{label}</span>
      <select
        className="min-h-[44px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-sm text-[#0F172A] transition-colors focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/15"
        {...props}
      >
        {children}
      </select>
      {hint && <span className="mt-1 block text-xs text-[#64748B]">{hint}</span>}
    </label>
  )
}

export function TextareaField({
  label,
  hint,
  className = '',
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string
  hint?: string
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-semibold text-[#334155]">{label}</span>
      <textarea
        className="w-full rounded-lg border border-[#CBD5E1] bg-white p-3 text-sm text-[#0F172A] transition-colors placeholder:text-slate-400 focus:border-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/15"
        rows={3}
        {...props}
      />
      {hint && <span className="mt-1 block text-xs text-[#64748B]">{hint}</span>}
    </label>
  )
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode
  title: string
  description?: string
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#CBD5E1] bg-slate-50/70 px-6 py-12 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white text-[#475569] shadow-sm">
        {icon}
      </div>
      <p className="text-sm font-semibold text-[#0F172A]">{title}</p>
      {description && <p className="mt-1 max-w-sm text-xs text-[#64748B]">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function Spinner({ label = 'กำลังโหลดข้อมูล...' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2.5 py-12 text-[#475569]">
      <div className="h-7 w-7 animate-spin rounded-full border-2 border-[#CBD5E1] border-t-[#1E3A8A]" />
      <p className="text-xs font-medium">{label}</p>
    </div>
  )
}
