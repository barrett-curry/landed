'use strict'

// Downloads chapters of the schedule as published and keeps the text of the pages before each
// table of rates, which is where the notes are. With no arguments it fetches every chapter.
// node scripts/fetch-notes.js [64 61 85]
const fs = require('fs')
const path = require('path')
const { inParallel } = require('../lib/pool')

const OUT = path.join(__dirname, '..', 'data', 'notes')
const SOURCE = (chapter) => `https://hts.usitc.gov/reststop/file?release=currentRelease&filename=Chapter%20${chapter}`

async function loadPdfjs() {
  try { return await import('pdfjs-dist/legacy/build/pdf.mjs') } catch (error) { return require('pdfjs-dist/legacy/build/pdf.js') }
}

// Rebuilds the lines of a page from its positioned pieces of text, top to bottom.
function linesOf(items) {
  const rows = new Map()
  for (const item of items) {
    if (!item.str.trim()) continue
    const y = Math.round(item.transform[5] / 3) * 3
    if (!rows.has(y)) rows.set(y, [])
    rows.get(y).push({ x: item.transform[4], text: item.str })
  }
  return [...rows.entries()].sort((a, b) => b[0] - a[0])
    .map(([, pieces]) => pieces.sort((a, b) => a.x - b.x).map((piece) => piece.text).join(' ').replace(/\s+/g, ' ').trim())
}

async function fetchNotes(chapter) {
  const response = await fetch(SOURCE(chapter))
  const bytes = new Uint8Array(await response.arrayBuffer())
  const magic = Buffer.from(bytes.slice(0, 5)).toString()
  if (!response.ok || magic !== '%PDF-') throw new Error(`Chapter ${chapter}: status ${response.status}, starts with ${JSON.stringify(Buffer.from(bytes.slice(0, 80)).toString())}`)

  const pdfjs = await loadPdfjs()
  const doc = await pdfjs.getDocument({ data: bytes, useSystemFonts: true }).promise
  const pages = []

  for (let number = 1; number <= doc.numPages; number++) {
    const page = await doc.getPage(number)
    const lines = linesOf((await page.getTextContent()).items)
    // The table of rates starts on the first page with its column headings.
    if (lines.some((line) => /Rates of Duty/i.test(line)) && lines.some((line) => /Article Description/i.test(line))) break
    pages.push(lines)
  }

  return { chapter, pages: doc.numPages, notePages: pages.length, lines: pages.flat() }
}

async function main() {
  // Chapter 77 is reserved and has nothing in it.
  const asked = process.argv.slice(2).map(Number).filter(Boolean)
  const chapters = asked.length ? asked : Array.from({ length: 97 }, (_, i) => i + 1).filter((chapter) => chapter !== 77)
  fs.mkdirSync(OUT, { recursive: true })

  const failed = []
  await inParallel(chapters, 4, async (chapter) => {
    try {
      const notes = await fetchNotes(chapter)
      const file = path.join(OUT, `chapter-${String(chapter).padStart(2, '0')}.txt`)
      fs.writeFileSync(file, notes.lines.join('\n'))
      console.log(`Chapter ${chapter}: ${notes.pages} pages, ${notes.notePages} before the table, ${notes.lines.length} lines of notes`)
    } catch (error) {
      failed.push(chapter)
      console.log(`Chapter ${chapter}: FAILED ${error.message.slice(0, 120)}`)
    }
  })

  console.log(`\n${chapters.length - failed.length} chapters saved to ${path.relative(process.cwd(), OUT)}${failed.length ? `, failed: ${failed.join(', ')}` : ''}`)
}

main().catch((error) => { console.error(error.message); process.exitCode = 1 })
