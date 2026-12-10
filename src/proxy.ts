// Session refresh and page redirects come from @rhino-automotive-glass/auth-ui.
// Guest-only pages (/login, /signup, /forgot-password) send signed-in users to
// /; /auth/* is open; /reset-password is open signed out and, signed in, only
// right after a recovery or invite link; everything else needs sign-in.
import { createAuthProxy } from '@rhino-automotive-glass/auth-ui/server'

export const proxy = createAuthProxy({
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL!,
  supabaseKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  // /api/auth/callback is the pre-auth-ui email callback, kept open for 24
  // hours after deploy so links already sent still reach it. Delete the route
  // and this option together (follow-up).
  isProtected: (path) => !path.startsWith('/api/auth/'),
})

export const config = {
  // Next.js reads this statically, so it stays in the app.
  // Static images excluded: the AuthLayout background must load signed out.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico)$).*)',
  ],
}
