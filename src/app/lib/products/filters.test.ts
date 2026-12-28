import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseProductFilters, productsHref } from './filters.ts'

const parse = (query: string) => parseProductFilters(Object.fromEntries(new URLSearchParams(query)))

test('nothing asked for is the whole catalog from its start', () => {
  assert.deepEqual(parse(''), { q: '', estado: 'todos', despues: null })
  assert.deepEqual(parse('q=%20&estado=borrados&despues='), { q: '', estado: 'todos', despues: null })
})

test('codes stay text, and an address cannot carry a zero byte', () => {
  assert.deepEqual(parse('q=%20000123%20&estado=inactivos&despues=000099'), { q: '000123', estado: 'inactivos', despues: '000099' })
  assert.equal(parse('q=A%00B').q, 'AB')
  assert.equal(parseProductFilters({ q: ['uno', 'dos'] }).q, 'uno')
})

test('an address says only what is not the default, and survives the round trip', () => {
  assert.equal(productsHref({}), '/productos')
  assert.equal(productsHref({ q: '', estado: 'todos', despues: null }), '/productos')
  const filters = { q: '100% & más+', estado: 'activos', despues: 'A/1?ñ' } as const
  assert.deepEqual(parse(productsHref(filters).split('?')[1]), filters)
})
