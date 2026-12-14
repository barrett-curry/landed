'use strict'

const searchForm = document.getElementById('search-form')
const searchQuery = document.getElementById('search-query')
const searchProvider = document.getElementById('search-provider')
const searchStatus = document.getElementById('search-status')
const searchResults = document.getElementById('search-results')

// A failed request in words: a server that cannot be reached, or the reason the server gave, as a sentence.
function explain(error) {
  const text = error instanceof TypeError ? 'The server could not be reached' : String(error.message || 'The request failed')
  return /[.!?]$/.test(text) ? text : `${text}.`
}

// Tariff text comes from a public data file, but nothing goes into the page as markup unescaped.
function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function resultRow(line, index) {
  const item = document.createElement('li')
  item.className = 'result'

  const chain = line.path.map(escapeHtml).join(' &rsaquo; ')
  const covers = [...new Set((line.statistical || []).map((s) => s.description))].filter((d) => d !== 'Other').slice(0, 6)
  const note = (line.notes || []).find((n) => /99\d\d\./.test(n))

  item.innerHTML =
    `<span class="result-rank">${index + 1}</span>` +
    `<span class="result-code">${escapeHtml(line.code)}</span>` +
    `<div class="result-body">` +
      `<div class="result-path">${chain ? chain + ' &rsaquo; ' : ''}<strong>${escapeHtml(line.description)}</strong></div>` +
      (covers.length ? `<div class="result-covers">Covers: ${covers.map(escapeHtml).join('; ')}</div>` : '') +
      `<button type="button" class="link" data-heading="${escapeHtml(line.heading)}">open heading ${escapeHtml(line.heading)}</button>` +
    `</div>` +
    `<div class="result-side">` +
      `<div class="result-rate${line.general === 'Free' ? ' free' : ''}">${escapeHtml(line.general)}</div>` +
      `<div class="result-score">score ${line.score.toFixed(3)}</div>` +
      (note ? `<div class="result-note">additional duties may apply</div>` : '') +
    `</div>`
  return item
}

searchForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const query = searchQuery.value.trim()
  if (!query) return

  const button = searchForm.querySelector('button')
  button.disabled = true
  searchStatus.className = 'status'
  searchStatus.textContent = 'Searching...'

  try {
    const params = new URLSearchParams({ q: query, provider: searchProvider.value, limit: 15 })
    const response = await fetch(`/api/tariff/search?${params}`)
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Search failed')

    searchResults.innerHTML = ''
    body.results.forEach((line, index) => searchResults.appendChild(resultRow(line, index)))
    searchStatus.textContent = `${body.count} lines from ${body.model} in ${body.ms} ms`
  } catch (error) {
    searchStatus.className = 'status error'
    searchStatus.textContent = explain(error)
  } finally {
    button.disabled = false
  }
})

searchResults.addEventListener('click', (event) => {
  const link = event.target.closest('[data-heading]')
  if (!link) return
  showView('browse')
  browseHeading.value = link.dataset.heading
  openOutline(`/api/outline/heading/${link.dataset.heading}`)
})

// Tabs. The open tab is kept in the address so a refresh or a link lands on it.
const tabs = document.querySelectorAll('.tab')

function showView(name) {
  tabs.forEach((tab) => tab.classList.toggle('active', tab.dataset.view === name))
  document.querySelectorAll('.view').forEach((view) => { view.hidden = view.id !== `view-${name}` })
  if (location.hash.slice(1) !== name) history.replaceState(null, '', `#${name}`)
  window.scrollTo(0, 0)
}

tabs.forEach((tab) => tab.addEventListener('click', () => showView(tab.dataset.view)))
document.querySelectorAll('[data-goto]').forEach((link) => link.addEventListener('click', () => showView(link.dataset.goto)))
if (document.getElementById(`view-${location.hash.slice(1)}`)) showView(location.hash.slice(1))

// The theme only swaps colors. The choice is kept for the next visit.
const themeToggle = document.getElementById('theme-toggle')
themeToggle.setAttribute('aria-pressed', document.documentElement.dataset.theme === 'dark')
themeToggle.addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme !== 'dark'
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  themeToggle.setAttribute('aria-pressed', dark)
  try { localStorage.setItem('landed-theme', dark ? 'dark' : 'light') } catch (error) { /* private browsing */ }
})

