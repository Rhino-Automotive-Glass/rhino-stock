import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { hideOtherCounts } from '@/app/lib/inventory/counts'
import { databaseError, forbidden, unauthorized } from '@/app/lib/inventory/responses'
import { NextRequest, NextResponse } from 'next/server'

export async function GET() {
  try {
    const supabase = await createClient()
    const { email, permissions } = await getCurrentUser(supabase)

    const { data, error } = await supabase
      .from('product_stock')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) {
      return databaseError(error, 'Error al consultar el inventario')
    }

    return NextResponse.json(
      (data || []).map((item) => hideOtherCounts(item, email, permissions.canConfirm))
    )
  } catch {
    return NextResponse.json({ error: 'Error al consultar el inventario' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { email: currentUser, userId, permissions } = await getCurrentUser(supabase)

    if (!userId) return unauthorized()
    if (!permissions.canCreate) return forbidden()

    const body = await request.json()

    const { etiquetado, ubicacion, unidades } = body

    if (!etiquetado || !ubicacion || unidades === undefined) {
      return NextResponse.json(
        { error: 'Faltan campos obligatorios' },
        { status: 400 }
      )
    }

    const { data, error } = await supabase
      .from('product_stock')
      .insert({
        etiquetado,
        ubicacion,
        unidades,
        etiquetado_por: currentUser,
        ubicado_por: currentUser,
        contado_por: currentUser,
      })
      .select()
      .single()

    if (error) {
      return databaseError(error, 'Error al guardar el registro')
    }

    return NextResponse.json(data, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Error al guardar el registro' }, { status: 500 })
  }
}
