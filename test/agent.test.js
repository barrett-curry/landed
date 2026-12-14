'use strict'

const test = require('node:test')
const assert = require('node:assert')
const { MemorySaver } = require('@langchain/langgraph')
const { AIMessage } = require('@langchain/core/messages')
const { buildOutline, buildRateLines } = require('../lib/tariff')
const { buildGraph } = require('../lib/agent/graph')
const { MAX_TURNS, readSubmission } = require('../lib/agent/nodes')

process.env.MONGO_URI = process.env.MONGO_URI || 'mongodb://unused'
const { send, answer, snapshot } = require('../lib/agent')

const row = (htsno, indent, description, extra = {}) => ({
  chapter: 64, htsno, indent: String(indent), description, superior: null,
  units: [], general: '', special: '', other: '', footnotes: [], ...extra
})

// Row numbers: 0 heading 6403, 1 other footwear, 2 covering the ankle, 3 men, 4 work, 5 other persons, 6 honey.
const ROWS = [
  row('6403', 0, 'Footwear with uppers of leather:'),
  row('', 1, 'Other footwear:', { superior: 'true' }),
  row('6403.91', 2, 'Covering the ankle:'),
  row('6403.91.60', 3, 'For men, youths and boys', { general: '8.5%', special: 'Free (AU,S)', other: '20%' }),
  row('6403.91.60.10', 4, 'Work footwear', { units: ['prs.'] }),
  row('6403.91.90', 3, 'For other persons', { general: '10%', special: 'Free (AU,S)', other: '20%' }),
  row('0409.00.00', 0, 'Natural honey', { chapter: 4, general: '1.9¢/kg', other: '6.6¢/kg' })
]

const outline = buildOutline(ROWS)
const lines = buildRateLines(ROWS)

const deps = {
  searchProvider: 'local',
  search: async () => ({ results: lines.map((line, i) => ({ ...line, score: 0.9 - i / 10 })) }),
  getNode: async (id) => outline[Number(id)] || null,
  getHeadingNode: async (heading) => outline.find((node) => node.heading === String(heading) && node.indent === 0) || null,
  openNode: async (node) => (node ? { node, children: outline.filter((child) => child.parent === node.id) } : null),
  getTariffLine: async (code) => lines.find((line) => line.code === code) || null
}

// A model that says whatever it is told to, in order, and remembers what it was shown.
function scripted(replies) {
  const queue = [...replies]
  const model = {
    seen: [],
    bindTools: (offered) => { model.offered = offered.map((item) => item.name); return model },
    withStructuredOutput: () => ({ invoke: async (messages) => { model.seen.push(messages); return queue.shift() } }),
    invoke: async (messages) => { model.seen.push(messages); return queue.shift() },
    left: () => queue.length
  }
  return model
}

let callId = 0
const call = (name, args, why = '') => new AIMessage({ content: why, tool_calls: [{ id: `call_${++callId}`, name, args }] })
const read = (product, origin = null, value = null, mode = null, reclassify = true) => ({ product, origin, value, mode, reclassify })

const BOOTS = [
  call('search_headings', { query: 'leather footwear covering the ankle' }, 'Looking for the heading.'),
  call('open_heading', { heading: '6403' }),
  call('open_row', { row: 1 }),
  call('open_row', { row: 2 }),
  call('submit_classification', { row: 3, reasoning: 'Leather uppers, covers the ankle, for men.' })
]

function harness(replies, extra = {}) {
  const model = scripted(replies)
  const graph = buildGraph({ modelFor: () => model, deps: { ...deps, ...extra }, checkpointer: new MemorySaver() })
  const thread = `t${++callId}`
  return {
    model,
    send: (input, options) => send(thread, input, options, graph),
    answer: (answers, options = {}) => answer(thread, answers, options, graph),
    snapshot: () => snapshot(thread, graph),
    values: async () => (await graph.getState({ configurable: { thread_id: thread } })).values
  }
}

