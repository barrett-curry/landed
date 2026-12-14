'use strict'

const { round } = require('./money')

// Units a specific rate can be charged in, and how each is written in the schedule.
// factor converts one of the written unit into the base unit the shipment is measured in.
const UNITS = {
  'kg': { base: 'kg', factor: 1 },
  'g': { base: 'kg', factor: 0.001 },
  't': { base: 'kg', factor: 1000 },
  'liter': { base: 'liter', factor: 1 },
  'liters': { base: 'liter', factor: 1 },
  'pf.liter': { base: 'proof liter', factor: 1 },
  'bbl': { base: 'barrel', factor: 1 },
  'each': { base: 'item', factor: 1 },
  'head': { base: 'item', factor: 1 },
  'doz.': { base: 'item', factor: 12 },
  'gross': { base: 'item', factor: 144 },
  '1000': { base: 'item', factor: 1000 },
  '1,000': { base: 'item', factor: 1000 },
  'pr.': { base: 'pair', factor: 1 },
  'prs.': { base: 'pair', factor: 1 },
  'jewel': { base: 'jewel', factor: 1 },
  'm': { base: 'meter', factor: 1 },
  'm2': { base: 'square meter', factor: 1 },
  'm²': { base: 'square meter', factor: 1 },
  'm3': { base: 'cubic meter', factor: 1 },
  'm³': { base: 'cubic meter', factor: 1 }
}

const PLURAL = { kg: 'kilograms', liter: 'liters', 'proof liter': 'proof liters', barrel: 'barrels', item: 'items', pair: 'pairs', jewel: 'jewels', meter: 'meters', 'square meter': 'square meters', 'cubic meter': 'cubic meters' }

const PERCENT = /^(\d+(?:\.\d+)?)(?:\s+(\d+)\/(\d+))?\s*%(?:\s+on\s+(?:the\s+value\s+of\s+)?(.+))?$/
const MONEY = /^(\$?)(\d+(?:\.\d+)?)(¢?)\s*(?:\/\s*|\s+)(pf\.\s?liter|[^\s,]+)(?:\s*,?\s*(?:on|of|including)\s+(.+))?$/

// One part of a rate: a percentage of a value, or an amount of money per unit.
// "of" is set when the part applies to something narrower than the whole shipment,
// such as the drained weight or the value of a watch case.
function parseTerm(text) {
  const term = text.trim().replace('/clean kg', '/kg of clean weight')

  const percent = term.match(PERCENT)
  if (percent) {
    const fraction = percent[2] ? Number(percent[2]) / Number(percent[3]) : 0
    const parsed = { type: 'percent', percent: Number(percent[1]) + fraction }
    if (percent[4]) parsed.of = percent[4].trim()
    return parsed
  }

  const money = term.match(MONEY)
  if (money && (money[1] || money[3])) {
    const unit = UNITS[money[4].replace(/\s+/g, '').toLowerCase()]
    if (unit) {
      // Rounded so that 0.9 cents is 0.009 dollars and not 0.009000000000000001.
      const dollars = money[3] ? Number((Number(money[2]) / 100).toFixed(8)) : Number(money[2])
      const parsed = { type: 'specific', dollars, per: unit.factor, unit: unit.base }
      if (money[5]) parsed.of = money[5].trim()
      return parsed
    }
  }

  return null
}

// Reads a rate of duty as written in the schedule.
// kind is free, ad_valorem (a percentage), specific (money per unit), compound (both),
// or unsupported when the rate depends on something this does not model.
function parseRate(text) {
  const rate = String(text || '').replace(/\s+/g, ' ').trim()
  if (!rate) return { kind: 'unsupported', text: rate, terms: [] }
  if (/^free$/i.test(rate)) return { kind: 'free', text: rate, terms: [] }

  const terms = rate.split('+').map(parseTerm)
  if (terms.some((term) => !term)) return { kind: 'unsupported', text: rate, terms: [] }

  const percents = terms.filter((term) => term.type === 'percent').length
  const kind = percents === terms.length ? 'ad_valorem' : (percents === 0 ? 'specific' : 'compound')
  return { kind, text: rate, terms }
}

// The name a measurement is stored and asked for under.
function keyOf(term) {
  if (term.type === 'percent') return `value of ${term.of}`
  return term.of ? `${term.unit} (${term.of})` : term.unit
}

// What a rate needs to be told before it can be worked out, each with the question to ask.
// A plain percentage needs nothing beyond the customs value.
function needsOf(rate) {
  const needs = new Map()
  for (const term of rate.terms) {
    if (term.type === 'percent' && !term.of) continue
    const key = keyOf(term)
    if (needs.has(key)) continue

    needs.set(key, term.type === 'percent'
      ? { key, kind: 'value', ask: `What is the value in US dollars of ${term.of}?` }
      : { key, kind: 'quantity', unit: term.unit, ask: `How many ${PLURAL[term.unit] || term.unit}${term.of ? ` (${term.of})` : ''} are in the shipment?` })
  }
  return [...needs.values()]
}

const money = (amount) => `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// Works out the duty in dollars. value is the customs value in dollars. measures maps a
// measurement's key to its amount, e.g. { kg: 120, 'value of the case': 40 }.
// Returns what is still missing when it cannot finish, and never guesses.
function computeDuty(rate, { value, measures = {} } = {}) {
  if (rate.kind === 'unsupported') return { computable: false, reason: 'unsupported', duty: null, steps: [], missing: [] }

  const missing = needsOf(rate).filter((need) => !(Number(measures[need.key]) > 0))
  if (missing.length) return { computable: false, reason: 'missing', duty: null, steps: [], missing }

  const steps = rate.terms.map((term) => {
    if (term.type === 'percent') {
      const base = term.of ? Number(measures[keyOf(term)]) : value
      return { label: `${term.percent}% of ${money(base)}${term.of ? ` (${term.of})` : ''}`, amount: base * term.percent / 100 }
    }
    const quantity = Number(measures[keyOf(term)])
    const each = term.dollars < 1 ? `${+(term.dollars * 100).toFixed(4)}¢` : `$${term.dollars}`
    const per = term.per === 1 ? term.unit : `${term.per} ${PLURAL[term.unit] || term.unit}`
    return { label: `${each} per ${per} x ${quantity} ${quantity === 1 ? term.unit : (PLURAL[term.unit] || term.unit)}${term.of ? ` (${term.of})` : ''}`, amount: (quantity / term.per) * term.dollars }
  })

  const duty = round(steps.reduce((sum, step) => sum + step.amount, 0))
  return { computable: true, duty, steps: steps.map((step) => ({ ...step, amount: round(step.amount) })), missing: [] }
}

module.exports = { parseRate, computeDuty, needsOf }
