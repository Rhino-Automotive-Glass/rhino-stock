import { allPages } from '@/app/lib/supabase/pages'
import type { createClient } from '@/app/lib/supabase/server'

export interface Rack {
  id: number
  name: string
}

export interface Area {
  id: number
  name: string
  racks: Rack[]
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'es', { numeric: true })

/** Every area with its racks, in the order a person counts them: A2 before A10. */
export async function getAreas(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<{ areas: Area[]; failed: boolean }> {
  const [areas, racks] = await Promise.all([
    allPages<Omit<Area, 'racks'>>((last, _, size) => {
      const query = supabase.from('stock_areas').select('id, name').order('id').limit(size)
      return last ? query.gt('id', last.id) : query
    }),
    allPages<Rack & { area_id: number }>((last, _, size) => {
      const query = supabase.from('stock_racks').select('id, name, area_id').order('id').limit(size)
      return last ? query.gt('id', last.id) : query
    }),
  ])
  if (areas.error || racks.error) {
    console.error('Error fetching racks:', areas.error ?? racks.error)
    return { areas: [], failed: true }
  }
  const byId = new Map(areas.data.map(area => [area.id, { ...area, racks: [] as Rack[] }]))
  for (const { area_id, ...rack } of racks.data) {
    const area = byId.get(area_id)
    if (!area) return { areas: [], failed: true }
    area.racks.push(rack)
  }
  for (const area of byId.values()) area.racks.sort(byName)
  return { areas: [...byId.values()].sort(byName), failed: false }
}