test('a full description goes from search to a tariff line to a duty without stopping', async () => {
  const seen = []
  const run = harness([read("men's leather hiking boots", 'CN', 10000), ...BOOTS, new AIMessage('The boots fall under 6403.91.60.')])
  const result = await run.send({ message: "men's leather hiking boots from China worth $10,000" }, { onStep: (step) => seen.push(step.title) })

  assert.strictEqual(result.status, 'done')
  assert.strictEqual(result.classification.code, '6403.91.60')
  assert.deepStrictEqual(result.classification.path, ['Footwear with uppers of leather', 'Other footwear', 'Covering the ankle', 'For men, youths and boys'])
  assert.strictEqual(result.estimate.duty, 850)
  assert.strictEqual(result.estimate.basis, 'general')
  assert.strictEqual(result.answer, 'The boots fall under 6403.91.60.')
  assert.strictEqual(run.model.left(), 0)
  assert.deepStrictEqual(seen, result.steps.map((step) => step.title))
  assert.ok(seen.includes('Opened heading 6403') && seen.includes('Settled on 6403.91.60'))
})

test('the classifier is shown the options one level at a time, with tariff lines marked', async () => {
  const run = harness([read('boots', 'CN', 500), ...BOOTS, new AIMessage('done')])
  await run.send({ message: 'boots' })

  const { messages } = await run.values()
  const toolText = messages.filter((message) => message.getType() === 'tool').map((message) => message.content)
  assert.match(toolText[0], /6403 {2}Footwear with uppers of leather/)
  assert.match(toolText[1], /\[row 1\] Other footwear\n\s+1 option below/)
  assert.doesNotMatch(toolText[1], /For men/)
  assert.match(toolText[3], /\[row 3\] 6403\.91\.60 {2}For men, youths and boys\n\s+TARIFF LINE 6403\.91\.60, rate 8\.5%\. Submit this row if it covers the goods\.\n\s+Its statistical rows name: Work footwear\n\[row 5\]/)
})

test('a missing country and value are asked for before anything is classified', async () => {
  const run = harness([read("men's leather hiking boots"), ...BOOTS, new AIMessage('done')])
  const first = await run.send({ message: "men's leather hiking boots" })

  assert.strictEqual(first.status, 'question')
  assert.strictEqual(first.question.kind, 'shipment')
  assert.deepStrictEqual(first.question.questions.map((q) => q.key), ['origin', 'value'])
  assert.strictEqual(first.classification, null)

  const second = await run.answer({ origin: 'cn', value: '10000' })
  assert.strictEqual(second.status, 'done')
  assert.strictEqual(second.shipment.origin, 'CN')
  assert.strictEqual(second.estimate.duty, 850)
})

test('fields filled in beside the message beat what was read from it', async () => {
  const run = harness([read('boots', 'CN', 100), ...BOOTS, new AIMessage('done')])
  const result = await run.send({ message: 'boots', fields: { origin: 'VN', value: 2000, mode: 'air' } })
  assert.deepStrictEqual(result.shipment, { description: 'boots', origin: 'VN', value: 2000, mode: 'air' })
})

test('fields left blank do not wipe out what the message said', async () => {
  const run = harness([read('boots', 'CN', 100), ...BOOTS, new AIMessage('done')])
  const result = await run.send({ message: 'boots', fields: { origin: undefined, value: '', mode: null } })
  assert.deepStrictEqual(result.shipment, { description: 'boots', origin: 'CN', value: 100, mode: 'air' })
})

test('the classifier can stop to ask, and gets the answer back as the tool result', async () => {
  const run = harness([
    read('leather boots', 'CN', 10000),
    ...BOOTS.slice(0, 4),
    call('ask_user', { question: 'Who are the boots for?', options: ['Men', 'Women'] }, 'The last split is by wearer.'),
    call('submit_classification', { row: 5, reasoning: 'Leather, covers the ankle, for women.', assumed: ['Not welt footwear.'] }),
    new AIMessage('done')
  ])

  const first = await run.send({ message: 'leather boots from China, $10,000' })
  assert.strictEqual(first.status, 'question')
  assert.deepStrictEqual(first.question, { kind: 'classify', questions: [{ key: 'answer', kind: 'choice', ask: 'Who are the boots for?', options: ['Men', 'Women'] }] })

  const second = await run.answer({ answer: 'Women' })
  assert.strictEqual(second.classification.code, '6403.91.90')
  assert.deepStrictEqual(second.classification.assumed, ['Not welt footwear.'])
  assert.strictEqual(second.estimate.duty, 1000)

  const { messages } = await run.values()
  assert.ok(messages.some((message) => message.content === 'The user answered: Women'))
  const asked = second.steps.find((step) => step.tool === 'ask_user')
  assert.deepStrictEqual([asked.title, asked.detail[0], asked.why], ['Asked: Who are the boots for?', 'Answer: Women', 'The last split is by wearer.'])
})

