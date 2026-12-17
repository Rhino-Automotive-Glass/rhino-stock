import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { forbidden, unauthorized } from '@/app/lib/inventory/responses'
import { dayKey, parseFilters, toCsv } from '@/app/lib/movements/movements'
import { areaByRack, loadAllMovements } from '@/app/lib/movements/query'
import { getAreas } from '@/app/lib/racks/areas'
import { NextRequest, NextResponse } from 'next/server'

const MOST_ROWS = 10_000

/** The movements that match the filters of the page, newest first, as a CSV file. */
export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { userId, permissions } = await getCurrentUser(supabase)
  if (!userId) return unauthorized()
  if (!permissions.canConfirm) return forbidden('Tu cuenta no puede ver los movimientos')

  // The file starts from the newest rows, whatever page the list was on.
  const filters = { ...parseFilters(Object.fromEntries(request.nextUrl.searchParams)), antes: null }
  const now = new Date()
  const { areas, failed } = await getAreas(supabase)
  const rows = failed ? null : await loadAllMovements(supabase, filters, areas, now, MOST_ROWS)
  if (!rows) return NextResponse.json({ error: 'No se pudieron cargar los movimientos' }, { status: 500 })

  return new NextResponse(toCsv(rows, areaByRack(areas)), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="movimientos-${dayKey(now.toISOString())}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
