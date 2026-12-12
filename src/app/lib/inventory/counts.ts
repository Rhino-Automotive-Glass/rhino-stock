import type { InventoryItem } from '@/types/inventory'

// Counting is blind: people see only the count they entered themselves. Whoever
// can confirm a row sees both, to compare them.
export function hideOtherCounts(
  item: InventoryItem,
  email: string,
  canConfirm: boolean
): InventoryItem {
  if (canConfirm) return item

  return {
    ...item,
    unidades: item.contado_por === email ? item.unidades : null,
    unidades_2: item.contado_por_2 === email ? item.unidades_2 : null,
  }
}