test('a rate charged by weight stops to ask for the weight', async () => {
  const run = harness([
    read('natural honey', 'AR', 3000),
    call('open_heading', { heading: '0409' }),
    call('submit_classification', { row: 6, reasoning: 'Natural honey.' }),
    new AIMessage('done')
  ])

  const first = await run.send({ message: 'honey from Argentina, $3,000' })
  assert.strictEqual(first.status, 'question')
  assert.strictEqual(first.question.kind, 'measures')
  assert.strictEqual(first.question.questions[0].key, 'kg')
  assert.strictEqual(first.estimate.computable, false)

  const second = await run.answer({ kg: '1200' })
  assert.strictEqual(second.status, 'done')
  assert.strictEqual(second.estimate.duty, 22.8)
})

test('changing the country on the same thread reprices without classifying again', async () => {
  const run = harness([
    read("men's leather boots", 'CN', 10000), ...BOOTS, new AIMessage('first'),
    read(null, 'MX', null, null, false), new AIMessage('second'),
    new AIMessage('third')
  ])
  await run.send({ message: "men's leather boots from China, $10,000" })
  const turns = (await run.values()).turns

  const moved = await run.send({ message: 'what if they were made in Mexico?' })
  assert.strictEqual(moved.estimate.origin, 'MX')
  assert.strictEqual(moved.estimate.duty, 850)
  assert.strictEqual(moved.shipment.description, "men's leather boots")
  assert.strictEqual(moved.answer, 'second')
  assert.strictEqual((await run.values()).turns, turns)
  assert.ok(moved.estimate.questions.some((q) => q.key === 'claim:S'))
  assert.deepStrictEqual(moved.steps.slice(-2).map((step) => step.node), ['intake', 'rate'])
  assert.ok(moved.steps.some((step) => step.title === 'Settled on 6403.91.60'))

  const claimed = await run.send({ claims: { S: true } })
  assert.strictEqual(claimed.estimate.basis, 'special')
  assert.strictEqual(claimed.estimate.duty, 0)
  assert.strictEqual(claimed.answer, 'third')
  assert.strictEqual(run.model.left(), 0)
})

test('a claim made for one country does not follow the goods to another', async () => {
  const run = harness([
    read('boots', 'MX', 10000), ...BOOTS, new AIMessage('a'),
    new AIMessage('b'),
    read(null, 'AU', null, null, false), new AIMessage('c')
  ])
  await run.send({ message: 'boots from Mexico' })
  assert.strictEqual((await run.send({ claims: { S: true } })).estimate.duty, 0)

  const moved = await run.send({ message: 'and from Australia?' })
  assert.strictEqual(moved.estimate.basis, 'general')
  assert.strictEqual(moved.estimate.duty, 850)
})

test('different goods on the same thread start the classification over', async () => {
  const run = harness([
    read('boots', 'CN', 10000), ...BOOTS, new AIMessage('boots done'),
    read('natural honey', null, null, null, true),
    call('open_heading', { heading: '0409' }),
    call('submit_classification', { row: 6, reasoning: 'Natural honey.' })
  ])
  await run.send({ message: 'boots from China, $10,000' })
  const next = await run.send({ message: 'actually it is honey' })

  assert.strictEqual(next.classification.code, '0409.00.00')
  assert.strictEqual(next.shipment.origin, 'CN')
  assert.strictEqual(next.status, 'question')
  assert.ok(!next.steps.some((step) => step.title === 'Settled on 6403.91.60'))
  assert.strictEqual(next.steps[0].title, 'Read the shipment')
  const { messages, turns } = await run.values()
  assert.strictEqual(turns, 2)
  assert.strictEqual(messages[0].content, 'Classify these goods: natural honey')
})

