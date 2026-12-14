'use strict'

const test = require('node:test')
const assert = require('node:assert')
const { parseSpecial, preferencesFor } = require('../lib/programs')
const { computeFees } = require('../lib/fees')
const { estimate } = require('../lib/estimate')

const BOOTS = {
  code: '6403.91.60', path: ['Footwear', 'Covering the ankle'], description: 'For men, youths and boys',
  general: '8.5%', special: 'Free (AU,BH,CL,CO,D,E,IL,JO,KR,MA,OM,P,PA,PE,R,S,SG)', other: '20%',
  notes: ['See 9903.88.15.', 'See statistical note 1 to this chapter.']
}
const HONEY = { code: '0409.00.00', path: [], description: 'Natural honey', general: '1.9¢/kg', special: 'Free (A+,AU,BH,CL,CO,D,E,IL,JO,KR,MA,OM,P,PA,PE,S,SG)', other: '6.6¢/kg', notes: [] }

test('a special column splits into its rate groups', () => {
  assert.deepStrictEqual(parseSpecial('Free (AU,BH) 4% (JP)'), [{ rate: 'Free', codes: ['AU', 'BH'] }, { rate: '4%', codes: ['JP'] }])
  assert.deepStrictEqual(parseSpecial(''), [])
})

test('a named agreement is matched to the country, broad programs are only possible', () => {
  const mexico = preferencesFor(BOOTS.special, 'MX')
  assert.deepStrictEqual(mexico.filter((p) => p.certain).map((p) => p.code), ['S'])
  assert.deepStrictEqual(mexico.filter((p) => !p.certain), [], 'programs for other regions are not offered')

  assert.deepStrictEqual(preferencesFor(BOOTS.special, 'CN'), [], 'China has no agreement and is in none of the regions')

  const kenya = preferencesFor(BOOTS.special, 'KE')
  assert.deepStrictEqual(kenya.map((p) => [p.code, p.certain]), [['D', false]], 'a regional program is offered as possible, not certain')
  assert.deepStrictEqual(preferencesFor(HONEY.special, 'KE').map((p) => p.code), ['D'])
  assert.deepStrictEqual(preferencesFor(HONEY.special, 'ET').map((p) => p.code), ['A+', 'D'])
  assert.deepStrictEqual(preferencesFor(HONEY.special, 'AR'), [])
})

test('the processing fee has a floor, a ceiling and a flat amount for small entries', () => {
  assert.strictEqual(computeFees({ value: 5000, mode: 'air' })[0].amount, 34.58)
  assert.strictEqual(computeFees({ value: 50000, mode: 'air' })[0].amount, 173.2)
  assert.strictEqual(computeFees({ value: 1000000, mode: 'air' })[0].amount, 670.86)
  assert.strictEqual(computeFees({ value: 800, mode: 'air' })[0].amount, 2.77)
})

test('the harbor fee is only charged on ocean shipments', () => {
  assert.deepStrictEqual(computeFees({ value: 10000, mode: 'ocean' }).map((f) => f.amount), [34.64, 12.5])
  assert.strictEqual(computeFees({ value: 10000, mode: 'air' }).length, 1)
})

test('the general rate is used unless a special rate is claimed', () => {
  const result = estimate({ line: BOOTS, origin: 'MX', value: 10000, mode: 'truck' })
  assert.strictEqual(result.basis, 'general')
  assert.strictEqual(result.duty, 850)
  assert.strictEqual(result.total, 884.64)
  assert.strictEqual(result.landed, 10884.64)

  const ask = result.questions.find((q) => q.key === 'claim:S')
  assert.strictEqual(ask.kind, 'yesno')
  assert.match(ask.ask, /qualify as originating under the US-Mexico-Canada Agreement/)
})

test('claiming the agreement applies its rate and stops asking about it', () => {
  const result = estimate({ line: BOOTS, origin: 'MX', value: 10000, mode: 'truck', claims: { S: true } })
  assert.strictEqual(result.basis, 'special')
  assert.strictEqual(result.duty, 0)
  assert.match(result.program, /USMCA/)
  assert.ok(!result.questions.some((q) => q.key === 'claim:S'))
})

test('saying no keeps the general rate and stops asking', () => {
  const result = estimate({ line: BOOTS, origin: 'MX', value: 10000, mode: 'truck', claims: { S: false } })
  assert.strictEqual(result.duty, 850)
  assert.ok(!result.questions.some((q) => q.key === 'claim:S'))
})

test('a column 2 country pays that rate and is offered no special one', () => {
  const result = estimate({ line: BOOTS, origin: 'RU', value: 10000, mode: 'ocean' })
  assert.strictEqual(result.basis, 'column 2')
  assert.strictEqual(result.duty, 2000)
  assert.deepStrictEqual(result.preferences, [])
})

test('a rate by weight asks for the weight, then works out', () => {
  const asked = estimate({ line: HONEY, origin: 'AR', value: 3000, mode: 'ocean' })
  assert.strictEqual(asked.computable, false)
  assert.strictEqual(asked.total, null)
  assert.deepStrictEqual(asked.questions.filter((q) => !q.optional).map((q) => q.key), ['kg'])

  const answered = estimate({ line: HONEY, origin: 'AR', value: 3000, mode: 'ocean', measures: { kg: 1000 } })
  assert.strictEqual(answered.duty, 19)
  assert.deepStrictEqual(answered.steps, [{ label: '1.9¢ per kg x 1000 kilograms', amount: 19 }])
})

test('pointers to additional duties are surfaced, other notes are not', () => {
  const result = estimate({ line: BOOTS, origin: 'CN', value: 10000 })
  assert.deepStrictEqual(result.additionalDuties, ['See 9903.88.15.'])
  assert.match(result.excluded, /Section 301/)
})

test('an estimate says what it leaves out, where its numbers come from, and why it asks', () => {
  const boots = estimate({ line: BOOTS, origin: 'CN', value: 1000 })
  assert.strictEqual(boots.notIncluded.length, 4)
  assert.ok(boots.notIncluded.every((item) => item.name && item.what))
  assert.match(boots.asOf.schedule, /Harmonized Tariff Schedule/)
  assert.strictEqual(boots.asOf.fees, 'fiscal year 2027')

  const honey = estimate({ line: HONEY, origin: 'CN', value: 1000 })
  assert.match(honey.questions[0].why, /1\.9¢\/kg/)
})
