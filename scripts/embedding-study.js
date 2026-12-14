'use strict'

// Compares embedding models on the tariff schedule: how fast each embeds it, and how often the
// right line, and the right heading, comes back for products with known codes.
// Vectors are cached in data/vectors and searched exactly in memory, so no database index is needed
// and any number of models can be compared. Each model is also scored with its vectors cut short,
// to see how much accuracy survives at a fraction of the storage.
// node scripts/embedding-study.js              every model
// node scripts/embedding-study.js Qwen3        only models whose name contains "Qwen3"

require('../lib/env')

const fs = require('fs')
const path = require('path')
const { buildRateLines, embeddingText } = require('../lib/tariff')
const { embedLocal, embedCluster, promptsFor } = require('../lib/embeddings')
const { inParallel, chunk } = require('../lib/pool')
const { rankOf, headingRankOf, summarize } = require('../lib/eval')

const SOURCE = path.join(__dirname, '..', 'data', 'hts.json')
const CACHE = path.join(__dirname, '..', 'data', 'vectors')
const PRODUCTS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'eval', 'products.json'), 'utf8'))
const OUT = path.join(__dirname, '..', 'eval', 'embedding-study.json')
const BATCH = 64
const DEPTH = 20
const SHORTER = [2048, 1024, 512, 256, 128]

const MODELS = [
  { name: 'all-MiniLM-L6-v2', where: 'laptop', concurrency: 1, embed: (texts) => embedLocal(texts) },
  { name: 'EmbeddingGemma-2', where: 'cluster', concurrency: 8 },
  { name: 'Qwen3-Embedding-0.6B', where: 'cluster', concurrency: 8 },
  { name: 'Qwen3-Embedding-4B', where: 'cluster', concurrency: 8 },
  { name: 'Qwen3-Embedding-8B', where: 'cluster', concurrency: 8 }
].map((model) => ({ embed: (texts) => embedCluster(texts, model.name), ...promptsFor(model.name), ...model }))

function normalize(vector) {
  const length = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0)) || 1
  return Float32Array.from(vector, (x) => x / length)
}

// Embeds every line once and keeps the result on disk as one flat block of 32 bit floats.
async function documentVectors(model, texts) {
  const file = path.join(CACHE, `${model.name}.bin`)
  const meta = path.join(CACHE, `${model.name}.json`)

  if (fs.existsSync(file) && fs.existsSync(meta)) {
    const info = JSON.parse(fs.readFileSync(meta, 'utf8'))
    if (info.count === texts.length) {
      const buffer = fs.readFileSync(file)
      return { ...info, cached: true, vectors: new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4) }
    }
  }

  const started = Date.now()
  const batches = await inParallel(chunk(texts, BATCH), model.concurrency, (batch) => model.embed(batch.map((t) => model.documentPrefix + t)))
  const seconds = (Date.now() - started) / 1000

  const rows = batches.flat()
  const dimensions = rows[0].length
  const vectors = new Float32Array(rows.length * dimensions)
  rows.forEach((row, i) => vectors.set(normalize(row), i * dimensions))

  const info = { count: rows.length, dimensions, seconds: Math.round(seconds * 10) / 10, perSecond: Math.round(rows.length / seconds) }
  fs.mkdirSync(CACHE, { recursive: true })
  fs.writeFileSync(file, Buffer.from(vectors.buffer))
  fs.writeFileSync(meta, JSON.stringify(info))
  return { ...info, cached: false, vectors }
}

