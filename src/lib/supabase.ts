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
