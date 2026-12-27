import assert from 'node:assert/strict'
import { test } from 'node:test'
import { signIn } from './session.ts'
import { PRODUCT, asRole, resetRacks, sql } from './fixtures.ts'

test('rack and blind manual inventory include records beyond the first 1,000', async () => {
  resetRacks()
  try {
    asRole('admin', `DO $$ BEGIN
      FOR i IN 1..1001 LOOP
        PERFORM public.register_stock_piece('${PRODUCT.id}', 'A14', gen_random_uuid(), gen_random_uuid());
      END LOOP;
    END $$`)
    sql(`INSERT INTO public.product_stock (etiquetado, ubicacion, unidades, etiquetado_por, ubicado_por, contado_por)
         SELECT 'VOLUME-' || i, 'A14', 1, 'admin@example.test', 'admin@example.test', 'admin@example.test'
         FROM generate_series(1,1001) i`)
    const admin = await signIn('admin')
    const viewer = await signIn('viewer')
    const rackId = sql("SELECT id FROM public.stock_racks WHERE name = 'A14'")
    const rack = await (await admin('/api/racks/' + rackId)).json()
    const product = rack.products.find((p: { etiquetado: string }) => p.etiquetado === PRODUCT.code)
    assert.equal(new Set(product.pieces).size, 1001)
    assert.equal(rack.products.length, 1002)
    const manual = await (await viewer('/api/inventory')).json()
    assert.equal(new Set(manual.map((item: { id: string }) => item.id)).size, 1002)
    assert.ok(manual.every((item: { unidades: number | null }) => item.unidades === null))
  } finally {
    sql("DELETE FROM public.product_stock WHERE etiquetado LIKE 'VOLUME-%'")
    resetRacks()
  }
})
