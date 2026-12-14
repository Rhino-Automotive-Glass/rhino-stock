import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { forbidden, unauthorized } from '@/app/lib/inventory/responses'
import { createClient } from '@/app/lib/supabase/server'

type Supabase = Awaited<ReturnType<typeof createClient>>

export const NAME_NEEDED = 'Escribe un nombre de hasta 40 caracteres'
export const NO_AREA = 'Esa área ya no existe'
export const NO_RACK = 'Ese rack ya no existe'

/** Answers a request only for a person who may change racks. Row level security checks it again. */
export async function asRackManager(failure: string, answer: (supabase: Supabase) => Promise<NextResponse>) {
  try {
    const supabase = await createClient()
    const { userId, permissions } = await getCurrentUser(supabase)

    if (!userId) return unauthorized()
    if (!permissions.canManageRacks) return forbidden()

    return await answer(supabase)
  } catch (error) {
    console.error(failure, error)
    return NextResponse.json({ error: failure }, { status: 500 })
  }
}

/** The number in /api/racks/<id>, or null: such a rack cannot exist. */
export const parseId = (text: string) => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : null)
