'use strict'

const test = require('node:test')
const assert = require('node:assert')
const { RULES, rulesIn } = require('../lib/agent/rules')

test('rules are read out of what the model wrote, however it wrote them', () => {
  assert.deepStrictEqual(rulesIn('1, 3(b) and 6'), ['GRI 1', 'GRI 3(b)', 'GRI 6'])
  assert.deepStrictEqual(rulesIn('GRI 6, GRI 1'), ['GRI 1', 'GRI 6'])
  assert.deepStrictEqual(rulesIn('Rule 3b'), ['GRI 3(b)'])
  assert.deepStrictEqual(rulesIn('5(a)'), ['GRI 5'])
  assert.deepStrictEqual(rulesIn('4 and 2(a)'), ['GRI 2(a)', 'GRI 4'])
})

test('a number that is not a rule is left out', () => {
  assert.deepStrictEqual(rulesIn('heading 6403.91 under GRI 6'), ['GRI 6'])
  assert.deepStrictEqual(rulesIn('7'), [])
  assert.deepStrictEqual(rulesIn('3'), [], 'rule 3 has three parts and none was named')
  assert.deepStrictEqual(rulesIn(undefined), [])
  assert.ok(Object.values(RULES).every((text) => text.endsWith('.')))
})
