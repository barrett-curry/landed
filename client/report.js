'use strict'

// Shows the report on the page. It reads the Markdown file and turns the few kinds of block
// the report uses into markup: headings, paragraphs, lists and tables.

const reportBox = document.getElementById('report')

// Bold, code and links inside a line of text. The text is escaped first.
function inline(text) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
}

const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim())

function table(rows) {
  const head = cells(rows[0])
  const body = rows.slice(2).map(cells)
  // A column is set as numbers when every cell in it starts with a digit.
  const numeric = head.map((_, i) => body.length > 0 && body.every((row) => /^[\d$]/.test(row[i] || '')))
  const cell = (tag, text, i) => `<${tag}${numeric[i] ? ' class="num"' : ''}>${inline(text || '')}</${tag}>`
  return `<table class="sheet" tabindex="0"><thead><tr>${head.map((text, i) => cell('th', text, i)).join('')}</tr></thead>` +
    `<tbody>${body.map((row) => `<tr>${row.map((text, i) => cell('td', text, i)).join('')}</tr>`).join('')}</tbody></table>`
}

function renderMarkdown(markdown) {
  const lines = markdown.split('\n')
  const out = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const heading = line.match(/^(#{1,3}) (.*)$/)
    const take = (test) => { const block = []; while (i < lines.length && test(lines[i])) block.push(lines[i++]); return block }

    if (!line.trim()) { i++; continue }
    if (heading) { out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`); i++; continue }
    if (line.startsWith('|')) { out.push(table(take((row) => row.startsWith('|')))); continue }
    if (/^- /.test(line)) { out.push(`<ul>${take((row) => /^- /.test(row)).map((row) => `<li>${inline(row.slice(2))}</li>`).join('')}</ul>`); continue }
    if (/^\d+\. /.test(line)) { out.push(`<ol>${take((row) => /^\d+\. /.test(row)).map((row) => `<li>${inline(row.replace(/^\d+\. /, ''))}</li>`).join('')}</ol>`); continue }
    out.push(`<p>${inline(take((row) => row.trim() && !/^(#{1,3} |\||- |\d+\. )/.test(row)).join(' '))}</p>`)
  }
  return out.join('')
}

fetch('/api/report')
  .then((response) => (response.ok ? response.text() : Promise.reject(new Error('The report could not be loaded.'))))
  .then((markdown) => { reportBox.innerHTML = renderMarkdown(markdown) })
  .catch((error) => { reportBox.innerHTML = `<p class="empty">${escapeHtml(explain(error))}</p>` })
