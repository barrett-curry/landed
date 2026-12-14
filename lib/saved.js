'use strict'

const { estimatesCollection } = require('./db')

const THREAD = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Keeps a finished estimate, so that a link to it still opens after the server restarts.
async function saveEstimate(result, collection) {
  const store = collection || await estimatesCollection()
  await store.replaceOne({ thread: result.thread }, { ...result, savedAt: new Date().toISOString() }, { upsert: true })
}

// A kept estimate by its thread, or null. Anything that is not a thread id is not looked up.
async function savedEstimate(thread, collection) {
  if (!THREAD.test(String(thread))) return null
  const store = collection || await estimatesCollection()
  const found = await store.findOne({ thread }, { projection: { _id: 0 } })
  return found ? { ...found, saved: true } : null
}

module.exports = { saveEstimate, savedEstimate }
