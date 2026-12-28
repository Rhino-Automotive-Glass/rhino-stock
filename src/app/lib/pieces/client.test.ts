import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getJson, postJson } from './client.ts'

const SESSION_ENDED = 'Tu sesión terminó. Inicia sesión y vuelve a intentar.'
const answer = (body: unknown, status = 200) => async () => Response.json(body, { status })

test('a JSON answer is the value', async () => {
  let sent: RequestInit | undefined
  const result = await postJson('/api/x', { a: 1 }, async (_url, init) => {
    sent = init
    return Response.json({ b: 2 }, { status: 201 })
  })
  assert.deepEqual(result, { ok: true, value: { b: 2 } })
  assert.equal(sent?.method, 'POST')
  assert.equal(sent?.body, '{"a":1}')
})

test('no connection can be retried', async () => {
  const result = await postJson('/api/x', {}, async () => { throw new TypeError('Failed to fetch') })
  assert.deepEqual(result, { ok: false, retry: true, message: 'Sin conexión' })
})

test('a server that never answers counts as no connection', async () => {
  const result = await postJson('/api/x', {}, (_url, init) =>
    new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))), 20)
  assert.deepEqual(result, { ok: false, retry: true, message: 'Sin conexión' })
})

test('a connection that drops in the middle of the answer can be retried', async () => {
  const cut = new ReadableStream({ start: (stream) => stream.error(new TypeError('terminated')) })
  const result = await postJson('/api/x', {}, async () =>
    new Response(cut, { headers: { 'content-type': 'application/json' } }))
  assert.deepEqual(result, { ok: false, retry: true, message: 'Sin conexión' })
})

test('a server error can be retried', async () => {
  assert.deepEqual(await postJson('/api/x', {}, answer({ error: 'Error al guardar' }, 500)),
    { ok: false, retry: true, message: 'Error al guardar', body: { error: 'Error al guardar' } })
  assert.deepEqual(await postJson('/api/x', {}, async () => new Response('<html>', { status: 503 })),
    { ok: false, retry: true, message: 'El servidor no respondió', body: null })
})

test('a login page is an ended session, never a success', async () => {
  const redirected = new Response('{}', { headers: { 'content-type': 'application/json' } })
  Object.defineProperty(redirected, 'redirected', { value: true })
  const loginPage = new Response('<!DOCTYPE html>', { headers: { 'content-type': 'text/html' } })
  const ended = { ok: false, retry: false, message: SESSION_ENDED }
  for (const response of [redirected, Response.json({ error: 'x' }, { status: 401 })]) {
    assert.deepEqual(await postJson('/api/x', {}, async () => response), ended)
  }
  // A page that nobody was sent to: it may not be the login page.
  assert.deepEqual(await postJson('/api/x', {}, async () => loginPage), { ...ended, isUnclear: true })
})

test('a refusal keeps the message of the server and is not retried', async () => {
  assert.deepEqual(await postJson('/api/x', {}, answer({ error: 'No tienes permiso' }, 403)),
    { ok: false, retry: false, message: 'No tienes permiso', body: { error: 'No tienes permiso' } })
})

test('getJson follows the same rules', async () => {
  assert.deepEqual(await getJson('/api/x', answer({ a: 1 })), { ok: true, value: { a: 1 } })
  assert.deepEqual(await getJson('/api/x', answer({ error: 'Esta etiqueta no existe' }, 404)),
    { ok: false, retry: false, message: 'Esta etiqueta no existe', body: { error: 'Esta etiqueta no existe' } })
})

test('a refusal hands back everything the server said', async () => {
  const body = { error: 'No se registró', pieces: [{ id: 1 }] }
  assert.deepEqual(await postJson('/api/x', {}, answer(body, 409)),
    { ok: false, retry: false, message: 'No se registró', body })
})
