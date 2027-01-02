/** Opt-in POG research head. No effect on eligibility, calendar or default ranking. */
import type { FiveDimGarment, LayerRole } from './types.ts'
import spec from './chineseAestheticRoots.json'
import { weights, vocabulary } from './chineseAestheticWeights.ts'

const D = 32
const roles = ['inner', 'mid', 'outer', 'bottom']
const lookup = new Map(vocabulary.map((t, i) => [t, i + 1]))
const compile = (group: object) => Object.entries(group).map(([name, p]) => ({ name, re: new RegExp(p) }))
const attributes = spec.attributes.map(compile)
const roots = compile(spec.roots)

function unpack(name: string) {
  const [scale, base64] = weights[name]
  const raw = atob(base64)
  const out = new Float32Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = (raw.charCodeAt(i) << 24 >> 24) * scale
  return out
}
const emb = unpack('emb.weight')
const masks = unpack('mask')
const bias = unpack('bias')
const hidden = unpack('hidden.weight')
const offset = unpack('hidden.bias')
const output = unpack('out.weight')

export interface ChineseEmbedding {
  vector: Float32Array
  fields: number[]
}

export function embedChineseTitle(name: string, role: LayerRole, observed?: FiveDimGarment): ChineseEmbedding {
  const text = name.normalize('NFKC').toLowerCase()
  const fields = [roles.indexOf(role)]
  const tokens = new Set(['@' + role])
  const values = [undefined, observed?.texture, observed?.length,
    observed?.fit === 'relaxed' ? 'oversized' : observed?.fit]
  for (let i = 0; i < attributes.length; i++) {
    const group = attributes[i]
    const idx = group.findIndex(p => values[i] ? p.name === values[i] : p.re.test(text))
    fields.push(idx + 1)
    if (idx >= 0) tokens.add('@' + group[idx].name)
  }
  for (const root of roots) if (root.re.test(text)) tokens.add('@' + root.name)
  const han = text.replace(/[^\u3400-\u9fff]/g, '')
  for (let i = 1; i < han.length; i++) tokens.add(han.slice(i - 1, i + 1))
  const vector = new Float32Array(D)
  let count = 0
  for (const token of tokens) {
    const id = lookup.get(token)
    if (!id) continue
    for (let j = 0; j < D; j++) vector[j] += emb[id * D + j]
    if (++count === 40) break
  }
  for (let j = 0; j < D; j++) vector[j] = Math.tanh(vector[j] / Math.sqrt(Math.max(1, count)))
  return { vector, fields }
}

const pair = new Float32Array(2 * D)
export function scoreChinesePairLogit(a: ChineseEmbedding, b: ChineseEmbedding) {
  const x = a.fields, y = b.fields
  const row = (Math.min(x[0], y[0]) * 4 + Math.max(x[0], y[0])) * D
  let result = 0
  for (let i = 1; i <= 4; i++) {
    result += bias[(i - 1) * 25 + Math.min(x[i], y[i]) * 5 + Math.max(x[i], y[i])]
  }
  for (let i = 0; i < D; i++) {
    pair[i] = a.vector[i] * b.vector[i] * masks[row + i]
    pair[D + i] = Math.abs(a.vector[i] - b.vector[i])
    result += pair[i]
  }
  for (let i = 0; i < D; i++) {
    let h = offset[i]
    for (let j = 0; j < pair.length; j++) h += hidden[i * pair.length + j] * pair[j]
    result += Math.max(0, h) * output[i]
  }
  return result
}

const cache = new WeakMap<FiveDimGarment, ChineseEmbedding>()
export function embedChineseGarment(g: FiveDimGarment) {
  let e = cache.get(g)
  if (!e) {
    e = embedChineseTitle(g.name, g.roles[0], g)
    cache.set(g, e)
  }
  return e
}

export function scoreChineseOutfitLogit(items: readonly FiveDimGarment[]) {
  let sum = 0, count = 0
  for (let i = 0; i < items.length; i++) {
    for (let j = 0; j < i; j++) {
      sum += scoreChinesePairLogit(embedChineseGarment(items[i]), embedChineseGarment(items[j]))
      count++
    }
  }
  return sum / Math.max(1, count)
}

/** Same signature as scoreLearnedOutfitCompatibility. */
export function scoreChineseOutfitCompatibility(items: readonly FiveDimGarment[]) {
  return 1 / (1 + Math.exp(-scoreChineseOutfitLogit(items)))
}
