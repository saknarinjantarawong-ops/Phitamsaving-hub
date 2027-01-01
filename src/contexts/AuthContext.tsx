import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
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
  refreshingRoles: boolean
  schemaMissing: boolean
  schemaIncomplete: boolean
  memberImportPending: boolean
  contractFormatPending: boolean
  authDataError: string | null
  activeBusinessDay: BusinessDay | null
  /** Pre-indexed map of member_no -> active contracts assigned to this officer (built right after login) */
  myContractIndexByMemberNo: Map<string, (Contract & { unpaidDues: LoanInterestDue[] })[]>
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
  mustChangePassword: boolean
  signIn: (email: string, password: string) => Promise<{ error: string | null }>
  signOut: () => Promise<void>
  changeMyPassword: (newPassword: string) => Promise<{ error: string | null }>
  refreshProfile: () => Promise<void>
  refreshUserData: () => Promise<void>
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
  const [refreshingRoles, setRefreshingRoles] = useState(false)
  const [schemaMissing, setSchemaMissing] = useState(false)
  const [schemaIncomplete, setSchemaIncomplete] = useState(false)
  const [memberImportPending, setMemberImportPending] = useState(false)
  const [contractFormatPending, setContractFormatPending] = useState(false)
  const [authDataError, setAuthDataError] = useState<string | null>(null)
  const [activeBusinessDay, setActiveBusinessDay] = useState<BusinessDay | null>(null)
  const [myContractIndexByMemberNo, setMyContractIndexByMemberNo] = useState<
    Map<string, (Contract & { unpaidDues: LoanInterestDue[] })[]>
  >(new Map())
  const [myIndexLoaded, setMyIndexLoaded] = useState(false)

  const userRef = useRef<User | null>(null)
  const rolesRef = useRef<AppRole[]>([])
  const lastFocusRefreshRef = useRef<number>(0)
  const lastSignInPasswordRef = useRef<string | null>(null)

  useEffect(() => {
    userRef.current = user
  }, [user])

  useEffect(() => {
    rolesRef.current = roles
  }, [roles])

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
    const targetUid = uid ?? userRef.current?.id
    if (!targetUid) {
      setMyContractIndexByMemberNo((prev) => (prev.size === 0 ? prev : new Map()))
      setMyIndexLoaded(false)
      return
    }
    const activeRoles = userRoles ?? rolesRef.current
    const shouldBuild =
      activeRoles.includes('dev_manager') ||
      activeRoles.some((r) => LOAN_OFFICER_ROLES.includes(r))

    if (!shouldBuild) {
      setMyContractIndexByMemberNo((prev) => (prev.size === 0 ? prev : new Map()))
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

    const indexMap = new Map<string, (Contract & { unpaidDues: LoanInterestDue[] })[]>()
    for (const c of contractList) {
      const rawNo = c.member?.member_no
      if (rawNo == null) continue
      const memberNo = String(rawNo).trim()
      if (!memberNo) continue
      const enriched = { ...c, unpaidDues: duesByContract.get(c.id) ?? [] }
      const existing = indexMap.get(memberNo) ?? []
      existing.push(enriched)
      indexMap.set(memberNo, existing)
    }

    setMyContractIndexByMemberNo(indexMap)
    setMyIndexLoaded(true)
  }, [])

  const loadUserData = useCallback(
    async (authUser: User | null) => {
      if (!authUser) {
        setProfile(null)
        rolesRef.current = []
        setRoles((prev) => (prev.length === 0 ? prev : []))
        setSchemaIncomplete(false)
        setMemberImportPending(false)
        setContractFormatPending(false)
        setAuthDataError(null)
        setActiveBusinessDay(null)
        setMyContractIndexByMemberNo((prev) => (prev.size === 0 ? prev : new Map()))
        setMyIndexLoaded(false)
        setLoading(false)
        return
      }

      const [profRes, roleRes, rpcRolesRes, rpcProfRes, memberStatusRes, contractFmtRes] =
        await Promise.all([
          supabase.from('profiles').select('*').eq('id', authUser.id).maybeSingle(),
          supabase.from('user_roles').select('role').eq('user_id', authUser.id),
          supabase.rpc('get_my_roles'),
          supabase.rpc('get_my_profile'),
          supabase.rpc('get_member_import_status'),
          supabase.rpc('format_contract_no', { p_member_no: '359', p_month: 3, p_year_be: 2569 }),
        ])

      const isMissingTable = (err: { code?: string; message?: string } | null) =>
        Boolean(err && (err.code === '42P01' || err.message?.includes('does not exist')))

      if (isMissingTable(profRes.error) || isMissingTable(roleRes.error)) {
        setSchemaMissing(true)
        setSchemaIncomplete(true)
        setMemberImportPending(true)
        setContractFormatPending(true)
        setAuthDataError(null)
        setLoading(false)
        return
      }

      setSchemaMissing(false)

      const isMissingFn = (err: { code?: string; message?: string } | null) =>
        Boolean(
          err &&
            (err.code === 'PGRST202' ||
              err.code === '42883' ||
              err.message?.includes('Could not find the function'))
        )

      const missingRepairRpc = isMissingFn(rpcRolesRes.error)
      setSchemaIncomplete(missingRepairRpc)

      const missingMemberImport =
        isMissingFn(memberStatusRes.error) ||
        Boolean(
          !memberStatusRes.error &&
            memberStatusRes.data &&
            typeof memberStatusRes.data === 'object' &&
            (memberStatusRes.data as { ready?: boolean; count?: number }).count === 0
        )
      setMemberImportPending(missingMemberImport)

      setContractFormatPending(isMissingFn(contractFmtRes.error))

      const errors: string[] = []
      if (profRes.error) errors.push(`[profiles] ${profRes.error.message}`)
      if (roleRes.error) errors.push(`[user_roles] ${roleRes.error.message}`)
      if (rpcRolesRes.error && !missingRepairRpc) {
        errors.push(`[get_my_roles] ${rpcRolesRes.error.message}`)
      }
      setAuthDataError(errors.length > 0 ? errors.join(' | ') : null)

      const directProfile = !profRes.error ? ((profRes.data as Profile | null) ?? null) : null
      const fallbackProfile =
        !rpcProfRes.error && Array.isArray(rpcProfRes.data) && rpcProfRes.data.length > 0
          ? (rpcProfRes.data[0] as Profile)
          : null

      if (directProfile || fallbackProfile || !profRes.error) {
        setProfile(directProfile ?? fallbackProfile)
      }

      const tableRoles = !roleRes.error
        ? ((roleRes.data ?? []) as { role: AppRole }[]).map((r) => r.role)
        : []
      const fnRoles =
        !rpcRolesRes.error && Array.isArray(rpcRolesRes.data)
          ? (rpcRolesRes.data as AppRole[])
          : []
      const mergedRoles = Array.from(new Set<AppRole>([...tableRoles, ...fnRoles]))

      const userRoles =
        roleRes.error && rpcRolesRes.error ? rolesRef.current : mergedRoles

      if (!roleRes.error || !rpcRolesRes.error) {
        rolesRef.current = userRoles
        setRoles(userRoles)
      }

      await Promise.all([
        refreshActiveBusinessDay(),
        refreshMyContractIndex(authUser.id, userRoles),
      ])
      setLoading(false)
    },
    [refreshActiveBusinessDay, refreshMyContractIndex]
  )

  const refreshUserData = useCallback(async () => {
    setRefreshingRoles(true)
    try {
      const { data } = await supabase.auth.getUser()
      const freshUser = data?.user ?? userRef.current
      if (data?.user) {
        userRef.current = data.user
        setUser(data.user)
      }
      await loadUserData(freshUser)
    } finally {
      setRefreshingRoles(false)
    }
  }, [loadUserData])

  useEffect(() => {
    let mounted = true
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return
      const nextUser = data.session?.user ?? null
      userRef.current = nextUser
      setSession(data.session)
      setUser(nextUser)
      loadUserData(nextUser)
    })

    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return
      const nextUser = nextSession?.user ?? null
      userRef.current = nextUser
      setSession(nextSession)
      setUser(nextUser)
      loadUserData(nextUser)
    })

    const handleVisibilityOrFocus = () => {
      if (!mounted) return
      if (document.visibilityState !== 'visible') return
      if (!userRef.current) return
      const now = Date.now()
      if (now - lastFocusRefreshRef.current < 3000) return
      lastFocusRefreshRef.current = now
      loadUserData(userRef.current)
    }

    window.addEventListener('focus', handleVisibilityOrFocus)
    document.addEventListener('visibilitychange', handleVisibilityOrFocus)

    return () => {
      mounted = false
      sub.subscription.unsubscribe()
      window.removeEventListener('focus', handleVisibilityOrFocus)
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
    }
    // Run auth and focus listeners once on mount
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
    lastSignInPasswordRef.current = password
    return { error: null }
  }, [])

  const signOut = useCallback(async () => {
    lastSignInPasswordRef.current = null
    await supabase.auth.signOut()
  }, [])

  const changeMyPassword = useCallback(
    async (newPassword: string): Promise<{ error: string | null }> => {
      if (newPassword.length < 6) {
        return { error: 'รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร' }
      }

      if (
        lastSignInPasswordRef.current !== null &&
        newPassword === lastSignInPasswordRef.current
      ) {
        return {
          error: 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม กรุณาตั้งรหัสผ่านใหม่ที่แตกต่างจากเดิม',
        }
      }

      const { error: rpcErr } = await supabase.rpc('change_my_password', {
        p_new_password: newPassword,
      })

      if (rpcErr) {
        const isMissingRpc =
          rpcErr.code === 'PGRST202' ||
          rpcErr.code === '42883' ||
          rpcErr.message?.includes('Could not find the function')

        if (!isMissingRpc) {
          return { error: rpcErr.message }
        }

        // Fallback if migration 0008 has not been installed on database yet
        const { error: authErr } = await supabase.auth.updateUser({
          password: newPassword,
          data: { must_change_password: false },
        })
        if (authErr) {
          const msg = authErr.message || ''
          if (
            msg.toLowerCase().includes('different from the old password') ||
            (authErr as { code?: string }).code === 'same_password'
          ) {
            return {
              error:
                'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม กรุณาตั้งรหัสผ่านใหม่ที่แตกต่างจากเดิม',
            }
          }
          return { error: msg }
        }

        if (userRef.current) {
          await supabase
            .from('profiles')
            .update({ must_change_password: false, updated_at: new Date().toISOString() })
            .eq('id', userRef.current.id)
        }
      }

      lastSignInPasswordRef.current = null
      await supabase.auth.refreshSession().catch(() => {})
      await refreshUserData()
      return { error: null }
    },
    [refreshUserData]
  )

  const refreshProfile = useCallback(async () => {
    await refreshUserData()
  }, [refreshUserData])

  const hasRole = useCallback((role: AppRole) => roles.includes(role), [roles])
  const hasAnyRole = useCallback((target: AppRole[]) => target.some((r) => roles.includes(r)), [roles])

  const mustChangePassword = Boolean(
    user &&
      (typeof profile?.must_change_password === 'boolean'
        ? profile.must_change_password
        : user.user_metadata?.must_change_password === true)
  )

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      profile,
      roles,
      loading,
      refreshingRoles,
      schemaMissing,
      schemaIncomplete,
      memberImportPending,
      contractFormatPending,
      authDataError,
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
      mustChangePassword,
      signIn,
      signOut,
      changeMyPassword,
      refreshProfile,
      refreshUserData,
      refreshActiveBusinessDay,
      refreshMyContractIndex: () => refreshMyContractIndex(userRef.current?.id, rolesRef.current),
    }),
    [
      user,
      session,
      profile,
      roles,
      loading,
      refreshingRoles,
      schemaMissing,
      schemaIncomplete,
      memberImportPending,
      contractFormatPending,
      authDataError,
      activeBusinessDay,
      myContractIndexByMemberNo,
      myIndexLoaded,
      hasRole,
      hasAnyRole,
      mustChangePassword,
      signIn,
      signOut,
      changeMyPassword,
      refreshProfile,
      refreshUserData,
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
