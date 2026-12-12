import { labelAction } from '@/app/lib/pieces/label-action'

export const POST = labelAction('cancel_stock_label', {
  failed: 'Error al cancelar la etiqueta',
  conflict: 'La etiqueta ya fue escaneada y no se puede cancelar',
})
