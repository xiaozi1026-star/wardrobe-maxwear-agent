/** Secondary validation only. Rejoin the v0.6.1 local English validation projection to source labels. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { embedBrowserFeatureInput, scoreBrowserCandidateLogit } from '../src/engine/learnedCompatibility.ts'
import type { BrowserFeatureInput } from '../src/engine/learnedFeatures.ts'
import { embedChineseTitle, scoreChinesePairLogit } from '../src/engine/chineseAesthetic.ts'
import type { FiveDimGarment } from '../src/engine/types.ts'

const cache = process.env.V09_CACHE!
const read = (name: string) => JSON.parse(readFileSync(join(cache, '..', 'polyvore_disjoint', name + '.json'), 'utf8'))
const index = new Map<string, string>()
for (const row of read('disjoint_valid')) {
  for (const i of row.items) index.set(row.set_id + '_' + i.index, i.item_id)
}
const key = (ids: string[]) => [...ids].sort().join('/')
const labels = new Map<string, { ctx: string[], gold: string }[]>()
for (const row of read('disjoint_fill_in_blank_valid')) {
  const ids = key(row.answers.map((a: string) => index.get(a)!))
  const same = row.answers.filter((a: string) => a.split('_')[0] === row.question[0].split('_')[0])
  assert.equal(same.length, 1)
  if (!labels.has(ids)) labels.set(ids, [])
  labels.get(ids)!.push({ ctx: row.question.map((a: string) => index.get(a)!), gold: index.get(same[0])! })
}
type Item = BrowserFeatureInput & { id: string, color: FiveDimGarment['color'] }
function observed(g: Item) {
  return embedChineseTitle(g.name, g.role, { ...g, family: g.name, roles: [g.role],
    bottomSubType: g.bottomSubType ?? undefined, confidence: {}, source: 'ocr' })
}
const rows: {ctx: Item[], cand: Item[]}[] = read('audit_valid')
assert.equal(rows.length, 178)
let incumbent = 0, local = 0, structured = 0
const credit = (values: number[], gold: number) => {
  const best = Math.max(...values)
  return values[gold] === best ? 1 / values.filter(v => v === best).length : 0
}
for (const { ctx, cand } of rows) {
  const matches = labels.get(key(cand.map(g => g.id)))!.filter(row => ctx.every(g => row.ctx.includes(g.id)))
  assert.equal(matches.length, 1)
  const gold = cand.findIndex(g => g.id === matches[0].gold)
  assert(gold >= 0)
  const old = ctx.map(embedBrowserFeatureInput)
  incumbent += credit(cand.map(g => scoreBrowserCandidateLogit(old, embedBrowserFeatureInput(g))), gold)
  const embedded = ctx.map(g => embedChineseTitle(g.name, g.role))
  const withFields = ctx.map(observed)
  structured += credit(cand.map(g => {
    const target = observed(g)
    return withFields.reduce((sum, x) => sum + scoreChinesePairLogit(x, target), 0) / ctx.length
  }), gold)
  local += credit(cand.map(g => {
    const target = embedChineseTitle(g.name, g.role)
    return embedded.reduce((sum, x) => sum + scoreChinesePairLogit(x, target), 0) / ctx.length
  }), gold)
}
const result = { validationOnly: true, n: rows.length, incumbentFullInputHit1: incumbent/rows.length,
  localTitleRoleHit1: local/rows.length, localStructuredHit1: structured/rows.length }
console.log(result)
writeFileSync(join(cache, 'english.json'), JSON.stringify(result))
