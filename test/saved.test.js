'use strict'

const test = require('node:test')
const assert = require('node:assert')

process.env.MONGO_URI = process.env.MONGO_URI || 'mongodb://unused'
const { saveEstimate, savedEstimate } = require('../lib/saved')

// A collection that keeps its documents in a list.
function fakeCollection() {
  const docs = []
  return {
    docs,
    replaceOne: async (query, doc) => {
      const at = docs.findIndex((item) => item.thread === query.thread)
      if (at === -1) docs.push(doc)
      else docs[at] = doc
    },
    findOne: async (query) => docs.find((item) => item.thread === query.thread) || null
  }
}

const THREAD = '6a84290f-bf38-4ce7-b544-30650ab0ddcc'

test('a finished estimate is kept once per thread and comes back marked as saved', async () => {
  const collection = fakeCollection()
  await saveEstimate({ thread: THREAD, status: 'done', answer: 'first' }, collection)
  await saveEstimate({ thread: THREAD, status: 'done', answer: 'second' }, collection)

  assert.strictEqual(collection.docs.length, 1)
  const found = await savedEstimate(THREAD, collection)
  assert.deepStrictEqual([found.answer, found.saved], ['second', true])
  assert.ok(!Number.isNaN(Date.parse(found.savedAt)))
})

test('a thread that was never kept, or is not a thread id, finds nothing', async () => {
  const collection = fakeCollection()
  assert.strictEqual(await savedEstimate('6a84290f-bf38-4ce7-b544-000000000000', collection), null)
  assert.strictEqual(await savedEstimate({ $ne: null }, collection), null)
  assert.strictEqual(await savedEstimate('../etc', collection), null)
})
