import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import {
  EXECUTIVE_ROLES,
  LOAN_OFFICER_ROLES,
  MEMBER_MANAGER_ROLES,
  type AppRole,
  type BusinessDay,
  type Contract,
  type LoanInterestDue,
  type Profile,
} from '../types/database'

interface AuthContextValue {
  user: User | null
  session: Session | null
  profile: Profile | null
  roles: AppRole[]
  loading: boolean
  schemaMissing: boolean
  activeBusinessDay: BusinessDay | null
  /** Pre-indexed map of member_no -> active contracts assigned to this officer (built right after login) */
  myContractIndexByMemberNo: Map<number, (Contract & { unpaidDues: LoanInterestDue[] })[]>
  myIndexLoaded: boolean
  hasRole: (role: AppRole) => boolean
  hasAnyRole: (roles: AppRole[]) => boolean
  isExecutive: boolean
  isDevManager: boolean
  isPresident: boolean
  isLoanOfficer: boolean
  isSavingsOfficer: boolean
  isCreditOfficer: boolean
  isMemberManager: boolean
  signIn: (email: string, password: string) => Promise<{ error: string | null }>
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
  refreshActiveBusinessDay: () => Promise<void>
  refreshMyContractIndex: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [roles, setRoles] = useState<AppRole[]>([])
  const [loading, setLoading] = useState(true)
  const [schemaMissing, setSchemaMissing] = useState(false)
  const [activeBusinessDay, setActiveBusinessDay] = useState<BusinessDay | null>(null)
  const [myContractIndexByMemberNo, setMyContractIndexByMemberNo] = useState<
    Map<number, (Contract & { unpaidDues: LoanInterestDue[] })[]>
  >(new Map())
  const [myIndexLoaded, setMyIndexLoaded] = useState(false)

  const refreshActiveBusinessDay = useCallback(async () => {
    const { data, error } = await supabase
      .from('business_days')
      .select('*')
      .eq('status', 'open')
      .order('business_date', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) {
      if (error.code === '42P01' || error.message?.includes('does not exist')) {
        setSchemaMissing(true)
      }
      return
    }
    setSchemaMissing(false)
    setActiveBusinessDay((data as BusinessDay | null) ?? null)
  }, [])

  const refreshMyContractIndex = useCallback(async (uid?: string, userRoles?: AppRole[]) => {
    const targetUid = uid ?? user?.id
    if (!targetUid) {
      setMyContractIndexByMemberNo(new Map())
      setMyIndexLoaded(false)
      return
    }
    const activeRoles = userRoles ?? roles
    const shouldBuild =
      activeRoles.includes('dev_manager') ||
      activeRoles.some((r) => LOAN_OFFICER_ROLES.includes(r))

    if (!shouldBuild) {
      setMyContractIndexByMemberNo(new Map())
      setMyIndexLoaded(true)
      return
    }

    let query = supabase
      .from('contracts')
      .select('*, member:members(*), loan_type:loan_types(*)')
      .eq('status', 'active')

    // Officers see strictly their own assigned contracts in the fast payment index.
    // DevManager can look up all active contracts.
    if (!activeRoles.includes('dev_manager')) {
      query = query.eq('officer_id', targetUid)
    }

    const { data: contractsData } = await query
    const contractList = (contractsData ?? []) as Contract[]

    let duesList: LoanInterestDue[] = []
    if (contractList.length > 0) {
      const ids = contractList.map((c) => c.id)
      const { data: duesData } = await supabase
        .from('loan_interest_dues')
        .select('*')
        .in('contract_id', ids)
        .eq('status', 'unpaid')
        .order('period_year_be', { ascending: true })
        .order('period_month', { ascending: true })
      duesList = (duesData ?? []) as LoanInterestDue[]
    }

    const duesByContract = new Map<string, LoanInterestDue[]>()
    for (const d of duesList) {
      const arr = duesByContract.get(d.contract_id) ?? []
      arr.push(d)
      duesByContract.set(d.contract_id, arr)
    }

    const indexMap = new Map<number, (Contract & { unpaidDues: LoanInterestDue[] })[]>()
    for (const c of contractList) {
      const memberNo = c.member?.member_no
      if (memberNo == null) continue
      const enriched = { ...c, unpaidDues: duesByContract.get(c.id) ?? [] }
      const existing = indexMap.get(memberNo) ?? []
      existing.push(enriched)
      indexMap.set(memberNo, existing)
    }

    setMyContractIndexByMemberNo(indexMap)
    setMyIndexLoaded(true)
  }, [roles, user?.id])

