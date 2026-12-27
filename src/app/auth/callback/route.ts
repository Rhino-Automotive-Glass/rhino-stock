// Email-link callback for every Rhino app. All the logic lives in the package
// (@rhino-automotive-glass/auth-ui/server): token-hash and PKCE links,
// recovery and invite links to /reset-password, same-origin `next` only,
// failures to /login?error=<code>. Do not copy that logic back into the app.
// With a deployment it also refuses other hosts (400) before any Supabase
// call and builds every destination from this app's origin.
import { createAuthCallbackHandler } from '@rhino-automotive-glass/auth-ui/server'
import { createClient } from '@/app/lib/supabase/server'
import { installation } from '@/app/lib/deployment'

export const GET = createAuthCallbackHandler({ createClient, deployment: installation.auth })
