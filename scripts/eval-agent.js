'use strict'

// Runs products with known tariff lines through the agent and scores it against the top search result.
// node scripts/eval-agent.js [--provider anthropic|cluster] [--search local|cluster]
//                            [--answers informed|unsure|none] [--set all|development|held-out|hard|everything]
//                            [--lookup on|off] [--notes on|off] [--limit N] [--parallel N] [--tag name]
// informed: a second model answers the agent's questions as an importer who knows the product.
// unsure: every question gets "Not sure".
// none: the agent is not allowed to ask at all.

require('../lib/env')

const fs = require('fs')
const path = require('path')
const { HumanMessage, SystemMessage } = require('@langchain/core/messages')
const { newThread, send, answer } = require('../lib/agent')
const { searchTariff, getTariffLine } = require('../lib/tariff-search')
const { makeModel, textOf } = require('../lib/llm')
const { inParallel } = require('../lib/pool')
const { scoreCode, summarizeAgent } = require('../lib/eval')
const { closeDb } = require('../lib/db')
const { EVAL, option, loadCases } = require('./common')

const MAX_QUESTIONS = 8

// The importer is given the text of the right line as what it knows about its own goods.
const IMPORTER = `You are an importer. A customs broker is asking you a question about your product so they can classify it.
Answer truthfully from what you know about the product, in a few words. If options are given and one fits, reply with that option exactly.
If what you know does not settle the question, reply "Not sure". Never mention tariff codes.`

async function importerAnswer(importer, item, line, question) {
  const known = [`Product: ${item.product}`, item.facts && `Also true: ${item.facts}`, line && `How the tariff schedule describes it: ${[...line.path, line.description].join(' > ')}`]
  const asked = question.options.length ? `${question.ask}\nOptions: ${question.options.join(' | ')}` : question.ask
  const reply = await importer.invoke([new SystemMessage(IMPORTER), new HumanMessage(`${known.filter(Boolean).join('\n')}\n\nQuestion: ${asked}`)])
  return textOf(reply) || 'Not sure'
}

async function runCase(item, settings) {
  const started = Date.now()
  const record = { ...item, got: null, path: null, asked: [], toolCalls: 0, modelCalls: 0, inputTokens: 0, outputTokens: 0, steps: [], error: null }

  try {
    const top = (await searchTariff(item.product, { limit: 1, provider: settings.search }))[0]
    record.searched = top ? top.code : null

    const thread = newThread()
    const onUsage = (usage) => { record.modelCalls++; record.inputTokens += usage.input; record.outputTokens += usage.output }
    const choices = { provider: settings.provider, search: settings.search, ask: settings.answers !== 'none', lookup: settings.lookup, notes: settings.notes, onUsage }
    let result = await send(thread, { message: item.product, fields: { origin: 'CN', value: 1000, mode: 'ocean' } }, choices)

    // Only questions about the product are answered. A question about weight means it has already classified.
    while (result.status === 'question' && result.question.kind !== 'measures' && record.asked.length < MAX_QUESTIONS) {
      const question = result.question.questions[0]
      let reply = 'Not sure'
      if (question.key === 'description') reply = item.product
      else if (settings.answers === 'informed') reply = await importerAnswer(settings.importer, item, settings.lines.get(item.code), question)

      record.asked.push({ ask: question.ask, options: question.options || [], answer: reply })
      result = await answer(thread, { [question.key]: reply }, choices)
    }

    if (result.classification) {
      record.got = result.classification.code
      record.path = result.classification.path
      record.reasoning = result.classification.reasoning
      record.assumed = result.classification.assumed
    }
    record.steps = result.steps.map((step) => step.title)
    record.rules = result.classification ? (result.classification.rules || []).map((item) => item.rule) : []
    record.lookups = result.lookups || []
    record.toolCalls = result.steps.filter((step) => step.tool).length
  } catch (error) {
    record.error = error.message
  }

  record.agent = scoreCode(item.code, record.got)
  record.search = scoreCode(item.code, record.searched)
  record.seconds = Math.round((Date.now() - started) / 100) / 10

  const mark = record.agent.line ? 'line   ' : (record.agent.heading ? 'heading' : (record.got ? 'wrong  ' : 'none   '))
  console.log(`  ${mark}  ${item.product.padEnd(44)} want ${item.code}  got ${(record.got || '-').padEnd(10)}  search ${record.searched || '-'}  ${record.asked.length}q  ${record.seconds}s${record.error ? `  ERROR ${record.error.slice(0, 80)}` : ''}`)
  return record
}

function printTotals(label, totals) {
  const of = (n) => `${n}/${totals.cases}`.padEnd(7)
  console.log(`${label.padEnd(13)} agent: line ${of(totals.line)} subheading ${of(totals.subheading)} heading ${of(totals.heading)} unfinished ${String(totals.unfinished).padEnd(3)}` +
    ` | search alone: line ${of(totals.searchLine)} heading ${of(totals.searchHeading)}` +
    ` | per product: ${totals.questions} questions, ${totals.toolCalls} tool calls, ${totals.modelCalls} model calls, ${totals.inputTokens} tokens in, ${totals.outputTokens} out, ${totals.seconds}s`)
}

async function main() {
  const settings = {
    provider: option('provider', 'anthropic'),
    search: option('search', 'local'),
    answers: option('answers', 'informed'),
    lookup: option('lookup', 'on') !== 'off',
    notes: option('notes', 'on') !== 'off',
    set: option('set', 'all'),
    lines: new Map()
  }
  const limit = Number(option('limit', 0))
  const cases = loadCases(settings.set).slice(0, limit || undefined)

  if (settings.answers === 'informed') {
    settings.importer = makeModel(process.env.EVAL_IMPORTER_PROVIDER || 'anthropic')
    for (const item of cases) settings.lines.set(item.code, await getTariffLine(item.code))
  }

  console.log(`${cases.length} products, reasoning by ${settings.provider}, search by ${settings.search}, answers ${settings.answers}, web lookup ${settings.lookup ? 'on' : 'off'}, notes ${settings.notes ? 'on' : 'off'}\n`)
  const records = await inParallel(cases, Number(option('parallel', 2)), (item) => runCase(item, settings))

  const totals = { all: summarizeAgent(records) }
  for (const set of ['development', 'held-out', 'hard']) {
    const part = records.filter((record) => record.set === set)
    if (part.length) totals[set] = summarizeAgent(part)
  }

  console.log()
  for (const [label, values] of Object.entries(totals)) printTotals(label, values)

  const parts = [settings.provider, settings.search, settings.answers, settings.set !== 'all' && settings.set, !settings.lookup && 'nolookup', !settings.notes && 'nonotes', option('tag', '')]
  const out = path.join(EVAL, `agent-${parts.filter(Boolean).join('-')}.json`)
  fs.writeFileSync(out, JSON.stringify({ ranAt: new Date().toISOString(), provider: settings.provider, search: settings.search, answers: settings.answers, lookup: settings.lookup, notes: settings.notes, set: settings.set, totals, cases: records }, null, 2))
  console.log(`\nSaved to ${path.relative(process.cwd(), out)}`)
}

main()
  .catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(() => closeDb())
