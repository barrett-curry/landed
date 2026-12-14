'use strict'

const { estimate } = require('./estimate')
const { computeFees } = require('./fees')
const { round } = require('./money')

// Prices a cart as one customs entry. Duty is worked out line by line from each product's saved
// tariff line. The fees are worked out once, on the value of the whole entry.
//   items     [{ product, line, quantity }] where product is a catalog record and line its tariff line
//   mode      how the entry arrives: ocean, air, truck or rail
function quoteCart(items, mode = 'air') {
  const lines = items.map(({ product, line, quantity }) => {
    const value = round(product.price * quantity)
    const row = { id: product.id, name: product.name, origin: product.origin, quantity, value, code: product.code || null, rate: null, duty: null, note: null }

    if (!line) return { ...row, note: 'Not classified yet, so no duty was calculated.' }

    // Rates charged by weight or by count are met from the quantity and the weight kept with the product.
    const measures = { item: quantity, pair: quantity }
    if (product.kg > 0) measures.kg = round(product.kg * quantity)

    const result = estimate({ line, origin: product.origin, value, mode, measures })
    return {
      ...row,
      rate: result.rate.text,
      duty: result.computable ? result.duty : null,
      note: result.computable ? null : (result.questions.filter((q) => !q.optional).map((q) => q.key).join(', ') || 'this rate') + ' is needed to calculate the duty on this line.'
    }
  })

  const value = round(lines.reduce((sum, row) => sum + row.value, 0))
  const duty = round(lines.reduce((sum, row) => sum + (row.duty || 0), 0))
  const fees = value > 0 ? computeFees({ value, mode }) : []
  const feeTotal = round(fees.reduce((sum, fee) => sum + fee.amount, 0))

  return {
    mode,
    lines,
    complete: lines.every((row) => row.duty !== null),
    value,
    duty,
    fees,
    feeTotal,
    total: round(duty + feeTotal),
    landed: round(value + duty + feeTotal)
  }
}

module.exports = { quoteCart }
