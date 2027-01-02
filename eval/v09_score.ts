import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { encode, score } from './v09_arms.ts'
import type { LayerRole } from '../src/engine/types.ts'
import { parseEcommerceTitle } from '../src/engine/titleParser.ts'

const cache = process.env.V09_CACHE!
const split = process.argv[2]
assert(['valid', 'test'].includes(split))
if (split === 'test') assert.equal(readFileSync(join(cache, 'blind.lock'), 'utf8'), 'running')
type Question = [string[], string[], number, string]
type Item = [string, LayerRole, string]
const [items, questions]: [Record<string, Item>, Question[]] =
  JSON.parse(readFileSync(join(cache, split + '.json'), 'utf8'))
const map = new Map(Object.entries(items).map(([id, [, role, name]]) =>
  [id, encode({ ...parseEcommerceTitle(name).garment, id, roles: [role] }, true)]))
const results = questions.map(([ids, choices]) => {
  const context = ids.map(i => map.get(i)!)
  return choices.map(i => {
    const candidate = map.get(i)!
    return [score(context, candidate), score([...context, candidate])]
  })
})
writeFileSync(join(cache, split + '-ts.json'), JSON.stringify(results), { flag: split === 'test' ? 'wx' : 'w' })
