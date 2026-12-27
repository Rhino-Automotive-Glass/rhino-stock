'use client'

import { LoginScreen } from '@rhino-automotive-glass/auth-ui'
import { createClient } from '@/app/lib/supabase/client'
import { SIGNUP_ENABLED } from '@/app/lib/auth/constants'
import { installation } from '@/app/lib/deployment'

// The whole screen comes from auth-ui, in Spanish: heading, callback error,
// form, links and the invitation notice. After sign-in it stays on this app
// (no allowAppRedirect): ordinary post-login paths are same-origin.
export default function LoginPage() {
  return <LoginScreen supabase={createClient()} signupEnabled={SIGNUP_ENABLED} deployment={installation.auth} />
}