test('submitting a row above the tariff line is refused and the loop goes on', async () => {
  const run = harness([
    read('boots', 'CN', 10000),
    call('submit_classification', { row: 2, reasoning: 'Too early.' }),
    new AIMessage('I think it is row 3.'),
    call('submit_classification', { row: 3, reasoning: 'Now at the line.' }),
    new AIMessage('done')
  ])
  const result = await run.send({ message: 'boots' })

  assert.strictEqual(result.classification.code, '6403.91.60')
  const { messages } = await run.values()
  assert.ok(messages.some((message) => /Row 2 is not a tariff line yet/.test(message.content)))
  assert.ok(messages.some((message) => /Carry on by calling a tool/.test(message.content)))
})

test('an argument that spilled into the reasoning as markup is cut out and kept as the assumptions', () => {
  const spilled = 'Rubber uppers, so 6402.</reasoning>\n<parameter name="assumed">["Taken as covering the ankle.", "No toe cap."]'
  assert.deepStrictEqual(readSubmission({ reasoning: spilled }), { reasoning: 'Rubber uppers, so 6402.', assumed: ['Taken as covering the ankle.', 'No toe cap.'] })
  assert.deepStrictEqual(readSubmission({ reasoning: 'Clean.', assumed: 'Not welt footwear.' }), { reasoning: 'Clean.', assumed: ['Not welt footwear.'] })
  assert.deepStrictEqual(readSubmission({ reasoning: 'Clean.', assumed: 'Nothing' }), { reasoning: 'Clean.', assumed: [] })
  assert.deepStrictEqual(readSubmission({ reasoning: 'Clean.' }), { reasoning: 'Clean.', assumed: [] })
})

const SNEAKER = { found: true, name: 'Court Shoe Low', brand: 'Acme', what_it_is: 'low top sneaker', materials: 'leather upper, rubber outer sole', made_for: 'men', other_facts: '', confidence: 'high', sources: [{ title: 'Acme', url: 'https://example.com/shoe' }] }

test('goods given as a model number are looked up, and what comes back is shown to the classifier as evidence', async () => {
  const asked = []
  const run = harness([
    call('look_up_product', { query: 'AB1234-601' }, 'This is a model number.'),
    ...BOOTS.slice(1),
    new AIMessage('done')
  ], { lookUp: async (query) => { asked.push(query); return SNEAKER } })
  const result = await run.send({ fields: { description: 'AB1234-601', origin: 'VN', value: 5000 } })

  assert.deepStrictEqual(asked, ['AB1234-601'])
  assert.ok(run.model.offered.includes('look_up_product'))
  assert.strictEqual(result.classification.code, '6403.91.60')
  assert.strictEqual(result.lookups[0].name, 'Court Shoe Low')
  assert.strictEqual(result.lookups[0].query, 'AB1234-601')

  const { messages } = await run.values()
  const evidence = messages.find((message) => message.getType() === 'tool').content
  assert.match(evidence, /The user has not confirmed it/)
  assert.match(evidence, /Materials: leather upper, rubber outer sole/)
  assert.match(run.model.seen[0][0].content, /call look_up_product before anything else/)
})

test('the lookup tool is not offered when it is switched off or there is nothing to look up with', async () => {
  const off = harness([...BOOTS, new AIMessage('done')], { lookUp: async () => SNEAKER })
  await off.send({ fields: { description: 'boots', origin: 'CN', value: 100 } }, { lookup: false })
  assert.ok(!off.model.offered.includes('look_up_product'))
  assert.match(off.model.seen[0][0].content, /look_up_product is not available/)

  const none = harness([...BOOTS, new AIMessage('done')])
  await none.send({ fields: { description: 'boots', origin: 'CN', value: 100 } })
  assert.ok(!none.model.offered.includes('look_up_product'))
})