// Copy buttons take their text from an element or from the button itself.
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-copy], [data-copy-text]')
  if (!button) return
  const text = button.dataset.copyText || document.querySelector(button.dataset.copy).textContent
  navigator.clipboard.writeText(text).then(() => {
    const label = button.textContent
    button.textContent = 'Copied'
    setTimeout(() => { button.textContent = label }, 1200)
  }).catch(() => {})
})

// Browse the schedule one level at a time
const browseForm = document.getElementById('browse-form')
const browseHeading = document.getElementById('browse-heading')
const browseStatus = document.getElementById('browse-status')
const browseCrumbs = document.getElementById('browse-crumbs')
const browseNode = document.getElementById('browse-node')
const browseOptions = document.getElementById('browse-options')

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

function rateText(node) {
  return `<span class="result-rate${node.general === 'Free' ? ' free' : ''}">${escapeHtml(node.general)}</span>`
}

function optionRow(child) {
  const item = document.createElement('li')
  item.className = 'result option'
  item.dataset.id = child.id

  const below = child.children ? `${plural(child.children, 'option')} below` : ''
  item.innerHTML =
    `<span class="result-rank">&rsaquo;</span>` +
    `<span class="result-code">${escapeHtml(child.htsno || 'group')}</span>` +
    `<div class="result-body"><div class="result-path"><strong>${escapeHtml(child.description)}</strong></div></div>` +
    `<div class="result-side">${child.general ? rateText(child) : ''}<div class="result-score">${below}</div></div>`
  return item
}

function renderOutline({ node, children }) {
  browseCrumbs.innerHTML = node.path.map((text, i) =>
    `<button type="button" class="link" data-id="${node.ancestors[i]}">${escapeHtml(text)}</button>`).join(' &rsaquo; ')

  const isLine = Boolean(node.general)
  browseNode.innerHTML =
    `<div class="node${isLine ? ' node-line' : ''}">` +
      `<div class="node-code">${escapeHtml(node.htsno || `under heading ${node.heading}`)}</div>` +
      `<div class="node-text">${escapeHtml(node.description)}</div>` +
      (isLine
        ? `<div class="node-rates">This is a tariff line. General ${rateText(node)}` +
          (node.special ? ` &middot; Special ${escapeHtml(node.special)}` : '') +
          (node.other ? ` &middot; Column 2 ${escapeHtml(node.other)}` : '') + `</div>`
        : (node.rateLine ? `<div class="node-rates">Statistical breakout of ${escapeHtml(node.rateLine)}. It shares that line's rate.</div>` : '')) +
      (node.notes.length ? `<div class="result-note">${node.notes.map(escapeHtml).join(' ')}</div>` : '') +
      (isLine ? `<button type="button" class="link" data-estimate="${escapeHtml(node.rateLine)}">estimate the duty on this line</button>` : '') +
    `</div>`

  browseOptions.innerHTML = ''
  children.forEach((child) => browseOptions.appendChild(optionRow(child)))

  browseStatus.className = 'status'
  browseStatus.textContent = children.length
    ? (isLine ? `${plural(children.length, 'statistical breakout')} under this line` : `${plural(children.length, 'option')} at this level. Pick one to go deeper.`)
    : 'Nothing below this row.'
}

async function openOutline(url) {
  browseStatus.className = 'status'
  browseStatus.textContent = 'Loading...'
  try {
    const response = await fetch(url)
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Could not load')
    renderOutline(body)
  } catch (error) {
    browseStatus.className = 'status error'
    browseStatus.textContent = explain(error)
  }
}

browseForm.addEventListener('submit', (event) => {
  event.preventDefault()
  openOutline(`/api/outline/heading/${encodeURIComponent(browseHeading.value.trim())}`)
})

browseOptions.addEventListener('click', (event) => {
  const row = event.target.closest('.option')
  if (row) openOutline(`/api/outline/node/${row.dataset.id}`)
})

browseCrumbs.addEventListener('click', (event) => {
  const crumb = event.target.closest('[data-id]')
  if (crumb) openOutline(`/api/outline/node/${crumb.dataset.id}`)
})

