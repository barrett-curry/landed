'use strict'

const agentForm = document.getElementById('agent-form')
const agentMessage = document.getElementById('agent-message')
const agentOrigin = document.getElementById('agent-origin')
const agentValue = document.getElementById('agent-value')
const agentMode = document.getElementById('agent-mode')
const agentProvider = document.getElementById('agent-provider')
const agentSearch = document.getElementById('agent-search')
const agentLookup = document.getElementById('agent-lookup')
const agentAsk = document.getElementById('agent-ask')
const agentStatus = document.getElementById('agent-status')
const agentShipment = document.getElementById('agent-shipment')
const agentQuestion = document.getElementById('agent-question')
const agentResult = document.getElementById('agent-result')
const agentFollowup = document.getElementById('agent-followup')
const agentChange = document.getElementById('agent-change')
const agentWork = document.getElementById('agent-work')
const agentGraph = document.getElementById('agent-graph')
const agentPhotoInput = document.getElementById('agent-photo')
const agentPhotoPick = document.getElementById('agent-photo-pick')
const agentPhotoChip = document.getElementById('agent-photo-chip')
const agentPhotoThumb = document.getElementById('agent-photo-thumb')

const PAGE_TITLE = document.title
const PLACEHOLDER = agentMessage.placeholder

agentOrigin.innerHTML = COUNTRY_OPTIONS
agentOrigin.options[0].textContent = 'Not stated'

// The thread the page is on. A new estimate starts a new one.
let agentThread = null
let agentBusy = false
let agentTimer = null

// The photo attached to the form, and the one that went with the estimate on the page.
let agentPhoto = null
let shownPhoto = null

// The word shown beside each line of the record, by what the agent did.
const ACTIONS = {
  look: 'Look', intake: 'Read', ask_shipment: 'Query', ask_measures: 'Query', rate: 'Rate',
  search_headings: 'Search', open_heading: 'Open', open_row: 'Descend',
  ask_user: 'Query', look_up_product: 'Lookup', submit_classification: 'Settle'
}

// Where each node of the graph is drawn, and the routes between them. The last two routes are rare.
const GRAPH_NODES = {
  look: [60, -24], intake: [60, 26], ask_shipment: [200, 26], classify: [60, 92],
  search: [50, 170], look_up: [140, 170], walk: [230, 170], ask_user: [320, 170], settle: [410, 170],
  rate: [410, 250], ask_measures: [290, 250], explain: [410, 316]
}
const GRAPH_ACTIONS = ['search', 'look_up', 'walk', 'ask_user', 'settle']
const GRAPH_EDGES = {
  'look>intake': 'M60 -9V11', 'intake>classify': 'M60 41V77', 'intake>ask_shipment': 'M100 26H160', 'ask_shipment>classify': 'M200 41V92H100',
  // The classifier fans out to an action along one rail, and each action returns along another.
  ...Object.fromEntries(GRAPH_ACTIONS.map((name) => [`classify>${name}`, `M60 107V130H${GRAPH_NODES[name][0]}V155`])),
  ...Object.fromEntries(GRAPH_ACTIONS.map((name) => [`${name}>classify`, `M${GRAPH_NODES[name][0] - 14} 185V206H4V92H20`])),
  'settle>rate': 'M410 185V235', 'rate>ask_measures': 'M370 244H330', 'ask_measures>rate': 'M330 256H370', 'rate>explain': 'M410 265V301',
  'intake>rate': 'M90 11V4H456V250H450', 'classify>explain': 'M100 84H446V150H453V316H450'
}
const GRAPH_STATE = ['request', 'shipment', 'messages', 'turns', 'classification', 'measures', 'claims', 'estimate', 'answer', 'steps']
let graphLast = null

