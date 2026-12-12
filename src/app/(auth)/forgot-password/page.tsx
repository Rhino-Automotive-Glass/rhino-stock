'use client'

import { ForgotPasswordScreen } from '@rhino-automotive-glass/auth-ui'
import { createClient } from '@/app/lib/supabase/client'

// No resetPath and no redirectTo: the shared email template appends
// ?token_hash=...&type=recovery to ${origin}/auth/callback, which routes
// type=recovery to /reset-password.
export default function ForgotPasswordPage() {
  return <ForgotPasswordScreen supabase={createClient()} />
}
