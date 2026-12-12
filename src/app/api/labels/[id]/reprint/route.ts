import { labelAction } from '@/app/lib/pieces/label-action'

export const POST = labelAction('reprint_stock_label', {
  failed: 'Error al reimprimir la etiqueta',
  conflict: 'La etiqueta está cancelada y no se puede reimprimir',
})
