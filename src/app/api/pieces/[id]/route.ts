import { createClient } from '@/app/lib/supabase/server'
import { databaseError, notFound, unauthorized } from '@/app/lib/inventory/responses'
import { parseTypedPiece } from '@/app/lib/pieces/labels'
import { NextRequest, NextResponse } from 'next/server'

// One piece and the last thing that happened to it. Row level security decides
// who sees it: any role can.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const pieceId = parseTypedPiece((await params).id)
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) return unauthorized()
    if (pieceId === null) return notFound('Esta etiqueta no existe')

    const { data, error } = await supabase
      .from('stock_pieces')
      .select('*, stock_piece_events(action, ubicacion, actor, created_at)')
      .eq('id', pieceId)
      .neq('stock_piece_events.action', 'reprinted')
      .order('id', { referencedTable: 'stock_piece_events', ascending: false })
      .limit(1, { referencedTable: 'stock_piece_events' })
      .maybeSingle()

    if (error) return databaseError(error, 'Error al buscar la pieza')
    if (!data) return notFound('Esta etiqueta no existe')

    const { stock_piece_events: [last], ...piece } = data
    return NextResponse.json({ piece, last })
  } catch {
    return NextResponse.json({ error: 'Error al buscar la pieza' }, { status: 500 })
  }
}
