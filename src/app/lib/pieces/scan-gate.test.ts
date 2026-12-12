import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createScanGate } from './scan-gate.ts'

test('a label held in front of the camera is one scan', () => {
  const gate = createScanGate()
  assert.deepEqual(gate.see([1], 0), [1])
  for (let now = 100; now < 5000; now += 100) assert.deepEqual(gate.see([1], now), [], String(now))
  assert.deepEqual(gate.see([1], 5000), [])
})

test('a short blur is not a new scan', () => {
  const gate = createScanGate()
  gate.see([1], 0)
  gate.see([], 700)
  assert.deepEqual(gate.see([1], 1499), [])
})

test('a label that left and came back is a new scan', () => {
  const gate = createScanGate()
  gate.see([1], 0)
  gate.see([], 700)
  assert.deepEqual(gate.see([1], 1500), [1])
  assert.deepEqual(gate.see([1], 1600), [])
})

test('labels are judged one by one', () => {
  const gate = createScanGate()
  assert.deepEqual(gate.see([1, 2], 0), [1, 2])
  assert.deepEqual(gate.see([1, 3], 1000), [3])
  assert.deepEqual(gate.see([1, 2], 2000), [2])
})

test('the same label read twice in one frame is one scan', () => {
  assert.deepEqual(createScanGate().see([1, 1], 0), [1])
})

test('closing an alert with the label still in view does not scan it again', () => {
  const gate = createScanGate()
  gate.see([1], 0)
  for (let now = 100; now <= 4000; now += 100) gate.hold([1], now)
  assert.deepEqual(gate.see([1], 4100), [])
})

test('a label that came into view during an alert is scanned when it closes', () => {
  const gate = createScanGate()
  gate.see([1], 0)
  for (let now = 100; now <= 4000; now += 100) gate.hold([2], now)
  assert.deepEqual(gate.see([2], 4100), [2])
})
