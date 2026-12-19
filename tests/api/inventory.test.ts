import assert from 'node:assert/strict'
import { test } from 'node:test'
import { post, signIn } from './session.ts'

test('manual writes return only the counts the caller is allowed to see', async () => {
  const editor = await signIn('editor')
  const admin = await signIn('admin')
  const viewer = await signIn('viewer')
  const patch = (body: object) => ({ ...post(body), method: 'PATCH' })
  const created = await admin('/api/inventory', post({ etiquetado: 'TEST', ubicacion: 'A14', unidades: 5 }))
  assert.equal(created.status, 201)
  const { id, unidades } = await created.json()
  assert.equal(unidades, 5)
  const path = '/api/inventory/' + id
  try {
    const second = await editor(path, patch({ unidades_2: 6 }))
    assert.equal(second.status, 200)
    const row = await second.json()
    assert.deepEqual([row.unidades, row.unidades_2], [null, 6])
    const hidden = (await (await viewer('/api/inventory')).json()).find((item: { id: string }) => item.id === id)
    assert.deepEqual([hidden.unidades, hidden.unidades_2], [null, null])
    const approved = await (await admin(path, patch({ confirmado_por: true }))).json()
    assert.deepEqual([approved.unidades, approved.unidades_2, approved.confirmado_por], [5, 6, 'admin@example.test'])
    assert.equal((await editor(path, patch({ unidades_2: 7 }))).status, 403)
  } finally {
    assert.equal((await admin(path, { method: 'DELETE' })).status, 200)
  }
})
