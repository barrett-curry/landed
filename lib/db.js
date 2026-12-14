'use strict'

const { MongoClient } = require('mongodb')
const { embedder } = require('./embeddings')

const DB_NAME = process.env.MONGO_DB || 'landed'
const COLLECTION_NAME = process.env.MONGO_COLLECTION || 'tariff_lines'
const INDEX_NAME = 'tariff_vector_index'

let client = null

// One connection for the life of the process, opened the first time a collection is asked for.
async function collection(name) {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI is not set')
  if (!client) {
    client = new MongoClient(process.env.MONGO_URI)
    await client.connect()
  }
  return client.db(DB_NAME).collection(name)
}

// The rate lines with their vectors. Each embeddings provider has its own collection.
const tariffCollection = (provider) => collection(COLLECTION_NAME + embedder(provider).suffix)

// The whole schedule as a tree. It has no vectors, so one copy serves every provider.
const outlineCollection = () => collection('tariff_outline')

// Section and chapter notes. They are few enough to rank in memory, so they need no vector index.
const notesCollection = () => collection('tariff_notes')

// The mock store's products, each with the tariff line the agent gave it.
const catalogCollection = () => collection('catalog')

// Finished estimates, kept so a link to one can be opened later.
const estimatesCollection = () => collection('estimates')

async function closeDb() {
  if (client) await client.close()
  client = null
}

module.exports = { tariffCollection, outlineCollection, notesCollection, catalogCollection, estimatesCollection, closeDb, INDEX_NAME }
