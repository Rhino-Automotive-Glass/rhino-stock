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
  const { id, unidades, updated_at } = await created.json()
  assert.equal(unidades, 5)
  const path = '/api/inventory/' + id
  try {
    const second = await editor(path, patch({ unidades_2: 6, updated_at }))
    assert.equal(second.status, 200)
    const row = await second.json()
    assert.deepEqual([row.unidades, row.unidades_2], [null, 6])
    const hidden = (await (await viewer('/api/inventory')).json()).find((item: { id: string }) => item.id === id)
    assert.deepEqual([hidden.unidades, hidden.unidades_2], [null, null])
    assert.equal((await admin(path, patch({ confirmado_por: true }))).status, 400)
    const stale = await admin(path, patch({ confirmado_por: true, updated_at }))
    assert.equal(stale.status, 409)
    const { current } = await stale.json()
    assert.deepEqual([current.unidades_2, current.confirmado_por], [6, null])
    const staleEdit = await editor(path, patch({ unidades_2: 8, updated_at }))
    assert.equal(staleEdit.status, 409)
    assert.equal((await staleEdit.json()).current.unidades, null)
    const approved = await (await admin(path, patch({ confirmado_por: true, updated_at: current.updated_at }))).json()
    assert.deepEqual([approved.unidades, approved.unidades_2, approved.confirmado_por], [5, 6, 'admin@example.test'])
    assert.equal((await editor(path, patch({ unidades_2: 7, updated_at: approved.updated_at }))).status, 403)
  } finally {
    assert.equal((await admin(path, { method: 'DELETE' })).status, 200)
  }
})
