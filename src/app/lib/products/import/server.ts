import { getProductAccess } from '@/app/lib/products/access'
import { explainProductError, refusal, type Refusal } from '@/app/lib/products/errors'
import { answer, checkChange, refuse } from '@/app/lib/products/server'
import { readUpload } from './limits'
import { describeFileProblem, FileProblem, TOO_LARGE } from './problems'
import { FORMATS, readProductFile, type FileFormat } from './read'
import { batchProblem, reviewOf } from './review'

function refusalOf(problem: FileProblem): Refusal {
  const refused = refusal('invalid_file', { error: describeFileProblem(problem), problem: problem.code })
  return TOO_LARGE.includes(problem.code) ? { ...refused, status: 413 } : refused
}

/**
 * Reads a file and answers what importing it would do. The body is the file
 * itself, not a form, so it can be refused before it is all here. It is read in
 * memory and forgotten with the answer: the database keeps the products it
 * describes, for as long as they can be confirmed, never the file.
 *
 * `format` is what the name of the file says; the name itself is not sent.
 */
export async function answerImportPreview(request: Request) {
  try {
    const manager = await checkChange(request)
    if ('refused' in manager) return refuse(manager.refused)
    const { supabase, userId } = manager

    const query = new URL(request.url).searchParams
    if (query.get('actor_id') !== userId) return refuse(refusal('session_changed'))
    const format = query.get('format') as FileFormat
    if (!FORMATS.includes(format)) throw new FileProblem('wrong_type')
    const access = await getProductAccess(supabase)
    if (access.status !== 'ready') return refuse(refusal('unavailable'))

    const { max_bytes, max_rows } = access.limits
    const bytes = await readUpload(request.body, request.headers.get('content-length'), max_bytes)
    const read = await readProductFile(format, bytes, max_rows)

    const { data, error } = await supabase.rpc('preview_stock_product_batch', { p_rows: read.map(({ values }) => values) })
    if (error) {
      const refused = explainProductError(error)
      const problem = batchProblem(refused?.body.errors)
      if (problem) throw new FileProblem(problem, { max: max_rows })
      if (!refused) console.error('Error previewing an import:', error.code)
      return refuse(refused ?? refusal('failed', { error: 'No se pudo revisar el archivo' }))
    }
    const review = reviewOf(data, read)
    if (!review) {
      console.error('Error previewing an import: the database and the file do not agree')
      return refuse(refusal('failed', { error: 'No se pudo revisar el archivo' }))
    }
    return answer(review)
  } catch (error) {
    if (error instanceof FileProblem) return refuse(refusalOf(error))
    // Only the kind of error: its message could quote the file.
    if (!request.signal.aborted) console.error('Error previewing an import:', error instanceof Error ? error.name : typeof error)
    return refuse(refusal('failed', { error: 'No se pudo revisar el archivo' }))
  }
}
