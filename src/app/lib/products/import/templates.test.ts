import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { EXAMPLES, TEMPLATES } from '../../../../../scripts/import-templates.ts'
import { readProductFile, type FileFormat } from './read.ts'

const folder = join(import.meta.dirname, '../../../../../public/plantillas')

describe('the templates', () => {
  for (const [file, build] of Object.entries(TEMPLATES)) {
    it(`${file} is the one the script writes`, () => {
      assert.ok(readFileSync(join(folder, file)).equals(build()), 'run node scripts/import-templates.ts')
    })

    it(`${file} goes through the real importer unchanged`, async () => {
      const rows = await readProductFile(file.split('.').pop() as FileFormat, readFileSync(join(folder, file)), 1000)
      assert.deepEqual(rows.map(({ row, values, problems }) => ({ row, values, problems })), EXAMPLES.slice(1).map(
        ([sku, name, barcode, active], index) => ({
          row: index + 2, values: { sku, name, barcode: barcode || null, active: active === 'sí' }, problems: [],
        })
      ))
      assert.deepEqual(rows.slice(0, 2).map(({ values }) => values.sku), ['000123', '123'])
    })
  }
})
