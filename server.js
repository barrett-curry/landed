'use strict'

require('./lib/env')

const path = require('path')
const express = require('express')
const { searchTariff, getTariffLine } = require('./lib/tariff-search')
const { embedder } = require('./lib/embeddings')
const { getNode, getHeadingNode, openNode } = require('./lib/outline')
const { estimate } = require('./lib/estimate')
const agent = require('./lib/agent')
const catalog = require('./lib/catalog')
const { saveEstimate, savedEstimate } = require('./lib/saved')

const PORT = process.env.PORT || 3000

const app = express()
app.use(express.json({ limit: '8mb' }))
app.use(express.static('client'))

// Answers a route's failure as an error, so a request is never left without a reply.
const route = (handler) => async (req, res) => {
  try {
    await handler(req, res)
  } catch (error) {
    if (res.headersSent) return res.end()
    res.status(500).json({ error: error.message })
  }
}

// Semantic search over the tariff schedule on its own, without the agent.
app.get('/api/tariff/search', route(async (req, res) => {
  const query = String(req.query.q || '').trim()
  if (!query) return res.status(400).json({ error: 'q is required' })

  // provider picks the embedding model: local or cluster.
  const provider = req.query.provider === 'cluster' ? 'cluster' : 'local'

  const started = Date.now()
  const results = await searchTariff(query, { limit: req.query.limit, chapter: req.query.chapter, provider })
  res.json({ query, provider, model: embedder(provider).model, ms: Date.now() - started, count: results.length, results })
}))

// One tariff line by its code.
app.get('/api/tariff/:code', route(async (req, res) => {
  const line = await getTariffLine(req.params.code)
  if (!line) return res.status(404).json({ error: `No tariff line ${req.params.code}` })
  res.json(line)
}))

// The outline tree: a heading, or any row under it, with the options one level down.
app.get('/api/outline/heading/:heading', route(async (req, res) => {
  const opened = await openNode(await getHeadingNode(req.params.heading))
  if (!opened) return res.status(404).json({ error: `No heading ${req.params.heading}` })
  res.json(opened)
}))

app.get('/api/outline/node/:id', route(async (req, res) => {
  const opened = await openNode(await getNode(req.params.id))
  if (!opened) return res.status(404).json({ error: `No row ${req.params.id}` })
  res.json(opened)
}))

// What one tariff line costs for one shipment. Stateless: send the answers to any
// questions back in measures and claims and call it again.
app.post('/api/estimate', route(async (req, res) => {
  const { code, origin, mode, measures, claims } = req.body
  const value = Number(req.body.value)

  if (!code) return res.status(400).json({ error: 'code is required' })
  if (!/^[A-Za-z]{2}$/.test(String(origin || ''))) return res.status(400).json({ error: 'origin must be a two letter country code' })
  if (!(value > 0)) return res.status(400).json({ error: 'value must be a positive number of US dollars' })

  const line = await getTariffLine(code)
  if (!line) return res.status(404).json({ error: `No tariff line ${code}` })
  res.json(estimate({ line, origin, value, mode, measures, claims }))
}))

// Runs one step of an agent thread. With ?stream=1 each piece of work is sent as its own line of
// JSON while it happens, and the last line is the result. Without it the result comes back alone.
async function respond(req, res, work) {
  const live = req.query.stream === '1'
  const line = (event) => res.write(JSON.stringify(event) + '\n')
  if (live) res.setHeader('Content-Type', 'application/x-ndjson')

  try {
    const hooks = live ? { onStep: (step) => line({ type: 'step', step }), onNode: (node) => line({ type: 'node', ...node }) } : {}
    const result = await work(hooks)
    if (!live) return res.json(result)
    line({ type: 'result', result })
  } catch (error) {
    if (!live) return res.status(500).json({ error: error.message })
    line({ type: 'error', error: error.message })
  }
  res.end()
}

