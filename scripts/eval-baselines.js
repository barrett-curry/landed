'use strict'

// Two simpler ways of choosing a tariff line, scored on the same 64 products as the agent.
//   alone: the model is given the product and asked for the code, with nothing to read.
//   pick:  the model is shown the top 20 search results and asked to choose one.
// node scripts/eval-baselines.js [--provider anthropic|cluster] [--search local|cluster] [--parallel N]

require('../lib/env')

const fs = require('fs')
const path = require('path')
const { HumanMessage, SystemMessage } = require('@langchain/core/messages')
const { searchTariff, getTariffLine } = require('../lib/tariff-search')
const { makeModel, textOf } = require('../lib/llm')
const { inParallel } = require('../lib/pool')
const { scoreCode } = require('../lib/eval')
const { closeDb } = require('../lib/db')
const { EVAL, option, loadCases } = require('./common')

const CANDIDATES = 20

const ALONE = `You classify goods under the Harmonized Tariff Schedule of the United States.
Reply with the eight digit tariff line for the product, written as 0000.00.00, and nothing else.`

const PICK = `You classify goods under the Harmonized Tariff Schedule of the United States.
You are shown a product and a numbered list of tariff lines found by a search. Choose the line that covers the product.
Reply with that line's code, written as 0000.00.00, and nothing else. If none of them covers it, reply with the code you believe is right.`

// The tariff code in a reply, as 0000.00.00. A code written with its dots is preferred over a bare run of digits.
function codeIn(text) {
  const reply = String(text)
  const match = reply.match(/\b(\d{4})\.(\d{2})\.(\d{2})/) || reply.match(/\b(\d{4})(\d{2})(\d{2})\b/)
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null
}

// A reply that is only a position in the list counts as choosing that line.
function numberIn(text, found) {
  const match = String(text).trim().match(/^#?(\d{1,2})\.?$/)
  const line = match && found[Number(match[1]) - 1]
  return line ? line.code : null
}

async function runCase(item, kind, model, search) {
  const started = Date.now()
  const record = { product: item.product, code: item.code, set: item.set, got: null, exists: false, offered: null, reply: null, stopped: null, error: null }

  try {
    let prompt = `Product: ${item.product}`
    let found = []
    if (kind === 'pick') {
      found = await searchTariff(item.product, { limit: CANDIDATES, provider: search })
      record.offered = found.some((line) => line.code === item.code)
      prompt += '\n\nTariff lines found:\n' + found.map((line, i) => `${i + 1}. ${line.code}  ${[...line.path, line.description].join(' > ')}`).join('\n')
    }

    const reply = await model.invoke([new SystemMessage(kind === 'pick' ? PICK : ALONE), new HumanMessage(prompt)])
    const text = textOf(reply)
    const meta = reply.response_metadata || {}
    record.reply = text.slice(0, 300)
    record.stopped = meta.stop_reason || meta.finish_reason || null
    record.got = codeIn(text) || numberIn(text, found)
    record.exists = Boolean(record.got && await getTariffLine(record.got))
  } catch (error) {
    record.error = error.message
  }

  record.score = scoreCode(item.code, record.got)
  record.seconds = Math.round((Date.now() - started) / 100) / 10
  return record
}

function totals(records) {
  const count = (pick) => records.filter(pick).length
  return {
    cases: records.length,
    line: count((r) => r.score.line),
    subheading: count((r) => r.score.subheading),
    heading: count((r) => r.score.heading),
    madeUp: count((r) => r.got && !r.exists),
    noAnswer: count((r) => !r.got),
    offered: records.some((r) => r.offered !== null) ? count((r) => r.offered) : null,
    seconds: Math.round(records.reduce((sum, r) => sum + r.seconds, 0) / records.length * 10) / 10
  }
}

async function main() {
  const provider = option('provider', 'anthropic')
  const search = option('search', 'local')
  const model = makeModel(provider)
  const cases = loadCases()

  for (const kind of ['alone', 'pick']) {
    const records = await inParallel(cases, Number(option('parallel', 4)), (item) => runCase(item, kind, model, search))
    const plain = records.filter((r) => r.set !== 'hard')
    const hard = records.filter((r) => r.set === 'hard')
    const summary = { everyday: totals(plain), hard: totals(hard) }

    const label = kind === 'alone' ? `${provider}, model alone` : `${provider}, choosing from the top ${CANDIDATES} of ${search} search`
    for (const [set, t] of Object.entries(summary)) {
      console.log(`${label.padEnd(58)} ${set.padEnd(9)} line ${t.line}/${t.cases}  heading ${t.heading}/${t.cases}  codes that do not exist ${t.madeUp}` +
        (t.offered === null ? '' : `  right line was among those offered ${t.offered}/${t.cases}`) + `  ${t.seconds}s`)
    }

    const name = kind === 'alone' ? `baseline-alone-${provider}` : `baseline-pick-${provider}-${search}`
    fs.writeFileSync(path.join(EVAL, `${name}.json`), JSON.stringify({ ranAt: new Date().toISOString(), kind, provider, search: kind === 'pick' ? search : null, totals: summary, cases: records }, null, 2))
  }
}

main()
  .catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(() => closeDb())
