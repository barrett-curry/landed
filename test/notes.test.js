'use strict'

const test = require('node:test')
const assert = require('node:assert')
const { parseNotes, rankNotes, refsOf, chaptersOfSection } = require('../lib/notes')

const PAGES = `Harmonized Tariff Schedule of the United States Revision 24 (2026)
Annotated for Statistical Reporting Purposes
SECTION XII
FOOTWEAR, HEADGEAR, UMBRELLAS
XII-1
Notes
1. A section wide rule about
sets put up for retail sale.
CHAPTER 64
FOOTWEAR, GAITERS AND THE LIKE
XII
64-1
Notes
1. This chapter does not cover:
(a) Worn footwear of heading 6309;
1/
(b)
Orthopedic footwear (heading 9021); or
(c) Toy footwear (chapter 95).
2. For the purposes of heading 6406, the term "parts" does not include buttons or other goods of heading
9606. They stay where they are.
Subheading Note
1. For the purposes of subheadings 6403.12 and 6403.19, the expression "sports footwear" applies
only to:
(a) Footwear with spikes;
1/ See heading 9817.64.01.
Harmonized Tariff Schedule of the United States Revision 24 (2026)
Annotated for Statistical Reporting Purposes
XII
64-2
Additional U.S. Notes (con.)
(b) Ski-boots and cycling shoes.
Statistical Notes
1. The term "footwear for men" covers size 6 and larger.`.split('\n')

test('the pages before a rate table are read into notes, without page furniture', () => {
  const notes = parseNotes(PAGES, 64)
  assert.deepStrictEqual(notes.map((note) => note.label), ['Section XII note 1', 'Chapter 64 note 1', 'Chapter 64 note 2', 'Chapter 64 subheading note 1', 'Chapter 64 statistical note 1'])
  assert.strictEqual(notes[0].text, '1. A section wide rule about sets put up for retail sale.')
  assert.deepStrictEqual(notes[0].chapters, [64, 65, 66, 67])
  assert.deepStrictEqual(notes[1].chapters, [64])
  assert.strictEqual(notes[1].text, '1. This chapter does not cover:\n(a) Worn footwear of heading 6309;\n(b) Orthopedic footwear (heading 9021); or\n(c) Toy footwear (chapter 95).')
})

test('a line that only looks like the start of a note stays in the note it belongs to', () => {
  const [, , second] = parseNotes(PAGES, 64)
  assert.match(second.text, /goods of heading 9606\. They stay where they are\.$/)
})

test('a note runs on across a page break and a misleading running head', () => {
  const sports = parseNotes(PAGES, 64)[3]
  assert.strictEqual(sports.text, '1. For the purposes of subheadings 6403.12 and 6403.19, the expression "sports footwear" applies only to:\n(a) Footwear with spikes;\n(b) Ski-boots and cycling shoes.')
  assert.deepStrictEqual(sports.refs, ['640312', '640319'])
})

test('a long note is cut into parts that each carry its opening line', () => {
  const lines = ['Notes', '1. For the purposes of heading 8541:', ...'abcdefgh'.split('').map((letter) => `(${letter}) ${'word '.repeat(60)}`)]
  const parts = parseNotes(lines, 85)
  assert.ok(parts.length > 1)
  assert.ok(parts.every((part) => part.text.startsWith('1. For the purposes of heading 8541:') && part.text.length <= 1300))
  assert.match(parts[0].label, /^Chapter 85 note 1 \(part 1 of \d\)$/)
})

test('headings and subheadings named in a note are picked out, and years are not mistaken for them', () => {
  assert.deepStrictEqual(refsOf('headings 6103 and 6104, subheading 8525.81, and 8529.90.05, as of 1999'), ['6103', '6104', '852581', '85299005'])
  assert.deepStrictEqual(chaptersOfSection(85), [84, 85])
})

const NOTES = [
  { id: 'parts', label: 'Chapter 64 note 2', group: 'note', text: 'parts', refs: ['6406', '9606'], embedding: [0, 1] },
  { id: 'upper', label: 'Chapter 64 note 4', group: 'note', text: 'material of the upper', refs: [], embedding: [1, 0] },
  { id: 'sports', label: 'Chapter 64 subheading note 1', group: 'subheading note', text: 'sports footwear applies only to', refs: ['640312', '640319'], embedding: [0, 1] },
  { id: 'sizes', label: 'Chapter 64 statistical note 1', group: 'statistical note', text: 'sizes', refs: ['6403'], embedding: [1, 0] }
]

test('notes that name the place come first, then the closest in meaning, and statistical notes are left out', () => {
  const picked = rankNotes(NOTES, { codes: ['6403', '640312', '640319', '640391'], queryVector: [1, 0.1] })
  assert.deepStrictEqual(picked.map((note) => note.id), ['sports', 'upper'])
  assert.strictEqual(picked[0].why, 'names this part of the schedule')
  assert.strictEqual(picked[1].why, 'close in meaning to the goods')
})

test('the number of notes and their total size are both capped', () => {
  assert.strictEqual(rankNotes(NOTES, { codes: ['6403'], queryVector: [1, 0], limit: 1 }).length, 1)
  assert.deepStrictEqual(rankNotes(NOTES, { codes: ['6403'], queryVector: [1, 0], budget: 35 }).map((note) => note.id), ['sports'])
  assert.deepStrictEqual(rankNotes(NOTES, { codes: ['9999'], queryVector: null }), [])
})

test('a group heading with a colon and a stray superscript on its own line are both handled', () => {
  const notes = parseNotes(['CHAPTER 5', 'Notes:', '1. This chapter does not cover edible products.', 'Subheading Note', '2', '1. Fabrics weighing not less than 30 g/m', '2 2', 'and not more than 55 g/m .'], 5)
  assert.deepStrictEqual(notes.map((note) => note.label), ['Chapter 5 note 1', 'Chapter 5 subheading note 1'])
  assert.strictEqual(notes[1].text, '1. Fabrics weighing not less than 30 g/m and not more than 55 g/m .')
})
