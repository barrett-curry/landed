'use strict'

const catalogForm = document.getElementById('catalog-form')
const catalogName = document.getElementById('catalog-name')
const catalogOrigin = document.getElementById('catalog-origin')
const catalogPrice = document.getElementById('catalog-price')
const catalogKg = document.getElementById('catalog-kg')
const catalogStatus = document.getElementById('catalog-status')
const catalogTable = document.getElementById('catalog-table')
const cartBox = document.getElementById('cart')
const callsBox = document.getElementById('calls')

catalogOrigin.innerHTML = COUNTRY_OPTIONS
catalogOrigin.options[0].textContent = 'Select a country'

const SAMPLES = [
  { name: 'AQ3366-601', origin: 'VN', price: 220 },
  { name: 'Hydro Flask 32 oz Wide Mouth', origin: 'CN', price: 45 },
  { name: "men's leather hiking boots", origin: 'MX', price: 160 },
  { name: 'natural honey, 500 g jar', origin: 'AR', price: 9, kg: 0.5 },
  { name: 'a cotton t-shirt', origin: 'BD', price: 12 }
]

// Every request the page makes goes through here, so it can be shown.
const calls = []

function renderCalls() {
  callsBox.innerHTML = calls.map((entry) =>
    `<details class="call"><summary><b class="${entry.method === 'GET' ? '' : 'post'}">${entry.method}</b><code>${escapeHtml(entry.path)}</code>` +
      `<span>${entry.status}</span><span>${entry.ms} ms${entry.count > 1 ? ` &middot; repeated ${entry.count} times` : ''}</span></summary>` +
      `<div class="call-body">` +
        (entry.body ? `<div><h4>Sent</h4><pre tabindex="0">${escapeHtml(JSON.stringify(entry.body, null, 2))}</pre></div>` : '') +
        `<div><h4>Received</h4><pre tabindex="0">${escapeHtml(entry.reply)}</pre></div>` +
        `<button type="button" class="copy" data-copy-text="${escapeHtml(entry.curl)}">Copy as curl</button>` +
      `</div></details>`).join('')
}

// Sends a request, times it, and adds it to the list. The catalog poll is counted on one line.
async function call(method, path, body) {
  const started = performance.now()
  let response
  try {
    response = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  } catch (error) {
    return { ok: false, data: { error: explain(error) } }
  }
  const text = await response.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch (error) { data = null }

  const entry = {
    method, path, body, status: response.status, ms: Math.round(performance.now() - started), count: 1,
    reply: (data === null ? text || '(empty)' : JSON.stringify(data, null, 2)).slice(0, 2400),
    curl: `curl -X ${method} ${location.origin}${path}` + (body ? ` -H 'content-type: application/json' -d '${JSON.stringify(body)}'` : '')
  }
  const last = calls[0]
  if (last && last.method === method && last.path === path && !body) Object.assign(last, entry, { count: last.count + 1 })
  else calls.unshift(entry)
  calls.length = Math.min(calls.length, 30)
  renderCalls()

  return { ok: response.ok, data }
}

let products = []
const cart = new Map()
let cartMode = 'air'
const quoteTimes = []
let polling = null

const median = (numbers) => [...numbers].sort((a, b) => a - b)[numbers.length >> 1]

function productRow(product) {
  const line = product.status === 'classifying'
    ? `<span class="working">classifying</span>`
    : (product.status === 'classified'
      ? `<span class="code">${escapeHtml(product.code)}</span><small>${escapeHtml(product.rate || '')}${product.assumed && product.assumed.length ? ' &middot; with assumptions' : ''}${product.lookedUp ? ' &middot; looked up' : ''}</small>`
      : `<span class="stamp small void">Not classified</span>`)
  const took = product.seconds ? `<small>classified in ${product.seconds} s</small>` : ''

  return `<tr title="${escapeHtml(product.reasoning || '')}">` +
    `<td>${escapeHtml(product.name)}<small>${escapeHtml(countryName.of(product.origin))} &middot; ${dollars(product.price)} each${product.kg ? ` &middot; ${product.kg} kg` : ''}</small></td>` +
    `<td>${line}${took}</td>` +
    `<td class="row-actions"><button type="button" class="mini" data-add="${product.id}" ${product.status === 'classified' ? '' : 'disabled'}>Add to cart</button>` +
    `<button type="button" class="mini plain" data-remove="${product.id}">Remove</button></td></tr>`
}

function renderCatalog() {
  catalogTable.innerHTML = products.length
    ? `<thead><tr><th>Product</th><th>Tariff line</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>${products.map(productRow).join('')}</tbody>`
    : ''
  const done = products.filter((product) => product.seconds)
  catalogStatus.className = 'status'
  catalogStatus.textContent = done.length ? `${done.length} classified. Median time to classify: ${median(done.map((product) => product.seconds))} s.` : ''
}

// The catalog is read again every second and a half while anything is still being classified.
async function loadCatalog() {
  const response = await call('GET', '/api/catalog')
  if (!response.ok) return
  products = response.data
  renderCatalog()

  const waiting = products.some((product) => product.status === 'classifying')
  if (waiting && !polling) polling = setInterval(loadCatalog, 1500)
  if (!waiting && polling) { clearInterval(polling); polling = null }
}

