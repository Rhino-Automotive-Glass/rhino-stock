'use client'

import { ResetPasswordScreen } from '@rhino-automotive-glass/auth-ui'
import { createClient } from '@/app/lib/supabase/client'

/**
 * Second half of password reset and invites. /auth/callback has verified the
 * token, set the session cookies and redirected here. Without a session
 * (expired, reused or other-browser link) the screen shows its invalid-link
 * state. After the update it goes to / with a full-page navigation.
 */
export default function ResetPasswordPage() {
  return <ResetPasswordScreen supabase={createClient()} />
}
