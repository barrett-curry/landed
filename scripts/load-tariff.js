'use strict'

// Turns data/hts.json into one record per duty rate line, embeds each one, and loads them into MongoDB.
// node scripts/load-tariff.js            embeds on this machine
// node scripts/load-tariff.js cluster    embeds through the cluster endpoint, into its own collection

require('../lib/env')

const fs = require('fs')
const path = require('path')
const { Binary } = require('mongodb')
const { buildRateLines, embeddingText } = require('../lib/tariff')
const { embedder } = require('../lib/embeddings')
const { tariffCollection, closeDb } = require('../lib/db')
const { inParallel, chunk } = require('../lib/pool')

const SOURCE = path.join(__dirname, '..', 'data', 'hts.json')
const BATCH = 64

async function main() {
  const { provider, model, embedTexts, concurrency } = embedder(process.argv[2])
  const rows = JSON.parse(fs.readFileSync(SOURCE, 'utf8'))
  const lines = buildRateLines(rows)
  console.log(`${rows.length} rows in the schedule, ${lines.length} carry a duty rate`)
  console.log(`Embedding with ${model} (${provider}), ${concurrency} batch${concurrency === 1 ? '' : 'es'} at a time.`)

  const collection = await tariffCollection(provider)
  await collection.deleteMany({})

  const started = Date.now()
  let done = 0

  await inParallel(chunk(lines, BATCH), concurrency, async (batch) => {
    const texts = batch.map(embeddingText)
    const vectors = await embedTexts(texts)

    await collection.insertMany(batch.map((line, n) => ({
      ...line,
      text: texts[n],
      embedding: Binary.fromFloat32Array(new Float32Array(vectors[n]))
    })))

    done += batch.length
    if (Math.floor(done / (BATCH * 10)) > Math.floor((done - batch.length) / (BATCH * 10)) || done === lines.length) {
      console.log(`... ${done} of ${lines.length} (${Math.round((Date.now() - started) / 1000)}s)`)
    }
  })

  await collection.createIndex({ code: 1 }, { unique: true })
  console.log(`Loaded ${lines.length} tariff lines into ${collection.collectionName}.`)
}

main()
  .catch((error) => { console.error(error.message); process.exitCode = 1 })
  .finally(closeDb)
