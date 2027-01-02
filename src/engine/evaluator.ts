import type { AntiImpulseVerdict, ChinaCityProfile, FiveDimGarment, LocalTrendPack, MarginalResult, RankInput, UserConstraints } from './types.ts'
import { computeEnsembleClo } from './types.ts'
import { garmentClo } from './chinaClimateAndTrends.ts'
import { getStyleCapsule } from './styleCapsules.ts'
import type { PersonalConstraints } from './chinaCitiesCatalog.ts'
import { beforePurchaseWardrobe, buildLedger, completeness, type WardrobeIncrementLedger } from './incrementLedger.ts'
import { checkLayers, hasSleeves, isExcluded, paletteScore, proportionScore, swatch, textureScore } from './compatibility.ts'
import { capsulePool, makeEvaluator, redundant, standaloneCoverage } from './solver.ts'

export interface CandidateEvaluation {
  marginal: MarginalResult
  incrementLedger: WardrobeIncrementLedger
  verdict: AntiImpulseVerdict
  cityProfile: ChinaCityProfile
  activeTrendPack: LocalTrendPack
  estimatedWearDaysGain: number
  topMatchedFormulas: string[]
}

type Item = FiveDimGarment
export function pivotPool(wardrobe: readonly Item[], candidate: Item, constraints: UserConstraints) {
  const role = candidate.roles[0]
  const adjacent = role === 'bottom' ? ['bottom'] : role === 'outer' ? ['mid','outer'] : role === 'inner' ? ['inner','mid'] : ['inner','mid','outer']
  const pool = capsulePool.filter(g=>adjacent.includes(g.roles[0]) && g.id!==candidate.id &&
    !isExcluded(g,constraints) && !redundant(g,candidate) && !wardrobe.some(w=>g.id===w.id || redundant(g,w)))
  return pool.sort((a,b)=>Number(b.roles.includes(role))-Number(a.roles.includes(role)))
}

export function purchaseCost(candidate: Item) {
  // Utility equivalent of a price premium, in units of a quality-adjusted year.
  return .009 + Math.min(.15,Math.max(0,candidate.priceCny ?? 0)/16000)
}

export function evaluateCandidate(wardrobe: readonly Item[], candidate: Item, constraints: PersonalConstraints,
  trendPack?: LocalTrendPack): CandidateEvaluation {
  const activeTrendPack = trendPack ?? getStyleCapsule(constraints.styleId)
  const owned = beforePurchaseWardrobe(wardrobe,candidate)
  const evaluate = makeEvaluator(owned,constraints,activeTrendPack,true)
  const { stats, conflicts, city:cityProfile, baseline, fresh } = evaluate(candidate,true)
  const usable = owned.filter(g=>!isExcluded(g,constraints))
  const status = completeness(owned,usable)
  const virtual = status==='ready' ? undefined : standaloneCoverage(candidate,cityProfile,constraints)
  const redundancyHit = usable.some(g=>redundant(g,candidate))
  const incrementLedger = buildLedger(cityProfile,baseline,fresh,candidate,usable,status,stats,virtual,redundancyHit)
  const { functionalOverlap,newlyCoveredDays,suitableDaysPerYear } = incrementLedger
  if (redundancyHit) conflicts.push('已有同槽位、同色且版型和保暖量接近的单品')
  const duplicate = newlyCoveredDays<=3 && functionalOverlap==='high' && !stats.rescuedOrphans.length
  // Quality and calendar coverage have separate units. Reward a genuine gap
  // even if it is filled by only one outfit in a cell with k > 1.
  const netUtility = stats.delta + .32*newlyCoveredDays/365 - purchaseCost(candidate) - (redundancyHit ? .09 : 0)
  const verdict = status!=='ready' && (!fresh.size || netUtility<.035) ? 'CONSIDER'
    : redundancyHit || !suitableDaysPerYear || (duplicate && stats.delta<.035) || netUtility<=0 ? 'NO_BUY'
    : netUtility < .035 ? 'CONSIDER' : 'BUY'
  if (status==='ready' && newlyCoveredDays>3) {
    const reason = verdict==='BUY' ? '值得考虑购买' : verdict==='NO_BUY' ? '相对价格收益有限，建议暂缓' : '建议试穿后再决定'
    incrementLedger.headlineSummaryZh = '能补上约 '+newlyCoveredDays+' 天的穿衣空缺，'+reason+'。'
  }
  let smartPivot: AntiImpulseVerdict['smartPivot'] = null
  for (const alternate of status==='ready' ? pivotPool(usable,candidate,constraints) : []) {
    const { stats:alt,suitableMass } = evaluate(alternate,false)
    if (!suitableMass) continue
    const lift = alt.delta - stats.delta
    if (lift < .025 || (smartPivot && smartPivot.delta >= alt.delta)) continue
    const rescued = alt.rescuedOrphans.length
    const reason = '把「' + candidate.name + '」换成「' + alternate.name + '」，' +
      (rescued ? '可盘活 ' + rescued + ' 件原本闲置的单品' : '可与 ' + alt.itemGains.size + ' 件已有单品形成高分搭配') +
      '，全年复用收益提高 ' + (lift*100).toFixed(1) + ' 个百分点。'
    smartPivot = { candidate:alternate, delta:alt.delta, liftVsOriginal:lift, reason }
  }
  const recipes = new Map<string,number>()
  for (const w of stats.witnesses) recipes.set(w.recipe,(recipes.get(w.recipe) ?? 0)+w.gain)
  return {
    marginal:stats, incrementLedger, cityProfile, activeTrendPack, estimatedWearDaysGain:newlyCoveredDays,
    topMatchedFormulas:[...recipes].sort((a,b)=>b[1]-a[1]).slice(0,5).map(([name])=>name),
    verdict:{ verdict, netUtility, delta:stats.delta, conflicts, conflictCount:conflicts.length, redundancyHit, smartPivot },
  }
}

