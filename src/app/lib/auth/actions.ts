'use server'

import { createClient } from '@/app/lib/supabase/server'
import { installation } from '@/app/lib/deployment'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

// Sign-in and sign-up run in the browser through @rhino-automotive-glass/auth-ui.
//
// An installation's Access and Stock keep separate sessions (host-only
// cookies), so signing out of Stock ends Stock's session only ('local'): the
// default 'global' scope would revoke the user's Access session too.
// Rhino keeps its earlier behavior (the default scope; one shared cookie).
export async function signOut() {
  const supabase = await createClient()
  await supabase.auth.signOut(installation.auth ? { scope: 'local' } : undefined)
  revalidatePath('/', 'layout')
  redirect('/login')
}
