'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { UpdatePasswordForm } from '@rhino-automotive-glass/auth-ui'
import { createClient } from '@/app/lib/supabase/client'
import { MIN_PASSWORD_LENGTH } from '@/app/lib/auth/constants'

// Reached from recovery and invite emails via /auth/callback, which sets the
// session. Without one (expired, reused or other-browser link) the form shows
// its invalid-link state.
export default function ResetPasswordPage() {
  const supabase = createClient()
  const router = useRouter()

  return (
    <div className="space-y-6">
      <div className="text-center">
        <h2 className="text-2xl font-bold text-slate-900 mb-2">
          Nueva Contraseña
        </h2>
        <p className="text-sm text-slate-600">Elige una nueva contraseña</p>
      </div>

      <UpdatePasswordForm
        supabase={supabase}
        minLength={MIN_PASSWORD_LENGTH}
        onSuccess={() => router.replace('/')}
        className="max-w-none"
      />

      <div className="flex flex-col items-center gap-2 text-sm">
        <Link
          href="/forgot-password"
          className="font-medium text-blue-600 hover:text-blue-500"
        >
          Solicitar un nuevo enlace
        </Link>
        <Link
          href="/login"
          className="font-medium text-blue-600 hover:text-blue-500"
        >
          Volver a iniciar sesión
        </Link>
      </div>
    </div>
  )
}
