'use strict'

const { randomUUID } = require('node:crypto')
const { MemorySaver, Command } = require('@langchain/langgraph')
const { makeModel } = require('../llm')
const { searchTariff, getTariffLine } = require('../tariff-search')
const { getNode, getHeadingNode, openNode } = require('../outline')
const { buildGraph } = require('./graph')
const { RESET } = require('./state')
const { lookUpProduct } = require('../lookup')
const { notesFor } = require('../notes-search')

const SEARCH_LIMIT = 25

// Searches with the chosen embedding model and falls back to the local one if that fails.
async function search(query, provider = 'local') {
  try {
    return { results: await searchTariff(query, { limit: SEARCH_LIMIT, provider }) }
  } catch (error) {
    if (provider === 'local') throw error
    return { results: await searchTariff(query, { limit: SEARCH_LIMIT, provider: 'local' }), note: `The ${provider} search failed, so the local model was used.` }
  }
}

const models = new Map()
function modelFor(provider = process.env.LLM_PROVIDER || 'anthropic') {
  if (!models.has(provider)) models.set(provider, makeModel(provider))
  return models.get(provider)
}

const deps = {
  search,
  searchProvider: process.env.SEARCH_PROVIDER || 'local',
  getNode,
  getHeadingNode,
  openNode,
  getTariffLine,
  lookUp: process.env.ANTHROPIC_API_KEY ? lookUpProduct : undefined,
  lookWith: process.env.ANTHROPIC_API_KEY ? 'anthropic' : undefined,
  notesFor
}

// Threads live in memory, so they last until the server restarts.
const graph = buildGraph({ modelFor, deps, checkpointer: new MemorySaver() })

// Reports the tokens each model call used, when the caller wants to count them.
const usageCallback = (onUsage) => ({
  handleLLMEnd(output) {
    for (const generation of (output.generations || []).flat()) {
      const usage = generation.message && generation.message.usage_metadata
      if (usage) onUsage({ input: usage.input_tokens || 0, output: usage.output_tokens || 0 })
    }
  }
})

const configFor = (thread, options = {}) => ({
  configurable: { thread_id: thread, provider: options.provider, search: options.search, ask: options.ask, lookup: options.lookup, notes: options.notes },
  recursionLimit: 80,
  ...(options.onUsage ? { callbacks: [usageCallback(options.onUsage)] } : {})
})

// What a person should confirm before relying on a result: anything assumed, and anything taken
// from the web or from a photo.
function reviewOf(classification, lookups, photo) {
  if (!classification) return []
  const assumed = (classification.assumed || []).map((text) => ({ kind: 'assumed', text }))
  const web = lookups.filter((lookup) => lookup.found).map((lookup) => ({ kind: 'web', text: `Identified on the web as ${lookup.name || lookup.what_it_is}, and not confirmed by the user.` }))
  const seen = photo ? [{ kind: 'photo', text: `Described from a photo as ${photo.product}, and not confirmed by the user.` }] : []
  return [...assumed, ...web, ...seen]
}

// Where a thread stands: waiting on a question, finished, or not started.
async function snapshot(thread, source = graph) {
  const state = await source.getState(configFor(thread))
  const values = state.values || {}
  const waiting = (state.tasks || []).flatMap((task) => task.interrupts || []).map((item) => item.value)[0] || null
  const lookups = (values.steps || []).filter((step) => step.lookup).map((step) => step.lookup)
  const photo = ((values.steps || []).find((step) => step.photo) || {}).photo || null

  return {
    thread,
    status: waiting ? 'question' : (values.answer ? 'done' : 'new'),
    next: state.next || [],
    question: waiting,
    shipment: values.shipment || {},
    classification: values.classification || null,
    estimate: values.estimate || null,
    answer: values.answer || null,
    lookups,
    photo,
    review: reviewOf(values.classification, lookups, photo),
    steps: values.steps || []
  }
}

// Runs the graph until it finishes or stops to ask, calling onStep as each piece of work is recorded.
async function advance(thread, input, options = {}, source = graph) {
  // tasks says when a node starts. updates says what a node wrote when it finished.
  const stream = await source.stream(input, { ...configFor(thread, options), streamMode: ['updates', 'tasks'] })
  for await (const [mode, chunk] of stream) {
    if (mode === 'tasks') {
      if (options.onNode && chunk.name && !('result' in chunk)) options.onNode({ node: chunk.name, phase: 'start' })
      continue
    }
    for (const [node, update] of Object.entries(chunk)) {
      if (node.startsWith('__') || !update) continue
      if (options.onStep && Array.isArray(update.steps)) update.steps.filter((step) => step !== RESET).forEach((step) => options.onStep(step))
      if (options.onNode) options.onNode({ node, phase: 'done', wrote: Object.keys(update) })
    }
  }
  return snapshot(thread, source)
}

// A new message on a thread: a product to estimate, or a change to one already estimated.
function send(thread, { message, fields, claims, measures, image }, options, source) {
  const input = { request: message || RESET, fields: fields || RESET }
  if (image) input.image = image
  if (claims) input.claims = claims
  if (measures) input.measures = measures
  return advance(thread, input, options, source)
}

// The answer to whatever the thread stopped to ask.
function answer(thread, answers, options, source) {
  return advance(thread, new Command({ resume: answers }), options, source)
}

module.exports = { graph, newThread: randomUUID, send, answer, snapshot }
