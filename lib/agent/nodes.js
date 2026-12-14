'use strict'

const { z } = require('zod')
const { interrupt, REMOVE_ALL_MESSAGES } = require('@langchain/langgraph')
const { SystemMessage, HumanMessage, ToolMessage, RemoveMessage } = require('@langchain/core/messages')
const { estimate } = require('../estimate')
const { textOf } = require('../llm')
const { RESET } = require('./state')
const { INTAKE, LOOK, EXPLAIN, classifyPrompt } = require('./prompts')
const { lookupTools, askUser, submitClassification } = require('./tools')
const { rulesIn, describeRules } = require('./rules')

// The classifier gets this many calls before the graph stops it.
const MAX_TURNS = 24
const MODES = ['ocean', 'air', 'truck', 'rail']

const Shipment = z.object({
  product: z.string().nullable().describe('The goods, with every detail given. Null when the message does not describe goods.'),
  origin: z.string().nullable().describe('Two letter ISO code of the country where the goods were made. Null when not stated.'),
  value: z.number().nullable().describe('Customs value of the shipment in US dollars. Null when not stated.'),
  mode: z.enum(MODES).nullable().describe('How the goods arrive. Null when not stated.'),
  reclassify: z.boolean().describe('True when the message changes what the goods are.')
})

const Seen = z.object({
  product: z.string().nullable().describe('What the goods are, what they appear to be made of and who or what they are for. Null when the photo does not show goods.'),
  brand: z.string().nullable().describe('A brand name legible in the photo. Null when there is none.'),
  model: z.string().nullable().describe('A model number or product name legible in the photo. Null when there is none.'),
  confidence: z.enum(['high', 'medium', 'low']).describe('How sure the description is of what the article is')
})

// Keeps only the shipment fields that are usable.
function cleanShipment(raw = {}) {
  const clean = {}
  if (typeof raw.description === 'string' && raw.description.trim()) clean.description = raw.description.trim()
  if (/^[A-Za-z]{2}$/.test(String(raw.origin || '').trim())) clean.origin = String(raw.origin).trim().toUpperCase()
  if (Number(raw.value) > 0) clean.value = Number(raw.value)
  if (MODES.includes(raw.mode)) clean.mode = raw.mode
  return clean
}

// The questions that have to be answered before anything can be classified or priced.
function missingShipment(shipment) {
  const questions = []
  if (!shipment.description) questions.push({ key: 'description', kind: 'text', ask: 'What is the product? Say what it is, what it is made of and who or what it is for.' })
  if (!shipment.origin) questions.push({ key: 'origin', kind: 'country', ask: 'Which country was it made in?', why: 'The country decides which column of rates applies and which trade programs can be claimed.' })
  if (!shipment.value) questions.push({ key: 'value', kind: 'money', ask: 'What is the value of the shipment in US dollars?', why: 'Most rates are a percentage of the value, and the processing fee depends on it.' })
  return questions
}

// What was assumed, as a list, whether the model sent a list, a sentence or nothing.
function listOf(value) {
  if (Array.isArray(value)) return value.map(String).filter(Boolean)
  const text = String(value || '').trim()
  if (!text || /^(nothing|none|n\/a)\.?$/i.test(text)) return []
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean)
  } catch (error) { /* a plain sentence */ }
  return [text]
}

// A model sometimes runs its next argument into the reasoning as markup. This cuts the
// reasoning off where the markup starts and keeps what followed as the assumptions.
function readSubmission(args) {
  const raw = String(args.reasoning || '')
  const cut = raw.search(/<\/?[a-z_:]+[^>]*>/i)
  if (cut === -1) return { reasoning: raw.trim(), assumed: listOf(args.assumed) }

  const spilled = raw.slice(cut).replace(/<[^>]+>/g, ' ').trim()
  return { reasoning: raw.slice(0, cut).trim(), assumed: listOf(args.assumed || spilled) }
}

// Whether this run may stop to ask the user and may look products up. Both default to yes.
function settings(config) {
  const chosen = (config && config.configurable) || {}
  return { ask: chosen.ask !== false, lookup: chosen.lookup !== false }
}

const requiredQuestions = (result) => (result ? result.questions.filter((question) => !question.optional) : [])

