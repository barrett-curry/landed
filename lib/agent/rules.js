'use strict'

// The General Rules of Interpretation, each in a sentence, in the order they are applied.
const RULES = {
  'GRI 1': 'The words of the headings and the section and chapter notes decide.',
  'GRI 2(a)': 'An unfinished or unassembled article is classified as the finished one when it already has its essential character.',
  'GRI 2(b)': 'A heading for a material also covers that material mixed or combined with others.',
  'GRI 3(a)': 'When two headings could apply, the one that describes the goods more specifically wins.',
  'GRI 3(b)': 'Sets, mixtures and goods made of several parts are classified by the part that gives them their essential character.',
  'GRI 3(c)': 'When nothing else settles it, the heading that comes last in number wins.',
  'GRI 4': 'Goods that fit no heading go with the goods they are most like.',
  'GRI 5': 'A case made for an article, and ordinary packing, are classified with what they hold.',
  'GRI 6': 'Subheadings are compared only with others at the same level, by the same rules.'
}

const ORDER = Object.keys(RULES)

// The rules named in a piece of text such as "1, 3(b) and 6", by their names in RULES and in rule order.
// A number that is part of a tariff code is not a rule.
function rulesIn(text) {
  const found = new Set()
  for (const [, number, letter] of String(text || '').matchAll(/(?<![\d.])([1-6])(?:\s*\(?([a-c])\b\)?)?(?![\d.])/gi)) {
    const name = [`GRI ${number}(${(letter || '').toLowerCase()})`, `GRI ${number}`].find((candidate) => candidate in RULES)
    if (name) found.add(name)
  }
  return ORDER.filter((name) => found.has(name))
}

const describeRules = (names) => names.map((rule) => ({ rule, text: RULES[rule] }))

module.exports = { RULES, rulesIn, describeRules }
