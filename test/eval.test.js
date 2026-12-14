'use strict'

const test = require('node:test')
const assert = require('node:assert')
const { rankOf, headingRankOf, summarize, mergeResults, scoreCode, summarizeAgent } = require('../lib/eval')

test('rank counts from one and is null when the code is absent', () => {
  const results = [{ code: '6405.10.00' }, { code: '6403.91.60' }]
  assert.strictEqual(rankOf(results, '6403.91.60'), 2)
  assert.strictEqual(rankOf(results, '0901.21.00'), null)
})

test('summary counts hits at each depth and averages the reciprocal ranks', () => {
  const summary = summarize([1, 2, 8, null])
  assert.deepStrictEqual(summary, { total: 4, top1: 1, top5: 2, top20: 3, missed: 1, mrr: 0.406 })
})

test('merging keeps the best score for a line found twice and orders by score', () => {
  const merged = mergeResults([
    [{ code: 'A', score: 0.8 }, { code: 'B', score: 0.7 }],
    [{ code: 'B', score: 0.9 }, { code: 'C', score: 0.6 }]
  ], 2)
  assert.deepStrictEqual(merged, [{ code: 'B', score: 0.9 }, { code: 'A', score: 0.8 }])
})

test('heading rank counts distinct headings, so sibling lines do not push the right heading down', () => {
  const results = [{ code: '6405.10.00' }, { code: '6404.11.90' }, { code: '6404.19.36' }, { code: '6403.91.60' }]
  assert.strictEqual(headingRankOf(results, '6403.91.60'), 3)
  assert.strictEqual(headingRankOf(results, '6403.19.30'), 3, 'a different line under the same heading still counts')
  assert.strictEqual(headingRankOf(results, '0901.21.00'), null)
})


test('a vector cut short keeps its first numbers and is scaled back to length one', () => {
  const { shorten, promptsFor } = require('../lib/embeddings')
  const cut = shorten([3, 4, 12], 2)
  assert.deepStrictEqual(cut.map((x) => Math.round(x * 10) / 10), [0.6, 0.8])
  assert.deepStrictEqual(shorten([1, 2], 0), [1, 2], 'no setting keeps the whole vector')
  assert.match(promptsFor('Qwen3-Embedding-8B').queryPrefix, /^Instruct: /)
  assert.strictEqual(promptsFor('Xenova/all-MiniLM-L6-v2').queryPrefix, '')
})

test('a classification is scored at the line, the subheading and the heading', () => {
  assert.deepStrictEqual(scoreCode('6403.91.60', '6403.91.60'), { line: true, subheading: true, heading: true })
  assert.deepStrictEqual(scoreCode('6403.91.60', '6403.91.90'), { line: false, subheading: true, heading: true })
  assert.deepStrictEqual(scoreCode('6403.91.60', '6403.99.60'), { line: false, subheading: false, heading: true })
  assert.deepStrictEqual(scoreCode('6403.91.60', '6402.91.50'), { line: false, subheading: false, heading: false })
  assert.deepStrictEqual(scoreCode('6403.91.60', null), { line: false, subheading: false, heading: false })
})

test('agent runs are totalled next to what search alone would have picked', () => {
  const run = (got, searched, asked, toolCalls, seconds) => ({
    got, agent: scoreCode('6403.91.60', got), search: scoreCode('6403.91.60', searched), asked: Array(asked).fill({}), toolCalls, seconds
  })
  const totals = summarizeAgent([run('6403.91.60', '6403.99.60', 2, 6, 20), run('6403.91.90', '6403.91.60', 0, 4, 10), run(null, '6109.10.00', 1, 16, 45)])
  assert.deepStrictEqual(totals, { cases: 3, line: 1, subheading: 2, heading: 2, unfinished: 1, searchLine: 1, searchHeading: 2, questions: 1, toolCalls: 8.7, seconds: 25, modelCalls: 0, inputTokens: 0, outputTokens: 0 })
})
