'use strict'

// An amount of money to the nearest cent.
const round = (amount) => Math.round(amount * 100) / 100

module.exports = { round }
