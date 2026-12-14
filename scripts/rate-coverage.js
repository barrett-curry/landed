'use strict'

// Reads every rate of duty in the schedule and reports how many can be worked out.
// node scripts/rate-coverage.js

const fs = require('fs')
const path = require('path')
const { buildRateLines } = require('../lib/tariff')
const { parseRate, needsOf } = require('../lib/rates')

const lines = buildRateLines(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'hts.json'), 'utf8')))

for (const column of ['general', 'other']) {
  const kinds = {}
  const units = {}
  const unsupported = {}
  let asks = 0

  for (const line of lines) {
    const rate = parseRate(line[column])
    kinds[rate.kind] = (kinds[rate.kind] || 0) + 1
    for (const need of needsOf(rate)) units[need.key] = (units[need.key] || 0) + 1
    if (needsOf(rate).length) asks++
    if (rate.kind === 'unsupported') {
      const shape = rate.text.replace(/\d+(\.\d+)?/g, 'N') || '(blank)'
      unsupported[shape] = (unsupported[shape] || 0) + 1
    }
  }

  const supported = lines.length - (kinds.unsupported || 0)
  console.log(`\n${column === 'general' ? 'General' : 'Column 2'} rates, ${lines.length} lines`)
  for (const kind of ['free', 'ad_valorem', 'specific', 'compound', 'unsupported']) {
    console.log(`  ${kind.padEnd(12)} ${String(kinds[kind] || 0).padStart(6)}  ${(((kinds[kind] || 0) / lines.length) * 100).toFixed(1)}%`)
  }
  console.log(`  can be worked out: ${supported} of ${lines.length} (${((supported / lines.length) * 100).toFixed(1)}%)`)
  console.log(`  need a question answered first: ${asks} lines`)
  console.log(`  what they ask for: ${Object.entries(units).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([unit, n]) => `${unit} ${n}`).join(', ')}`)
  console.log('  most common unsupported:')
  for (const [shape, n] of Object.entries(unsupported).sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`    ${String(n).padStart(4)}  ${shape.slice(0, 90)}`)
}
