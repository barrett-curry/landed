'use strict'

const { tool } = require('@langchain/core/tools')
const { z } = require('zod')
const { rulesIn } = require('./rules')

const HEADINGS_SHOWN = 6

// Groups search results by four digit heading, best match first.
function groupByHeading(results) {
  const headings = new Map()
  for (const line of results) {
    if (!headings.has(line.heading)) {
      headings.set(line.heading, { heading: line.heading, text: (line.path && line.path[0]) || line.description, best: line.score, examples: [] })
    }
    const group = headings.get(line.heading)
    if (group.examples.length < 2) group.examples.push(`${line.code} ${[...(line.path || []).slice(1), line.description].join(' > ')}`)
  }
  return [...headings.values()].slice(0, HEADINGS_SHOWN)
}

function describeHeadings(query, headings) {
  if (!headings.length) return `Nothing came back for "${query}". Try other words.`
  const rows = headings.map((h) => `${h.heading}  ${h.text}\n` + h.examples.map((example) => `        e.g. ${example}`).join('\n'))
  return `Headings suggested for "${query}", closest first. These are suggestions. Read the heading text and open the one that covers the goods.\n\n${rows.join('\n')}`
}

// The articles a tariff line's statistical rows name, which often say what a bare "Other" is for.
async function namedUnder(deps, children) {
  const named = new Map()
  await Promise.all(children.filter((row) => row.general && row.children).map(async (child) => {
    const below = (await deps.openNode(child)).children
    const deeper = (await Promise.all(below.filter((row) => row.children).map((row) => deps.openNode(row)))).flatMap((opened) => opened.children)
    const names = [...new Set([...below, ...deeper].map((row) => row.description).filter((name) => name && !/^other$/i.test(name)))]
    if (names.length) named.set(child.id, names.slice(0, 8).join('; ').slice(0, 260))
  }))
  return named
}

// One option under a row, with what can be done with it.
function describeOption(child, named) {
  const label = `[row ${child.id}] ${child.htsno ? child.htsno + '  ' : ''}${child.description}`
  const names = named && named.get(child.id) ? `\n        Its statistical rows name: ${named.get(child.id)}` : ''
  if (child.general) return `${label}\n        TARIFF LINE ${child.rateLine}, rate ${child.general}. Submit this row if it covers the goods.${names}`
  if (child.rateLine) return `${label}\n        statistical breakout of ${child.rateLine}, same rate`
  if (child.children) return `${label}\n        ${child.children === 1 ? '1 option' : child.children + ' options'} below, open it to go on`
  return label
}

function describeRow({ node, children }, named) {
  const where = [...node.path, node.description].join(' > ')
  const head = `Row ${node.id}, heading ${node.heading}: ${where}`

  if (node.rateLine) {
    return `${head}\nThis row is TARIFF LINE ${node.rateLine}${node.general ? `, rate ${node.general}` : ''}. The rows under it are statistical breakouts and do not change the duty. Submit row ${node.id} if it covers the goods.`
  }
  if (!children.length) return `${head}\nNothing sits under this row and it carries no rate. Go back up and choose another option.`

  return `${head}\nOptions at this level. Compare only these with each other.\n\n${children.map((child) => describeOption(child, named)).join('\n')}`
}

const digits = (code) => String(code || '').replace(/\D/g, '')

// The notes that bear on an opened row, as text for the classifier and labels for the record.
// A heading gets more of them than a row further down, which has usually been shown them already.
async function notesAt(deps, config, { node, children }, deep) {
  if (!deps.notesFor || (config.configurable && config.configurable.notes === false)) return { text: '', labels: [] }

  const codes = [node, ...children].map((row) => digits(row.htsno)).filter((code) => code.length >= (deep ? 6 : 4))
  const goods = (config.configurable && config.configurable.goods) || ''
  const about = [goods, node.description, ...children.map((child) => child.description)].join('. ')

  let notes = []
  try {
    notes = await deps.notesFor({ chapter: node.chapter, codes, about, limit: deep ? 2 : 4, budget: deep ? 1800 : 3600 })
  } catch (error) {
    return { text: '', labels: [] }
  }
  if (!notes.length) return { text: '', labels: [] }

  const body = notes.map((note) => `[${note.label}]\n${note.text}`).join('\n\n')
  return {
    text: `\n\nNotes from the schedule that bear on this choice. They are part of its legal text. Where a note defines a term, the term means only what the note says.\n\n${body}`,
    labels: notes.map((note) => note.label)
  }
}

const LOOKUP_LABELS = { name: 'Name', brand: 'Brand', what_it_is: 'What it is', materials: 'Materials', made_for: 'Made for', other_facts: 'Other facts' }

function lookupDetail(found) {
  if (!found.found) return ['Nothing reliable came back']
  return [...Object.entries(LOOKUP_LABELS).filter(([field]) => found[field]).map(([field, label]) => `${label}: ${found[field]}`), `Confidence: ${found.confidence}`]
}

