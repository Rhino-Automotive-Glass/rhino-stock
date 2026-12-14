import { badRequest, databaseError } from '@/app/lib/inventory/responses'
import { normalizeRack } from '@/app/lib/pieces/labels'
import { asRackManager, NAME_NEEDED } from '@/app/lib/racks/server'
import { NextRequest, NextResponse } from 'next/server'

export async function POST(request: NextRequest) {
  const failure = 'Error al agregar el área'
  return asRackManager(failure, async (supabase) => {
    const { name: typed } = await request.json()
    const name = typeof typed === 'string' ? normalizeRack(typed) : null
    if (name === null) return badRequest(NAME_NEEDED)

    const { data, error } = await supabase.from('stock_areas').insert({ name }).select('id, name').single()
    if (error) return databaseError(error, failure, { duplicate: `El área ${name} ya existe` })

    return NextResponse.json(data)
  })
}
