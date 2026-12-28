import { FileProblem } from './problems.ts'

/**
 * What a file may cost to read. How many products, bytes and characters are
 * accepted is the database's to say (`ProductLimits`); these only bound the
 * work done before asking it.
 */
export const READ_LIMITS = {
  /** Files inside an .xlsx. Excel writes 10 to 30. */
  parts: 300,
  /** Bytes of an .xlsx once decompressed, all its files together. */
  expanded: 16_000_000,
  /** Rows of a sheet or records of a CSV, empty ones included. */
  lines: 10_000,
  /** Characters of one cell; the longest valid one has 300. */
  cell: 1_000,
  /** Bytes of one CSV record: more is a quotation mark that never closes. */
  record: 20_000,
  /** To receive the file, and to read it. */
  uploadMs: 20_000,
  parseMs: 5_000,
}

/** Call it often: throws when reading takes too long. */
export type Watch = () => void

export function startWatch(ms = READ_LIMITS.parseMs, now: () => number = () => performance.now()): Watch {
  const end = now() + ms
  return () => {
    if (now() > end) throw new FileProblem('too_slow')
  }
}

/**
 * The body of a request, or a refusal as soon as it is known to be too big:
 * before the first byte if the browser says so, and at the first byte too many
 * if it does not, or lies.
 */
export async function readUpload(
  body: ReadableStream<Uint8Array> | null,
  declaredLength: string | null,
  max: number,
  ms = READ_LIMITS.uploadMs
): Promise<Uint8Array> {
  if (Number(declaredLength) > max) {
    await body?.cancel().catch(() => {})
    throw new FileProblem('too_large', { max })
  }
  if (!body) throw new FileProblem('empty_file')

  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new FileProblem('too_slow')), ms)
  })
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), late])
      if (done) break
      size += value.byteLength
      if (size > max) throw new FileProblem('too_large', { max })
      chunks.push(value)
    }
  } catch (error) {
    // Not awaited: a sender that hangs must not hold the answer.
    reader.cancel().catch(() => {})
    throw error
  } finally {
    clearTimeout(timer)
  }
  if (size === 0) throw new FileProblem('empty_file')

  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
