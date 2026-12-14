'use strict'

const { Binary } = require('mongodb')
const { tariffCollection, INDEX_NAME } = require('./db')
const { embedder } = require('./embeddings')

// Finds the tariff lines whose descriptions are closest in meaning to the query.
// chapter, when given, limits the search to one chapter of the schedule.
// provider picks which embedding model, and so which collection, to search.
async function searchTariff(query, { limit = 8, chapter, provider } = {}) {
  const collection = await tariffCollection(provider)
  const vector = await embedder(provider).embedQuery(query)

  const search = {
    index: INDEX_NAME,
    path: 'embedding',
    queryVector: Binary.fromFloat32Array(new Float32Array(vector)),
    numCandidates: 200,
    limit: Math.min(Math.max(Number(limit) || 8, 1), 25)
  }
  if (chapter) search.filter = { chapter: Number(chapter) }

  const pipeline = [
    { $vectorSearch: search },
    {
      $project: {
        _id: 0,
        code: 1, chapter: 1, heading: 1, description: 1, path: 1,
        general: 1, special: 1, other: 1, units: 1, notes: 1, statistical: 1,
        score: { $meta: 'vectorSearchScore' }
      }
    }
  ]

  const results = await collection.aggregate(pipeline).toArray()
  return results.map((line) => ({ ...line, score: Math.round(line.score * 1000) / 1000 }))
}

const lineCache = new Map()

// Exact lookup by code. Accepts 8 or 10 digits, with or without dots. A line found once is kept.
async function getTariffLine(code) {
  const digits = String(code).replace(/\D/g, '')
  if (digits.length < 8) return null
  const formatted = `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`
  if (!lineCache.has(formatted)) {
    const collection = await tariffCollection()
    const line = await collection.findOne({ code: formatted }, { projection: { _id: 0, embedding: 0 } })
    if (!line) return null
    lineCache.set(formatted, line)
  }
  return lineCache.get(formatted)
}

module.exports = { searchTariff, getTariffLine }
