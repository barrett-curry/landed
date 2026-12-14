'use strict'

const test = require('node:test')
const assert = require('node:assert')
const { buildOutline } = require('../lib/tariff')

const row = (htsno, indent, description, extra = {}) => ({
  chapter: 64, htsno, indent: String(indent), description, superior: null,
  units: [], general: '', special: '', other: '', footnotes: [], ...extra
})

const ROWS = [
  row('6403', 0, 'Footwear with uppers of leather:'),
  row('', 1, 'Other footwear:', { superior: 'true' }),
  row('6403.91', 2, 'Covering the ankle:'),
  row('6403.91.60', 3, 'For men, youths and boys', { general: '8.5%' }),
  row('6403.91.60.10', 4, 'Work footwear', { units: ['prs.'] }),
  row('6403.91.90', 3, 'For other persons', { general: '10%' }),
  row('6403.99', 2, 'Other:'),
  row('6403.99.20.00', 4, 'Made on a base of wood', { general: 'Free' }),
  row('0409.00.00', 0, 'Natural honey', { chapter: 4, general: '1.9¢/kg' })
]

test('every row becomes a node that knows its parent and how many rows sit under it', () => {
  const nodes = buildOutline(ROWS)
  assert.strictEqual(nodes.length, ROWS.length)
  assert.deepStrictEqual(nodes.map((n) => n.parent), [null, 0, 1, 2, 3, 2, 1, 6, null])
  assert.deepStrictEqual(nodes.map((n) => n.children), [1, 2, 2, 1, 0, 0, 1, 0, 0])
})

test('a node carries the chain of descriptions and ids above it', () => {
  const men = buildOutline(ROWS)[3]
  assert.deepStrictEqual(men.path, ['Footwear with uppers of leather', 'Other footwear', 'Covering the ankle'])
  assert.deepStrictEqual(men.ancestors, [0, 1, 2])
  assert.strictEqual(men.heading, '6403')
})

test('a row that skips a level still hangs off the nearest row above it', () => {
  const wood = buildOutline(ROWS)[7]
  assert.strictEqual(wood.indent, 4)
  assert.strictEqual(wood.parent, 6)
})

test('rate lines name themselves, and the rows under them inherit that rate line', () => {
  const nodes = buildOutline(ROWS)
  assert.strictEqual(nodes[3].rateLine, '6403.91.60')
  assert.strictEqual(nodes[4].rateLine, '6403.91.60', 'a ten digit breakout takes the rate of the line above it')
  assert.strictEqual(nodes[2].rateLine, null, 'rows above the rate line have no rate yet')
})

test('a heading that is itself a tariff line is a tree of one', () => {
  const honey = buildOutline(ROWS)[8]
  assert.strictEqual(honey.parent, null)
  assert.strictEqual(honey.heading, '0409')
  assert.strictEqual(honey.rateLine, '0409.00.00')
  assert.strictEqual(honey.children, 0)
})
