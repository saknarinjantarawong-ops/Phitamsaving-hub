import { createClient } from '@supabase/supabase-js'

// Client-side publishable configuration (safe for GitHub Pages static builds).
// Security is enforced strictly by PostgreSQL Row Level Security (RLS) on every table.
// NEVER put service_role keys in this file.
export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://cyzvtjbcmiamjhhczofr.supabase.co'

export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  'sb_publishable_pv3kmkwv6DyIMNqu33fJWg_oXZpJ4IE'

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false, // HashRouter safe
  },
})

import type { Member } from '../types/database'
import { compareMemberNo } from './format'

/**
 * Fetches all member rows in 1,000-row pages (avoiding PostgREST 1,000-row default truncation)
 * and sorts naturally: 1..1495 followed by ส1..ส28.
 */
export async function fetchAllMembers(opts?: {
  onlyActive?: boolean
  savingsOfficerId?: string | null
}): Promise<Member[]> {
  const pageSize = 1000
  const all: Member[] = []
  let from = 0

  while (true) {
    let q = supabase.from('members').select('*').range(from, from + pageSize - 1)
    if (opts?.onlyActive) q = q.eq('status', 'active')
    if (opts?.savingsOfficerId) q = q.eq('savings_officer_id', opts.savingsOfficerId)

    const { data, error } = await q
    if (error || !data || data.length === 0) break
    all.push(...(data as Member[]))
    if (data.length < pageSize) break
    from += pageSize
  }

  return all.sort((a, b) => compareMemberNo(a.member_no, b.member_no))
}

