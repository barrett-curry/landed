'use strict'

// Creates the Atlas vector search index over the tariff line embeddings, then waits until it can be queried.
// node scripts/create-index.js            for the local embeddings
// node scripts/create-index.js cluster    for the cluster embeddings

require('../lib/env')

const { embedder } = require('../lib/embeddings')
const { tariffCollection, closeDb, INDEX_NAME } = require('../lib/db')

async function main() {
  const { provider, model, embedQuery } = embedder(process.argv[2])
  const collection = await tariffCollection(provider)

  // The index has to match the size of the vectors, so ask the model for one and measure it.
  const numDimensions = (await embedQuery('footwear')).length
  console.log(`${model} produces ${numDimensions} numbers per text`)

  const definition = {
    fields: [
      { type: 'vector', path: 'embedding', numDimensions, similarity: 'cosine' },
      { type: 'filter', path: 'chapter' }
    ]
  }

  let existing = await collection.listSearchIndexes(INDEX_NAME).toArray()

  // An index built for vectors of another size cannot be reused, so it is dropped and rebuilt.
  const built = existing.length && existing[0].latestDefinition.fields.find((field) => field.type === 'vector').numDimensions
  if (built && built !== numDimensions) {
    console.log(`The existing index is for ${built} numbers. Dropping it.`)
    await collection.dropSearchIndex(INDEX_NAME)
    while ((await collection.listSearchIndexes(INDEX_NAME).toArray()).length) await new Promise((resolve) => setTimeout(resolve, 5000))
    existing = []
  }

  if (!existing.length) {
    await collection.createSearchIndex({ name: INDEX_NAME, type: 'vectorSearch', definition })
    console.log(`Created ${INDEX_NAME} on ${collection.collectionName}. Building...`)
  }

  // Polls every ten seconds for up to ten minutes.
  for (let i = 0; i < 60; i++) {
    const [index] = await collection.listSearchIndexes(INDEX_NAME).toArray()
    console.log(`status ${index ? index.status : 'missing'}, queryable ${index ? index.queryable : false}`)
    if (index && index.queryable) return console.log('Ready.')
    await new Promise((resolve) => setTimeout(resolve, 10000))
  }
  console.log('Still building. Run this again in a few minutes.')
}

main()
  .catch((error) => { console.error(error.message); process.exitCode = 1 })
  .finally(closeDb)