// Exact search: the cosine score of every line against the query, then the best few.
// keep is how many numbers of each vector to use. Using fewer than all of them is the same as
// having stored shorter vectors, so the lengths are worked out again over just that part.
function nearest(query, vectors, dimensions, lines, limit, keep = dimensions) {
  let queryLength = 0
  for (let d = 0; d < keep; d++) queryLength += query[d] * query[d]

  const scores = new Float32Array(lines.length)
  for (let i = 0; i < lines.length; i++) {
    let dot = 0
    let length = 0
    const offset = i * dimensions
    for (let d = 0; d < keep; d++) {
      const x = vectors[offset + d]
      dot += query[d] * x
      length += x * x
    }
    scores[i] = dot / (Math.sqrt(queryLength * length) || 1)
  }
  return Array.from(scores.keys()).sort((a, b) => scores[b] - scores[a]).slice(0, limit).map((i) => ({ code: lines[i].code, score: scores[i] }))
}

// Line and heading scores for one model at one vector length.
function score(queries, docs, lines, keep) {
  const lineRanks = []
  const headingRanks = []
  PRODUCTS.forEach((product, i) => {
    const results = nearest(queries[i], docs.vectors, docs.dimensions, lines, DEPTH, keep)
    lineRanks.push(rankOf(results, product.code))
    headingRanks.push(headingRankOf(results, product.code))
  })

  const line = summarize(lineRanks)
  const within = (n) => headingRanks.filter((rank) => rank !== null && rank <= n).length
  return {
    lineTop1: line.top1, lineTop5: line.top5, lineTop20: line.top20, mrr: line.mrr,
    headingTop1: within(1), headingTop3: within(3), headingTop5: within(5),
    lineRanks, headingRanks
  }
}

async function study(model, lines, texts) {
  const docs = await documentVectors(model, texts)

  const started = Date.now()
  const queries = await model.embed(PRODUCTS.map((p) => model.queryPrefix + p.product))
  const queryMs = Math.round((Date.now() - started) / PRODUCTS.length)

  const megabytes = (keep) => Math.round((docs.count * keep * 4) / 1e6)
  const shorter = SHORTER.filter((keep) => keep < docs.dimensions).map((keep) => {
    const { lineRanks, headingRanks, ...scores } = score(queries, docs, lines, keep)
    return { dimensions: keep, megabytes: megabytes(keep), ...scores }
  })

  return {
    model: model.name, where: model.where, dimensions: docs.dimensions, megabytes: megabytes(docs.dimensions),
    embedSeconds: docs.seconds, perSecond: docs.perSecond, cached: docs.cached, queryMs,
    ...score(queries, docs, lines, docs.dimensions),
    shorter
  }
}

function spread(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b)
  const total = sorted.reduce((sum, n) => sum + n, 0)
  return { mean: Math.round(total / sorted.length), median: sorted[sorted.length >> 1], p95: sorted[Math.floor(sorted.length * 0.95)], max: sorted.at(-1) }
}

// Measures the texts in bytes and in the local model's tokens, counting lines past its 256 token limit.
async function inputLengths(texts, queries) {
  const lengths = {
    documentBytes: spread(texts.map((text) => Buffer.byteLength(text, 'utf8'))),
    queryBytes: spread(queries.map((text) => Buffer.byteLength(text, 'utf8')))
  }

  try {
    const { AutoTokenizer } = await import('@huggingface/transformers')
    const tokenizer = await AutoTokenizer.from_pretrained('Xenova/all-MiniLM-L6-v2')
    const counts = texts.map((text) => tokenizer.encode(text).length)
    lengths.documentTokens = spread(counts)
    lengths.documentsOver256Tokens = counts.filter((count) => count > 256).length
    lengths.queryTokens = spread(queries.map((text) => tokenizer.encode(text).length))
  } catch (error) {
    console.log(`Token counts skipped: ${error.message.slice(0, 120)}`)
  }

  return lengths
}

