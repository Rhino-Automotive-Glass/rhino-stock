// Email-link callback for every Rhino app. All the logic lives in the package
// (@rhino-automotive-glass/auth-ui/server): token-hash and PKCE links,
// recovery and invite links to /reset-password, same-origin `next` only,
// failures to /login?error=<code>. Do not copy that logic back into the app.
import { createAuthCallbackHandler } from '@rhino-automotive-glass/auth-ui/server'
import { createClient } from '@/app/lib/supabase/server'

export const GET = createAuthCallbackHandler({ createClient })