test('a run that may not ask never stops, and says what it still needs', async () => {
  const run = harness([
    call('open_heading', { heading: '0409' }),
    call('ask_user', { question: 'Is it natural honey?' }),
    call('submit_classification', { row: 6, reasoning: 'Natural honey.', assumed: 'Taken as natural honey.' }),
    new AIMessage('summary')
  ])
  const result = await run.send({ fields: { description: 'honey', origin: 'AR', value: 3000 } }, { ask: false })

  assert.strictEqual(result.status, 'done')
  assert.ok(!run.model.offered.includes('ask_user'))
  assert.match(run.model.seen[0][0].content, /nobody to answer questions/)
  assert.strictEqual(result.classification.code, '0409.00.00')
  assert.deepStrictEqual(result.classification.assumed, ['Taken as natural honey.'])
  assert.strictEqual(result.estimate.computable, false)
  assert.strictEqual(result.estimate.questions[0].key, 'kg')
  const { messages } = await run.values()
  assert.ok(messages.some((message) => /Nobody can answer in this run/.test(message.content)))
})

test('a run that may not ask classifies without a country or a value and leaves the duty out', async () => {
  const run = harness([...BOOTS, new AIMessage('summary')])
  const result = await run.send({ fields: { description: 'leather boots' } }, { ask: false })

  assert.strictEqual(result.status, 'done')
  assert.strictEqual(result.classification.code, '6403.91.60')
  assert.strictEqual(result.estimate, null)
  assert.strictEqual(result.steps.at(-1).title, 'No duty worked out, since the country or the value was not given')
})

test('opening a heading brings back the notes for it, matched to the goods and to what was looked up', async () => {
  const asked = []
  const notesFor = async (request) => {
    asked.push(request)
    return [{ label: 'Chapter 64 subheading note 1', text: 'The expression "sports footwear" applies only to footwear with spikes.' }]
  }
  const run = harness([
    call('look_up_product', { query: 'AB1234-601' }),
    ...BOOTS.slice(1),
    new AIMessage('done')
  ], { notesFor, lookUp: async () => SNEAKER })
  const result = await run.send({ fields: { description: 'AB1234-601', origin: 'VN', value: 5000 } })

  assert.strictEqual(asked[0].chapter, 64)
  assert.deepStrictEqual(asked[0].codes, ['6403'])
  assert.match(asked[0].about, /^AB1234-601\. low top sneaker\. leather upper, rubber outer sole\. men\. Footwear with uppers of leather/)
  assert.deepStrictEqual(asked[1].codes, ['640391'])

  const { messages } = await run.values()
  const opened = messages.filter((message) => message.getType() === 'tool')[1].content
  assert.match(opened, /Options at this level[\s\S]+Notes from the schedule that bear on this choice[\s\S]+\[Chapter 64 subheading note 1\]\nThe expression "sports footwear" applies only to/)
  assert.deepStrictEqual(result.steps.find((step) => step.title === 'Opened heading 6403').notes, ['Chapter 64 subheading note 1'])
  assert.match(run.model.seen[0][0].content, /They are law/)
})

test('a failure fetching notes does not stop the classification', async () => {
  const run = harness([...BOOTS, new AIMessage('done')], { notesFor: async () => { throw new Error('database down') } })
  const result = await run.send({ fields: { description: 'boots', origin: 'CN', value: 100 } })
  assert.strictEqual(result.classification.code, '6403.91.60')
})

