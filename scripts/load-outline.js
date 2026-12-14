'use strict'

// Loads the whole schedule into MongoDB as a tree, one document per row, so it can be walked level by level.
// node scripts/load-outline.js

require('../lib/env')

const fs = require('fs')
const path = require('path')
const { buildOutline } = require('../lib/tariff')
const { outlineCollection, closeDb } = require('../lib/db')
const { chunk } = require('../lib/pool')

const SOURCE = path.join(__dirname, '..', 'data', 'hts.json')

async function main() {
  const nodes = buildOutline(JSON.parse(fs.readFileSync(SOURCE, 'utf8')))
  const headings = nodes.filter((node) => node.indent === 0).length
  const deepest = Math.max(...nodes.map((node) => node.indent))
  console.log(`${nodes.length} rows, ${headings} headings, up to ${deepest + 1} levels deep`)

  const collection = await outlineCollection()
  await collection.deleteMany({})
  for (const batch of chunk(nodes, 2000)) await collection.insertMany(batch)

  await collection.createIndex({ id: 1 }, { unique: true })
  await collection.createIndex({ parent: 1, id: 1 })
  await collection.createIndex({ heading: 1, indent: 1 })
  console.log(`Loaded the outline into ${collection.collectionName}.`)
}

main()
  .catch((error) => { console.error(error.message); process.exitCode = 1 })
  .finally(closeDb)
