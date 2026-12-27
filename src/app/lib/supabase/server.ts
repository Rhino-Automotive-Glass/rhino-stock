import { createServerClient } from '@supabase/ssr'
import { cookies, headers } from 'next/headers'
import { getAuthCookieOptions } from '@rhino-automotive-glass/auth-ui/server'
import { installation } from '@/app/lib/deployment'

export async function createClient() {
  const cookieStore = await cookies()
  const host = (await headers()).get('host')

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      // The installation's cookie name and scope. With a deployment this
      // throws for a host that is not this app's (the proxy has already
      // answered 400 there). Rhino: shared on *.app.rhinoautoglass.mx,
      // host-only elsewhere.
      cookieOptions: getAuthCookieOptions(host, installation.auth),
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // Ignored in Server Components - middleware handles refresh
          }
        },
      },
    }
  )
}