// Adds a product. Returns what went wrong, or null.
async function addProduct(product) {
  const response = await call('POST', '/api/catalog', { ...product, provider: agentProvider.value, search: agentSearch.value })
  return response.ok ? null : ((response.data && response.data.error) || 'The product could not be added.')
}

// Reads the catalog again, then says what went wrong with an addition if anything did.
async function afterAdding(failures) {
  await loadCatalog()
  const failed = failures.find(Boolean)
  if (!failed) return
  catalogStatus.className = 'status error'
  catalogStatus.textContent = failed
}

function renderCart(quote, roundTrip) {
  if (!quote || !quote.lines.length) {
    cartBox.innerHTML = `<p class="empty">The cart is empty. Add a classified product from the catalog to see a quote.</p>`
    return
  }

  const lines = quote.lines.map((row) =>
    `<tr><td>${escapeHtml(row.name)}<small>${escapeHtml(row.code || 'no tariff line')} &middot; ${escapeHtml(row.rate || 'no rate')}</small>${row.note ? `<small class="flag">${escapeHtml(row.note)}</small>` : ''}</td>` +
    `<td><span class="qty"><button type="button" data-less="${row.id}">-</button><span>${row.quantity}</span><button type="button" data-more="${row.id}">+</button></span></td>` +
    `<td class="num">${dollars(row.value)}</td><td class="num">${row.duty === null ? 'n/a' : dollars(row.duty)}</td></tr>`).join('')
  const fees = quote.fees.map((fee) => `<tr><td>${escapeHtml(fee.name)} <span class="muted">${escapeHtml(fee.label)}</span></td><td>${dollars(fee.amount)}</td></tr>`).join('')

  cartBox.innerHTML =
    `<table class="sheet"><thead><tr><th>Item</th><th>Qty</th><th class="num">Value</th><th class="num">Duty</th></tr></thead><tbody>${lines}</tbody></table>` +
    `<label class="cart-mode">Shipping by <select id="cart-mode">${['air', 'ocean', 'truck', 'rail'].map((mode) => `<option${mode === quote.mode ? ' selected' : ''}>${mode}</option>`).join('')}</select></label>` +
    `<table class="math">` +
      `<tr><td>Items</td><td>${dollars(quote.value)}</td></tr>` +
      `<tr><td>Duty${quote.complete ? '' : ' <span class="muted">some lines could not be priced</span>'}</td><td>${dollars(quote.duty)}</td></tr>` + fees +
      `<tr class="sum"><td>Duty and fees</td><td>${dollars(quote.total)}</td></tr>` +
      `<tr class="total"><td>Order total <span class="muted">before any additional tariffs</span></td><td>${dollars(quote.landed)}</td></tr>` +
    `</table>` +
    `<div class="timing"><div>Quoted in <strong>${quote.ms.toFixed(1)} ms</strong> on the server<br>${roundTrip} ms including the network. Median of ${quoteTimes.length}: ${median(quoteTimes).toFixed(1)} ms.</div><span class="stamp">Quoted</span></div>`
}

// Every change to the cart asks the server for a new quote and times it.
async function requote() {
  const items = [...cart].map(([id, quantity]) => ({ id, quantity }))
  if (!items.length) return renderCart(null)

  const started = performance.now()
  const response = await call('POST', '/api/quote', { items, mode: cartMode })
  if (!response.ok) return
  quoteTimes.push(response.data.ms)
  renderCart(response.data, Math.round(performance.now() - started))
}

catalogForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const failed = await addProduct({ name: catalogName.value.trim(), origin: catalogOrigin.value, price: Number(catalogPrice.value), kg: Number(catalogKg.value) || undefined })
  if (!failed) catalogForm.reset()
  afterAdding([failed])
})

document.getElementById('catalog-sample').addEventListener('click', async () => {
  afterAdding(await Promise.all(SAMPLES.map(addProduct)))
})

catalogTable.addEventListener('click', async (event) => {
  const add = event.target.closest('[data-add]')
  const remove = event.target.closest('[data-remove]')
  if (add) { cart.set(add.dataset.add, (cart.get(add.dataset.add) || 0) + 1); requote() }
  if (remove) {
    await call('DELETE', `/api/catalog/${remove.dataset.remove}`)
    cart.delete(remove.dataset.remove)
    loadCatalog()
    requote()
  }
})

cartBox.addEventListener('click', (event) => {
  const less = event.target.closest('[data-less]')
  const more = event.target.closest('[data-more]')
  if (!less && !more) return
  const id = (less || more).dataset.less || (less || more).dataset.more
  const quantity = (cart.get(id) || 0) + (more ? 1 : -1)
  if (quantity > 0) cart.set(id, quantity)
  else cart.delete(id)
  requote()
})

cartBox.addEventListener('change', (event) => {
  if (event.target.id !== 'cart-mode') return
  cartMode = event.target.value
  requote()
})

renderCart(null)
loadCatalog()
