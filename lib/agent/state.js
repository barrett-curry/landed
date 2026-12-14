'use strict'

const { Annotation, messagesStateReducer } = require('@langchain/langgraph')

// Written to a channel to empty it.
const RESET = '__reset__'

const merge = (current, update) => (update === RESET ? {} : { ...current, ...update })
// A list that starts with RESET replaces what was there.
const append = (current, update) => {
  if (update === RESET) return []
  return Array.isArray(update) && update[0] === RESET ? update.slice(1) : current.concat(update)
}
const count = (current, update) => (update === RESET ? 0 : current + update)
const latest = (current, update) => (update === RESET ? null : update)

const State = Annotation.Root({
  // What the user typed this turn, and any fields they filled in beside it.
  request: Annotation({ reducer: latest, default: () => null }),
  fields: Annotation({ reducer: latest, default: () => null }),

  // A photo of the goods, held only until it has been described.
  image: Annotation({ reducer: latest, default: () => null }),

  // description, origin, value and mode, built up over the conversation.
  shipment: Annotation({ reducer: merge, default: () => ({}) }),

  // The classifier's conversation with its tools, and how many times it has been called.
  messages: Annotation({ reducer: messagesStateReducer, default: () => [] }),
  turns: Annotation({ reducer: count, default: () => 0 }),

  // The tariff line settled on: code, row, path and reasoning.
  classification: Annotation({ reducer: latest, default: () => null }),

  // Answers the duty calculation asked for.
  measures: Annotation({ reducer: merge, default: () => ({}) }),
  claims: Annotation({ reducer: merge, default: () => ({}) }),

  estimate: Annotation({ reducer: latest, default: () => null }),
  answer: Annotation({ reducer: latest, default: () => null }),

  // What has happened on this thread, in order, for showing the work.
  steps: Annotation({ reducer: append, default: () => [] })
})

module.exports = { State, RESET }
