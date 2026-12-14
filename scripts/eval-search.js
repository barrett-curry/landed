'use strict'

// Measures how often the right tariff line comes back for a set of products with known codes.
// It tries each embedding model with the product as a person would say it, again after each
// chat model has rewritten it in tariff language, and again with both wordings searched together.
// node scripts/eval-search.js

require('../lib/env')

const fs = require('fs')
const path = require('path')
const { HumanMessage, SystemMessage } = require('@langchain/core/messages')
const { searchTariff } = require('../lib/tariff-search')
const { makeModel, textOf } = require('../lib/llm')
const { embedder } = require('../lib/embeddings')
const { rankOf, summarize, mergeResults } = require('../lib/eval')
const { closeDb } = require('../lib/db')

const PRODUCTS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'eval', 'products.json'), 'utf8'))
const OUT = path.join(__dirname, '..', 'eval', 'last-run.json')
const DEPTH = 20

const REWRITE = `You translate everyday product descriptions into the language of the US Harmonized Tariff Schedule.
Describe the product the way a tariff heading would: what it is, what it is made of, how it is made, what it is used for and who it is for.
Reply with one sentence. No tariff codes, no explanation.`

const hasCluster = Boolean(process.env.CLUSTER_BASE_URL && process.env.CLUSTER_API_KEY)
const EMBEDDERS = hasCluster ? ['local', 'cluster'] : ['local']
const WRITERS = hasCluster ? ['anthropic', 'cluster'] : ['anthropic']

// Rewrites every product with one chat model. Returns the wordings and the average time per call.
async function rewriteAll(provider) {
  const llm = makeModel(provider)
  const wordings = []
  const started = Date.now()

  for (const { product } of PRODUCTS) {
    const response = await llm.invoke([new SystemMessage(REWRITE), new HumanMessage(product)])
    wordings.push(textOf(response))
  }

  return { wordings, ms: Math.round((Date.now() - started) / PRODUCTS.length) }
}

// Searches for every product with one embedding model. sets is one or more lists of wordings.
// With more than one, each product is searched once per wording and the results are merged.
async function rankAll(provider, sets) {
  const ranks = []
  const started = Date.now()

  for (let i = 0; i < PRODUCTS.length; i++) {
    const lists = []
    for (const texts of sets) lists.push(await searchTariff(texts[i], { limit: DEPTH, provider }))
    ranks.push(rankOf(mergeResults(lists, DEPTH), PRODUCTS[i].code))
  }

  return { ranks, ms: Math.round((Date.now() - started) / PRODUCTS.length) }
}

async function main() {
  const wordings = { plain: { wordings: PRODUCTS.map((p) => p.product), ms: 0 } }

  for (const writer of WRITERS) {
    try {
      wordings[writer] = await rewriteAll(writer)
      console.log(`${writer} rewrote ${PRODUCTS.length} products, ${wordings[writer].ms}ms each`)
    } catch (error) {
      console.log(`${writer} could not rewrite: ${error.message}`)
    }
  }

  // Each wording alone, then the plain wording searched together with each rewrite.
  const plans = Object.keys(wordings).map((name) => ({ name, sets: [wordings[name].wordings] }))
  for (const writer of Object.keys(wordings).filter((name) => name !== 'plain')) {
    plans.push({ name: `plain+${writer}`, sets: [wordings.plain.wordings, wordings[writer].wordings] })
  }

  const runs = []
  for (const provider of EMBEDDERS) {
    for (const plan of plans) {
      try {
        const { ranks, ms } = await rankAll(provider, plan.sets)
        runs.push({ embeddings: embedder(provider).model, wording: plan.name, ranks, searchMs: ms, ...summarize(ranks) })
      } catch (error) {
        console.log(`${provider} search with ${plan.name} wording failed: ${error.message}`)
      }
    }
  }

  console.log('\nRank of the right code for each product (blank means not in the top 20)\n')
  for (const provider of EMBEDDERS) {
    const mine = runs.filter((run) => run.embeddings === embedder(provider).model)
    console.log(embedder(provider).model)
    console.log('  ' + 'product'.padEnd(44) + mine.map((run) => run.wording.padEnd(18)).join(''))
    PRODUCTS.forEach((p, i) => {
      console.log('  ' + p.product.slice(0, 42).padEnd(44) + mine.map((run) => String(run.ranks[i] || '').padEnd(18)).join(''))
    })
    console.log('')
  }

  console.log('Summary\n')
  console.log('embeddings'.padEnd(26) + 'wording'.padEnd(18) + 'top 1'.padEnd(8) + 'top 5'.padEnd(8) + 'top 20'.padEnd(8) + 'missed'.padEnd(8) + 'MRR'.padEnd(8) + 'search ms')
  for (const run of runs) {
    console.log(run.embeddings.padEnd(26) + run.wording.padEnd(18) + String(run.top1).padEnd(8) + String(run.top5).padEnd(8) +
      String(run.top20).padEnd(8) + String(run.missed).padEnd(8) + String(run.mrr).padEnd(8) + run.searchMs)
  }

  fs.writeFileSync(OUT, JSON.stringify({ ranAt: new Date().toISOString(), products: PRODUCTS, wordings, runs }, null, 2))
  console.log('\nSaved the full run, including each rewritten wording, to eval/last-run.json')
}

main()
  .catch((error) => { console.error(error.message); process.exitCode = 1 })
  .finally(closeDb)
