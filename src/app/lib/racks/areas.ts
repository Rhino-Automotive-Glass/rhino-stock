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
  const { data, error } = await supabase.from('stock_areas').select('id, name, racks:stock_racks(id, name)')

  if (error) {
    console.error('Error fetching racks:', error)
    return { areas: [], failed: true }
  }

  return {
    areas: (data as Area[]).map((area) => ({ ...area, racks: area.racks.sort(byName) })).sort(byName),
    failed: false,
  }
}
