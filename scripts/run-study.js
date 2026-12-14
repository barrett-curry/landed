'use strict'

// Runs the full study one configuration after another and leaves a result file for each.
// Two reasoning models by two search models, with nobody to ask, three times each on all 64
// products, then once each with a simulated importer answering. node scripts/run-study.js [--repeats 3]

const { spawnSync } = require('child_process')
const path = require('path')
const { option } = require('./common')

const REPEATS = Number(option('repeats', 3))
const PAIRS = [['anthropic', 'local'], ['anthropic', 'cluster'], ['cluster', 'local'], ['cluster', 'cluster']]

const runs = []
for (let repeat = 1; repeat <= REPEATS; repeat++) {
  for (const [provider, search] of PAIRS) runs.push(['--provider', provider, '--search', search, '--answers', 'none', '--set', 'everything', '--tag', `r${repeat}`])
}
for (const [provider, search] of PAIRS) runs.push(['--provider', provider, '--search', search, '--answers', 'informed', '--set', 'everything', '--tag', 'r1'])

const started = Date.now()
runs.forEach((args, i) => {
  console.log(`\n=== Run ${i + 1} of ${runs.length}: ${args.join(' ')} (${Math.round((Date.now() - started) / 60000)} min so far) ===`)
  const result = spawnSync(process.execPath, [path.join(__dirname, 'eval-agent.js'), ...args, '--parallel', '3'], { stdio: 'inherit' })
  if (result.status !== 0) console.log(`Run ${i + 1} ended with an error and was skipped.`)
})
console.log(`\nAll ${runs.length} runs finished in ${Math.round((Date.now() - started) / 60000)} minutes.`)
