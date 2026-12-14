'use strict'

// Where the expected code sits in a list of search results, counting from 1. Null when it is absent.
function rankOf(results, code) {
  const index = results.findIndex((line) => line.code === code)
  return index === -1 ? null : index + 1
}

// Standard retrieval scores for a list of ranks.
function summarize(ranks) {
  const total = ranks.length
  const within = (n) => ranks.filter((rank) => rank !== null && rank <= n).length
  const reciprocal = ranks.reduce((sum, rank) => sum + (rank ? 1 / rank : 0), 0)

  return {
    total,
    top1: within(1),
    top5: within(5),
    top20: within(20),
    missed: ranks.filter((rank) => rank === null).length,
    mrr: total ? Math.round((reciprocal / total) * 1000) / 1000 : 0
  }
}

// Where the right four digit heading first appears when results are reduced to their distinct headings.
// This is the score that matters when search is only used to propose headings to open.
function headingRankOf(results, code) {
  const wanted = code.slice(0, 4)
  const headings = [...new Set(results.map((line) => line.code.slice(0, 4)))]
  const index = headings.indexOf(wanted)
  return index === -1 ? null : index + 1
}

// Combines the results of several searches for the same product into one list.
// A line found by more than one search keeps its best score.
function mergeResults(lists, limit) {
  const best = new Map()
  for (const line of lists.flat()) {
    const seen = best.get(line.code)
    if (!seen || line.score > seen.score) best.set(line.code, line)
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit)
}

const digits = (code) => String(code || '').replace(/\D/g, '')

// How close a classification came: the same line, the same six digit subheading, the same heading.
function scoreCode(expected, got) {
  const want = digits(expected)
  const have = digits(got)
  return {
    line: Boolean(have) && have.slice(0, 8) === want.slice(0, 8),
    subheading: Boolean(have) && have.slice(0, 6) === want.slice(0, 6),
    heading: Boolean(have) && have.slice(0, 4) === want.slice(0, 4)
  }
}

// Totals for a set of agent runs. Each case has agent and search scores, and counts of what it took.
function summarizeAgent(cases) {
  const count = (pick) => cases.filter(pick).length
  const mean = (pick) => (cases.length ? Math.round(cases.reduce((sum, c) => sum + pick(c), 0) / cases.length * 10) / 10 : 0)
  return {
    cases: cases.length,
    line: count((c) => c.agent.line),
    subheading: count((c) => c.agent.subheading),
    heading: count((c) => c.agent.heading),
    unfinished: count((c) => !c.got),
    searchLine: count((c) => c.search.line),
    searchHeading: count((c) => c.search.heading),
    questions: mean((c) => c.asked.length),
    toolCalls: mean((c) => c.toolCalls),
    seconds: mean((c) => c.seconds),
    modelCalls: mean((c) => c.modelCalls || 0),
    inputTokens: Math.round(mean((c) => c.inputTokens || 0)),
    outputTokens: Math.round(mean((c) => c.outputTokens || 0))
  }
}

module.exports = { rankOf, headingRankOf, summarize, mergeResults, scoreCode, summarizeAgent }
