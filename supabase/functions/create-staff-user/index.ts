// Supabase Edge Function: create-staff-user
// Purpose: Allow ONLY authenticated DevManager users to create staff/executive accounts
//          while Public Signup remains DISABLED in Supabase Auth.
// Secret required in Supabase Edge Function Secrets: SUPABASE_SERVICE_ROLE_KEY

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

    if (!serviceRoleKey) {
      return new Response(
        JSON.stringify({ error: 'Server missing SUPABASE_SERVICE_ROLE_KEY secret' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Missing Authorization header' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // Verify caller is authenticated DevManager
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    })

    const { data: userData, error: userErr } = await callerClient.auth.getUser()
    if (userErr || !userData?.user) {
      return new Response(
        JSON.stringify({ error: 'Invalid user token' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey)
    const { data: roles } = await adminClient
      .from('user_roles')
      .select('role')
      .eq('user_id', userData.user.id)

    const isDevManager = (roles ?? []).some((r: { role: string }) => r.role === 'dev_manager')
    if (!isDevManager) {
      return new Response(
        JSON.stringify({ error: 'Forbidden: Only DevManager can create accounts' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const body = await req.json()
    const { email, password, prefix = '', full_name, nickname = '', phone = '', assigned_roles = [] } = body

    if (!email || !password || !full_name || !Array.isArray(assigned_roles) || assigned_roles.length === 0) {
      return new Response(
        JSON.stringify({ error: 'กรุณากรอกข้อมูล email, password, full_name และเลือกอย่างน้อย 1 บทบาท' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { prefix, full_name, nickname, phone, must_change_password: true },
    })

    if (createErr || !created.user) {
      return new Response(
        JSON.stringify({ error: createErr?.message ?? 'สร้างบัญชีไม่สำเร็จ' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    const userId = created.user.id

    // Ensure profile details match and force password change on first login
    await adminClient.from('profiles').upsert({
      id: userId,
      email,
      prefix,
      full_name,
      nickname,
      phone,
      is_active: true,
      must_change_password: true,
    })

    // Assign multiple roles
    const roleRows = assigned_roles.map((role: string) => ({
      user_id: userId,
      role,
      assigned_by: userData.user.id,
    }))
    const { error: roleErr } = await adminClient.from('user_roles').insert(roleRows)
    if (roleErr) {
      return new Response(
        JSON.stringify({ error: roleErr.message }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    return new Response(
      JSON.stringify({ user_id: userId, email, full_name, assigned_roles }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err) {
    return new Response(
      JSON.stringify({ error: String(err) }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
