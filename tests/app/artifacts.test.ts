import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { assertOnlyOwn } from './artifacts.ts'

const root = mkdtempSync(join(tmpdir(), 'stock-artifacts-test-'))
after(() => rmSync(root, { recursive: true, force: true }))

const OWN = { origin: 'http://localhost:3201' }
const FOREIGN = { origin: 'http://localhost:3202', key: 'synthetic-foreign-key' }
let counter = 0
function output(files: Record<string, string>) {
  const dir = join(root, String(++counter))
  mkdirSync(dir)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return dir
}
const CLEAN = { 'static/chunks/a.js': `u="${OWN.origin}"`, 'server/app/page.js': 'x' }

test('clean output passes', () => assertOnlyOwn(output(CLEAN), OWN, FOREIGN))

test('one foreign setting fails, in browser or server files; the message has no value', () => {
  for (const file of ['static/chunks/deep/b.js', 'server/chunks/b.js']) {
    assert.throws(() => assertOnlyOwn(output({ ...CLEAN, [file]: `k="${FOREIGN.key}"` }), OWN, FOREIGN), (error: Error) => {
      assert.ok(error.message.includes(`foreign key in ${file}`))
      assert.ok(!error.message.includes(FOREIGN.key))
      return true
    })
  }
})

test('its own setting must be in a browser file', () => {
  assert.throws(() => assertOnlyOwn(output({ 'static/a.js': 'x', 'server/a.js': OWN.origin }), OWN, FOREIGN), /in no browser file/)
})

test('a missing or empty directory is an error, never a pass', () => {
  assert.throws(() => assertOnlyOwn(join(root, 'nothing'), OWN, FOREIGN), /ENOENT/)
  assert.throws(() => assertOnlyOwn(output({ 'static/a.js': OWN.origin }), OWN, FOREIGN), /ENOENT/)
  const dir = output({ 'static/a.js': OWN.origin })
  mkdirSync(join(dir, 'server', 'empty'), { recursive: true })
  assert.throws(() => assertOnlyOwn(dir, OWN, FOREIGN), /nothing was checked/)
})

test('anything it cannot read as a file is an error', () => {
  const dir = output(CLEAN)
  symlinkSync(join(root, 'gone'), join(dir, 'static', 'link.js'))
  assert.throws(() => assertOnlyOwn(dir, OWN, FOREIGN), /unexpected kind of file/)
})

test('working files outside static and server are not output', () => {
  assertOnlyOwn(output({ ...CLEAN, 'cache/turbopack/1.sst': FOREIGN.key }), OWN, FOREIGN)
})