// Puts the names of the models the server is set up with on every model picker.
function labelOptions(select, names) {
  for (const option of select.options) {
    const model = names[option.value]
    if (model) option.textContent = `${model.split('/').pop()} (${option.value})`
  }
}

fetch('/health').then((response) => response.json()).then((health) => {
  labelOptions(searchProvider, health.embeddings)
  labelOptions(document.getElementById('agent-search'), health.embeddings)
  labelOptions(document.getElementById('agent-provider'), health.llm)
}).catch(() => {})

browseNode.addEventListener('click', (event) => {
  const link = event.target.closest('[data-estimate]')
  if (!link) return
  showView('estimate')
  estimateCode.value = link.dataset.estimate
  estimateValue.focus()
})

// Duty calculator
const estimateForm = document.getElementById('estimate-form')
const estimateCode = document.getElementById('estimate-code')
const estimateOrigin = document.getElementById('estimate-origin')
const estimateValue = document.getElementById('estimate-value')
const estimateMode = document.getElementById('estimate-mode')
const estimateStatus = document.getElementById('estimate-status')
const estimateResult = document.getElementById('estimate-result')

// Answers to the calculator's questions, kept until the line or country changes.
let answers = { measures: {}, claims: {} }

const COUNTRIES = 'AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI KH CM CA CV CF TD CL CN CO KM CG CD CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN GW GY HT HN HK HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KI KP KR KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG MK NO OM PK PW PA PG PY PE PH PL PT QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO ZA SS ES LK SD SR SE CH SY TW TJ TZ TH TL TG TO TT TN TR TM TV UG UA AE GB UY UZ VU VE VN YE ZM ZW'.split(' ')
const countryName = new Intl.DisplayNames(['en'], { type: 'region' })

const COUNTRY_OPTIONS = '<option value="">Made in...</option>' + COUNTRIES
  .map((code) => ({ code, name: countryName.of(code) }))
  .sort((a, b) => a.name.localeCompare(b.name))
  .map((country) => `<option value="${country.code}">${escapeHtml(country.name)}</option>`).join('')

estimateOrigin.innerHTML = COUNTRY_OPTIONS

const dollars = (amount) => amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' })

function questionRow(question) {
  if (question.kind === 'yesno') {
    return `<label class="ask ask-check"><input type="checkbox" data-claim="${escapeHtml(question.key.replace('claim:', ''))}"> ${escapeHtml(question.ask)}</label>`
  }
  const why = question.why ? `<small class="ask-why">${escapeHtml(question.why)}</small>` : ''
  return `<label class="ask"><span class="ask-text">${escapeHtml(question.ask)}${why}</span><input type="number" min="0" step="any" data-measure="${escapeHtml(question.key)}"></label>`
}

// A special rate stays on offer as a tick box whether or not it has been claimed or turned down.
function claimRow(preference) {
  const text = preference.claimed
    ? `Claiming ${preference.rate} under ${preference.name}.`
    : `The goods qualify under ${preference.name}, so the rate is ${preference.rate}.${preference.certain ? '' : ' Not verified here: check the program is in effect and covers the country.'}`
  return `<label class="ask ask-check"><input type="checkbox" ${preference.claimed ? 'checked' : ''} data-claim="${escapeHtml(preference.code)}"> ${escapeHtml(text)}</label>`
}

// The arithmetic, one row per charge. A duty with a single term is shown on one row.
function mathPanel(result) {
  const terms = result.steps.map((step) => `<tr><td>${escapeHtml(step.label)}</td><td>${dollars(step.amount)}</td></tr>`).join('')
  const single = result.steps.length === 1 ? ` <span class="muted">${escapeHtml(result.steps[0].label)}</span>` : (result.steps.length ? '' : ' <span class="muted">Free</span>')
  const fees = result.fees.map((fee) => `<tr><td>${escapeHtml(fee.name)} <span class="muted">${escapeHtml(fee.label)}</span></td><td>${dollars(fee.amount)}</td></tr>`).join('')

  return `<div class="panel"><h3>Calculation</h3><table class="math">` +
    (result.computable
      ? (result.steps.length > 1 ? terms : '') + `<tr class="${result.steps.length > 1 ? 'sum' : ''}"><td>Duty${single}</td><td>${dollars(result.duty)}</td></tr>`
      : `<tr><td>Duty</td><td class="muted">not yet known</td></tr>`) +
    fees +
    (result.computable ? `<tr class="sum"><td>Duty and fees</td><td>${dollars(result.total)}</td></tr><tr class="total"><td>Landed cost <span class="muted">before any additional tariffs</span></td><td>${dollars(result.landed)}</td></tr>` : '') +
    `</table></div>`
}

