import { getCurrentUser } from '@/app/lib/auth/user'
import { badRequest, databaseError, forbidden, privateJson, sessionChanged, unauthorized, unchecked } from '@/app/lib/inventory/responses'
import { validBatch, validIds } from '@/app/lib/pieces/batch'
import { createClient } from '@/app/lib/supabase/server'

export async function POST(request: Request) {
  const supabase = await createClient()
  const { userId, isChecked, permissions } = await getCurrentUser(supabase)
  if (!userId) return unauthorized()
  if (!isChecked) return unchecked()
  if (!permissions.canScan) return forbidden()
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') return badRequest()
  if (body.actor_id !== userId) return sessionChanged()

  if (body.action === 'check') {
    if (!validIds(body.ids)) return badRequest()
    const { data, error } = await supabase.rpc('check_stock_scans', { p_ids: body.ids })
    if (error) return databaseError(error, 'No se pudieron verificar las etiquetas.')
    return privateJson(data)
  }

  if (!validBatch(body)) return badRequest()
  const { data, error } = await supabase.rpc('apply_stock_scan_batch', {
    p_action: body.action, p_versions: body.versions, p_scan_id: body.scan_id, p_destination: body.destination,
  })
  if (error) return databaseError(error, 'No se pudo registrar la operación.')
  return privateJson(data)
}
