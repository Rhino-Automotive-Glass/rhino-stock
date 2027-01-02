import { MAX_MOVE } from './move.ts'
import { isUuid } from './uuid.ts'

export interface CheckedLabel {
  id: number
  result: 'new' | 'stock' | 'unknown' | 'cancelled' | 'already_out'
  version: string | null
  etiquetado: string | null
  ubicacion: string | null
  holder: string | null
}

export type Operation = 'in' | 'move' | 'out'
export type Destination = { id: number; name: string; areaId: number; area: string }
export type BatchRequest = {
  scan_id: string
  versions: Record<string, string>
} & (
  | { action: 'in' | 'move'; destination: Destination }
  | { action: 'sold' | 'broken'; destination: null }
)

export type BatchResult = { result: 'saved' } | { result: 'unknown_rack' }
  | { result: 'changed' | 'same_rack'; pieces: { id: number }[] }

export function eligible(label: CheckedLabel, operation: Operation) {
  return !!label.version && label.result === (operation === 'in' ? 'new' : 'stock')
}

const validId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0

export function validIds(ids: unknown): ids is number[] {
  return Array.isArray(ids) && ids.length > 0 && ids.length <= MAX_MOVE &&
    ids.every(validId) && new Set(ids).size === ids.length
}

export function validBatch(input: unknown): input is BatchRequest {
  if (!input || typeof input !== 'object') return false
  const { scan_id, versions, action, destination } = input as Partial<BatchRequest>
  if (!isUuid(scan_id) || !versions || typeof versions !== 'object' || Array.isArray(versions)) return false
  if (!validIds(Object.keys(versions).map(Number)) || !Object.entries(versions).every(([id, version]) =>
    String(Number(id)) === id && typeof version === 'string' && /^[0-9a-f]{32}$/.test(version))) return false
  if (action === 'sold' || action === 'broken') return destination === null
  return (action === 'in' || action === 'move') && !!destination &&
    validId(destination.id) && validId(destination.areaId) &&
    typeof destination.name === 'string' && !!destination.name.trim() &&
    typeof destination.area === 'string' && !!destination.area.trim()
}
