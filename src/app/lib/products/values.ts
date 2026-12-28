import type { FieldError, Product, ProductLimits } from '@/types/products'

/**
 * The values of a product as a person types them. The rules are the database's
 * (`private.stock_product_plan`), for a single change and for a file alike:
 * nothing here decides whether a value is valid.
 */

/** As the database does it: only ordinary spaces, only at the ends. */
export const trimSpaces = (text: string) => text.replace(/^ +| +$/g, '')

/**
 * Text that PostgreSQL can store. Whatever fails this never reaches it: the
 * answer would be an error about encoding, not about the product.
 */
export const isStorable = (text: string) => !text.includes('\0') && text.isWellFormed()

export interface TypedValues {
  name: string
  barcode: string
}
export type ClearedField = keyof TypedValues

const FIELDS = ['name', 'barcode'] as const
const valueOf = (product: Product, field: ClearedField) => product[field] ?? ''

/** What saving this would erase: a name or a barcode that the product has now. */
export const clearedFields = (product: Product, typed: TypedValues): ClearedField[] =>
  FIELDS.filter((field) => valueOf(product, field) !== '' && trimSpaces(typed[field]) === '')

export const isChanged = (product: Product, typed: TypedValues) =>
  FIELDS.some((field) => trimSpaces(typed[field]) !== valueOf(product, field))

/**
 * After somebody else's change: what this person wrote stays, and what they
 * had not touched takes the current value, so that saving again does not undo
 * the other change by accident.
 */
export function keepTyped(opened: Product, typed: TypedValues, current: Product): TypedValues {
  const keep = (field: ClearedField) =>
    trimSpaces(typed[field]) === valueOf(opened, field) ? valueOf(current, field) : typed[field]
  return { name: keep('name'), barcode: keep('barcode') }
}

const LENGTHS: Record<string, keyof ProductLimits> = { sku: 'sku_length', name: 'name_length', barcode: 'barcode_length' }

/** What is wrong with a field and how to fix it. */
export function describeFieldError(error: FieldError, limits: ProductLimits): string {
  switch (error.code) {
    case 'required':
      return error.field === 'sku' ? 'Escribe el código del producto.' : 'Falta este dato.'
    case 'too_long':
      return `Escribe hasta ${limits[LENGTHS[error.field]] ?? ''} caracteres.`
    case 'invalid_characters':
      return 'Tiene espacios especiales o caracteres que no se ven. Bórralo y escríbelo a mano, sin copiar y pegar.'
    case 'taken':
      return error.field === 'sku'
        ? `Ya existe el producto ${error.sku}. Las mayúsculas y minúsculas no hacen un código distinto.`
        : `Ese código de barras ya es del producto ${error.sku}.`
    default:
      return 'Revisa este dato.'
  }
}
