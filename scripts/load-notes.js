'use strict'

// Reads the fetched chapter texts into notes, embeds each one with the local model and loads them
// into Atlas. node scripts/load-notes.js

require('../lib/env')

const fs = require('fs')
const path = require('path')
const { parseNotes } = require('../lib/notes')
const { embedder } = require('../lib/embeddings')
const { notesCollection, closeDb } = require('../lib/db')
const { chunk } = require('../lib/pool')

const DIR = path.join(__dirname, '..', 'data', 'notes')

async function main() {
  const files = fs.readdirSync(DIR).filter((name) => /^chapter-\d+\.txt$/.test(name)).sort()
  if (!files.length) throw new Error('No chapter texts found. Run npm run fetch-notes first.')

  const notes = files.flatMap((name) => parseNotes(fs.readFileSync(path.join(DIR, name), 'utf8').split('\n'), Number(name.match(/\d+/)[0])))
  notes.forEach((note, order) => { note.order = order })

  const groups = notes.reduce((count, note) => ({ ...count, [note.group]: (count[note.group] || 0) + 1 }), {})
  const lengths = notes.map((note) => note.text.length).sort((a, b) => a - b)
  console.log(`${files.length} chapters, ${notes.length} notes and parts of notes`)
  console.log(Object.entries(groups).map(([group, count]) => `  ${group}: ${count}`).join('\n'))
  console.log(`  length in characters: median ${lengths[lengths.length >> 1]}, longest ${lengths.at(-1)}`)

  const local = embedder('local')
  let done = 0
  for (const batch of chunk(notes, 64)) {
    const vectors = await local.embedTexts(batch.map((note) => note.text))
    batch.forEach((note, i) => { note.embedding = Array.from(vectors[i]) })
    done += batch.length
    process.stdout.write(`\r  embedded ${done} of ${notes.length}`)
  }
  console.log()

  const collection = await notesCollection()
  await collection.deleteMany({})
  await collection.insertMany(notes)
  await collection.createIndex({ chapters: 1, order: 1 })
  console.log(`Loaded ${notes.length} notes into ${collection.collectionName}`)
}

main()
  .catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(() => closeDb())
