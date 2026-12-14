'use strict'

const DEFAULT_PROVIDER = process.env.EMBEDDINGS_PROVIDER || 'local'

let extractor = null

// Runs on this machine with transformers.js. The model is downloaded once.
async function embedLocal(texts) {
  if (!extractor) {
    const { pipeline } = await import('@huggingface/transformers')
    extractor = await pipeline('feature-extraction', PROVIDERS.local.model)
  }
  const output = await extractor(texts, { pooling: 'mean', normalize: true })
  return output.tolist()
}

// Any OpenAI compatible embeddings endpoint. model defaults to the one in .env.
async function embedCluster(texts, model = PROVIDERS.cluster.model) {
  const response = await fetch(`${process.env.CLUSTER_BASE_URL}/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.CLUSTER_API_KEY}` },
    body: JSON.stringify({ model, input: texts })
  })

  const text = await response.text()
  if (!response.ok) throw new Error(`Embeddings endpoint returned ${response.status}: ${text.slice(0, 200)}`)

  const rows = JSON.parse(text).data
  return rows.sort((a, b) => a.index - b.index).map((row) => row.embedding)
}

// The label each model family expects in front of a search query and in front of a document.
const FAMILIES = [
  { match: /^EmbeddingGemma/i, queryPrefix: 'task: search result | query: ', documentPrefix: 'title: none | text: ' },
  { match: /^Qwen3-Embedding/i, queryPrefix: 'Instruct: Given a product description, retrieve the tariff schedule line that covers it\nQuery:', documentPrefix: '' }
]

function promptsFor(model) {
  const family = FAMILIES.find((f) => f.match.test(model))
  return family ? { queryPrefix: family.queryPrefix, documentPrefix: family.documentPrefix } : { queryPrefix: '', documentPrefix: '' }
}

// Keeps the first `keep` numbers of a vector and scales it back to length one.
function shorten(vector, keep) {
  if (!keep || keep >= vector.length) return vector
  const cut = vector.slice(0, keep)
  const length = Math.sqrt(cut.reduce((sum, x) => sum + x * x, 0)) || 1
  return cut.map((x) => x / length)
}

const CLUSTER_MODEL = process.env.CLUSTER_EMBEDDINGS_MODEL || 'Qwen3-Embedding-8B'

// Each provider keeps its vectors in its own collection, since the two models
// produce vectors of different sizes that cannot share an index.
const PROVIDERS = {
  local: {
    model: process.env.EMBEDDINGS_MODEL || 'Xenova/all-MiniLM-L6-v2',
    suffix: '',
    embed: embedLocal,
    queryPrefix: '',
    documentPrefix: '',
    concurrency: 1
  },
  cluster: {
    model: CLUSTER_MODEL,
    suffix: '_cluster',
    embed: embedCluster,
    ...promptsFor(CLUSTER_MODEL),
    keep: Number(process.env.CLUSTER_EMBEDDINGS_DIMENSIONS || 0),
    concurrency: Number(process.env.CLUSTER_CONCURRENCY || 8)
  }
}

function embedder(provider = DEFAULT_PROVIDER) {
  const config = PROVIDERS[provider]
  if (!config) throw new Error(`Unknown embeddings provider "${provider}". Use local or cluster.`)

  return {
    provider,
    model: config.model,
    suffix: config.suffix,
    concurrency: config.concurrency,
    embedTexts: async (texts) => (await config.embed(texts.map((text) => config.documentPrefix + text))).map((v) => shorten(v, config.keep)),
    embedQuery: async (text) => shorten((await config.embed([config.queryPrefix + text]))[0], config.keep)
  }
}

module.exports = { embedder, embedLocal, embedCluster, promptsFor, shorten }
