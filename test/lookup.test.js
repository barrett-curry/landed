'use strict'

const test = require('node:test')
const assert = require('node:assert')
const { readLookup } = require('../lib/lookup')

const hit = (title, url) => ({ type: 'web_search_result', title, url })

test('a lookup reply is read into product facts and the pages behind them', () => {
  const found = readLookup([
    { type: 'server_tool_use', name: 'web_search', input: { query: 'AB1234-601' } },
    { type: 'web_search_tool_result', content: [hit('Acme Court Shoe', 'https://acme.example/shoe'), hit('Dupe', 'https://acme.example/shoe'), hit('Bad', 'javascript:alert(1)')] },
    { type: 'text', text: 'Here it is: {"found": true, "name": "Court Shoe Low", "brand": "Acme", "what_it_is": "low top sneaker", ' },
    { type: 'text', text: '"materials": "leather upper,\\n rubber sole", "made_for": "men", "other_facts": "", "confidence": "high"}' }
  ])

  assert.strictEqual(found.found, true)
  assert.strictEqual(found.materials, 'leather upper, rubber sole')
  assert.strictEqual(found.confidence, 'high')
  assert.deepStrictEqual(found.sources, [{ title: 'Acme Court Shoe', url: 'https://acme.example/shoe' }])
})

test('a reply that is not usable counts as nothing found', () => {
  assert.strictEqual(readLookup([{ type: 'text', text: 'I could not find that product.' }]).found, false)
  assert.strictEqual(readLookup([{ type: 'text', text: '{"found": true, "name": "Thing", "what_it_is": ""}' }]).found, false)
  assert.strictEqual(readLookup([{ type: 'text', text: '{"found": false, "what_it_is": "shoe"}' }]).found, false)
  assert.strictEqual(readLookup([{ type: 'web_search_tool_result', content: { type: 'web_search_tool_result_error', error_code: 'unavailable' } }]).found, false)
})

test('markup and length are stripped from what a page said before it reaches the classifier', () => {
  const found = readLookup([{ type: 'text', text: JSON.stringify({ found: true, what_it_is: '<b>shoe</b> ' + 'x'.repeat(500), confidence: 'certain' }) }])
  assert.ok(!/[<>]/.test(found.what_it_is))
  assert.strictEqual(found.what_it_is.length, 300)
  assert.strictEqual(found.confidence, 'low')
})

test('the report tool carries the answer, quotes in a name and all', () => {
  const found = readLookup([
    { type: 'web_search_tool_result', content: [hit('Listing', 'https://shop.example/af1')] },
    { type: 'text', text: 'I found it.' },
    { type: 'tool_use', name: 'report_product', input: { found: true, name: 'Air Shoe High "Victorious" edition', brand: 'Acme', what_it_is: 'high top sneaker', materials: 'leather upper', made_for: 'men', confidence: 'medium' } }
  ])
  assert.strictEqual(found.found, true)
  assert.strictEqual(found.name, 'Air Shoe High "Victorious" edition')
  assert.strictEqual(found.other_facts, '')
  assert.strictEqual(found.confidence, 'medium')
})
