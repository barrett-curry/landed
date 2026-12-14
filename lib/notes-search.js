'use strict'

const { notesCollection } = require('./db')
const { embedder } = require('./embeddings')
const { rankNotes } = require('./notes')

// A chapter's notes do not change while the server runs, so each chapter is read once.
const byChapter = new Map()

async function notesOfChapter(chapter) {
  const key = Number(chapter)
  if (byChapter.has(key)) return byChapter.get(key)

  const collection = await notesCollection()
  const notes = await collection.find({ chapters: key }, { projection: { _id: 0 } }).sort({ order: 1 }).toArray()
  // An empty answer is not kept, so notes loaded while the server is up are picked up.
  if (notes.length) byChapter.set(key, notes)
  return notes
}

// The notes worth reading at one place in the schedule, for one product.
// codes are the headings and subheadings in view. about is the goods and the options, in words.
async function notesFor({ chapter, codes, about, limit, budget }) {
  const notes = await notesOfChapter(chapter)
  if (!notes.length) return []
  const queryVector = about ? await embedder('local').embedQuery(about.slice(0, 800)) : null
  return rankNotes(notes, { codes, queryVector, limit, budget })
}

module.exports = { notesFor }
