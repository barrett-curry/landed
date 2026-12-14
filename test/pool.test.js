'use strict'

const test = require('node:test')
const assert = require('node:assert')
const { inParallel, chunk } = require('../lib/pool')

test('results come back in the order of the items, whatever order they finish in', async () => {
  const out = await inParallel([30, 5, 15], 3, async (ms, i) => { await new Promise((r) => setTimeout(r, ms)); return i })
  assert.deepStrictEqual(out, [0, 1, 2])
})

test('never more than the limit running at once', async () => {
  let running = 0
  let peak = 0
  await inParallel(Array.from({ length: 12 }), 4, async () => {
    running++
    peak = Math.max(peak, running)
    await new Promise((r) => setTimeout(r, 5))
    running--
  })
  assert.strictEqual(peak, 4)
})

test('chunk splits a list and keeps the remainder', () => {
  assert.deepStrictEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]])
})
