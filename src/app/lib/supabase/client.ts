import { createBrowserClient } from '@supabase/ssr'
import { getAuthCookieOptions } from '@rhino-automotive-glass/auth-ui'

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      // Shared by every Rhino app on *.app.rhinoautoglass.mx, host-only
      // elsewhere. window is missing while a client component renders on
      // the server.
      cookieOptions: getAuthCookieOptions(
        typeof window === 'undefined' ? undefined : window.location.hostname
      ),
    }
  )
}