function describeLookup(query, found) {
  if (!found.found) return `Nothing reliable came back for "${query}". Ask the user what the product is.`
  return `What the web says about "${query}". This is evidence about the product. The user has not confirmed it.\n\n${lookupDetail(found).join('\n')}`
}

// The tools that look things up. deps supplies the search, the outline and the web lookup.
function lookupTools(deps) {
  const searchHeadings = tool(async ({ query }, config) => {
    const provider = (config.configurable && config.configurable.search) || deps.searchProvider
    const found = await deps.search(query, provider)
    const headings = groupByHeading(found.results)
    return {
      text: describeHeadings(query, headings),
      step: { title: `Searched the schedule for "${query}"`, detail: headings.map((h) => `${h.heading} ${h.text}`), note: found.note }
    }
  }, {
    name: 'search_headings',
    description: 'Semantic search over the tariff schedule. Returns the four digit headings whose lines are closest in meaning to the query, with their heading text. Use it to find candidate headings, not to pick a line.',
    schema: z.object({ query: z.string().describe('The goods in the kind of words the schedule uses: article, material, use') })
  })

  const openHeading = tool(async ({ heading, rule }, config) => {
    const opened = await deps.openNode(await deps.getHeadingNode(heading))
    if (!opened) return { text: `There is no heading ${heading}.`, step: { title: `Tried heading ${heading}, which does not exist` } }
    const notes = await notesAt(deps, config, opened, false)
    return { text: describeRow(opened, await namedUnder(deps, opened.children)) + notes.text, step: { title: `Opened heading ${opened.node.heading}`, detail: [opened.node.description], row: opened.node.id, notes: notes.labels, rules: rulesIn(rule) } }
  }, {
    name: 'open_heading',
    description: 'Opens a four digit heading and lists the options one level below it.',
    schema: z.object({
      heading: z.string().describe('Four digits, e.g. 6403'),
      rule: z.string().optional().describe('The General Rule of Interpretation that put the goods in this heading, e.g. "1" or "3(b)"')
    })
  })

  const openRow = tool(async ({ row }, config) => {
    const opened = await deps.openNode(await deps.getNode(row))
    if (!opened) return { text: `There is no row ${row}.`, step: { title: `Tried row ${row}, which does not exist` } }
    const notes = opened.children.length ? await notesAt(deps, config, opened, true) : { text: '', labels: [] }
    return { text: describeRow(opened, await namedUnder(deps, opened.children)) + notes.text, step: { title: `Went into "${opened.node.description}"`, detail: [opened.children.length === 1 ? '1 option at this level' : `${opened.children.length} options at this level`], row: opened.node.id, notes: notes.labels, rules: ['GRI 6'] } }
  }, {
    name: 'open_row',
    description: 'Opens one of the listed options by its row number and lists the options one level below it.',
    schema: z.object({ row: z.number().int().describe('The row number shown in brackets') })
  })

  const tools = [searchHeadings, openHeading, openRow]
  if (!deps.lookUp) return tools

  const lookUpProduct = tool(async ({ query }) => {
    const found = await deps.lookUp(query)
    return {
      text: describeLookup(query, found),
      step: { title: `Looked up "${query}" on the web`, detail: lookupDetail(found), sources: found.sources, lookup: { query, ...found } }
    }
  }, {
    name: 'look_up_product',
    description: 'Searches the web to identify goods that are given as a model number, SKU or brand product name, and returns what the product is, what it is made of and who it is for. Use it when the goods are named and not described.',
    schema: z.object({ query: z.string().describe('The model number or product name as given, with the brand if it is known') })
  })

  return [...tools, lookUpProduct]
}

// The two tools that change what the graph does next. Their nodes act on the call, so neither runs any code of its own.
const askUser = tool(async () => '', {
  name: 'ask_user',
  description: 'Asks the user one question about the goods when the choice at the current level depends on a fact that was not given.',
  schema: z.object({
    question: z.string().describe('One short question in plain words'),
    options: z.array(z.string()).optional().describe('A short list of answers to choose from, when one covers it'),
    why: z.string().optional().describe('One sentence on what the answer decides, in plain words'),
    how_to_tell: z.string().optional().describe('One sentence on how the user could find the answer, such as where it is printed on the product or its paperwork')
  })
})

const submitClassification = tool(async () => '', {
  name: 'submit_classification',
  description: 'Records the final classification. The row must be a row marked TARIFF LINE, or one under it.',
  schema: z.object({
    row: z.number().int().describe('The row number of the tariff line'),
    reasoning: z.string().describe('Two or three sentences on why this heading and this line, naming the facts that decided it'),
    rules: z.string().optional().describe('The General Rules of Interpretation the classification rests on, e.g. "1, 6" or "1, 3(b), 6"'),
    assumed: z.string().optional().describe('Facts a choice depended on that the user was asked for and could not give, and what was taken in their place. Leave out when nothing was assumed.')
  })
})

module.exports = { lookupTools, askUser, submitClassification }
