import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import type { InventoryItem } from '@/types/inventory'
import { hideOtherCounts } from '@/app/lib/inventory/counts'
import { badRequest, databaseError, forbidden, notFound, refuseInventory, unauthorized } from '@/app/lib/inventory/responses'
import { NextRequest, NextResponse } from 'next/server'

// A change is made on the row that the person saw, and the database neither
// changes nor deletes a row that they may not see.
const NEEDS_VIEW = 'Para cambiar, confirmar o eliminar un conteo tu cuenta también tiene que poder ver el inventario'

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient()
    const user = await getCurrentUser(supabase)
    const { email: currentUser, userId, permissions } = user
    const { canAdjust, canConfirm } = permissions

    if (!userId) return unauthorized()
    if (!canAdjust && !canConfirm) return forbidden()
    const refused = refuseInventory(user, NEEDS_VIEW)
    if (refused) return refused

    const body = await request.json()
    const { etiquetado, ubicacion, unidades, unidades_2, confirmado_por } = body

    const isAdjusting = [etiquetado, ubicacion, unidades, unidades_2].some((value) => value !== undefined)
    const isConfirming = confirmado_por !== undefined

    if ((isAdjusting && !canAdjust) || (isConfirming && !canConfirm)) return forbidden()

    // The current row decides which counter is the user's and what really changes
    const { data: existingItem, error: fetchError } = await supabase
      .rpc('stock_manual_counts')
      .select('*')
      .eq('id', id)
      .single<InventoryItem>()

    if (fetchError || !existingItem) return notFound()

    if (isAdjusting && existingItem.confirmado_por && !canConfirm) {
      return forbidden('El registro ya está confirmado y no puedes editarlo')
    }

    // Use the exact timestamp the person saw (including database microseconds).
    // The conditional UPDATE below also protects the gap after this read.
    const stale = (current: InventoryItem) => NextResponse.json({
      error: 'El registro cambió. Revisa los datos actuales antes de volver a guardar.',
      current: hideOtherCounts(current, currentUser, canConfirm),
    }, { status: 409 })
    if (typeof body.updated_at !== 'string') return badRequest('Recarga la página para revisar el registro actual.')
    if (body.updated_at !== existingItem.updated_at) return stale(existingItem)

    const isCreator = existingItem.contado_por === currentUser

    // Write only real changes, so nobody is recorded as the author of a label,
    // location or confirmation they left as it was
    const updateData: Record<string, unknown> = {}

    if (etiquetado !== undefined && etiquetado !== existingItem.etiquetado) {
      updateData.etiquetado = etiquetado
      updateData.etiquetado_por = currentUser
    }

    if (ubicacion !== undefined && ubicacion !== existingItem.ubicacion) {
      updateData.ubicacion = ubicacion
      updateData.ubicado_por = currentUser
    }

    // Whoever registered the row owns the first count; anyone else enters the second
    if (unidades !== undefined && isCreator && unidades !== existingItem.unidades) {
      updateData.unidades = unidades
    }

    // A second count equal to the stored one still changes who counted
    if (
      unidades_2 !== undefined &&
      !isCreator &&
      (unidades_2 !== existingItem.unidades_2 || existingItem.contado_por_2 !== currentUser)
    ) {
      updateData.unidades_2 = unidades_2
    }

    if (isConfirming && Boolean(confirmado_por) !== Boolean(existingItem.confirmado_por)) {
      updateData.confirmado_por = confirmado_por ? currentUser : null
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json(hideOtherCounts(existingItem, currentUser, canConfirm))
    }

    const { data, error } = await supabase
      .from('product_stock')
      .update(updateData)
      .eq('id', id)
      .eq('updated_at', existingItem.updated_at)
      .select('id')
      .maybeSingle()

    if (error) {
      return databaseError(error, 'Error al actualizar el registro')
    }

    const row = await supabase.rpc('stock_manual_counts').eq('id', id).maybeSingle<InventoryItem>()
    if (row.error) return databaseError(row.error, 'Error al leer el registro')
    if (!row.data) return notFound()
    return data ? NextResponse.json(row.data) : stale(row.data)
  } catch {
    return NextResponse.json({ error: 'Error al actualizar el registro' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient()
    const user = await getCurrentUser(supabase)

    if (!user.userId) return unauthorized()
    if (!user.permissions.canDelete) return forbidden()
    const refused = refuseInventory(user, NEEDS_VIEW)
    if (refused) return refused

    // Without select() a delete that matches no row still looks successful
    const { data, error } = await supabase
      .from('product_stock')
      .delete()
      .eq('id', id)
      .select('id')

    if (error) {
      return databaseError(error, 'Error al eliminar el registro')
    }

    if (data.length === 0) return notFound()

    return NextResponse.json({ success: true })
  } catch {
    return NextResponse.json({ error: 'Error al eliminar el registro' }, { status: 500 })
  }
}
