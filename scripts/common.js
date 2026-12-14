'use strict'

// What the evaluation scripts share: where the product sets are, and how the command line is read.

const fs = require('fs')
const path = require('path')

const EVAL = path.join(__dirname, '..', 'eval')

// The value that follows --name on the command line, or the fallback.
function option(name, fallback) {
  const at = process.argv.indexOf(`--${name}`)
  return at === -1 ? fallback : process.argv[at + 1]
}

// The test products, each marked with the set it came from.
//   all                     the 48 everyday products
//   development, held-out   one half of them
//   hard                    the 16 hard products
//   everything              all 64
function loadCases(which = 'everything') {
  const read = (file, set) => JSON.parse(fs.readFileSync(path.join(EVAL, file), 'utf8')).map((item) => ({ ...item, set }))
  if (which === 'hard') return read('hard.json', 'hard')
  const everyday = [...read('products.json', 'development'), ...read('held-out.json', 'held-out')]
  if (which === 'everything') return [...everyday, ...read('hard.json', 'hard')]
  return which === 'all' ? everyday : everyday.filter((item) => item.set === which)
}

module.exports = { EVAL, option, loadCases }
