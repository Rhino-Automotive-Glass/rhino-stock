// What a build of the app emitted, and whether it holds a given text. Used on
// finished output only: `next build`, or `next dev` after its server stopped.
//
// Only EMITTED is read: `static` is what browsers get, `server` what the
// server runs. Turbopack's cache, traces and logs are working files that come
// and go. Every filesystem error is thrown, and output without files fails:
// "nothing found" always means that files were read.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

export const EMITTED = ['static', 'server'] as const

/** Every file under a directory. Throws when it is missing, empty, or holds anything but files and directories. */
export function filesUnder(dir: string): string[] {
  const files: string[] = []
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) files.push(path)
      else throw new Error(`unexpected kind of file in the build output: ${path}`)
    }
  }
  walk(dir)
  if (files.length === 0) throw new Error(`no files in ${dir}: nothing was checked`)
  return files
}

/** For each named text, the emitted files that hold it, relative to the build directory. */
export function findInOutput(buildDir: string, texts: Record<string, string>): Record<string, string[]> {
  const needles = Object.entries(texts)
  for (const [name, text] of needles) if (text.length < 8) throw new Error(`${name}: too short to look for`)
  const found: Record<string, string[]> = Object.fromEntries(needles.map(([name]) => [name, []]))
  for (const part of EMITTED) {
    for (const file of filesUnder(join(buildDir, part))) {
      const content = readFileSync(file)
      for (const [name, text] of needles) if (content.includes(text)) found[name].push(relative(buildDir, file))
    }
  }
  return found
}

/**
 * The browser files hold every one of the app's own settings, and no emitted
 * file holds a foreign one. Messages give names and files, never the values.
 */
export function assertOnlyOwn(buildDir: string, own: Record<string, string>, foreign: Record<string, string>) {
  assert.ok(Object.keys(own).length > 0 && Object.keys(foreign).length > 0, 'nothing to look for')
  for (const [name, files] of Object.entries(findInOutput(buildDir, own))) {
    assert.ok(files.some((file) => file.startsWith('static/')), `${buildDir}: its own ${name} is in no browser file`)
  }
  for (const [name, files] of Object.entries(findInOutput(buildDir, foreign))) {
    assert.ok(files.length === 0, `${buildDir}: foreign ${name} in ${files.join(', ')}`)
  }
}
