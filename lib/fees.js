'use strict'

const { round } = require('./money')

// US customs user fees. The dollar limits are adjusted every fiscal year.
// These are the fiscal year 2027 amounts, in effect from October 1, 2026.
const FEES = {
  fiscalYear: 2027,
  mpfRate: 0.003464,
  mpfMinimum: 34.58,
  mpfMaximum: 670.86,
  mpfInformal: 2.77,
  informalLimit: 2500,
  hmfRate: 0.00125
}

// The fees on one entry. mode is how the goods arrive: ocean, air, truck or rail.
// The Harbor Maintenance Fee is only charged on goods that come in through a seaport.
function computeFees({ value, mode = 'air' }) {
  const fees = []

  if (value <= FEES.informalLimit) {
    fees.push({ name: 'Merchandise Processing Fee', label: `flat fee for an informal entry, value ${FEES.informalLimit.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })} or less`, amount: FEES.mpfInformal })
  } else {
    const raw = value * FEES.mpfRate
    const amount = Math.min(FEES.mpfMaximum, Math.max(FEES.mpfMinimum, raw))
    const bound = amount === FEES.mpfMinimum ? ', raised to the minimum' : (amount === FEES.mpfMaximum ? ', capped at the maximum' : '')
    fees.push({ name: 'Merchandise Processing Fee', label: `0.3464% of the value${bound}`, amount: round(amount) })
  }

  if (mode === 'ocean') {
    fees.push({ name: 'Harbor Maintenance Fee', label: '0.125% of the value, ocean shipments only', amount: round(value * FEES.hmfRate) })
  }

  return fees
}

module.exports = { FEES, computeFees }
