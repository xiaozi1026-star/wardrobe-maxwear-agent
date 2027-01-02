/** Read-only regression replay. Never reset blind.lock, tune, or overwrite the sealed predictions. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { hasChineseTitle } from '../src/engine/aestheticRanker.ts'
import { hit1, type LayerRole } from '../src/engine/types.ts'
import { embedBrowserFeatureInput, scoreBrowserCandidateLogit } from '../src/engine/learnedCompatibility.ts'
import type { BrowserFeatureInput } from '../src/engine/learnedFeatures.ts'
import { parseEcommerceTitle } from '../src/engine/titleParser.ts'
import { encode, score } from './v09_arms.ts'

const cache = 'eval/.cache/v09_chinese_outfits'
const read = (file: string) => JSON.parse(readFileSync(join(cache, file), 'utf8'))
assert.equal(readFileSync(join(cache, 'blind.lock'), 'utf8'), 'scored')
const sealed = read('test-result.json')
const weights = readFileSync('src/engine/chineseAestheticWeights.ts', 'utf8').replace(/\r?\n/g, '\r\n')
assert.equal(createHash('sha256').update(weights).digest('hex'), sealed.fingerprint['src\\engine\\chineseAestheticWeights.ts'])

type Item = [string, LayerRole, string]
type Question = [string[], string[], number, string]
const [items, questions]: [Record<string, Item>, Question[]] = read('test.json')
const reference = read('test-ts.json')
assert.equal(questions.length, 2305)
const pieces = new Map(Object.entries(items).map(([id, [,role,name]]) => {
  assert(hasChineseTitle([{ name }]))
  return [id, encode({ ...parseEcommerceTitle(name).garment, id, roles: [role] }, true)]
}))
// Sealed POG is title + role only. Do not substitute inferred wardrobe attributes as observations.
const scores = questions.map(([ids, choices], i) => {
  const context = ids.map(id => pieces.get(id)!)
  return choices.map((id, j) => {
    const candidate = pieces.get(id)!
    const pair = score(context, candidate)
    const outfit = score([...context, candidate])
    for (const arm of ['raw', 'C'] as const) {
      assert.equal(pair[arm], reference[i][j][0][arm])
      assert.equal(outfit[arm], reference[i][j][1][arm])
    }
    return { pair, outfit }
  })
})
for (const arm of ['raw', 'C'] as const) {
  let hits = 0
  const positives: number[] = [], negatives: number[] = []
  for (const [i, row] of scores.entries()) {
    const gold = questions[i][2]
    hits += hit1(row.map(v => v.pair[arm]), gold)
    row.forEach((v, j) => (j === gold ? positives : negatives).push(v.outfit[arm]))
  }
  let wins = 0
  for (const p of positives) for (const n of negatives) wins += p > n ? 1 : p === n ? .5 : 0
  const hit = hits / scores.length, auc = wins / (positives.length * negatives.length)
  assert.equal(+hit.toFixed(6), sealed.estimates[arm].hit1[0])
  assert.equal(+auc.toFixed(6), sealed.estimates[arm].auc[0])
  assert(auc >= .7366)
  if (arm === 'raw') assert(hit >= .5536)
  else assert.equal((hit * 100).toFixed(2), '55.36')
  console.log('POG', { arm, n: scores.length, hit, auc, maxDriftVsSealed: 0 })
}

type Polyvore = {
  ctx_garments: BrowserFeatureInput[]; cand_garments: BrowserFeatureInput[]
  gold: number; py_browser_logits: number[]
}
const rows: Polyvore[] = read('../polyvore_disjoint/v06_apparel_test_bundle.json').questions
assert.equal(rows.length, 3845)
// FITB uses the original dedicated Polyvore embedding API. Some catalog names are Japanese.
let hits = 0, maxError = 0, rowsWithHan = 0
for (const q of rows) {
  if (hasChineseTitle([...q.ctx_garments, ...q.cand_garments])) rowsWithHan++
  const context = q.ctx_garments.map(embedBrowserFeatureInput)
  const logits = q.cand_garments.map(g => scoreBrowserCandidateLogit(context, embedBrowserFeatureInput(g)))
  logits.forEach((value, i) => { maxError = Math.max(maxError, Math.abs(value - q.py_browser_logits[i])) })
  hits += hit1(logits, q.gold)
}
assert.equal((100 * hits / rows.length).toFixed(2), '40.91')
assert.equal(+maxError.toExponential(4), JSON.parse(readFileSync('eval/v06_experiment_results.json', 'utf8')).pythonTsParityMaxAbsDiff)
console.log('Polyvore', { n: rows.length, hit: hits / rows.length, maxError, rowsWithHan })