test('each node is reported when it starts and when it finishes, with what it wrote', async () => {
  const seen = []
  const run = harness([read('leather boots', 'CN', 10000), ...BOOTS.slice(0, 4), call('ask_user', { question: 'Who for?' }), BOOTS[4], new AIMessage('done')])
  const first = await run.send({ message: 'leather boots from China, $10,000' }, { onNode: (event) => seen.push(event) })

  const trail = (events) => events.filter((event) => event.phase === 'start').map((event) => event.node).join(' ')
  assert.strictEqual(trail(seen), 'intake classify search classify walk classify walk classify walk classify ask_user')
  assert.ok(seen[1].wrote.includes('shipment'))
  assert.deepStrictEqual(seen[3].wrote.sort(), ['messages', 'turns'])
  assert.deepStrictEqual(first.next, ['ask_user'])

  seen.length = 0
  const second = await run.answer({ answer: 'Men' }, { onNode: (event) => seen.push(event) })
  assert.strictEqual(trail(seen), 'ask_user classify settle rate explain')
  assert.strictEqual(seen.filter((event) => event.phase === 'done').length, 5)
  assert.deepStrictEqual(second.next, [])
  assert.deepStrictEqual(second.steps.filter((step) => step.tool).map((step) => step.node), ['search', 'walk', 'walk', 'walk', 'ask_user', 'settle'])
})

test('several tool calls in one reply are each sent to their own node before the classifier runs again', async () => {
  const both = new AIMessage({ content: 'Two at once.', tool_calls: [
    { id: 'm1', name: 'search_headings', args: { query: 'leather footwear' } },
    { id: 'm2', name: 'open_heading', args: { heading: '6403' } },
    { id: 'm3', name: 'not_a_tool', args: {} }
  ] })
  const seen = []
  const run = harness([read('boots', 'CN', 100), both, ...BOOTS.slice(2), new AIMessage('done')])
  const result = await run.send({ message: 'boots' }, { onNode: (event) => seen.push(event) })

  assert.strictEqual(result.classification.code, '6403.91.60')
  assert.ok(seen.filter((event) => event.phase === 'start').map((event) => event.node).join(' ').startsWith('intake classify search walk classify'))
  const { messages } = await run.values()
  const answers = messages.filter((message) => message.getType() === 'tool').slice(0, 3)
  assert.deepStrictEqual(answers.map((message) => message.tool_call_id).sort(), ['m1', 'm2', 'm3'])
  assert.ok(answers.some((message) => message.content === 'There is no tool called not_a_tool.'))
})

test('a classifier that never submits is stopped', async () => {
  const circling = Array.from({ length: MAX_TURNS }, () => call('open_heading', { heading: '6403' }))
  const run = harness([read('boots', 'CN', 10000), ...circling])
  const result = await run.send({ message: 'boots' })

  assert.strictEqual(result.status, 'done')
  assert.strictEqual(result.classification, null)
  assert.match(result.answer, /could not settle/)
})

test('a settled line carries the code at each level of the path down to it', async () => {
  const run = harness([read('boots', 'CN', 100), ...BOOTS, new AIMessage('done')])
  const result = await run.send({ message: 'boots' })

  assert.deepStrictEqual(result.classification.levels, [
    { code: '6403', text: 'Footwear with uppers of leather' },
    { code: '', text: 'Other footwear' },
    { code: '6403.91', text: 'Covering the ankle' },
    { code: '6403.91.60', text: 'For men, youths and boys' }
  ])
})

test('a question says why it is asked and how to find the answer, when the classifier gives them', async () => {
  const run = harness([
    read('leather boots', 'CN', 10000),
    ...BOOTS.slice(0, 4),
    call('ask_user', { question: 'Who are the boots for?', options: ['Men', 'Women'], why: 'The last split is by wearer.', how_to_tell: 'The size label says.' }),
    call('submit_classification', { row: 3, reasoning: 'For men.' }),
    new AIMessage('done')
  ])

  const first = await run.send({ message: 'leather boots from China, $10,000' })
  const [question] = first.question.questions
  assert.deepStrictEqual([question.why, question.help], ['The last split is by wearer.', 'The size label says.'])

  const second = await run.answer({ answer: 'Men' })
  assert.deepStrictEqual(second.steps.find((step) => step.tool === 'ask_user').detail, ['Why: The last split is by wearer.', 'Answer: Men'])

  const missing = await harness([read('boots')]).send({ message: 'boots' })
  assert.ok(missing.question.questions.every((item) => item.why))
})

