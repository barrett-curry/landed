'use strict'

const TEXT_LIMIT = 900
const HEADING_MIN = 200

// Trailing colons, textile category numbers like "(338)" and stray whitespace say nothing about the product.
function clean(text) {
  return String(text || '').replace(/\(\d{3}\)/g, '').replace(/\s+/g, ' ').replace(/:$/, '').trim()
}

function formatCode(htsno) {
  const digits = String(htsno).replace(/\D/g, '').slice(0, 8)
  return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`
}

// The schedule is a flat list where indent says how deep a row sits, and a row like "Other"
// only means something under the rows above it. This walks the list once, keeps the chain of
// descriptions, and returns one record per line that carries a duty rate.
function buildRateLines(rows) {
  const lines = []
  const trail = []
  let current = null

  for (const row of rows) {
    const indent = Number(row.indent)
    const description = clean(row.description)

    trail.length = indent
    trail[indent] = description

    if (current && indent <= current.indent) current = null

    // Some breakout rows carry a rate of a single space or newline, which is not a rate.
    const general = clean(row.general)

    if (general) {
      current = {
        indent,
        line: {
          code: formatCode(row.htsno),
          chapter: Number(row.chapter),
          heading: String(row.htsno).slice(0, 4),
          description,
          path: trail.slice(0, indent),
          general,
          special: clean(row.special).replace(/\s*,\s*/g, ','),
          other: clean(row.other),
          units: row.units || [],
          notes: (row.footnotes || []).map((f) => clean(f.value)).filter(Boolean),
          statistical: []
        }
      }
      lines.push(current.line)
      continue
    }

    // Rows under a rate line are its ten digit statistical breakouts. They share its rate.
    if (current && row.htsno) {
      const line = current.line
      const parts = trail.slice(current.indent + 1).filter((part) => part && part !== 'Other')
      line.statistical.push({ htsno: row.htsno, description: parts.join(', ') || 'Other' })
      if (!line.units.length && row.units && row.units.length) line.units = row.units
    }
  }

  return lines
}

// The whole schedule as a tree. Every row becomes a node that knows its parent, the chain of
// descriptions above it, and which rate line governs it. This is what gets walked one level at
// a time when a product is classified.
function buildOutline(rows) {
  const nodes = []
  const stack = []

  for (const row of rows) {
    const indent = Number(row.indent)

    // A few rows skip a level, so the parent is the nearest row above with a smaller indent.
    while (stack.length && stack.at(-1).indent >= indent) stack.pop()
    const parent = stack.at(-1) || null

    const general = clean(row.general)
    const node = {
      id: nodes.length,
      parent: parent ? parent.id : null,
      ancestors: parent ? [...parent.ancestors, parent.id] : [],
      path: parent ? [...parent.path, parent.description] : [],
      indent,
      chapter: Number(row.chapter),
      heading: parent ? parent.heading : String(row.htsno).replace(/\D/g, '').slice(0, 4),
      htsno: row.htsno || '',
      description: clean(row.description),
      general,
      special: clean(row.special).replace(/\s*,\s*/g, ','),
      other: clean(row.other),
      units: row.units || [],
      notes: (row.footnotes || []).map((f) => clean(f.value)).filter(Boolean),
      rateLine: general ? formatCode(row.htsno) : (parent ? parent.rateLine : null),
      children: 0
    }

    if (parent) parent.children++
    nodes.push(node)
    stack.push(node)
  }

  return nodes
}

// What gets embedded: the chain of descriptions, then the breakouts underneath. The embedding
// model only reads the first few hundred words, and some headings run to a paragraph, so a long
// heading is the part that gets cut. The specific end of the chain is what tells lines apart.
function embeddingText(line) {
  const [heading, ...rest] = [...line.path, line.description]
  const specific = rest.join(' > ')
  const room = Math.max(HEADING_MIN, TEXT_LIMIT - specific.length - 3)
  const chain = specific ? `${heading.slice(0, room)} > ${specific}` : heading

  const covers = [...new Set(line.statistical.map((s) => s.description))].filter((d) => d !== 'Other')
  const text = covers.length ? `${chain}. Covers: ${covers.join('; ')}` : chain
  return text.slice(0, TEXT_LIMIT)
}

module.exports = { buildRateLines, buildOutline, embeddingText, formatCode, clean }
