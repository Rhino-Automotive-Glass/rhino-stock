import { createClient } from '@/app/lib/supabase/server'
import { getCurrentUser } from '@/app/lib/auth/user'
import { forbidden, refuseInventory, unauthorized, unchecked } from '@/app/lib/inventory/responses'
import { dayKey, parseFilters, toCsv } from '@/app/lib/movements/movements'
import { loadAllMovements } from '@/app/lib/movements/query'
import { NextRequest, NextResponse } from 'next/server'

const MOST_ROWS = 10_000

/** The movements that match the filters of the page, newest first, as a CSV file. Same permissions as the page. */
export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const user = await getCurrentUser(supabase)
  if (!user.userId) return unauthorized()
  if (!user.isChecked) return unchecked()
  if (!user.permissions.canConfirm) return forbidden('Tu cuenta no puede ver los movimientos')
  const refused = refuseInventory(user)
  if (refused) return refused

  // The file starts from the newest rows, whatever page the list was on.
  const filters = { ...parseFilters(Object.fromEntries(request.nextUrl.searchParams)), antes: null }
  const now = new Date()
  const rows = await loadAllMovements(supabase, filters, now, MOST_ROWS)
  if (!rows) return NextResponse.json({ error: 'No se pudieron cargar los movimientos' }, { status: 500 })

  return new NextResponse(toCsv(rows), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="movimientos-${dayKey(now.toISOString())}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