test('a result lists what a person should confirm: what was assumed and what came from the web', async () => {
  const plain = await harness([read('boots', 'CN', 100), ...BOOTS, new AIMessage('done')]).send({ message: 'boots' })
  assert.deepStrictEqual(plain.review, [])

  const looked = harness([
    call('look_up_product', { query: 'AB1234-601' }),
    ...BOOTS.slice(1, 4),
    call('submit_classification', { row: 3, reasoning: 'For men.', assumed: 'Taken as not welt footwear.' }),
    new AIMessage('done')
  ], { lookUp: async () => SNEAKER })
  const result = await looked.send({ fields: { description: 'AB1234-601', origin: 'VN', value: 5000 } })

  assert.deepStrictEqual(result.review.map((item) => item.kind), ['assumed', 'web'])
  assert.strictEqual(result.review[0].text, 'Taken as not welt footwear.')
  assert.match(result.review[1].text, /Court Shoe Low/)
})

const PHOTO = { type: 'image/jpeg', data: 'aGVsbG8=' }
const seen = (product, brand = null, model = null, confidence = 'high') => ({ product, brand, model, confidence })

test('a photo is described first, and the description is what gets classified', async () => {
  const events = []
  const run = harness([seen('leather boots that cover the ankle, for men', 'Acme'), read('leather boots that cover the ankle, for men', 'CN', 10000), ...BOOTS, new AIMessage('done')])
  const result = await run.send({ message: 'from China, $10,000', image: PHOTO }, { onNode: (event) => events.push(event) })

  assert.ok(events.filter((event) => event.phase === 'start').map((event) => event.node).join(' ').startsWith('look intake classify'))
  assert.strictEqual(result.classification.code, '6403.91.60')
  assert.deepStrictEqual(result.photo, seen('leather boots that cover the ankle, for men', 'Acme'))
  assert.deepStrictEqual(result.steps[0].detail, ['Saw: leather boots that cover the ankle, for men', 'Marked: Acme', 'Confidence: high'])
  assert.deepStrictEqual(result.review.map((item) => item.kind), ['photo'])

  const [looked, readIt] = run.model.seen
  assert.deepStrictEqual(looked[1].content[0], { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,aGVsbG8=' } })
  assert.match(readIt[1].content, /Message: from China, \$10,000\. Seen in a photo of the goods: leather boots that cover the ankle, for men\. Marked Acme/)
  assert.strictEqual((await run.values()).image, null)
})

test('a photo that shows nothing usable is recorded, and the product is asked for', async () => {
  const run = harness([seen(null, null, null, 'low'), read(null)])
  const result = await run.send({ image: PHOTO })

  assert.strictEqual(result.steps[0].title, 'The photo did not show goods that could be described')
  assert.strictEqual(result.status, 'question')
  assert.ok(result.question.questions.some((question) => question.key === 'description'))
  assert.strictEqual(result.photo, null)
})

test('a request with no photo does not go through the look node', async () => {
  const events = []
  const run = harness([read('boots', 'CN', 100), ...BOOTS, new AIMessage('done')])
  await run.send({ message: 'boots' }, { onNode: (event) => events.push(event.node) })
  assert.ok(!events.includes('look'))
})

test('the rules the classifier names are kept with the line, in rule order', async () => {
  const run = harness([
    read('boots', 'CN', 100),
    BOOTS[0],
    call('open_heading', { heading: '6403', rule: 'GRI 3(b)' }),
    ...BOOTS.slice(2, 4),
    call('submit_classification', { row: 3, reasoning: 'For men.', rules: '1 and 6' }),
    new AIMessage('done')
  ])
  const result = await run.send({ message: 'boots' })

  assert.deepStrictEqual(result.classification.rules.map((item) => item.rule), ['GRI 1', 'GRI 3(b)', 'GRI 6'])
  assert.ok(result.classification.rules.every((item) => item.text))
  assert.deepStrictEqual(result.steps.find((step) => step.title === 'Opened heading 6403').rules, ['GRI 3(b)'])

  const plain = await harness([read('boots', 'CN', 100), ...BOOTS, new AIMessage('done')]).send({ message: 'boots' })
  assert.deepStrictEqual(plain.classification.rules.map((item) => item.rule), ['GRI 6'])
})
