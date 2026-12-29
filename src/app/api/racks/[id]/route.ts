import { allPages } from '@/app/lib/supabase/pages'
import { loadManualCounts } from '@/app/lib/inventory/load'
import { getCurrentUser } from '@/app/lib/auth/user'
import { hideOtherCounts } from '@/app/lib/inventory/counts'
import { badRequest, conflict, databaseError, forbidden, notFound, privateJson, refuseInventory } from '@/app/lib/inventory/responses'
import { listRackContent } from '@/app/lib/racks/stock'
import { createClient } from '@/app/lib/supabase/server'
import type { InventoryItem } from '@/types/inventory'
import { normalizeRack } from '@/app/lib/pieces/labels'
import { asRackManager, NAME_NEEDED, NO_AREA, NO_RACK, parseId } from '@/app/lib/racks/server'
import { NextRequest, NextResponse } from 'next/server'

interface Context {
  params: Promise<{ id: string }>
}

// What is in the rack: each product with its label numbers, and the manual count
// rows, blind as everywhere else. For whoever scans into racks or manages them,
// and may see the inventory: neither of those two gives it.
export async function GET(_request: NextRequest, { params }: Context) {
  const failure = 'Error al leer el rack'
  try {
    const supabase = await createClient()
    const user = await getCurrentUser(supabase)
    const { email, permissions } = user

    const refused = refuseInventory(user, 'Tu cuenta no puede ver lo que hay en los racks')
    if (refused) return refused
    if (!permissions.canScan && !permissions.canManageRacks) return forbidden()

    const id = parseId((await params).id)
    if (id === null) return notFound(NO_RACK)

    const { data: rack, error } = await supabase
      .from('stock_racks').select('name, area:stock_areas(name)').eq('id', id).maybeSingle()
    if (error) return databaseError(error, failure)
    if (!rack) return notFound(NO_RACK)

    const [pieces, typed] = await Promise.all([
      allPages<{ id: number; etiquetado: string }>((last, _, size) => {
        const query = supabase.from('stock_pieces').select('id, etiquetado')
          .eq('status', 'in_rack').eq('ubicacion', rack.name).order('id').limit(size)
        return last ? query.gt('id', last.id) : query
      }),
      loadManualCounts(supabase),
    ])
    if (pieces.error) return databaseError(pieces.error, failure)
    if (typed.error) return databaseError(typed.error, failure)

    const counted = typed.data.map((row: InventoryItem) => hideOtherCounts(row, email, permissions.canConfirm))
    return privateJson({
      name: rack.name,
      area: (rack.area as unknown as { name: string }).name,
      products: listRackContent(rack.name, pieces.data, counted),
    })
  } catch (error) {
    console.error(failure, error)
    return NextResponse.json({ error: failure }, { status: 500 })
  }
}

// The name and the area. The database gives the new name to the pieces in it.
export async function PATCH(request: NextRequest, { params }: Context) {
  const failure = 'Error al cambiar el rack'
  return asRackManager(failure, async (supabase) => {
    const id = parseId((await params).id)
    if (id === null) return notFound(NO_RACK)

    const { name: typed, area_id } = await request.json()
    const name = typeof typed === 'string' ? normalizeRack(typed) : null
    if (name === null) return badRequest(NAME_NEEDED)
    if (!Number.isSafeInteger(area_id)) return badRequest()

    const { data, error } = await supabase
      .from('stock_racks').update({ name, area_id }).eq('id', id).select('id, name').maybeSingle()
    if (error) {
      return databaseError(error, failure, {
        duplicate: `El rack ${name} ya existe`,
        reference: notFound(NO_AREA),
      })
    }

    return data ? NextResponse.json(data) : notFound(NO_RACK)
  })
}

export async function DELETE(_request: NextRequest, { params }: Context) {
  const failure = 'Error al eliminar el rack'
  return asRackManager(failure, async (supabase) => {
    const id = parseId((await params).id)
    if (id === null) return notFound(NO_RACK)

    const { data, error } = await supabase.from('stock_racks').delete().eq('id', id).select('id').maybeSingle()
    if (error) {
      return databaseError(error, failure, {
        reference: conflict('Ese rack tiene piezas. Sácalas o muévelas primero.'),
      })
    }

    return data ? NextResponse.json(data) : notFound(NO_RACK)
  })
}
