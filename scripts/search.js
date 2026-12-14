'use strict'

// Runs one semantic search against the tariff schedule from the command line.
// node scripts/search.js "men's leather hiking boots"

require('../lib/env')

const { searchTariff } = require('../lib/tariff-search')
const { closeDb } = require('../lib/db')

async function main() {
  const query = process.argv.slice(2).join(' ')
  if (!query) return console.log('Usage: npm run search -- "a description of the product"')

  const results = await searchTariff(query, { limit: 8 })
  for (const line of results) {
    console.log(`${line.score.toFixed(3)}  ${line.code}  ${line.general.padEnd(14)} ${[...line.path, line.description].join(' > ').slice(0, 150)}`)
  }
}

main()
  .catch((error) => { console.error(error.message); process.exitCode = 1 })
  .finally(closeDb)