// Which chat model and which search a request wants, when it says.
const choices = (body, hooks = {}) => ({
  provider: body.provider === 'cluster' ? 'cluster' : 'anthropic',
  search: body.search === 'cluster' ? 'cluster' : 'local',
  ask: body.ask !== false,
  lookup: body.lookup !== false,
  notes: body.notes !== false,
  ...hooks
})

const fieldsOf = (body) => ({ origin: body.origin, value: body.value, mode: body.mode })

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

// The photo sent with a request as { type, data }, null when there is none, or false when it cannot be used.
function imageOf(body) {
  if (!body.image) return null
  const { type, data } = body.image
  const usable = IMAGE_TYPES.includes(type) && typeof data === 'string' && data.length <= 7000000 && /^[A-Za-z0-9+/]+=*$/.test(data)
  return usable ? { type, data } : false
}

const BAD_IMAGE = 'image must be { type, data } with a JPEG, PNG, WebP or GIF as base64, up to about 5 MB'

// Keeps a finished estimate so its link can be opened later. A failure to keep it is ignored.
function keep(result) {
  if (result.status === 'done' && result.classification) saveEstimate(result).catch(() => {})
  return result
}

// What a one call answer still lacks before the duty can be worked out.
function needsOf(result) {
  const needs = []
  if (!result.shipment.origin) needs.push({ key: 'origin', ask: 'The country where the goods were made, as a two letter code' })
  if (!result.shipment.value) needs.push({ key: 'value', ask: 'The customs value of the shipment in US dollars' })
  const questions = result.estimate ? result.estimate.questions.filter((question) => !question.optional) : []
  return [...needs, ...questions.map((question) => ({ key: `measures.${question.key}`, ask: question.ask }))]
}

// One call and no questions, for callers that cannot hold a conversation. It classifies the
// description, looks the product up if it is only a name, and prices it when it has enough to.
app.post('/api/classify', (req, res) => {
  const description = String(req.body.description || '').trim()
  const image = imageOf(req.body)
  if (image === false) return res.status(400).json({ error: BAD_IMAGE })
  if (!description && !image) return res.status(400).json({ error: 'description or image is required' })

  // With a photo, the description is read together with what the photo shows.
  const input = image
    ? { message: description, image, fields: fieldsOf(req.body), claims: req.body.claims, measures: req.body.measures }
    : { fields: { description, ...fieldsOf(req.body) }, claims: req.body.claims, measures: req.body.measures }
  respond(req, res, async (hooks) => {
    const result = await agent.send(agent.newThread(), input, { ...choices(req.body, hooks), ask: false })
    const { classification, estimate: priced, lookups, photo, review, answer, steps } = result
    return { classified: Boolean(classification), ...(classification || {}), lookups, photo, review, estimate: priced, needs: needsOf(result), answer, steps }
  })
})

// Starts a thread with a product to estimate, given in words, as a photo, or both.
app.post('/api/agent/threads', (req, res) => {
  const message = String(req.body.message || '').trim()
  const image = imageOf(req.body)
  if (image === false) return res.status(400).json({ error: BAD_IMAGE })
  if (!message && !image) return res.status(400).json({ error: 'message or image is required' })

  const thread = agent.newThread()
  respond(req, res, async (hooks) => keep(await agent.send(thread, { message, image, fields: fieldsOf(req.body) }, choices(req.body, hooks))))
})

// A follow up on a thread: a change in words, in fields, or a special rate claimed or dropped.
app.post('/api/agent/threads/:thread/messages', route(async (req, res) => {
  const current = await agent.snapshot(req.params.thread)
  if (current.status === 'new') return res.status(404).json({ error: 'No such thread' })
  if (current.status === 'question') return res.status(409).json({ error: 'This thread is waiting on an answer', question: current.question })

  const input = { message: String(req.body.message || '').trim(), fields: fieldsOf(req.body), claims: req.body.claims, measures: req.body.measures }
  respond(req, res, async (hooks) => keep(await agent.send(req.params.thread, input, choices(req.body, hooks))))
}))