export type AblationVariant = 'full' | 'no_clo_gbt' | 'no_color_oklch' | 'no_texture_proportion' | 'no_redundancy_guard'
const roles = ['inner','mid','outer','bottom'] as const
const lengths = ['cropped','regular','mid_long','long'] as const
const fits = ['slim','regular','relaxed'] as const
const textures = ['smooth','balanced','fuzzy'] as const
const thickness = ['thin','medium','thick'] as const
const subtypes = ['pants','shorts','skirt'] as const

export function encodeGarmentAttributes(g: Item): readonly number[] {
  const { l,c,h } = swatch(g)
  const bulk = thickness.indexOf(g.thickness)
  return [
    roles.indexOf(g.roles[0]), g.roles[0] === 'bottom' && g.bottomSubType ? 1+subtypes.indexOf(g.bottomSubType) : 0,
    Math.min(1,Math.max(0,l)), Math.min(.4,c), ((h ?? 0)+360)%360,
    lengths.indexOf(g.length),fits.indexOf(g.fit),textures.indexOf(g.texture),bulk,garmentClo(g),
    Number(hasSleeves(g)), g.bottomSubType==='shorts' ? 0 : bulk/2,
  ]
}

type Vector = readonly number[]
function validate(v:Vector) {
  if (v.length!==12 || !v.every(Number.isFinite) || v[9]<=0 ||
    ![0,1,5,6,7,8,10].every(i=>Number.isInteger(v[i]) && v[i]>=0 && v[i]<=(i<=5 ? 3 : i===10 ? 1 : 2)) ||
    v[2]<0 || v[2]>1 || v[3]<0 || v[3]>.4 || v[4]<0 || v[4]>=360 || ![0,.5,1].includes(v[11]))
    throw new RangeError('Expected twelve intrinsic garment attributes')
}
function physicalScore(context: readonly Vector[], candidate: Vector) {
  if (!context.length) return .5
  const season = context.reduce((s,v)=>s+v[11],0)/context.length
  const ensemble = [...context,candidate].sort((a,b)=>a[0]-b[0])
  const layers = ensemble.filter(v=>v[0]!==3).map(v=>({
    fit:fits[v[6]], thickness:thickness[v[8]], sleeves:!!v[10], baseLayer:v[0]===0, source:'inferred' as const,
  }))
  const result = checkLayers(layers)
  const factor = result.kind==='block' ? 0 : result.factor
  const insulation = computeEnsembleClo(ensemble.map(v=>v[9]))
  const deviation = Math.abs(insulation - (.42+season*1.04))
  return factor * (.6 * (1-Math.abs(candidate[11]-season)) + .4 * Math.exp(-2*deviation))
}
function stylingScore(items: readonly Vector[]) {
  const texture = textureScore(items.filter(v=>v[7]===2).length,items.filter(v=>v[7]===0).length,items.length)
  const bottom = items.find(v=>v[0]===3)
  const top = items.filter(v=>v[0]!==3).sort((a,b)=>b[0]-a[0])[0]
  const silhouette = top && bottom ? proportionScore(top[5]===0,bottom[5]===3,top[6]!==bottom[6]) : .65
  return .52*texture + .48*silhouette
}

// Each ablation removes its complete term, including the normalizing weight.
// Sorting on intrinsic coordinates makes equal-slot ties independent of query order.
export function scoreFeatureRankInput(input: RankInput, variant: AblationVariant = 'full'): number[] {
  input.context.forEach(validate)
  const context = [...input.context].sort((a,b)=>{
    for (let i=0;i<12;i++) if (a[i]!==b[i]) return a[i]-b[i]
    return 0
  })
  return input.candidates.map(candidate=>{
    validate(candidate)
    const items = [...context,candidate]
    const same = context.filter(v=>v[0]===candidate[0])
    const fillsGap = candidate[0]===3 ? context.some(v=>v[0]!==3) : context.some(v=>v[0]===3)
    let score = .17*(fillsGap ? 1 : .55), weight = .17
    if (variant!=='no_redundancy_guard') {
      const repeated = same.some(v=>v[1]===candidate[1] && v[5]===candidate[5] && v[6]===candidate[6])
      score += .23*(same.length ? repeated ? 0 : .2 : 1)
      weight += .23
    }
    if (variant!=='no_clo_gbt') {
      score += .27*physicalScore(context,candidate)
      weight += .27
    }
    if (variant!=='no_color_oklch') {
      score += .2*paletteScore(items.map(v=>({ mode:'oklch', l:v[2], c:v[3], h:v[4] }))).score
      weight += .2
    }
    if (variant!=='no_texture_proportion') {
      score += .13*stylingScore(items)
      weight += .13
    }
    return score/weight
  })
}