// Draws the graph with nothing lit.
function drawGraph() {
  graphLast = null
  const edges = Object.entries(GRAPH_EDGES).map(([name, path]) =>
    `<path class="gedge${/intake>rate|classify>explain/.test(name) ? ' rare' : ''}" data-edge="${name}" d="${path}" marker-end="url(#tip)"/>`).join('')
  const nodes = Object.entries(GRAPH_NODES).map(([name, [x, y]]) =>
    `<g class="gnode" data-node="${name}" data-count="0"><rect x="${x - 40}" y="${y - 15}" width="80" height="30"/><text x="${x}" y="${y + 4}" text-anchor="middle">${name}</text><text class="gcount" x="${x + 38}" y="${y - 18}" text-anchor="end"></text></g>`).join('')

  agentGraph.innerHTML = `<div class="log-head"><h3>Graph</h3><span class="graph-key">filled: running &middot; solid: visited &middot; heavy: waiting for you</span></div>` +
    `<svg class="graph" viewBox="0 -44 460 380" role="img" aria-label="The agent's graph, with the nodes it has visited">` +
      `<defs><marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L8 4L0 8z"/></marker></defs>${edges}${nodes}</svg>` +
    `<div class="channels"><span>State</span>${GRAPH_STATE.map((name) => `<code data-channel="${name}">${name}</code>`).join('')}</div>`
}

// Lights a node when it starts, and marks it visited and shows what it wrote when it finishes.
function graphEvent(event) {
  const node = agentGraph.querySelector(`[data-node="${event.node}"]`)
  if (!node) return
  agentGraph.querySelectorAll('.now, .waiting').forEach((other) => other.classList.remove('now', 'waiting'))

  if (event.phase === 'start') {
    node.classList.add('now')
    const edge = agentGraph.querySelector(`[data-edge="${graphLast}>${event.node}"]`)
    if (edge) edge.classList.add('lit')
    return
  }

  graphLast = event.node
  node.classList.add('seen')
  node.dataset.count = Number(node.dataset.count) + 1
  if (node.dataset.count > 1) node.querySelector('.gcount').textContent = `x${node.dataset.count}`

  agentGraph.querySelectorAll('.hot').forEach((channel) => channel.classList.remove('hot'))
  for (const name of event.wrote || []) {
    const channel = agentGraph.querySelector(`[data-channel="${name}"]`)
    if (channel) { channel.classList.add('hot', 'set'); channel.title = `Last written by ${event.node}` }
  }
}

// When the run stops, nothing is running. A node that is waiting on the user is marked.
function graphRest(result) {
  agentGraph.querySelectorAll('.now, .hot').forEach((item) => item.classList.remove('now', 'hot'))
  const waiting = result.status === 'question' && agentGraph.querySelector(`[data-node="${(result.next || [])[0]}"]`)
  if (waiting) waiting.classList.add('waiting')
}

