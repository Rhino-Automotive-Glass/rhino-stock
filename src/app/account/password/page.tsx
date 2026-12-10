'use client'

// Password change for signed-in users, from @rhino-automotive-glass/auth-ui.
// The proxy requires sign-in here. The form checks the current password with a
// sign-in before it changes anything. The package forms are light-only, so the
// form sits on a white card in both themes.
import Link from 'next/link'
import { ChangePasswordForm } from '@rhino-automotive-glass/auth-ui'
import { createClient } from '@/app/lib/supabase/client'
import { MIN_PASSWORD_LENGTH } from '@/app/lib/auth/constants'

export default function ChangePasswordPage() {
  const supabase = createClient()

  return (
    <div className="min-h-screen bg-background">
      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="mx-auto max-w-sm space-y-6 rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h1 className="text-2xl font-bold text-slate-900">
            Cambiar contraseña
          </h1>
          <ChangePasswordForm
            supabase={supabase}
            minLength={MIN_PASSWORD_LENGTH}
            className="max-w-none"
          />
          <Link
            href="/"
            className="block text-center text-sm font-medium text-blue-600 hover:text-blue-500"
          >
            Volver al inicio
          </Link>
        </div>
      </main>
    </div>
  )
}
