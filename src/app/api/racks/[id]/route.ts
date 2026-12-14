import { badRequest, conflict, databaseError, notFound } from '@/app/lib/inventory/responses'
import { normalizeRack } from '@/app/lib/pieces/labels'
import { asRackManager, NAME_NEEDED, NO_AREA, NO_RACK, parseId } from '@/app/lib/racks/server'
import { NextRequest, NextResponse } from 'next/server'

interface Context {
  params: Promise<{ id: string }>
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
