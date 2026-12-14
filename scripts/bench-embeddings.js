'use strict'

// Times each embedding model on the same sample of tariff lines, embedding only, no database.
// The remote model is timed again with several batches in flight at once.
// node scripts/bench-embeddings.js

require('../lib/env')

const fs = require('fs')
const path = require('path')
const { buildRateLines, embeddingText } = require('../lib/tariff')
const { embedder } = require('../lib/embeddings')
const { inParallel, chunk } = require('../lib/pool')

const SOURCE = path.join(__dirname, '..', 'data', 'hts.json')
const SAMPLE = 2048
const BATCH = 64
const QUERIES = ['footwear with leather uppers covering the ankle', 'roasted coffee, not decaffeinated', 'smartphones', 'cotton t-shirts, knitted', 'lithium-ion batteries']

const hasCluster = Boolean(process.env.CLUSTER_BASE_URL && process.env.CLUSTER_API_KEY)
const PROVIDERS = hasCluster ? ['local', 'cluster'] : ['local']
const PARALLEL = [4, 8, 16]

async function bench(provider, texts, concurrency = 1) {
  const { model, embedTexts, embedQuery } = embedder(provider)

  // The first call pays for loading the model or opening the connection, so it is timed on its own.
  let started = Date.now()
  const [first] = await embedTexts(['warm up'])
  const warmMs = Date.now() - started

  started = Date.now()
  await inParallel(chunk(texts, BATCH), concurrency, (batch) => embedTexts(batch))
  const bulkMs = Date.now() - started

  started = Date.now()
  for (let round = 0; round < 4; round++) for (const query of QUERIES) await embedQuery(query)
  const queryMs = (Date.now() - started) / (QUERIES.length * 4)

  return { model, concurrency, dimensions: first.length, warmMs, bulkMs, perSecond: Math.round(texts.length / (bulkMs / 1000)), queryMs: Math.round(queryMs) }
}

async function main() {
  const lines = buildRateLines(JSON.parse(fs.readFileSync(SOURCE, 'utf8')))
  const step = Math.floor(lines.length / SAMPLE)
  const texts = lines.filter((_, i) => i % step === 0).slice(0, SAMPLE).map(embeddingText)
  console.log(`${texts.length} tariff lines, in batches of ${BATCH}\n`)

  // The local model is one process on one machine, so only the remote one is tried in parallel.
  const plans = PROVIDERS.flatMap((provider) => (provider === 'cluster' ? [1, ...PARALLEL] : [1]).map((concurrency) => ({ provider, concurrency })))

  const results = []
  for (const { provider, concurrency } of plans) {
    try {
      results.push(await bench(provider, texts, concurrency))
    } catch (error) {
      console.log(`${provider} with ${concurrency} at a time failed: ${error.message}`)
    }
  }

  console.log('model'.padEnd(28) + 'size'.padEnd(8) + 'at once'.padEnd(10) + `${texts.length} lines`.padEnd(13) + 'lines/sec'.padEnd(12) + 'whole schedule'.padEnd(17) + 'one query')
  for (const r of results) {
    console.log(r.model.padEnd(28) + String(r.dimensions).padEnd(8) + String(r.concurrency).padEnd(10) + `${(r.bulkMs / 1000).toFixed(1)}s`.padEnd(13) +
      String(r.perSecond).padEnd(12) + `${Math.round(lines.length / r.perSecond)}s`.padEnd(17) + `${r.queryMs}ms`)
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1 })
