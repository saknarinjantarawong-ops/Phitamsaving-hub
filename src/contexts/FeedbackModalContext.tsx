import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'

export type FeedbackModalStatus = 'loading' | 'success' | 'error'

export interface LoadingOptions {
  title?: string
  progress?: number | null
  detail?: string
}

export interface SuccessOptions {
  title?: string
  /** Auto-close delay in ms (defaults to 1500ms). Pass false to disable auto-close. */
  autoCloseMs?: number | false
  onConfirm?: () => void
}

export interface ErrorOptions {
  title?: string
  onConfirm?: () => void
}

interface FeedbackModalState {
  open: boolean
  status: FeedbackModalStatus
  title: string
  message: string
  progress: number | null
  detail: string | null
  onConfirm?: () => void
}

interface FeedbackModalContextValue {
  isOpen: boolean
  isLoading: boolean
  showLoading: (message: string, options?: LoadingOptions) => void
  updateProgress: (progress: number, message?: string, detail?: string) => void
  showSuccess: (message: string, options?: SuccessOptions) => void
  showError: (message: string, options?: ErrorOptions) => void
  close: () => void
}

const FeedbackModalContext = createContext<FeedbackModalContextValue | null>(null)

const INITIAL_STATE: FeedbackModalState = {
  open: false,
  status: 'loading',
  title: '',
  message: '',
  progress: null,
  detail: null,
}

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.round(value)))
}