function claimsPanel(result) {
  return result.preferences.length ? `<div class="panel"><h3>Trade programs this line could claim</h3>${result.preferences.map(claimRow).join('')}</div>` : ''
}

// What the estimate leaves out: one sentence, any pointers the schedule gives, and what each item is.
function excludedHtml(result) {
  const pointers = result.additionalDuties.length ? ` The schedule points to additional duties for this line: ${result.additionalDuties.map(escapeHtml).join(' ')}` : ''
  const items = (result.notIncluded || []).map((item) => `<dt>${escapeHtml(item.name)}</dt><dd>${escapeHtml(item.what)}</dd>`).join('')
  return `<p>${escapeHtml(result.excluded)}${pointers}</p>` +
    (items ? `<details class="left-out"><summary>What these are</summary><dl>${items}</dl></details>` : '')
}

// The edition of the schedule and the fee year a result was worked out from.
function asOfHtml(result) {
  return result.asOf ? `<p class="asof">Rates from the ${escapeHtml(result.asOf.schedule)}. Fees for ${escapeHtml(result.asOf.fees)}.</p>` : ''
}

// The calculator's result as markup.
function estimateHtml(result) {
  const needed = result.questions.filter((q) => !q.optional)

  return `<h2 class="sr-only">Result</h2><div class="node node-line">` +
      `<div class="node-code">${escapeHtml(result.code)} &middot; made in ${escapeHtml(countryName.of(result.origin))} &middot; ${escapeHtml(result.mode)}</div>` +
      `<div class="node-text">${escapeHtml(result.description)}</div>` +
      `<div class="node-rates">Rate applied: <strong>${escapeHtml(result.rate.text)}</strong> (${escapeHtml(result.basis)}${result.program ? `, under ${escapeHtml(result.program)}` : ''})</div>` +
    `</div>` +
    (needed.length ? `<div class="panel panel-ask"><h3>Needed to calculate the duty</h3>${needed.map(questionRow).join('')}<button type="button" class="apply">Recalculate</button></div>` : '') +
    (!result.computable && !needed.length ? `<div class="panel panel-ask"><h3>Cannot be calculated</h3><p>${escapeHtml(result.reason)}</p></div>` : '') +
    mathPanel(result) + claimsPanel(result) +
    `<div class="panel panel-warn"><h3>Not included</h3>${excludedHtml(result)}</div>` + asOfHtml(result)
}

function renderEstimate(result) {
  estimateResult.innerHTML = estimateHtml(result)
  estimateStatus.className = 'status'
  estimateStatus.textContent = result.computable ? '' : 'Answer the questions below to finish the estimate.'
}

async function runEstimate() {
  estimateStatus.className = 'status'
  estimateStatus.textContent = 'Working it out...'
  try {
    const response = await fetch('/api/estimate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: estimateCode.value.trim(), origin: estimateOrigin.value, value: Number(estimateValue.value), mode: estimateMode.value, ...answers })
    })
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || 'Could not estimate')
    renderEstimate(body)
  } catch (error) {
    estimateResult.innerHTML = ''
    estimateStatus.className = 'status error'
    estimateStatus.textContent = explain(error)
  }
}

estimateForm.addEventListener('submit', (event) => {
  event.preventDefault()
  answers = { measures: {}, claims: {} }
  runEstimate()
})

// A ticked box claims that special rate. Typed numbers are sent when Recalculate is pressed.
estimateResult.addEventListener('change', (event) => {
  const box = event.target.closest('[data-claim]')
  if (!box) return
  answers.claims[box.dataset.claim] = box.checked
  runEstimate()
})

estimateResult.addEventListener('click', (event) => {
  if (!event.target.closest('.apply')) return
  estimateResult.querySelectorAll('[data-measure]').forEach((input) => {
    if (input.value) answers.measures[input.dataset.measure] = Number(input.value)
  })
  runEstimate()
})

