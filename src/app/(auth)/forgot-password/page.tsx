'use client'

import { ForgotPasswordScreen } from '@rhino-automotive-glass/auth-ui'
import { createClient } from '@/app/lib/supabase/client'
import { installation } from '@/app/lib/deployment'

// No resetPath and no redirectTo: the email template appends
// ?token_hash=...&type=recovery to <this app>/auth/callback, which routes
// type=recovery to /reset-password. With a deployment that callback is built
// from this Stock app's configured origin, never from the page's address.
export default function ForgotPasswordPage() {
  return <ForgotPasswordScreen supabase={createClient()} deployment={installation.auth} />
}