async function main() {
  const filter = process.argv[2]
  const models = MODELS.filter((model) => !filter || model.name.includes(filter))
  const lines = buildRateLines(JSON.parse(fs.readFileSync(SOURCE, 'utf8')))
  const texts = lines.map(embeddingText)
  console.log(`${lines.length} tariff lines, ${PRODUCTS.length} test products\n`)

  const inputs = await inputLengths(texts, PRODUCTS.map((p) => p.product))
  const row = (label, s) => console.log(label.padEnd(28) + `mean ${s.mean}`.padEnd(12) + `median ${s.median}`.padEnd(13) + `95% under ${s.p95}`.padEnd(17) + `longest ${s.max}`)
  console.log('What the models are given')
  row('tariff line, bytes', inputs.documentBytes)
  if (inputs.documentTokens) row('tariff line, tokens', inputs.documentTokens)
  row('search query, bytes', inputs.queryBytes)
  if (inputs.queryTokens) row('search query, tokens', inputs.queryTokens)
  if (inputs.documentTokens) console.log(`${inputs.documentsOver256Tokens} of ${texts.length} lines run past 256 tokens\n`)

  const previous = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')).results : []
  const results = previous.filter((old) => !models.some((model) => model.name === old.model))

  for (const model of models) {
    try {
      const result = await study(model, lines, texts)
      results.push(result)
      console.log(`${model.name}: ${result.dimensions} numbers per line, ${result.cached ? 'from cache' : `embedded in ${result.embedSeconds}s`}`)
    } catch (error) {
      console.log(`${model.name} failed: ${error.message.slice(0, 200)}`)
    }
  }

  results.sort((a, b) => a.dimensions - b.dimensions)
  const total = PRODUCTS.length

  console.log(`\nSpeed and size`)
  console.log('model'.padEnd(24) + 'size'.padEnd(7) + 'runs on'.padEnd(10) + 'lines/sec'.padEnd(11) + 'schedule'.padEnd(10) + 'storage'.padEnd(10) + 'one query')
  for (const r of results) {
    console.log(r.model.padEnd(24) + String(r.dimensions).padEnd(7) + r.where.padEnd(10) + String(r.perSecond).padEnd(11) +
      `${r.embedSeconds}s`.padEnd(10) + `${r.megabytes} MB`.padEnd(10) + `${r.queryMs}ms`)
  }

  console.log(`\nAccuracy over ${total} products, searching the product as typed`)
  console.log('model'.padEnd(24) + 'line 1st'.padEnd(10) + 'line top5'.padEnd(11) + 'line top20'.padEnd(12) + 'MRR'.padEnd(8) + 'heading 1st'.padEnd(13) + 'heading top3'.padEnd(14) + 'heading top5')
  for (const r of results) {
    console.log(r.model.padEnd(24) + String(r.lineTop1).padEnd(10) + String(r.lineTop5).padEnd(11) + String(r.lineTop20).padEnd(12) +
      String(r.mrr).padEnd(8) + String(r.headingTop1).padEnd(13) + String(r.headingTop3).padEnd(14) + String(r.headingTop5))
  }

  console.log(`\nThe same vectors cut short (right line first / in top 5, right heading in top 3, of ${total})`)
  console.log('model'.padEnd(24) + 'size'.padEnd(7) + 'storage'.padEnd(10) + 'line 1st'.padEnd(10) + 'line top5'.padEnd(11) + 'heading top3')
  for (const r of results) {
    for (const cut of [{ dimensions: r.dimensions, megabytes: r.megabytes, lineTop1: r.lineTop1, lineTop5: r.lineTop5, headingTop3: r.headingTop3 }, ...(r.shorter || [])]) {
      console.log(r.model.padEnd(24) + String(cut.dimensions).padEnd(7) + `${cut.megabytes} MB`.padEnd(10) + String(cut.lineTop1).padEnd(10) +
        String(cut.lineTop5).padEnd(11) + String(cut.headingTop3))
    }
  }

  fs.writeFileSync(OUT, JSON.stringify({ ranAt: new Date().toISOString(), inputs, products: PRODUCTS, results }, null, 2))
  console.log('\nSaved to eval/embedding-study.json')
}

main().catch((error) => { console.error(error.message); process.exitCode = 1 })
