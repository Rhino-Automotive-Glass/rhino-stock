'use client'

import { notFound } from 'next/navigation'
import { SignupScreen } from '@rhino-automotive-glass/auth-ui'
import { createClient } from '@/app/lib/supabase/client'
import { SIGNUP_ENABLED } from '@/app/lib/auth/constants'
import { installation } from '@/app/lib/deployment'

// Invite-only: /signup is not found while SIGNUP_ENABLED is false.
export default function SignupPage() {
  if (!SIGNUP_ENABLED) notFound()
  return <SignupScreen supabase={createClient()} deployment={installation.auth} />
}
