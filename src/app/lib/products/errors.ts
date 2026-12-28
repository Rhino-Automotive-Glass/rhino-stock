import type { FieldError, Product, ProductErrorBody, ProductErrorCode } from '@/types/products'

/** Refusals of product administration, in the words the person sees. Used by the routes. */
const REFUSALS: Record<ProductErrorCode, { status: number; error: string }> = {
  signed_out: { status: 401, error: 'Inicia sesión para continuar' },
  session_changed: { status: 409, error: 'Cambió la sesión. Vuelve a iniciar sesión con tu cuenta y recarga la página.' },
  forbidden: { status: 403, error: 'Tu cuenta no puede administrar los productos.' },
  unsupported: { status: 403, error: 'Los productos no se administran en esta instalación.' },
  inconsistent: {
    status: 403,
    error: 'La administración de productos no está disponible. Avisa a quien administra el sistema.',
  },
  unavailable: { status: 503, error: 'No se pudo comprobar tu permiso' },
  cross_origin: { status: 403, error: 'Esta solicitud no viene de esta aplicación.' },
  invalid_request: { status: 400, error: 'Datos no válidos. Recarga la página y vuelve a intentar.' },
  invalid: { status: 400, error: 'Revisa los datos marcados. No se guardó nada.' },
  taken: { status: 409, error: 'Otro producto ya tiene ese dato. No se guardó nada.' },
  stale_version: { status: 409, error: 'Alguien cambió este producto después de que lo abriste. No se guardó nada.' },
  request_reused: { status: 409, error: 'Esta solicitud ya se usó para otro cambio. Cierra la ventana y vuelve a empezar.' },
  not_found: { status: 404, error: 'Este producto ya no existe.' },
  failed: { status: 500, error: 'No se pudo guardar' },
  // `error` comes from describeFileProblem.
  invalid_file: { status: 400, error: 'No se pudo leer el archivo.' },
  preview_unavailable: { status: 409, error: 'La revisión de este archivo venció o ya no es la última. Esta vez no se importó nada.' },
  preview_mismatch: { status: 409, error: 'Esta revisión no corresponde al archivo. No se importó nada.' },
  preview_stale: {
    status: 409,
    error: 'Alguien cambió productos de este archivo después de que lo revisaste. No se importó nada.',
  },
}

export interface Refusal {
  status: number
  body: ProductErrorBody
}

export const refusal = (code: ProductErrorCode, more: Partial<ProductErrorBody> = {}): Refusal => ({
  status: REFUSALS[code].status,
  body: { error: REFUSALS[code].error, code, ...more },
})

function readDetails(details: unknown): { code?: unknown; errors?: unknown; current?: unknown } {
  try {
    const read = JSON.parse(String(details))
    return typeof read === 'object' && read !== null ? read : {}
  } catch {
    return {}
  }
}

const isFieldError = (error: unknown): error is FieldError =>
  typeof (error as FieldError | null)?.field === 'string' && typeof (error as FieldError).code === 'string'

/**
 * What to answer when a product function refuses. The SQLSTATE and the `code`
 * in its details decide, never the HTTP status of PostgREST (it gives 500 to
 * some refusals). Null: not a refusal, so nobody knows whether it was saved.
 */
export function explainProductError(error: { code?: string; details?: unknown }): Refusal | null {
  const details = readDetails(error.details)
  const errors = Array.isArray(details.errors) ? details.errors.filter(isFieldError) : []
  switch (error.code) {
    case '42501':
      return refusal('forbidden')
    case 'PGRST202':
      return refusal('unsupported')
    case 'P0002':
      return refusal('not_found')
    case '22023':
      return details.code === 'invalid' && errors.length > 0 ? refusal('invalid', { errors }) : refusal('invalid_request')
    case '23505':
      return details.code === 'taken' && errors.length > 0 ? refusal('taken', { errors }) : null
    case '55000':
      switch (details.code) {
        case 'unsupported':
        case 'inconsistent':
        case 'request_reused':
        case 'preview_unavailable':
        case 'preview_mismatch':
        case 'preview_stale':
          return refusal(details.code)
        case 'stale_version':
          return details.current ? refusal('stale_version', { current: details.current as Product }) : null
      }
  }
  return null
}
