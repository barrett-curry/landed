'use strict'

const test = require('node:test')
const assert = require('node:assert')
const { buildRateLines, embeddingText, formatCode } = require('../lib/tariff')

const row = (htsno, indent, description, extra = {}) => ({
  chapter: 64, htsno, indent: String(indent), description, superior: null,
  units: [], general: '', special: '', other: '', footnotes: [], ...extra
})

const ROWS = [
  row('6403', 0, 'Footwear with outer soles of rubber and uppers of leather:'),
  row('', 1, 'Other footwear:', { superior: 'true' }),
  row('6403.91', 2, 'Covering the ankle:'),
  row('6403.91.60', 3, 'For men, youths and boys', { general: '8.5%', special: 'Free (AU,BH, CL,CO)', other: '20%', footnotes: [{ value: 'See 9903.88.15. ' }] }),
  row('6403.91.60.10', 4, 'Work footwear (338)', { units: ['prs.'] }),
  row('', 4, 'Other:', { superior: 'true' }),
  row('6403.91.60.30', 5, 'With pigskin uppers', { units: ['prs.'] }),
  row('6403.91.60.40', 5, 'Other', { units: ['prs.'] }),
  row('6403.91.90', 3, 'For other persons', { general: '10%', other: '20%' }),
  row('6403.99', 2, 'Other:'),
  row('6403.99.20.00', 3, 'Made on a base of wood', { general: 'Free', other: '33 1/3%', units: ['prs.'] })
]

test('one record per row that carries a duty rate', () => {
  const lines = buildRateLines(ROWS)
  assert.deepStrictEqual(lines.map((l) => l.code), ['6403.91.60', '6403.91.90', '6403.99.20'])
})

test('each record carries the chain of descriptions above it, without trailing colons', () => {
  const [men] = buildRateLines(ROWS)
  assert.deepStrictEqual(men.path, ['Footwear with outer soles of rubber and uppers of leather', 'Other footwear', 'Covering the ankle'])
  assert.strictEqual(men.description, 'For men, youths and boys')
  assert.strictEqual(men.heading, '6403')
  assert.strictEqual(men.chapter, 64)
})

test('statistical breakouts attach to their rate line and stop at the next one', () => {
  const [men, others, wood] = buildRateLines(ROWS)
  assert.deepStrictEqual(men.statistical.map((s) => [s.htsno, s.description]), [
    ['6403.91.60.10', 'Work footwear'],
    ['6403.91.60.30', 'With pigskin uppers'],
    ['6403.91.60.40', 'Other']
  ])
  assert.deepStrictEqual(others.statistical, [])
  assert.deepStrictEqual(wood.statistical, [])
})

test('rates, units and notes are tidied', () => {
  const [men, , wood] = buildRateLines(ROWS)
  assert.strictEqual(men.special, 'Free (AU,BH,CL,CO)')
  assert.deepStrictEqual(men.units, ['prs.'], 'units come from the breakouts when the rate line has none')
  assert.deepStrictEqual(men.notes, ['See 9903.88.15.'])
  assert.deepStrictEqual(wood.units, ['prs.'])
})

test('a path does not leak from one branch into the next', () => {
  const wood = buildRateLines(ROWS)[2]
  assert.deepStrictEqual(wood.path, ['Footwear with outer soles of rubber and uppers of leather', 'Other footwear', 'Other'])
})

test('the embedded text is the chain plus what the line covers', () => {
  const [men] = buildRateLines(ROWS)
  assert.strictEqual(embeddingText(men),
    'Footwear with outer soles of rubber and uppers of leather > Other footwear > Covering the ankle > For men, youths and boys. ' +
    'Covers: Work footwear; With pigskin uppers')
})

test('a breakout row with a blank rate is not a rate line', () => {
  const lines = buildRateLines([
    row('2825.60.00', 1, 'Germanium oxides and zirconium dioxide', { general: '3.7%' }),
    row('2825.60.00.10', 2, 'Germanium dioxide', { general: ' ' }),
    row('2825.60.00.20', 2, 'Zirconium dioxide', { general: '\n' })
  ])
  assert.strictEqual(lines.length, 1)
  assert.deepStrictEqual(lines[0].statistical.map((s) => s.description), ['Germanium dioxide', 'Zirconium dioxide'])
})

test('a very long heading is cut before the specific end of the chain is', () => {
  const lines = buildRateLines([
    row('4202', 0, 'Trunks, suitcases, vanity cases '.repeat(60)),
    row('4202.21', 1, 'Handbags with outer surface of leather:'),
    row('4202.21.90', 2, 'Valued over $20 each', { general: '9%' })
  ])
  const text = embeddingText(lines[0])
  assert.ok(text.length <= 900)
  assert.match(text, /Handbags with outer surface of leather > Valued over \$20 each$/)
})

test('codes are formatted to eight digits', () => {
  assert.strictEqual(formatCode('0101.30.00.00'), '0101.30.00')
  assert.strictEqual(formatCode('6403.91.60'), '6403.91.60')
})
