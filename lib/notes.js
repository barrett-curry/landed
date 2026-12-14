'use strict'

// First and last chapter of each section of the schedule, in order.
const SECTIONS = [[1, 5], [6, 14], [15, 15], [16, 24], [25, 27], [28, 38], [39, 40], [41, 43], [44, 46], [47, 49], [50, 63],
  [64, 67], [68, 70], [71, 71], [72, 83], [84, 85], [86, 89], [90, 92], [93, 93], [94, 96], [97, 97]]

const PART_LIMIT = 1200

// Running heads, page numbers, footnote marks and stray superscripts, which are not part of any note.
const NOISE = [/^Harmonized Tariff Schedule of the United States/i, /^Annotated for Statistical Reporting Purposes$/i,
  /^[IVXL]+(-\d+)?$/, /^\d{1,2}-\d+$/, /^\d+\/(\s.*)?$/, /\(con\.\)$/i, /^[\d\s]+$/]

const GROUPS = [[/^Notes?:?$/i, 'note'], [/^Subheading Notes?:?$/i, 'subheading note'],
  [/^Additional U\.S\. Notes?:?$/i, 'additional U.S. note'], [/^Statistical Notes?:?$/i, 'statistical note']]

const SUB_ITEM = /^(\([a-z]{1,4}\)|\([ivx]+\)|-\s)/

function chaptersOfSection(chapter) {
  const [first, last] = SECTIONS.find(([from, to]) => chapter >= from && chapter <= to) || [chapter, chapter]
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
}

// The headings and subheadings a note names, as bare digits.
function refsOf(text) {
  const refs = new Set()
  for (const match of text.matchAll(/\b(\d{4})(?:\.(\d{2}))?(?:\.(\d{2}))?/g)) {
    const chapter = Number(match[1].slice(0, 2))
    // Chapters 19 and 20 stop at headings 1905 and 2009, so a bare 1994 or 2026 is a year.
    const year = !match[2] && (chapter === 19 || chapter === 20) && Number(match[1].slice(2)) > 9
    if (chapter >= 1 && chapter <= 97 && !year) refs.add(match.slice(1).filter(Boolean).join(''))
  }
  return [...refs]
}

// Cuts a long note into parts at its lettered items, repeating its opening line on each part.
function partsOf(noteLines) {
  const whole = noteLines.join('\n')
  if (whole.length <= PART_LIMIT) return [whole]

  // A single item longer than a part is broken at the end of a clause first.
  const lines = noteLines.flatMap((line) => {
    const pieces = []
    let rest = line
    while (rest.length > PART_LIMIT) {
      const window = rest.slice(0, PART_LIMIT)
      const at = Math.max(window.lastIndexOf('; '), window.lastIndexOf('. '))
      const cut = at > PART_LIMIT / 3 ? at + 1 : PART_LIMIT
      pieces.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).trim()
    }
    return [...pieces, rest]
  })

  const parts = []
  let current = [lines[0]]
  for (const line of lines.slice(1)) {
    if (current.join('\n').length + line.length > PART_LIMIT && current.length > 1) {
      parts.push(current.join('\n'))
      current = [lines[0]]
    }
    current.push(line)
  }
  parts.push(current.join('\n'))
  return parts
}

// Reads the text in front of a chapter's rate table into its notes, one record per note or part of one.
// lines is that text line by line. file is the chapter the text was published with.
function parseNotes(lines, file) {
  const notes = []
  let scope = null
  let section = null
  let chapter = file
  let group = null
  let last = 0
  let open = null

  const close = () => {
    if (!open) return
    const owner = open.scope === 'section' ? `Section ${open.section}` : `Chapter ${open.chapter}`
    const label = `${owner} ${open.group}${open.number ? ` ${open.number}` : ''}`
    partsOf(open.lines).forEach((text, i, parts) => notes.push({
      id: `${owner} ${open.group} ${open.number || 0}.${i + 1}`.toLowerCase().replace(/[^a-z0-9.]+/g, '-'),
      label: parts.length > 1 ? `${label} (part ${i + 1} of ${parts.length})` : label,
      scope: open.scope,
      chapters: open.scope === 'section' ? chaptersOfSection(file) : [open.chapter],
      group: open.group,
      number: open.number,
      text,
      refs: refsOf(text)
    }))
    open = null
  }

  for (const raw of lines) {
    const line = raw.trim()
    if (!line || NOISE.some((pattern) => pattern.test(line))) continue

    const inSection = line.match(/^SECTION ([IVXL]+)$/)
    const inChapter = line.match(/^CHAPTER (\d+)$/)
    const heading = GROUPS.find(([pattern]) => pattern.test(line))

    if (inSection || inChapter || heading) {
      close()
      if (inSection) { scope = 'section'; section = inSection[1]; group = null }
      if (inChapter) { scope = 'chapter'; chapter = Number(inChapter[1]); group = null }
      if (heading) { group = heading[1]; last = 0 }
      continue
    }
    if (!group) continue

    // A new note is the next number along. Numbered lines inside a note start again from 1 and are kept in it.
    const start = line.match(/^(\d{1,2})\.\s+(\S.*)$/)
    const number = start ? Number(start[1]) : 0
    if (start && (number === last + 1 || number === last + 2)) {
      close()
      open = { scope, section, chapter, group, number, lines: [line] }
      last = number
    } else if (!open) {
      open = { scope, section, chapter, group, number: null, lines: [line] }
    } else if (SUB_ITEM.test(line) && !/^\([a-z]+\)$/.test(open.lines.at(-1))) {
      // A lettered item starts its own line, unless the line before is a letter left on its own.
      open.lines.push(line)
    } else {
      open.lines[open.lines.length - 1] += ` ${line}`
    }
  }

  close()
  return notes
}

function cosine(a, b) {
  let dot = 0
  let lengthA = 0
  let lengthB = 0
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; lengthA += a[i] * a[i]; lengthB += b[i] * b[i] }
  return dot / (Math.sqrt(lengthA * lengthB) || 1)
}

// Picks the notes to read for a place in the schedule. Notes that name that place by number come
// first, then the ones closest in meaning to the goods, until the limit or the size budget runs out.
//   notes        the notes of one chapter and its section, each with refs and an embedding
//   codes        headings and subheadings in view, as bare digits
//   queryVector  the embedding of the goods and the options in view
function rankNotes(notes, { codes = [], queryVector, limit = 4, budget = 3600, floor = 0.3 }) {
  const usable = notes.filter((note) => note.group !== 'statistical note')
  const names = (note) => note.refs.some((ref) => codes.some((code) => ref.startsWith(code) || code.startsWith(ref)))

  const cited = usable.filter(names).map((note) => ({ ...note, why: 'names this part of the schedule' }))
  const similar = queryVector
    ? usable.filter((note) => !names(note) && note.embedding)
      .map((note) => ({ ...note, why: 'close in meaning to the goods', score: cosine(queryVector, note.embedding) }))
      .filter((note) => note.score >= floor)
      .sort((a, b) => b.score - a.score)
    : []

  const picked = []
  let used = 0
  for (const note of [...cited, ...similar]) {
    if (picked.length >= limit || used + note.text.length > budget) break
    picked.push({ id: note.id, label: note.label, text: note.text, why: note.why, score: note.score })
    used += note.text.length
  }
  return picked
}

module.exports = { parseNotes, rankNotes, refsOf, chaptersOfSection, cosine }
