'use strict'

const { outlineCollection } = require('./db')

const FIELDS = { projection: { _id: 0 } }

// The schedule does not change while the server runs, so anything read once is kept.
const nodeCache = new Map()
const headingCache = new Map()
const childCache = new Map()

async function getNode(id) {
  const key = Number(id)
  if (!nodeCache.has(key)) {
    const collection = await outlineCollection()
    nodeCache.set(key, await collection.findOne({ id: key }, FIELDS))
  }
  return nodeCache.get(key)
}

// The top row of a four digit heading, e.g. "6403".
async function getHeadingNode(heading) {
  const digits = String(heading).replace(/\D/g, '').slice(0, 4)
  if (digits.length < 4) return null
  if (!headingCache.has(digits)) {
    const collection = await outlineCollection()
    const node = await collection.findOne({ heading: digits, indent: 0 }, FIELDS)
    if (!node) return null
    nodeCache.set(node.id, node)
    headingCache.set(digits, node)
  }
  return headingCache.get(digits)
}

// The rows directly under a node, in schedule order. These are the options at one level.
async function getChildren(id) {
  const key = Number(id)
  if (!childCache.has(key)) {
    const collection = await outlineCollection()
    const children = await collection.find({ parent: key }, FIELDS).sort({ id: 1 }).toArray()
    for (const child of children) nodeCache.set(child.id, child)
    childCache.set(key, children)
  }
  return childCache.get(key)
}

// A node with its options, in the shape the API and the agent both use.
async function openNode(node) {
  if (!node) return null
  const children = node.children ? await getChildren(node.id) : []
  return { node, children }
}

module.exports = { getNode, getHeadingNode, openNode }
