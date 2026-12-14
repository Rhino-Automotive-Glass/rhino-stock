import { badRequest, conflict, databaseError, notFound } from '@/app/lib/inventory/responses'
import { normalizeRack } from '@/app/lib/pieces/labels'
import { asRackManager, NAME_NEEDED, NO_AREA } from '@/app/lib/racks/server'
import { NextRequest, NextResponse } from 'next/server'

const MAX_RACKS = 100

// Several racks in one area: all of them, or none if a name is taken.
export async function POST(request: NextRequest) {
  const failure = 'Error al agregar los racks'
  return asRackManager(failure, async (supabase) => {
    const { area_id, names: typed } = await request.json()

    if (!Number.isSafeInteger(area_id)) return badRequest()
    if (!Array.isArray(typed) || typed.length === 0) return badRequest(NAME_NEEDED)
    if (typed.length > MAX_RACKS) return badRequest(`Agrega hasta ${MAX_RACKS} racks a la vez`)

    const names = typed.map((name) => (typeof name === 'string' ? normalizeRack(name) : null))
    if (names.includes(null)) return badRequest(NAME_NEEDED)

    const { data: taken, error: readError } = await supabase
      .from('stock_racks').select('name, stock_areas(name)').in('name', names).order('name')
    if (readError) return databaseError(readError, failure)
    if (taken.length > 0) {
      const list = taken.map(({ name, stock_areas }) =>
        `${name} (área ${(stock_areas as unknown as { name: string }).name})`)
      return conflict(`Ya existen: ${list.join(', ')}. No se agregó ninguno.`)
    }

    const { data, error } = await supabase
      .from('stock_racks')
      .insert([...new Set(names)].map((name) => ({ name, area_id })))
      .select('id, name')
    if (error) {
      return databaseError(error, failure, {
        duplicate: 'Alguien acaba de agregar uno de esos racks. Recarga la página.',
        reference: notFound(NO_AREA),
      })
    }

    return NextResponse.json(data)
  })
}