// The answer to the question a thread stopped on, keyed the way the question was.
app.post('/api/agent/threads/:thread/answers', route(async (req, res) => {
  const current = await agent.snapshot(req.params.thread)
  if (current.status !== 'question') return res.status(409).json({ error: 'This thread is not waiting on an answer' })
  if (!req.body.answers || typeof req.body.answers !== 'object') return res.status(400).json({ error: 'answers is required' })

  respond(req, res, async (hooks) => keep(await agent.answer(req.params.thread, req.body.answers, choices(req.body, hooks))))
}))

// Where a thread stands. A thread the server no longer holds is answered from the kept copy, if it finished.
app.get('/api/agent/threads/:thread', route(async (req, res) => {
  const current = await agent.snapshot(req.params.thread)
  if (current.status !== 'new') return res.json(current)

  const kept = await savedEstimate(req.params.thread).catch(() => null)
  if (!kept) return res.status(404).json({ error: 'No such thread' })
  res.json(kept)
}))

// The mock store. Adding a product classifies it once, in the background, with the agent.
app.get('/api/catalog', route(async (req, res) => {
  res.json(await catalog.listProducts())
}))

app.post('/api/catalog', route(async (req, res) => {
  const name = String(req.body.name || '').trim()
  const origin = String(req.body.origin || '').toUpperCase()
  const price = Number(req.body.price)
  if (!name) return res.status(400).json({ error: 'name is required' })
  if (!/^[A-Z]{2}$/.test(origin)) return res.status(400).json({ error: 'origin must be a two letter country code' })
  if (!(price > 0)) return res.status(400).json({ error: 'price must be a positive number of US dollars' })

  const classify = (product) => agent.send(agent.newThread(), { fields: { description: product.name, origin: product.origin, value: product.price } }, { ...choices(req.body), ask: false })
  res.status(201).json(await catalog.addProduct({ name, origin, price, kg: Number(req.body.kg) || null }, classify))
}))

app.delete('/api/catalog/:id', route(async (req, res) => {
  if (!(await catalog.removeProduct(req.params.id))) return res.status(404).json({ error: 'No such product' })
  res.status(204).end()
}))

// Prices a cart from the saved tariff lines. No model is called, and ms says how long it took here.
app.post('/api/quote', route(async (req, res) => {
  if (!Array.isArray(req.body.items)) return res.status(400).json({ error: 'items is required' })
  const started = process.hrtime.bigint()
  const result = await catalog.quote(req.body.items, req.body.mode)
  res.json({ ...result, ms: Number(process.hrtime.bigint() - started) / 1e6 })
}))

// The written report, as the Markdown file kept in the repository.
app.get('/api/report', (req, res) => {
  res.type('text/markdown').sendFile(path.join(__dirname, 'REPORT.md'))
})

app.get('/health', (req, res) => {
  res.json({
    ok: true,
    embeddings: { local: embedder('local').model, cluster: embedder('cluster').model },
    llm: { anthropic: process.env.LLM_MODEL || 'claude-haiku-5-5', cluster: process.env.CLUSTER_LLM_MODEL || null },
    mongo: Boolean(process.env.MONGO_URI),
    llm_key: Boolean(process.env.ANTHROPIC_API_KEY)
  })
})

// A request the server could not read, such as one that is too large or is not JSON.
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error)
  const tooLarge = error.type === 'entity.too.large'
  res.status(error.status || 500).json({ error: tooLarge ? 'The request is too large. A photo can be up to about 5 MB.' : error.message })
})

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Landed on http://localhost:${PORT}`)

    // Load the local embedding model now so the first search does not wait for it.
    embedder('local').embedQuery('warm up')
      .then(() => console.log('  embeddings   ready'))
      .catch((error) => console.log(`  embeddings   failed to load: ${error.message}`))
  })
}

module.exports = { app }