export function FeedbackModalProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<FeedbackModalState>(INITIAL_STATE)
  const autoCloseTimerRef = useRef<number | null>(null)
  const dialogRef = useRef<HTMLDivElement | null>(null)

  const clearAutoCloseTimer = useCallback(() => {
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current)
      autoCloseTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => clearAutoCloseTimer()
  }, [clearAutoCloseTimer])

  const close = useCallback(() => {
    clearAutoCloseTimer()
    setState((prev) => {
      if (!prev.open) return prev
      return { ...prev, open: false, onConfirm: undefined }
    })
  }, [clearAutoCloseTimer])

  const showLoading = useCallback(
    (message: string, options?: LoadingOptions) => {
      clearAutoCloseTimer()
      // Blur any focused submit button behind the overlay to prevent accidental double-submit via Enter
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur()
      }
      setState({
        open: true,
        status: 'loading',
        title: options?.title ?? 'กำลังดำเนินการ',
        message,
        progress:
          typeof options?.progress === 'number' ? clampProgress(options.progress) : null,
        detail: options?.detail ?? null,
        onConfirm: undefined,
      })
    },
    [clearAutoCloseTimer]
  )

  const updateProgress = useCallback((progress: number, message?: string, detail?: string) => {
    setState((prev) => {
      if (!prev.open || prev.status !== 'loading') return prev
      return {
        ...prev,
        progress: clampProgress(progress),
        message: message ?? prev.message,
        detail: detail !== undefined ? detail : prev.detail,
      }
    })
  }, [])

  const showSuccess = useCallback(
    (message: string, options?: SuccessOptions) => {
      clearAutoCloseTimer()
      setState({
        open: true,
        status: 'success',
        title: options?.title ?? 'ดำเนินการสำเร็จ',
        message,
        progress: 100,
        detail: null,
        onConfirm: options?.onConfirm,
      })

      const delay = options?.autoCloseMs === undefined ? 1500 : options.autoCloseMs
      if (typeof delay === 'number' && delay > 0) {
        autoCloseTimerRef.current = window.setTimeout(() => {
          autoCloseTimerRef.current = null
          setState((prev) => {
            if (!prev.open || prev.status !== 'success') return prev
            return { ...prev, open: false, onConfirm: undefined }
          })
          options?.onConfirm?.()
        }, delay)
      }
    },
    [clearAutoCloseTimer]
  )

  const showError = useCallback(
    (message: string, options?: ErrorOptions) => {
      clearAutoCloseTimer()
      // Error state NEVER auto-closes so the user can read the cause clearly
      setState({
        open: true,
        status: 'error',
        title: options?.title ?? 'เกิดข้อผิดพลาด',
        message,
        progress: null,
        detail: null,
        onConfirm: options?.onConfirm,
      })
    },
    [clearAutoCloseTimer]
  )

  // Focus management & Escape key handling (disabled during loading)
  useEffect(() => {
    if (!state.open) return
    dialogRef.current?.focus()

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && state.status !== 'loading') {
        e.preventDefault()
        const cb = state.onConfirm
        close()
        cb?.()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [state.open, state.status, state.onConfirm, close])

  const handleConfirmClick = () => {
    const cb = state.onConfirm
    close()
    cb?.()
  }

  const isDeterminate = state.status === 'loading' && state.progress !== null

  return (
    <FeedbackModalContext.Provider
      value={{
        isOpen: state.open,
        isLoading: state.open && state.status === 'loading',
        showLoading,
        updateProgress,
        showSuccess,
        showError,
        close,
      }}
    >
      {children}

      {state.open && (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-[#0F172A]/60 p-4 backdrop-blur-[3px]"
          role="presentation"
          aria-hidden="false"
          onClick={(e) => {
            // Only allow backdrop click to dismiss when not loading and not error
            // (Keep error explicit via "ปิด" button so user doesn't miss reading it)
            if (e.target === e.currentTarget && state.status === 'success') {
              handleConfirmClick()
            }
          }}
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            role={state.status === 'error' ? 'alertdialog' : 'dialog'}
            aria-modal="true"
            aria-live="assertive"
            aria-labelledby="feedback-modal-title"
            className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center shadow-2xl outline-none"
          >
            {/* Status Icon */}
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full">
              {state.status === 'loading' && (
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-blue-50 text-[#1E3A8A]">
                  <Loader2 className="h-8 w-8 animate-spin" />
                </div>
              )}
              {state.status === 'success' && (
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="h-9 w-9" />
                </div>
              )}
              {state.status === 'error' && (
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-red-50 text-[#DC2626]">
                  <AlertCircle className="h-9 w-9" />
                </div>
              )}
            </div>

            {/* Title */}
            <h3
              id="feedback-modal-title"
              className="text-base font-bold text-[#0F172A] sm:text-lg"
            >
              {state.title}
            </h3>

            {/* Message */}
            <p className="mt-1.5 whitespace-pre-line break-words text-sm text-[#475569]">
              {state.message}
            </p>

            {/* Progress Bar & Percentage (only in loading state) */}
            {state.status === 'loading' && (
              <div className="mt-5 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-[#475569]">
                  <span className="truncate">{state.detail ?? 'กรุณารอสักครู่...'}</span>
                  <span className="shrink-0 tabular-nums font-semibold text-[#1E3A8A]">
                    {isDeterminate ? `${state.progress}%` : 'กำลังประมวลผล...'}
                  </span>
                </div>
                <div
                  className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={isDeterminate ? (state.progress ?? 0) : undefined}
                >
                  {isDeterminate ? (
                    <div
                      className="h-full rounded-full bg-[#1E3A8A] transition-all duration-200 ease-out"
                      style={{ width: `${state.progress}%` }}
                    />
                  ) : (
                    <div className="feedback-progress-indeterminate h-full w-2/5 rounded-full bg-[#1E3A8A]" />
                  )}
                </div>
              </div>
            )}

            {/* Action Buttons */}
            {state.status === 'success' && (
              <div className="mt-5">
                <button
                  type="button"
                  onClick={handleConfirmClick}
                  className="inline-flex min-h-[42px] w-full items-center justify-center rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
                >
                  ตกลง
                </button>
              </div>
            )}

            {state.status === 'error' && (
              <div className="mt-5">
                <button
                  type="button"
                  onClick={handleConfirmClick}
                  className="inline-flex min-h-[42px] w-full items-center justify-center rounded-xl bg-[#DC2626] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#B91C1C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626] focus-visible:ring-offset-2"
                >
                  ปิด
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </FeedbackModalContext.Provider>
  )
}

export function useFeedbackModal(): FeedbackModalContextValue {
  const ctx = useContext(FeedbackModalContext)
  if (!ctx) {
    throw new Error('useFeedbackModal must be used inside FeedbackModalProvider')
  }
  return ctx
}
