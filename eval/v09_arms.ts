import { scoreEmbeddedPairLogit, embedFiveDimGarment } from '../src/engine/learnedCompatibility.ts'
import { embedChineseGarment, embedChineseTitle, scoreChinesePairLogit } from '../src/engine/chineseAesthetic.ts'
import { paletteScore, swatch } from '../src/engine/compatibility.ts'
import { parseEcommerceTitle } from '../src/engine/titleParser.ts'
import type { FiveDimGarment as G } from '../src/engine/types.ts'

export const arms = ['A', 'B', 'C'] as const
export type Arm = typeof arms[number]

export function encode(g: G, titleOnly = false) {
  const observed = titleOnly ? { ...parseEcommerceTitle(g.name).garment, id: g.id, roles: g.roles } : g
  return {
    g: observed,
    legacy: embedFiveDimGarment(observed),
    chinese: titleOnly ? embedChineseTitle(g.name, g.roles[0]) : embedChineseGarment(g),
  }
}
type Piece = ReturnType<typeof encode>

export function comparePair(a: Piece, b: Piece) {
  const [x, y] = [a.chinese.fields, b.chinese.fields]
  // Order in chineseAestheticRoots.json: unknown=0, stripe/check/print=1..3, solid=4.
  const busy = (p: number) => p > 0 && p <= 3
  const pattern = Number(busy(x[1]) && busy(y[1]) && x[1] !== y[1])
  const looseLong = (p: number[]) => p[4] === 2 && (p[3] === 2 || p[3] === 3)
  const acrossWaist = (x[0] === 3) !== (y[0] === 3)
  const proportion = Number(acrossWaist && looseLong(x) && looseLong(y))
  const known = (g: G) => (g.confidence.color ?? 0) >= .55
  const color = known(a.g) && known(b.g) ? paletteScore([swatch(a.g), swatch(b.g)]).score - .75 : 0
  const soft = -.4 * pattern - .35 * proportion + .45 * color
  const A = scoreEmbeddedPairLogit(a.legacy, b.legacy)
  const raw = scoreChinesePairLogit(a.chinese, b.chinese)
  return { A, B: A + soft, C: raw + soft, raw, pattern, proportion }
}

export function score(pieces: Piece[], candidate?: Piece) {
  const all = candidate ? [...pieces, candidate] : pieces
  const sums = { A: 0, B: 0, C: 0, raw: 0, pattern: 0, proportion: 0 }
  let n = 0
  for (let i = candidate ? pieces.length : 1; i < all.length; i++) {
    for (let j = 0; j < i; j++) {
      const p = comparePair(all[i], all[j])
      for (const k of [...arms, 'raw', 'pattern', 'proportion'] as const) sums[k] += p[k]
      n++
    }
  }
  for (const k of [...arms, 'raw'] as const) sums[k] /= n
  return sums
}
