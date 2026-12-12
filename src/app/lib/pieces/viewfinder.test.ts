import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isInFrame } from './viewfinder.ts'

const code = (centreX: number, centreY: number) => ({ x: centreX - 50, y: centreY - 50, width: 100, height: 100 })

test('an upright phone: the preview hides the top and bottom of the picture', () => {
  // 720x1280 in a 360x270 box: shown at half size, 540 of the 1280 lines.
  const isIn = (x: number, y: number) => isInFrame(code(x, y), { width: 720, height: 1280 }, { width: 360, height: 270 })
  assert.equal(isIn(360, 640), true)
  assert.equal(isIn(360, 150), false, 'above what the preview shows')
  assert.equal(isIn(360, 400), false, 'in the preview, above the white frame')
  assert.equal(isIn(360, 480), true, 'just inside the white frame')
  assert.equal(isIn(100, 640), false, 'left of the white frame')
  assert.equal(isIn(620, 640), false, 'right of the white frame')
})

test('a phone on its side: the preview hides the left and right', () => {
  const isIn = (x: number, y: number) => isInFrame(code(x, y), { width: 1280, height: 720 }, { width: 360, height: 270 })
  assert.equal(isIn(640, 360), true)
  assert.equal(isIn(100, 360), false)
  assert.equal(isIn(1180, 360), false)
  assert.equal(isIn(640, 100), false)
})