  const loadUserData = useCallback(
    async (authUser: User | null) => {
      if (!authUser) {
        setProfile(null)
        setRoles((prev) => (prev.length === 0 ? prev : []))
        setActiveBusinessDay(null)
        setMyContractIndexByMemberNo((prev) => (prev.size === 0 ? prev : new Map()))
        setMyIndexLoaded(false)
        setLoading(false)
        return
      }

      const [profRes, roleRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', authUser.id).maybeSingle(),
        supabase.from('user_roles').select('role').eq('user_id', authUser.id),
      ])

      if (profRes.error && (profRes.error.code === '42P01' || profRes.error.message?.includes('does not exist'))) {
        setSchemaMissing(true)
        setLoading(false)
        return
      }

      setSchemaMissing(false)
      setProfile((profRes.data as Profile | null) ?? null)
      const userRoles = ((roleRes.data ?? []) as { role: AppRole }[]).map((r) => r.role)
      setRoles(userRoles)
      await Promise.all([
        refreshActiveBusinessDay(),
        refreshMyContractIndex(authUser.id, userRoles),
      ])
      setLoading(false)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refreshActiveBusinessDay]
  )

  useEffect(() => {
    let mounted = true
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return
      setSession(data.session)
      setUser(data.session?.user ?? null)
      loadUserData(data.session?.user ?? null)
    })

    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return
      setSession(nextSession)
      setUser(nextSession?.user ?? null)
      loadUserData(nextSession?.user ?? null)
    })

    return () => {
      mounted = false
      sub.subscription.unsubscribe()
    }
    // Run auth listener once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    })
    if (error) {
      return {
        error:
          error.message === 'Invalid login credentials'
            ? 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'
            : error.message,
      }
    }
    return { error: null }
  }, [])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
  }, [])

  const refreshProfile = useCallback(async () => {
    if (!user) return
    const { data } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle()
    if (data) setProfile(data as Profile)
  }, [user])

  const hasRole = useCallback((role: AppRole) => roles.includes(role), [roles])
  const hasAnyRole = useCallback((target: AppRole[]) => target.some((r) => roles.includes(r)), [roles])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      profile,
      roles,
      loading,
      schemaMissing,
      activeBusinessDay,
      myContractIndexByMemberNo,
      myIndexLoaded,
      hasRole,
      hasAnyRole,
      isExecutive: hasAnyRole(EXECUTIVE_ROLES),
      isDevManager: hasRole('dev_manager'),
      isPresident: hasRole('president'),
      isLoanOfficer: hasAnyRole(LOAN_OFFICER_ROLES) || hasRole('dev_manager'),
      isSavingsOfficer: hasRole('savings') || hasRole('dev_manager'),
      isCreditOfficer: hasRole('credit') || hasRole('dev_manager'),
      isMemberManager: hasAnyRole(MEMBER_MANAGER_ROLES),
      signIn,
      signOut,
      refreshProfile,
      refreshActiveBusinessDay,
      refreshMyContractIndex: () => refreshMyContractIndex(user?.id, roles),
    }),
    [
      user,
      session,
      profile,
      roles,
      loading,
      schemaMissing,
      activeBusinessDay,
      myContractIndexByMemberNo,
      myIndexLoaded,
      hasRole,
      hasAnyRole,
      signIn,
      signOut,
      refreshProfile,
      refreshActiveBusinessDay,
      refreshMyContractIndex,
    ]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
