import { createBrowserClient } from '@supabase/ssr'
import { getAuthCookieOptions } from '@rhino-automotive-glass/auth-ui'
import { installation } from '@/app/lib/deployment'

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      // One cookie name and scope per installation (auth-ui deployment): the
      // host with its port, because apps on localhost differ only by port.
      // Rhino (no deployment): shared by every Rhino app on
      // *.app.rhinoautoglass.mx, host-only elsewhere, from the hostname as
      // before. window is missing while a client component renders on the
      // server; the options then come from the deployment alone.
      cookieOptions: getAuthCookieOptions(
        typeof window === 'undefined'
          ? undefined
          : installation.auth ? window.location.host : window.location.hostname,
        installation.auth
      ),
    }
  )
}
