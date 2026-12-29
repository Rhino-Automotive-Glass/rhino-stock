import { loadManualCounts } from '@/app/lib/inventory/load'
import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import type { InventoryItem } from '@/types/inventory'
import { hideOtherCounts } from '@/app/lib/inventory/counts'
import { databaseError, forbidden, privateJson, refuseInventory, unauthorized } from '@/app/lib/inventory/responses'
import { NextRequest, NextResponse } from 'next/server'

export async function GET() {
  try {
    const supabase = await createClient()
    const user = await getCurrentUser(supabase)
    const { email, permissions } = user
    const refused = refuseInventory(user)
    if (refused) return refused

    const { data, error } = await loadManualCounts(supabase)

    if (error) {
      return databaseError(error, 'Error al consultar el inventario')
    }

    return privateJson(
      (data || []).map((item: InventoryItem) => hideOtherCounts(item, email, permissions.canConfirm))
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

    const counted = {
      etiquetado,
      ubicacion,
      unidades,
      etiquetado_por: currentUser,
      ubicado_por: currentUser,
      contado_por: currentUser,
    }

    // Adding a count does not need seeing the others, and the database does not
    // give the new row back to who may not see it.
    if (!permissions.canView) {
      const { error } = await supabase.from('product_stock').insert(counted)
      if (error) return databaseError(error, 'Error al guardar el registro')
      return privateJson({ success: true }, 201)
    }

    const { data, error } = await supabase.from('product_stock').insert(counted).select('id').single()

    if (error) {
      return databaseError(error, 'Error al guardar el registro')
    }

    const row = await supabase.rpc('stock_manual_counts').eq('id', data.id).single()
    if (row.error) return databaseError(row.error, 'Error al leer el registro')
    return NextResponse.json(row.data, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Error al guardar el registro' }, { status: 500 })
  }
}