// Links to the pages a lookup drew on. Only web addresses are linked.
function sourceLinks(sources) {
  const links = (sources || []).filter((source) => /^https?:\/\//.test(source.url))
    .map((source) => `<a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.title)}</a>`)
  return links.length ? `<div class="step-detail sources">Sources: ${links.join(' &middot; ')}</div>` : ''
}

function stepRow(step) {
  return `<li class="step" data-node="${escapeHtml(step.node)}"><span class="log-act">${ACTIONS[step.tool] || ACTIONS[step.node] || 'Step'}<small>${escapeHtml(step.node)}</small></span><div>` +
    `<div class="step-title">${escapeHtml(step.title)}${(step.rules || []).map((rule) => `<span class="rule-tag">${escapeHtml(rule)}</span>`).join('')}</div>` +
    (step.why ? `<div class="step-why"><code>classify</code> ${escapeHtml(step.why)}</div>` : '') +
    (step.detail && step.detail.length ? `<div class="step-detail">${step.detail.map(escapeHtml).join('<br>')}</div>` : '') +
    (step.note ? `<div class="step-detail">${escapeHtml(step.note)}</div>` : '') +
    (step.notes && step.notes.length ? `<div class="step-detail read">Read ${step.notes.map(escapeHtml).join(', ')}</div>` : '') +
    sourceLinks(step.sources) +
  `</div></li>`
}

// The record is shown in full while the agent works and as titles only once it has finished.
function showSteps(steps, finished) {
  agentWork.innerHTML = steps.length
    ? `<div class="log-head"><h3>Record of work</h3>${finished ? '<button type="button" class="link" data-details>Show details</button>' : ''}</div>` +
      `<ol class="steps${finished ? ' brief' : ''}">${steps.map(stepRow).join('')}</ol>`
    : ''
}

function addStep(step) {
  if (!agentWork.querySelector('.steps')) showSteps([step], false)
  else agentWork.querySelector('.steps').insertAdjacentHTML('beforeend', stepRow(step))
}

function showShipment(shipment) {
  const cell = (label, value) => `<div><span>${label}</span><strong>${escapeHtml(value)}</strong></div>`
  const product = shipment.description || agentMessage.value.trim() || 'The product in the photo'
  agentShipment.innerHTML =
    (shownPhoto
      ? `<div class="has-thumb"><img class="thumb" src="${shownPhoto}" alt="The photo sent with this estimate"><span>Product</span><strong>${escapeHtml(product)}</strong></div>`
      : cell('Product', product)) +
    cell('Origin', shipment.origin ? countryName.of(shipment.origin) : 'Not stated') +
    cell('Value', shipment.value ? dollars(shipment.value) : 'Not stated') +
    cell('Mode', shipment.mode || 'Not stated') +
    `<button type="button" data-edit>Edit</button>`
  agentShipment.hidden = false
}

// Every multiple choice question can be answered with not knowing.
const UNSURE = /not sure|not known|unknown|don.?t know/i
const withNotSure = (options) => (options.some((option) => UNSURE.test(option)) ? options : [...options, 'Not sure'])

// What the answer decides and how to find it out, when the question says.
function askNotes(question) {
  return (question.why ? `<small class="ask-why">${escapeHtml(question.why)}</small>` : '') +
    (question.help ? `<details class="ask-help"><summary>Not sure how to tell?</summary><p>${escapeHtml(question.help)}</p></details>` : '')
}

// One input for one question, by the kind of answer it wants.
function askField(question) {
  const key = escapeHtml(question.key)
  const ask = escapeHtml(question.ask)
  const text = `<span class="ask-text">${ask}${askNotes(question)}</span>`

  if (question.kind === 'yesno') return `<label class="ask ask-check"><input type="checkbox" data-answer="${key}"> ${ask}</label>`
  if (question.kind === 'country') return `<label class="ask">${text}<select data-answer="${key}">${COUNTRY_OPTIONS}</select></label>`
  if (question.kind === 'choice') {
    const choices = withNotSure(question.options).map((option, i) =>
      `<button type="button" class="choice${UNSURE.test(option) ? ' unsure' : ''}" data-key="${i + 1}" data-choice="${escapeHtml(option)}">${escapeHtml(option)}</button>`)
    return `<div class="ask ask-stack"><span>${ask}</span>${askNotes(question)}<div class="choices">${choices.join('')}</div>` +
      `<input type="text" data-answer="${key}" placeholder="Other (specify)" aria-label="Another answer"></div>`
  }
  if (question.kind === 'text') return `<div class="ask ask-stack"><span>${ask}</span>${askNotes(question)}<input type="text" data-answer="${key}" aria-label="${ask}"></div>`
  return `<label class="ask">${text}<input type="number" min="0" step="any" data-answer="${key}"></label>`
}

const QUESTION_TITLES = {
  shipment: 'Landed needs these details to continue',
  classify: 'Landed needs an answer to continue',
  measures: 'Landed needs these to calculate the duty'
}

function showQuestion(question) {
  document.title = question ? `Question waiting · ${PAGE_TITLE}` : PAGE_TITLE
  if (!question) { agentQuestion.innerHTML = ''; return }

  agentQuestion.innerHTML = `<form class="query">` +
    `<div class="query-head"><h3>${QUESTION_TITLES[question.kind] || 'Landed has a question'}</h3><span class="stamp small warn">Query</span></div>` +
    question.questions.map(askField).join('') +
    `<button type="submit" class="apply">Continue</button></form>`

  const first = agentQuestion.querySelector('.choice, input:not([type="checkbox"]), select')
  if (first) first.focus()
  agentQuestion.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

// The tariff line in its three parts, the path down to it, the figures, and what they rest on.
function verdict(result) {
  const { classification, estimate } = result
  const finished = result.status === 'done' && estimate
  const labels = ['Heading', 'Subheading', 'Tariff line']
  const segments = classification.code.split('.').map((part, i) => `<div><strong>${escapeHtml(part)}</strong><small>${labels[i] || ''}</small></div>`).join('')
  const levels = (classification.levels || []).length === classification.path.length ? classification.levels : classification.path.map((text) => ({ code: '', text }))
  const path = levels.map((level, i, all) =>
    `<div style="--level:${i}"><code>${escapeHtml(level.code)}</code><span class="extract-text">${escapeHtml(level.text)}</span>` +
    `${i === all.length - 1 && estimate ? `<span class="extract-rate">${escapeHtml(estimate.rate.text)}</span>` : ''}</div>`).join('')

  const figure = (label, value) => `<div><span>${label}</span><strong>${escapeHtml(value)}</strong></div>`
  const figures = finished && estimate.computable
    ? `<div class="figures">${figure('Duty rate', estimate.rate.text)}${figure('Duty and fees', dollars(estimate.total))}${figure('Landed cost', dollars(estimate.landed))}</div>`
    : ''

  const found = (result.lookups || []).filter((lookup) => lookup.found).map((lookup) =>
    `<div class="remark"><span class="stamp small">Web</span><div>Identified on the web as ${escapeHtml(lookup.name || lookup.what_it_is)}, with ${escapeHtml(lookup.confidence)} confidence. You have not confirmed this.${sourceLinks(lookup.sources)}</div></div>`).join('')
  const pictured = result.photo
    ? `<div class="remark"><span class="stamp small">Photo</span><div>Described from your photo as ${escapeHtml(result.photo.product)}, with ${escapeHtml(result.photo.confidence)} confidence. You have not confirmed this.</div></div>`
    : ''
  const rules = (classification.rules || []).length
    ? `<div class="rules"><h3>Rules of interpretation applied</h3><dl>${classification.rules.map((item) => `<dt>${escapeHtml(item.rule)}</dt><dd>${escapeHtml(item.text)}</dd>`).join('')}</dl></div>`
    : ''
  const assumed = (classification.assumed || []).map((text) =>
    `<div class="remark"><span class="stamp small warn">Assumed</span><div>${escapeHtml(text)}</div></div>`).join('')

  const review = (result.review || []).length > 0
  const share = result.status === 'done'
    ? `<button type="button" class="link" data-copy-text="${escapeHtml(`${location.origin}/#agent/${result.thread}`)}">Copy a link to this estimate</button>`
    : ''

  return `<div class="verdict">` +
    `<div class="verdict-head"><div class="segments">${segments}<button type="button" class="copy" data-copy-text="${escapeHtml(classification.code)}">Copy</button></div>` +
      `<div class="stamps">${review ? '<span class="stamp warn">For review</span>' : ''}<span class="stamp">Classified</span></div></div>` +
    `<div class="extract">${path}</div>` +
    `<div class="extract-links"><button type="button" class="link" data-row="${classification.row}">Open this line in the schedule</button>${share}</div>` +
    figures +
    (finished ? `<div class="caveat">${excludedHtml(estimate)}</div>${asOfHtml(estimate)}` : '') +
    (result.answer ? `<p class="because">${escapeHtml(result.answer)}</p>` : `<p class="because">${escapeHtml(classification.reasoning)}</p>`) +
    rules +
    (review ? '<p class="review-note">Before this line is used on an entry, a person should confirm these points.</p>' : '') +
    pictured + found + assumed +
  `</div>`
}

function showResult(result) {
  const finished = result.status === 'done' && result.estimate
  if (!result.classification) {
    agentResult.innerHTML = result.answer ? `<div class="panel answer"><h3>No classification</h3><p>${escapeHtml(result.answer)}</p></div>` : ''
    return
  }
  agentResult.innerHTML = verdict(result) + (finished ? claimsPanel(result.estimate) + mathPanel(result.estimate) : '')
}

function show(result) {
  const finished = result.status === 'done'
  agentThread = result.thread
  document.body.classList.toggle('has-result', Boolean(result.classification))
  showShipment(result.shipment)
  showQuestion(result.question)
  showResult(result)
  showSteps(result.steps, finished)
  graphRest(result)
  agentFollowup.hidden = !finished || !result.classification || Boolean(result.saved)
  agentStatus.className = 'status'
  agentStatus.textContent = result.status === 'question' ? 'Waiting for your answer.' : ''

  // An estimate opened from its link after the server restarted can be read and not changed.
  if (result.saved) {
    agentResult.querySelectorAll('[data-claim]').forEach((box) => { box.disabled = true })
    agentStatus.textContent = `Saved estimate from ${new Date(result.savedAt).toLocaleDateString('en-US', { dateStyle: 'long' })}. Start a new estimate to change it.`
  }
  if (finished && result.classification) history.replaceState(null, '', `#agent/${result.thread}`)
}

// After a failed request the page shows where the thread stands, so that an open question can be
// answered again. With no thread to go back to, the form comes back.
async function recover(reason) {
  let restored = false
  if (agentThread) {
    try {
      const response = await fetch(`/api/agent/threads/${agentThread}`)
      if (response.ok) { show(await response.json()); restored = true }
    } catch (error) { /* the server cannot be reached */ }
  }
  if (!restored) document.body.classList.add('editing')
  agentStatus.className = 'status error'
  agentStatus.textContent = `${reason} ${restored ? 'Try again.' : 'Select Estimate to try again.'}`
}

// Sends one request and shows each step as its line arrives. The last line is the result.
async function agentCall(path, body) {
  if (agentBusy) return
  agentBusy = true
  document.body.classList.add('has-run')
  document.body.classList.remove('editing')
  agentForm.querySelector('button').disabled = true

  const started = Date.now()
  let doing = 'Working'
  const tick = () => { agentStatus.textContent = `${doing} · ${Math.round((Date.now() - started) / 1000)}s` }
  agentStatus.className = 'status busy'
  tick()
  agentTimer = setInterval(tick, 1000)

  try {
    const response = await fetch(`${path}?stream=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, provider: agentProvider.value, search: agentSearch.value, lookup: agentLookup.checked, ask: agentAsk.checked })
    })
    if (!response.ok) throw new Error((await response.json()).error || 'The request failed.')

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let result = null

    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop()

      for (const line of lines.filter(Boolean)) {
        const event = JSON.parse(line)
        if (event.type === 'step') { addStep(event.step); doing = event.step.title; tick() }
        if (event.type === 'node') graphEvent(event)
        if (event.type === 'error') throw new Error(event.error)
        if (event.type === 'result') result = event.result
      }
    }
    clearInterval(agentTimer)
    if (result) show(result)
  } catch (error) {
    clearInterval(agentTimer)
    await recover(explain(error))
  } finally {
    agentBusy = false
    agentForm.querySelector('button').disabled = false
  }
}

agentForm.addEventListener('submit', (event) => {
  event.preventDefault()
  agentThread = null
  agentQuestion.innerHTML = agentResult.innerHTML = agentWork.innerHTML = ''
  drawGraph()
  agentFollowup.hidden = true
  document.body.classList.remove('has-result')
  history.replaceState(null, '', '#agent')

  const fields = { origin: agentOrigin.value || undefined, value: Number(agentValue.value) || undefined, mode: agentMode.value || undefined }
  shownPhoto = agentPhoto ? agentPhoto.url : null
  showShipment({ description: agentMessage.value.trim(), ...fields })
  agentCall('/api/agent/threads', { message: agentMessage.value.trim(), image: agentPhoto ? { type: agentPhoto.type, data: agentPhoto.data } : undefined, ...fields })
})

// Shrinks a photo to at most 1,024 pixels a side and reads it as a JPEG in base64.
async function readPhoto(file) {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const url = canvas.toDataURL('image/jpeg', 0.85)
  return { type: 'image/jpeg', data: url.slice(url.indexOf(',') + 1), url }
}

// Attaches a photo to the form, or takes it off. With a photo the description is optional.
function setPhoto(photo) {
  agentPhoto = photo
  agentPhotoChip.hidden = !photo
  agentPhotoPick.hidden = Boolean(photo)
  agentPhotoThumb.src = photo ? photo.url : ''
  agentMessage.required = !photo
  agentMessage.placeholder = photo ? 'Add anything the photo does not show. This is optional.' : PLACEHOLDER
  if (!photo) agentPhotoInput.value = ''
}

async function attachPhoto(file) {
  try {
    setPhoto(await readPhoto(file))
    agentStatus.textContent = ''
  } catch (error) {
    agentStatus.className = 'status error'
    agentStatus.textContent = 'That file could not be read as a photo.'
  }
}

agentPhotoPick.addEventListener('click', () => agentPhotoInput.click())
agentPhotoInput.addEventListener('change', () => { if (agentPhotoInput.files[0]) attachPhoto(agentPhotoInput.files[0]) })
document.getElementById('agent-photo-clear').addEventListener('click', () => setPhoto(null))

// A photo pasted into the description is attached the same way.
agentMessage.addEventListener('paste', (event) => {
  const file = [...event.clipboardData.files].find((item) => item.type.startsWith('image/'))
  if (!file) return
  event.preventDefault()
  attachPhoto(file)
})

// Enter sends the description. Shift and Enter makes a new line.
agentMessage.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); agentForm.requestSubmit() }
})

// Edit brings the form back so the shipment can be changed and run again.
agentShipment.addEventListener('click', (event) => {
  if (!event.target.closest('[data-edit]')) return
  document.body.classList.toggle('editing')
  agentMessage.focus()
})

function sendAnswers(answers) {
  agentQuestion.innerHTML = ''
  document.title = PAGE_TITLE
  agentCall(`/api/agent/threads/${agentThread}/answers`, { answers })
}

agentQuestion.addEventListener('submit', (event) => {
  event.preventDefault()
  const answers = {}
  agentQuestion.querySelectorAll('[data-answer]').forEach((input) => {
    if (input.type === 'checkbox') { if (input.checked) answers[input.dataset.answer] = true }
    else if (input.value.trim()) answers[input.dataset.answer] = input.value.trim()
  })
  if (Object.keys(answers).length) sendAnswers(answers)
})

agentQuestion.addEventListener('click', (event) => {
  const choice = event.target.closest('[data-choice]')
  if (choice) sendAnswers({ answer: choice.dataset.choice })
})

// A number key picks the choice with that number, unless the user is typing.
document.addEventListener('keydown', (event) => {
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) || event.metaKey || event.ctrlKey || event.altKey) return
  const choice = agentQuestion.querySelector(`.choice[data-key="${event.key}"]`)
  if (choice) choice.click()
})

// Ticking a trade program reprices on the same thread.
agentResult.addEventListener('change', (event) => {
  const box = event.target.closest('[data-claim]')
  if (box) agentCall(`/api/agent/threads/${agentThread}/messages`, { claims: { [box.dataset.claim]: box.checked } })
})

agentResult.addEventListener('click', (event) => {
  const link = event.target.closest('[data-row]')
  if (!link) return
  showView('browse')
  openOutline(`/api/outline/node/${link.dataset.row}`)
})

// Pointing at a line of the record picks out its node in the graph.
agentWork.addEventListener('mouseover', (event) => {
  const row = event.target.closest('.step')
  agentGraph.querySelectorAll('.point').forEach((node) => node.classList.remove('point'))
  const node = row && agentGraph.querySelector(`[data-node="${row.dataset.node}"]`)
  if (node) node.classList.add('point')
})
agentWork.addEventListener('mouseleave', () => agentGraph.querySelectorAll('.point').forEach((node) => node.classList.remove('point')))

agentWork.addEventListener('click', (event) => {
  const toggle = event.target.closest('[data-details]')
  if (!toggle) return
  const brief = agentWork.querySelector('.steps').classList.toggle('brief')
  toggle.textContent = brief ? 'Show details' : 'Hide details'
})

// An example fills the box and runs.
document.querySelectorAll('#view-agent .example').forEach((example) => example.addEventListener('click', () => {
  agentMessage.value = example.textContent
  agentForm.requestSubmit()
}))

agentFollowup.addEventListener('submit', (event) => {
  event.preventDefault()
  const message = `What if ${agentChange.value.trim()}`
  agentChange.value = ''
  agentCall(`/api/agent/threads/${agentThread}/messages`, { message })
})


// Marks the nodes a run went through, for an estimate that was not watched as it ran.
function graphReplay(result) {
  const visited = ['intake', ...result.steps.map((step) => step.node), ...(result.classification ? ['classify'] : []), ...(result.answer ? ['explain'] : [])]
  for (const name of visited) {
    const node = agentGraph.querySelector(`[data-node="${name}"]`)
    if (node) node.classList.add('seen')
  }
}

// A link to an estimate opens it as it was left.
async function openLinked(thread) {
  shownPhoto = null
  document.body.classList.add('has-run')
  drawGraph()
  agentStatus.className = 'status busy'
  agentStatus.textContent = 'Opening the estimate'

  try {
    const response = await fetch(`/api/agent/threads/${encodeURIComponent(thread)}`)
    if (!response.ok) throw new Error('This estimate is no longer available.')
    const result = await response.json()
    agentMessage.value = result.shipment.description || ''
    graphReplay(result)
    show(result)
  } catch (error) {
    document.body.classList.remove('has-run')
    agentStatus.className = 'status error'
    agentStatus.textContent = explain(error)
  }
}

const linked = location.hash.match(/^#agent\/([0-9a-f-]{36})$/i)
if (linked) openLinked(linked[1])
