import type { PostgrestError } from '@supabase/supabase-js'

type Page<T> = PromiseLike<{ data: T[] | null; error: PostgrestError | null }>
const SIZE = 1000

/** Rebuild the ordered query each time. Never return a partial list on failure. */
export async function allPages<T>(fetchPage: (last: T | undefined, offset: number, size: number) => Page<T>) {
  const rows: T[] = []
  for (;;) {
    const { data, error } = await fetchPage(rows.at(-1), rows.length, SIZE)
    if (error) return { data: null, error }
    rows.push(...(data ?? []))
    if (!data || data.length < SIZE) return { data: rows, error: null }
  }
}
