'use strict'

const { parseRate, computeDuty } = require('./rates')
const { COLUMN_2, preferencesFor } = require('./programs')
const { FEES, computeFees } = require('./fees')
const { SCHEDULE } = require('./source')
const { round } = require('./money')

// What an estimate leaves out, each with a line on what it is.
const EXCLUDED = 'Additional tariffs, such as those under Section 301 and Section 232, and antidumping or countervailing duties are not included.'
const NOT_INCLUDED = [
  { name: 'Section 301 duties', what: 'Added to goods made in particular countries after a trade investigation.' },
  { name: 'Section 232 duties', what: 'Added to particular kinds of goods on national security grounds, such as steel, aluminum, copper and things made from them.' },
  { name: 'Other tariffs set by presidential action', what: 'Tariffs on a country or a product imposed under other laws. They are announced by proclamation and change often.' },
  { name: 'Antidumping and countervailing duties', what: 'Set case by case on one product from one country. They are often far larger than the duty itself.' }
]

// Notes on a line that point into chapter 99, where additional duties are kept.
function additionalDutyNotes(line) {
  return (line.notes || []).filter((note) => /99\d\d\.\d\d/.test(note))
}

// Everything known about what one tariff line costs for one shipment.
//   line      a tariff line record
//   origin    two letter code of the country the goods were made in
//   value     customs value in US dollars
//   mode      ocean, air, truck or rail
//   measures  quantities and component values the rate asked for, by key
//   claims    program code -> true or false, whether the importer claims that special rate
// It returns the duty when it can, and otherwise the questions that would let it.
function estimate({ line, origin, value, mode = 'air', measures = {}, claims = {} }) {
  const country = String(origin || '').toUpperCase()
  const column2 = COLUMN_2.includes(country)
  const questions = []

  // Goods from a column 2 country pay that rate and cannot claim a special one.
  const preferences = column2 ? [] : preferencesFor(line.special, country).map((preference) => {
    const duty = computeDuty(parseRate(preference.rate), { value, measures })
    return { ...preference, claimed: claims[preference.code] === true, duty: duty.computable ? duty.duty : null }
  })

  // A special rate is only applied when the importer says the goods qualify for it.
  const claimed = preferences.find((preference) => preference.claimed)
  const basis = column2 ? 'column 2' : (claimed ? 'special' : 'general')
  const rateText = column2 ? line.other : (claimed ? claimed.rate : line.general)
  const rate = parseRate(rateText)
  const duty = computeDuty(rate, { value, measures })

  for (const need of duty.missing) questions.push({ ...need, why: `The rate on this line is ${rate.text}, so the duty cannot be worked out from the value alone.` })
  for (const preference of preferences) {
    if (preference.code in claims) continue
    questions.push({
      key: `claim:${preference.code}`,
      kind: 'yesno',
      optional: true,
      ask: preference.certain
        ? `Do the goods qualify as originating under ${preference.name}? If they do, the rate is ${preference.rate} in place of ${line.general}.`
        : `This line has a rate of ${preference.rate} under ${preference.name}. Is the program in effect, is the country a beneficiary, and do the goods qualify? Not verified here.`
    })
  }

  const fees = computeFees({ value, mode })
  const feeTotal = round(fees.reduce((sum, fee) => sum + fee.amount, 0))

  return {
    code: line.code,
    description: [...(line.path || []), line.description].join(' > '),
    origin: country,
    value,
    mode,
    basis,
    rate: { text: rate.text, kind: rate.kind },
    program: claimed ? claimed.name : null,
    computable: duty.computable,
    reason: duty.computable ? null : (duty.reason === 'unsupported'
      ? `The rate "${rate.text}" depends on something this cannot work out.`
      : 'More information is needed to work out the duty.'),
    duty: duty.duty,
    steps: duty.steps,
    fees,
    feeTotal,
    total: duty.computable ? round(duty.duty + feeTotal) : null,
    landed: duty.computable ? round(value + duty.duty + feeTotal) : null,
    preferences,
    questions,
    additionalDuties: additionalDutyNotes(line),
    excluded: EXCLUDED,
    notIncluded: NOT_INCLUDED,
    asOf: { schedule: SCHEDULE, fees: `fiscal year ${FEES.fiscalYear}` }
  }
}

module.exports = { estimate }
