import { badRequest, conflict, databaseError, notFound } from '@/app/lib/inventory/responses'
import { normalizeRack } from '@/app/lib/pieces/labels'
import { asRackManager, NAME_NEEDED, NO_AREA, parseId } from '@/app/lib/racks/server'
import { NextRequest, NextResponse } from 'next/server'

interface Context {
  params: Promise<{ id: string }>
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const failure = 'Error al cambiar el área'
  return asRackManager(failure, async (supabase) => {
    const id = parseId((await params).id)
    if (id === null) return notFound(NO_AREA)

    const { name: typed } = await request.json()
    const name = typeof typed === 'string' ? normalizeRack(typed) : null
    if (name === null) return badRequest(NAME_NEEDED)

    const { data, error } = await supabase
      .from('stock_areas').update({ name }).eq('id', id).select('id, name').maybeSingle()
    if (error) return databaseError(error, failure, { duplicate: `El área ${name} ya existe` })

    return data ? NextResponse.json(data) : notFound(NO_AREA)
  })
}

export async function DELETE(_request: NextRequest, { params }: Context) {
  const failure = 'Error al eliminar el área'
  return asRackManager(failure, async (supabase) => {
    const id = parseId((await params).id)
    if (id === null) return notFound(NO_AREA)

    const { data, error } = await supabase.from('stock_areas').delete().eq('id', id).select('id').maybeSingle()
    if (error) {
      return databaseError(error, failure, {
        reference: conflict('Esa área tiene racks. Muévelos o elimínalos primero.'),
      })
    }

    return data ? NextResponse.json(data) : notFound(NO_AREA)
  })
}