function makeNodes({ modelFor, deps }) {
  const lookups = lookupTools(deps)
  const lookupByName = Object.fromEntries(lookups.map((lookup) => [lookup.name, lookup]))
  const provider = (config) => config.configurable && config.configurable.provider

  // Describes the goods in a photo, so that the rest of the graph can work from words. The photo is
  // dropped from the state once it has been read.
  async function look(state, config) {
    const { type, data } = state.image
    const said = state.request ? `The importer wrote: ${state.request}` : 'The importer wrote nothing.'
    const picture = { type: 'image_url', image_url: { url: `data:${type};base64,${data}` } }

    let seen = null
    try {
      const viewer = modelFor(deps.lookWith || provider(config)).withStructuredOutput(Seen, { name: 'seen' })
      seen = await viewer.invoke([new SystemMessage(LOOK), new HumanMessage({ content: [picture, { type: 'text', text: said }] })])
    } catch (error) {
      return { image: RESET, steps: [{ node: 'look', title: 'Could not read the photo', detail: [error.message] }] }
    }
    if (!seen || !seen.product) return { image: RESET, steps: [{ node: 'look', title: 'The photo did not show goods that could be described' }] }

    const marked = [seen.brand, seen.model].filter(Boolean).join(' ')
    const words = `${seen.product}${marked ? `. Marked ${marked}` : ''}`
    return {
      image: RESET,
      request: [state.request, `Seen in a photo of the goods: ${words}`].filter(Boolean).join('. '),
      steps: [{ node: 'look', title: 'Looked at the photo', detail: [`Saw: ${seen.product}`, ...(marked ? [`Marked: ${marked}`] : []), `Confidence: ${seen.confidence}`], photo: { product: seen.product, brand: seen.brand, model: seen.model, confidence: seen.confidence } }]
    }
  }

  // Reads the user's message into shipment fields and decides whether the goods have changed.
  async function intake(state, config) {
    const known = state.shipment
    let found = {}

    if (state.request) {
      const reader = modelFor(provider(config)).withStructuredOutput(Shipment, { name: 'shipment' })
      found = await reader.invoke([
        new SystemMessage(INTAKE),
        new HumanMessage(`Earlier description: ${known.description || 'none'}\n\nMessage: ${state.request}`)
      ])
    }

    // Fields the user filled in beat what was read out of the sentence. Blank ones do not count.
    const filled = Object.fromEntries(Object.entries(state.fields || {}).filter(([, value]) => value !== undefined && value !== null && value !== ''))
    const shipment = cleanShipment({ description: found.product, origin: found.origin, value: found.value, mode: found.mode, ...filled })
    if (!shipment.mode && !known.mode) shipment.mode = 'air'

    // A description only replaces the earlier one when the goods themselves changed.
    const newGoods = Boolean(shipment.description && shipment.description !== known.description && (found.reclassify || !known.description))
    if (!newGoods) delete shipment.description

    const update = { shipment, steps: [], answer: RESET }
    const changed = Object.keys(shipment).filter((key) => shipment[key] !== known[key])
    if (changed.length) update.steps.push({ node: 'intake', title: 'Read the shipment', detail: changed.map((key) => `${key}: ${shipment[key]}`) })

    // New goods start the classification and the record of work over. A new country drops any trade program claims.
    if (newGoods && known.description) {
      update.steps.unshift(RESET)
      Object.assign(update, {
        classification: RESET, estimate: RESET, measures: RESET, claims: RESET, turns: RESET,
        messages: [new RemoveMessage({ id: REMOVE_ALL_MESSAGES })]
      })
    } else if (shipment.origin && known.origin && shipment.origin !== known.origin) {
      update.claims = RESET
    }

    return update
  }

  // Stops and asks for whichever of product, country and value is still missing.
  function askShipment(state) {
    const questions = missingShipment(state.shipment)
    const answers = interrupt({ kind: 'shipment', questions })
    const shipment = cleanShipment(answers)
    return {
      shipment,
      steps: [{ node: 'ask_shipment', title: 'Asked for the missing details', detail: Object.keys(shipment).map((key) => `${key}: ${shipment[key]}`) }]
    }
  }

  // One call to the model, which picks the next tool. A reply that cannot be acted on is answered
  // here, so that every tool call left in the conversation belongs to one of the action nodes.
  async function classify(state, config) {
    const { ask, lookup } = settings(config)
    const offered = [...lookups.filter((item) => lookup || item.name !== 'look_up_product'), ...(ask ? [askUser] : []), submitClassification]
    const model = modelFor(provider(config)).bindTools(offered)
    const canLookUp = offered.some((item) => item.name === 'look_up_product')
    const opening = state.messages.length ? [] : [new HumanMessage(`Classify these goods: ${state.shipment.description}`)]
    const reply = await model.invoke([new SystemMessage(classifyPrompt({ ask, lookup: canLookUp })), ...opening, ...state.messages])

    const calls = reply.tool_calls || []
    const refused = calls.filter((call) => !offered.some((item) => item.name === call.name)).map((call) => new ToolMessage({
      tool_call_id: call.id,
      name: call.name,
      content: call.name === 'ask_user'
        ? 'Nobody can answer in this run. Take the narrowest "Other" that still names the goods and say what you assumed when you submit.'
        : `There is no tool called ${call.name}.`
    }))
    const nudge = calls.length ? [] : [new HumanMessage('Carry on by calling a tool. Submit the tariff line when you have reached it.')]

    return { messages: [...opening, reply, ...refused, ...nudge], turns: 1 }
  }

  // Answers the classifier's waiting calls of one kind. run turns a call into the text the model
  // sees, a line for the record of work, and any change to the state.
  async function act(state, node, names, run) {
    const calls = pendingCalls(state.messages).filter((call) => names.includes(call.name))
    const why = textOf(lastReply(state.messages))
    const update = { messages: [], steps: [] }

    for (const call of calls) {
      const { content, step, change } = await run(call)
      update.messages.push(new ToolMessage({ tool_call_id: call.id, name: call.name, content }))
      if (step) update.steps.push({ node, tool: call.name, why, ...step })
      Object.assign(update, change)
    }
    return update
  }

  // Runs one of the tools that look things up, and tells it what the goods are so that the notes
  // it brings back can be matched to them.
  async function lookUp(call, state, config) {
    const found = state.steps.filter((step) => step.lookup && step.lookup.found).map((step) => step.lookup)
    const goods = [state.shipment.description, ...found.flatMap((item) => [item.what_it_is, item.materials, item.made_for, item.other_facts])].filter(Boolean).join('. ')
    try {
      const result = await lookupByName[call.name].invoke(call.args, { ...config, configurable: { ...(config.configurable || {}), goods } })
      return { content: result.text, step: result.step }
    } catch (error) {
      return { content: `That did not work: ${error.message}` }
    }
  }

  // Searches the schedule for headings.
  const search = (state, config) => act(state, 'search', ['search_headings'], (call) => lookUp(call, state, config))

  // Identifies a product on the web.
  const lookUpProduct = (state, config) => act(state, 'look_up', ['look_up_product'], (call) => lookUp(call, state, config))

  // Opens a heading or a row and lists the options under it, with the notes that apply.
  const walk = (state, config) => act(state, 'walk', ['open_heading', 'open_row'], (call) => lookUp(call, state, config))

  // Stops the graph and puts the classifier's question to the user. The answer comes back as the tool's result.
  function askTheUser(state) {
    let asked = false
    return act(state, 'ask_user', ['ask_user'], (call) => {
      if (asked) return { content: 'Ask one question at a time.' }
      asked = true
      const { question: ask, options = [], why, how_to_tell: help } = call.args
      const question = { key: 'answer', kind: options.length ? 'choice' : 'text', ask, options, ...(why ? { why } : {}), ...(help ? { help } : {}) }
      const answers = interrupt({ kind: 'classify', questions: [question] })
      return { content: `The user answered: ${answers.answer}`, step: { title: `Asked: ${ask}`, detail: [...(why ? [`Why: ${why}`] : []), `Answer: ${answers.answer}`] } }
    })
  }

  // Records the tariff line the classifier submitted, if the row it named is one.
  function settle(state) {
    return act(state, 'settle', ['submit_classification'], async (call) => {
      const row = await deps.getNode(call.args.row)
      if (!row) return { content: `There is no row ${call.args.row}.` }
      if (!row.rateLine) return { content: `Row ${row.id} is not a tariff line yet. Open it and choose among the options under it.` }

      const { reasoning, assumed } = readSubmission(call.args)
      const above = await Promise.all((row.ancestors || []).map((id) => deps.getNode(id)))
      const levels = [...above, row].filter(Boolean).map((node) => ({ code: node.htsno || '', text: node.description }))

      // The rules the classifier named on submitting, and at each row on the way down to this one.
      const onPath = new Set([...(row.ancestors || []), row.id])
      const named = [call.args.rules, ...state.steps.filter((step) => onPath.has(step.row)).flatMap((step) => step.rules || [])].join(' ')
      const rules = describeRules(rulesIn(named))
      return {
        content: `Recorded ${row.rateLine}.`,
        step: { title: `Settled on ${row.rateLine}`, detail: [reasoning], row: row.id, rules: rules.map((item) => item.rule) },
        change: { classification: { code: row.rateLine, row: row.id, heading: row.heading, path: [...row.path, row.description], levels, rules, reasoning, assumed } }
      }
    })
  }

  // Looks up the tariff line and works out duty and fees. No model involved.
  async function rate(state) {
    const line = await deps.getTariffLine(state.classification.code)
    if (!line) return { estimate: RESET, steps: [{ node: 'rate', title: `No rate found for ${state.classification.code}` }] }

    const { origin, value, mode } = state.shipment
    if (!origin || !value) return { estimate: RESET, steps: [{ node: 'rate', title: 'No duty worked out, since the country or the value was not given' }] }
    const result = estimate({ line, origin, value, mode, measures: state.measures, claims: state.claims })
    const title = result.computable
      ? `Worked out the duty at ${result.rate.text}`
      : `The rate is ${result.rate.text}, which needs more than the value`
    return { estimate: result, steps: [{ node: 'rate', title, detail: result.steps.map((step) => step.label) }] }
  }

  // Stops and asks for the weights, counts or part values the rate depends on.
  function askMeasures(state) {
    const answers = interrupt({ kind: 'measures', questions: state.estimate.questions })
    const measures = {}
    const claims = {}

    for (const [key, value] of Object.entries(answers || {})) {
      if (key.startsWith('claim:')) claims[key.slice(6)] = value === true
      else if (Number(value) >= 0 && value !== '' && value !== null) measures[key] = Number(value)
    }

    return {
      measures,
      claims,
      steps: [{ node: 'ask_measures', title: 'Asked for what the rate depends on', detail: Object.keys(measures).map((key) => `${key}: ${measures[key]}`) }]
    }
  }

  // Puts the result into a few plain sentences. Every number in it comes from the estimate.
  async function explain(state, config) {
    if (!state.classification) {
      return { answer: !state.shipment.description ? 'There is no product description to classify.' : 'I could not settle on a tariff line for this product. Try describing it with more detail about what it is made of and what it is used for.' }
    }

    const result = state.estimate
    const facts = {
      goods: state.shipment.description,
      tariffLine: state.classification.code,
      lineText: state.classification.path.join(' > '),
      reasoning: state.classification.reasoning,
      assumedBecauseTheUserDidNotKnow: state.classification.assumed,
      estimate: result && {
        madeIn: result.origin, value: result.value, transport: result.mode,
        rate: result.rate.text, rateColumn: result.basis, program: result.program,
        computable: result.computable, reason: result.reason,
        duty: result.duty, fees: result.fees, dutyAndFees: result.total, landedCost: result.landed,
        programsThatCouldApply: result.preferences.filter((p) => !p.claimed).map((p) => ({ name: p.name, rate: p.rate })),
        additionalDutyPointers: result.additionalDuties,
        notIncluded: result.excluded
      }
    }

    try {
      const reply = await modelFor(provider(config)).invoke([new SystemMessage(EXPLAIN), new HumanMessage(JSON.stringify(facts))])
      return { answer: textOf(reply) }
    } catch (error) {
      const sum = result && result.computable ? ` Duty and fees come to $${result.total.toFixed(2)}.` : ''
      return { answer: `The goods fall under ${facts.tariffLine}.${sum} ${result ? result.excluded : ''}`.trim() }
    }
  }

  return { look, intake, askShipment, classify, search, lookUpProduct, walk, askTheUser, settle, rate, askMeasures, explain }
}

