/** Score only the strict validation slice. Never load the locked benchmark here. */
import { readFileSync, writeFileSync } from 'node:fs'
import {
  embedBrowserFeatureInput, scoreBrowserCandidateLogit, scoreEmbeddedPairLogit,
} from '../src/engine/learnedCompatibility.ts'
import { extractCanonicalFashionTokens, type BrowserFeatureInput } from '../src/engine/learnedFeatures.ts'
import { FASHION_VOCAB_PACKED } from '../src/engine/learnedWeights.ts'

const cache = 'eval/.cache/polyvore_disjoint/'
const rows: {ctx: BrowserFeatureInput[], cand: BrowserFeatureInput[]}[] =
  JSON.parse(readFileSync(cache + 'audit_valid.json', 'utf8'))
if (rows.length !== 178) throw new Error('Expected the 178 strict validation questions')
const logits = rows.map(({ctx, cand}) => {
  const context = ctx.map(embedBrowserFeatureInput)
  return cand.map(g => {
    const item = embedBrowserFeatureInput(g)
    return {
      mean: scoreBrowserCandidateLogit(context, item),
      pairs: context.map(x => scoreEmbeddedPairLogit(item, x)),
    }
  })
})
writeFileSync(cache + 'audit_valid_scores.json', JSON.stringify(logits))

const vocab = new Set(FASHION_VOCAB_PACKED.split('|'))
for (const [zh, en] of [['黑色直筒裤', 'black pants'], ['羊绒毛衣', 'cashmere sweater']]) {
  const tokens = extractCanonicalFashionTokens(zh)
  const overlap = extractCanonicalFashionTokens(en).filter(t => tokens.includes(t) && vocab.has(t))
  if (!overlap.length) throw new Error('Missing token bridge for ' + zh)
  console.log(zh, en, overlap)
}
const ms: number[] = []
for (let pass = 0; pass < 11; pass++) {
  for (const {ctx, cand} of rows) {
    const start = performance.now()
    scoreBrowserCandidateLogit(ctx.map(embedBrowserFeatureInput), embedBrowserFeatureInput(cand[0]))
    if (pass) ms.push(performance.now() - start)
  }
}
ms.sort((a,b) => a-b)
console.log('validation single candidate including context encoding (n/P50/P95 ms)',
  ms.length, ms[Math.floor(.5*ms.length)], ms[Math.floor(.95*ms.length)])
