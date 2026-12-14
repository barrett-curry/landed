'use strict'

const test = require('node:test')
const assert = require('node:assert')
const { quoteCart } = require('../lib/quote')

const BOOTS = { code: '6403.91.60', path: [], description: 'For men', general: '8.5%', special: '', other: '20%', notes: [] }
const HONEY = { code: '0409.00.00', path: [], description: 'Natural honey', general: '1.9¢/kg', special: '', other: '6.6¢/kg', notes: [] }
const boots = { id: 'b', name: 'boots', origin: 'CN', price: 160, code: '6403.91.60' }
const honey = { id: 'h', name: 'honey', origin: 'AR', price: 9, kg: 0.5, code: '0409.00.00' }

test('duty is worked out per line and the fees once for the whole entry', () => {
  const quote = quoteCart([{ product: boots, line: BOOTS, quantity: 20 }, { product: honey, line: HONEY, quantity: 100 }], 'ocean')

  assert.deepStrictEqual(quote.lines.map((row) => [row.value, row.rate, row.duty]), [[3200, '8.5%', 272], [900, '1.9¢/kg', 0.95]])
  assert.strictEqual(quote.value, 4100)
  assert.strictEqual(quote.duty, 272.95)
  assert.deepStrictEqual(quote.fees.map((fee) => fee.amount), [34.58, 5.13])
  assert.strictEqual(quote.total, 312.66)
  assert.strictEqual(quote.landed, 4412.66)
  assert.strictEqual(quote.complete, true)
})

test('two small lines that together pass the informal limit pay the formal fee once', () => {
  const each = quoteCart([{ product: boots, line: BOOTS, quantity: 10 }], 'air')
  const both = quoteCart([{ product: boots, line: BOOTS, quantity: 10 }, { product: { ...boots, id: 'c' }, line: BOOTS, quantity: 10 }], 'air')
  assert.deepStrictEqual(each.fees.map((fee) => fee.amount), [2.77])
  assert.deepStrictEqual(both.fees.map((fee) => fee.amount), [34.58])
})

test('a line that cannot be priced is flagged and left out of the duty', () => {
  const noWeight = quoteCart([{ product: { ...honey, kg: null }, line: HONEY, quantity: 10 }, { product: { ...boots, code: null }, line: null, quantity: 1 }], 'air')
  assert.strictEqual(noWeight.complete, false)
  assert.strictEqual(noWeight.duty, 0)
  assert.match(noWeight.lines[0].note, /^kg is needed/)
  assert.match(noWeight.lines[1].note, /Not classified yet/)
  assert.strictEqual(noWeight.value, 250)
})

test('an empty cart costs nothing', () => {
  assert.deepStrictEqual(quoteCart([], 'air'), { mode: 'air', lines: [], complete: true, value: 0, duty: 0, fees: [], feeTotal: 0, total: 0, landed: 0 })
})
