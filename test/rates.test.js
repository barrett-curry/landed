'use strict'

const test = require('node:test')
const assert = require('node:assert')
const { parseRate, computeDuty, needsOf } = require('../lib/rates')

test('free and plain percentages', () => {
  assert.strictEqual(parseRate('Free').kind, 'free')
  assert.deepStrictEqual(parseRate('8.5%').terms, [{ type: 'percent', percent: 8.5 }])
  assert.strictEqual(parseRate('6.5% ').kind, 'ad_valorem')
})

test('a percentage written with a fraction', () => {
  const rate = parseRate('33 1/3%')
  assert.strictEqual(rate.kind, 'ad_valorem')
  assert.ok(Math.abs(rate.terms[0].percent - 33.3333) < 0.001)
})

test('cents and dollars are both read as dollars', () => {
  assert.deepStrictEqual(parseRate('1¢/kg').terms, [{ type: 'specific', dollars: 0.01, per: 1, unit: 'kg' }])
  assert.deepStrictEqual(parseRate('$1.035/kg').terms, [{ type: 'specific', dollars: 1.035, per: 1, unit: 'kg' }])
  assert.deepStrictEqual(parseRate('0.9¢ each').terms, [{ type: 'specific', dollars: 0.009, per: 1, unit: 'item' }])
  assert.deepStrictEqual(parseRate('68¢/head').terms, [{ type: 'specific', dollars: 0.68, per: 1, unit: 'item' }])
})

test('units that stand for a quantity of something else', () => {
  assert.deepStrictEqual(parseRate('2.8¢/doz.').terms[0], { type: 'specific', dollars: 0.028, per: 12, unit: 'item' })
  assert.deepStrictEqual(parseRate('$3/t').terms[0], { type: 'specific', dollars: 3, per: 1000, unit: 'kg' })
  assert.deepStrictEqual(parseRate('37.5¢/pr. + 20%').terms[0], { type: 'specific', dollars: 0.375, per: 1, unit: 'pair' })
})

test('a rate with both parts is compound, with or without a space after the plus', () => {
  assert.strictEqual(parseRate('$1.035/kg + 17%').kind, 'compound')
  assert.strictEqual(parseRate('4.4¢/kg +5.5%').kind, 'compound')
  assert.deepStrictEqual(needsOf(parseRate('46.3¢/kg + 14.9%')).map((n) => n.key), ['kg'])
})

test('a rate on part of the goods is read, and asks about that part', () => {
  const drained = parseRate('4.4¢/kg on drained weight')
  assert.deepStrictEqual(drained.terms, [{ type: 'specific', dollars: 0.044, per: 1, unit: 'kg', of: 'drained weight' }])
  assert.deepStrictEqual(needsOf(drained), [{ key: 'kg (drained weight)', kind: 'quantity', unit: 'kg', ask: 'How many kilograms (drained weight) are in the shipment?' }])

  assert.deepStrictEqual(needsOf(parseRate('6¢/clean kg')).map((n) => n.key), ['kg (clean weight)'])
  assert.deepStrictEqual(needsOf(parseRate('3.9% on the value of the lead content')), [{ key: 'value of the lead content', kind: 'value', ask: 'What is the value in US dollars of the lead content?' }])
})

test('a watch rate asks for each part it is charged on, once', () => {
  const watch = parseRate('51¢ each + 6.25% on the case and strap, band or bracelet + 5.3% on the battery')
  assert.strictEqual(watch.kind, 'compound')
  assert.deepStrictEqual(needsOf(watch).map((n) => n.key), ['item', 'value of the case and strap, band or bracelet', 'value of the battery'])
})

test('rates that depend on something not modelled are left alone, never guessed', () => {
  for (const text of [
    'The rate applicable to each garment in the ensemble if separately entered',
    'See additional U.S. note 3',
    '3.6606¢/kg less 0.020668¢/kg for each degree under 100 degrees (and fractions of a degree in proportion) but not less than 3.143854¢/kg',
    'Free, under bond',
    ''
  ]) assert.strictEqual(parseRate(text).kind, 'unsupported', text)
})

test('duty on a percentage is that share of the value', () => {
  const result = computeDuty(parseRate('8.5%'), { value: 1000 })
  assert.strictEqual(result.duty, 85)
  assert.deepStrictEqual(result.steps, [{ label: '8.5% of $1,000.00', amount: 85 }])
})

test('free is zero, and needs nothing', () => {
  assert.deepStrictEqual(computeDuty(parseRate('Free'), { value: 500 }), { computable: true, duty: 0, steps: [], missing: [] })
})

test('a specific rate says what it is missing, with the question to ask', () => {
  const result = computeDuty(parseRate('1.9¢/kg'), { value: 500 })
  assert.strictEqual(result.computable, false)
  assert.strictEqual(result.reason, 'missing')
  assert.deepStrictEqual(result.missing, [{ key: 'kg', kind: 'quantity', unit: 'kg', ask: 'How many kilograms are in the shipment?' }])
  assert.strictEqual(result.duty, null)
})

test('a compound rate adds both parts: cents are not dollars', () => {
  const result = computeDuty(parseRate('$1.035/kg + 17%'), { value: 2000, measures: { kg: 100 } })
  assert.strictEqual(result.duty, 443.5)
  assert.deepStrictEqual(result.steps.map((s) => s.amount), [103.5, 340])

  const cents = computeDuty(parseRate('1.9¢/kg'), { value: 500, measures: { kg: 200 } })
  assert.strictEqual(cents.duty, 3.8)
})

test('a rate per dozen is charged on items', () => {
  assert.strictEqual(computeDuty(parseRate('2.8¢/doz.'), { value: 100, measures: { item: 240 } }).duty, 0.56)
})

test('once the parts are answered, a watch rate works out', () => {
  const watch = parseRate('51¢ each + 6.25% on the case + 5.3% on the battery')
  const result = computeDuty(watch, { value: 900, measures: { item: 10, 'value of the case': 400, 'value of the battery': 20 } })
  assert.strictEqual(result.duty, 31.16)
  assert.deepStrictEqual(result.steps.map((s) => s.amount), [5.1, 25, 1.06])
})

test('an unsupported rate is not computed', () => {
  const result = computeDuty(parseRate('See additional U.S. note 3'), { value: 100, measures: { kg: 10 } })
  assert.strictEqual(result.computable, false)
  assert.strictEqual(result.reason, 'unsupported')
})