// A request that came with a photo has it described before anything is read.
const afterStart = (state) => (state.image ? 'look' : 'intake')

// Where to go once the shipment has been read or filled in.
function afterShipment(state, config) {
  if (settings(config).ask && missingShipment(state.shipment).length) return 'ask_shipment'
  if (!state.shipment.description) return 'explain'
  return state.classification ? 'rate' : 'classify'
}

// The classifier's most recent reply.
function lastReply(messages) {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].getType() === 'ai') return messages[i]
  return null
}

// The tool calls in that reply which have not been answered yet.
function pendingCalls(messages) {
  const reply = lastReply(messages)
  if (!reply) return []
  const answered = new Set(messages.slice(messages.indexOf(reply) + 1).filter((message) => message.getType() === 'tool').map((message) => message.tool_call_id))
  return (reply.tool_calls || []).filter((call) => !answered.has(call.id))
}

// Which node acts on each tool the classifier can call.
const ACTION_NODES = { search_headings: 'search', look_up_product: 'look_up', open_heading: 'walk', open_row: 'walk', ask_user: 'ask_user', submit_classification: 'settle' }

// Where to go after the classifier has spoken or an action has run. A waiting tool call goes to
// the node that handles it. With none waiting, a submitted line moves on to the rate, a classifier
// that is out of turns is stopped, and otherwise the classifier is called again.
function dispatch(state) {
  const [waiting] = pendingCalls(state.messages)
  if (waiting) return ACTION_NODES[waiting.name]
  if (state.classification) return 'rate'
  return state.turns >= MAX_TURNS ? 'explain' : 'classify'
}

// A rate that needs a weight or a count has to ask for it before there is anything to explain.
function afterRate(state, config) {
  return settings(config).ask && requiredQuestions(state.estimate).length ? 'ask_measures' : 'explain'
}

module.exports = { makeNodes, afterStart, afterShipment, dispatch, afterRate, readSubmission, MAX_TURNS }
