'use strict'

// Downloads the US Harmonized Tariff Schedule from USITC, one chapter at a time, into data/hts.json.
// node scripts/fetch-tariff.js

const fs = require('fs')
const path = require('path')

const BASE = 'https://hts.usitc.gov/reststop/exportList'
const OUT = path.join(__dirname, '..', 'data', 'hts.json')
const FIRST_CHAPTER = 1
const LAST_CHAPTER = 97

const pad = (n) => String(n).padStart(2, '0')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function fetchChapter(chapter) {
  const url = `${BASE}?from=${pad(chapter)}00&to=${pad(chapter + 1)}00&format=JSON&styles=false`

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'landed-cost-agent (student project)' } })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const rows = await response.json()
      if (!Array.isArray(rows)) throw new Error('response was not a list')
      return rows
    } catch (error) {
      if (attempt === 3) throw new Error(`chapter ${chapter}: ${error.message}`)
      await sleep(1000 * attempt)
    }
  }
}

async function main() {
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  const all = []

  for (let chapter = FIRST_CHAPTER; chapter <= LAST_CHAPTER; chapter++) {
    const rows = await fetchChapter(chapter)

    // The range is inclusive at both ends, so drop anything that belongs to the next chapter.
    const own = rows.filter((row) => !row.htsno || String(row.htsno).startsWith(pad(chapter)))
    for (const row of own) all.push({ chapter, ...row })

    console.log(`chapter ${pad(chapter)}: ${own.length} rows`)
    await sleep(250)
  }

  fs.writeFileSync(OUT, JSON.stringify(all))
  console.log(`\nSaved ${all.length} rows to data/hts.json`)
  console.log('Fields:', Object.keys(all[0] || {}).join(', '))
}

main().catch((error) => { console.error(error.message); process.exit(1) })
