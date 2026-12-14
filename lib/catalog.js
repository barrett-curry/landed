'use strict'

const { randomUUID } = require('node:crypto')
const { catalogCollection } = require('./db')
const { getTariffLine } = require('./tariff-search')
const { quoteCart } = require('./quote')

// The catalog is kept in memory, and a tariff line is kept once read, so a quote reads nothing from the database.
let products = null

async function listProducts() {
  if (!products) {
    const collection = await catalogCollection()
    products = await collection.find({}, { projection: { _id: 0 } }).sort({ added: 1 }).toArray()
  }
  return products
}

async function save(product) {
  const collection = await catalogCollection()
  await collection.replaceOne({ id: product.id }, product, { upsert: true })
}

// Adds a product and classifies it in the background. classify is the agent's one call mode.
async function addProduct({ name, origin, price, kg }, classify) {
  const product = { id: randomUUID().slice(0, 8), name, origin, price, kg: kg || null, status: 'classifying', added: Date.now() }
  ;(await listProducts()).push(product)
  await save(product)

  const started = Date.now()
  classify(product)
    .then(async (result) => {
      const found = result.classification
      Object.assign(product, found
        ? { status: 'classified', code: found.code, path: found.path, reasoning: found.reasoning, assumed: found.assumed, rate: result.estimate ? result.estimate.rate.text : null, lookedUp: (result.lookups || []).some((lookup) => lookup.found) }
        : { status: 'unclassified', reasoning: result.answer })
      product.seconds = Math.round((Date.now() - started) / 100) / 10
      if (found) await getTariffLine(found.code)
      await save(product)
    })
    .catch(async (error) => {
      Object.assign(product, { status: 'unclassified', reasoning: error.message })
      await save(product).catch(() => {})
    })

  return product
}

async function removeProduct(id) {
  const all = await listProducts()
  const at = all.findIndex((product) => product.id === id)
  if (at === -1) return false
  all.splice(at, 1)
  const collection = await catalogCollection()
  await collection.deleteOne({ id })
  return true
}

// Prices a cart of { id, quantity } against the catalog.
async function quote(cart, mode) {
  const all = await listProducts()
  const items = []
  for (const entry of cart) {
    const product = all.find((candidate) => candidate.id === entry.id)
    const quantity = Math.floor(Number(entry.quantity))
    if (product && quantity > 0) items.push({ product, quantity, line: await getTariffLine(product.code) })
  }
  return quoteCart(items, mode)
}

module.exports = { listProducts, addProduct, removeProduct, quote }
