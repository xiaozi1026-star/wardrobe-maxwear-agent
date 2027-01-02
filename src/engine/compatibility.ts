import { oklch, differenceCiede2000 } from 'culori'
import type { Oklch } from 'culori'
import { isExcluded, upperFit, warningFactor } from './layerFit.ts'
export { isExcluded, upperFit, hasArmholeBulk, hasLongSleeves, hasSleeves, checkLayers } from './layerFit.ts'
import type { ChinaCityProfile, Fit, FiveDimGarment, LocalTrendPack, UserConstraints } from './types.ts'
import { builtInFamiliesForHex, namedGarmentHex } from './garmentColors.ts'
export { COLOR_HEX_MAP } from './garmentColors.ts'
import { compactWool, evaluateClimateScore, loftyPile } from './chinaClimateAndTrends.ts'
import { isOnePieceDress } from './garmentExtensions.ts'
import { matchDressFormula, matchFormula } from './outfitFormulas.ts'
import { scoreLearnedOutfitCompatibility } from './learnedCompatibility.ts'

export interface CompatibilityBreakdown {
  quality: number
  fit: Fit
  recipe: string
  formulaId: string
  breakdown: { color: number; texture: number; climate: number; proportion: number; trend: number; learned?: number }
  conflicts: string[]
}

export function resolveGarmentHex(g: FiveDimGarment): string {
  // Legacy wardrobes stored only the family. Respect custom user/photo overrides,
  // ignore stale built-in swatches from a previous ColorFamily, and recover named shades.
  const hex = g.colorHex?.trim()
  if (hex && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(hex)) {
    const owners = builtInFamiliesForHex(hex)
    if (!owners || owners.has(g.color)) return hex
  }
  return namedGarmentHex(g.name,g.color)
}

const swatches = new Map<string, Oklch>()
const distances = new Map<string,number>()
const swatchPairs = new WeakMap<Oklch,WeakMap<Oklch,number>>()
const perceptualDifference = differenceCiede2000()
export function swatch(g: FiveDimGarment) {
  const hex = resolveGarmentHex(g)
  let value = swatches.get(hex)
  if (!value) {
    value = oklch(hex)!
    if (swatches.size >= 256) swatches.clear()
    swatches.set(hex, value)
  }
  return value
}
function distance(a: Oklch, b: Oklch) {
  const pair = swatchPairs.get(a)
  const cached = pair?.get(b)
  if (cached!==undefined) return cached
  const key = [a.l,a.c,a.h,b.l,b.c,b.h].join('/')
  let d = distances.get(key)
  if (d === undefined) {
    d = perceptualDifference(a,b)
    if (distances.size >= 4096) distances.clear()
    distances.set(key,d)
  }
  if (!pair) swatchPairs.set(a,new WeakMap([[b,d]]))
  else pair.set(b,d)
  return d
}

// Delta E measures visibility, not aesthetic preference. Neutral contrast is
// intentional. Multiple strongly chromatic, distinct hues compete for focus.
export function paletteScore(palette: readonly Oklch[]) {
  let low = 1, high = 0, vivid = 0, clash = 0, maxDeltaE = 0, sumDeltaE = 0
  for (let i = 0; i < palette.length; i++) {
    const a = palette[i]
    low = Math.min(low,a.l)
    high = Math.max(high,a.l)
    if (a.c > .14) vivid++
    for (let j = 0; j < i; j++) {
      const b = palette[j]
      const d = distance(a,b)
      maxDeltaE = Math.max(maxDeltaE,d)
      sumDeltaE += d
      clash = Math.max(clash, Math.min(1,Math.min(a.c,b.c)/.16) * Math.min(1,Math.max(0,d-20)/50))
    }
  }
  const lightnessContrast = Math.max(0, high-low)
  const chromaBalance = 1 / (1 + Math.max(0,vivid-1) * 1.7)
  const score = palette.length ? .27 * Math.min(1,lightnessContrast/.32) + .33 * chromaBalance +
    .4 * (1-clash) * (.65 + .35 * Math.min(1,maxDeltaE/20)) : 0
  const avgDeltaE = sumDeltaE / Math.max(1,palette.length*(palette.length-1)/2)
  return { score, lightnessContrast, chromaBalance, maxDeltaE, avgDeltaE }
}
export function computeColorHarmony(items: readonly FiveDimGarment[]) {
  const result = paletteScore(items.map(swatch))
  const comment = result.chromaBalance < .7 || result.score < .55 ? '亮色争抢视线，建议只保留一处高彩度重点'
    : result.lightnessContrast < .15 ? '明度接近，适合用材质对比区分层次' : '深浅有层次，色彩主次清楚'
  return { ...result, comment, commentZh: comment, summary:comment }
}

export function trendAffinity(g: FiveDimGarment, pack: LocalTrendPack) {
  // Signed personal preferences need a neutral midpoint so dislikes alone can lower rank.
  const neutral = pack.id.startsWith('trend_custom_') ? .5 : 0
  return Math.min(1,Math.max(0,neutral + .4*(pack.colorBoosts[g.color] ?? 0) + .2*(pack.textureBoosts[g.texture] ?? 0)
    + .2*(pack.fitBoosts[g.fit] ?? 0) + .2*(pack.lengthBoosts[g.length] ?? 0)))
}

export function textureScore(fuzzy: number, smooth: number, n: number) {
  return fuzzy >= 3 ? .18 : fuzzy && smooth ? 1 : fuzzy === 2 ? .59 : (fuzzy || smooth) && n > fuzzy + smooth ? .92 : .72
}
export function proportionScore(shortTop: boolean, longBottom: boolean, contrast: boolean) {
  return shortTop && longBottom ? 1 : contrast ? .94 : shortTop ? .9 : .76
}

const zoneName = { chest:'胸围', armhole:'袖窿', sleeve:'袖围', waist:'腰围', hip:'臀围' }
const order = { inner:0, mid:1, outer:2, bottom:3 }

function addsShoulderVolume(tops:readonly FiveDimGarment[]) {
  const shell = tops.findIndex(g=>g.roles[0]==='outer')
  return tops.some((g,i)=>{
    if (i<shell && (g.thickness==='thick' || g.thickness==='medium' && g.fit==='relaxed')) return true
    if (g.roles[0]==='inner' || g.thickness!=='thick' || g.texture!=='fuzzy') return false
    if (loftyPile.test(g.name)) return true
    // Older wardrobes may still tag dense, smooth wool coatings as fuzzy.
    if (compactWool.test(g.name)) return false
    return g.fit==='relaxed' || g.length==='cropped'
  })
}

export function prepareOutfit(items: readonly FiveDimGarment[], c: UserConstraints, pack?: LocalTrendPack, cachedFit?:Fit) {
  if (new Set(items.map(g=>g.id)).size !== items.length) {
    throw new Error('搭配需要独立的上装和下装实例')
  }
  const sorted = [...items].sort((a,b) => order[a.roles[0]] - order[b.roles[0]])
  const hasDress = sorted.some(isOnePieceDress)
  const hasBottom = sorted[sorted.length - 1]?.roles[0] === 'bottom'

  if (hasDress) {
    const conflicts: string[] = []
    if (hasBottom || sorted.filter(isOnePieceDress).length > 1) {
      conflicts.push('连衣裙为上下一体单品，无需再套穿裤装或半裙')
    }
    const upperLayers = sorted.filter(g => g.roles[0] !== 'bottom')
    const formula = !hasBottom ? matchDressFormula(upperLayers) : undefined
    const geometry = cachedFit ?? upperFit(upperLayers)
    if (!formula && !conflicts.length) conflicts.push('层次组合不符合穿搭公式')
    if (items.some(g=>isExcluded(g,c))) conflicts.push('这套搭配不符合当前颜色、面料或下装偏好')
    let penalty = conflicts.length ? 0 : 1
    if (geometry.kind === 'block') conflicts.push(zoneName[geometry.zone] + '松量不足，内层无法穿进外套')
    else if (geometry.factor <= warningFactor) conflicts.push('叠穿松量风险较高，请核对胸围和袖窿')
    if (c.broadShoulderRedline && addsShoulderVolume(upperLayers)) {
      conflicts.push('蓬松面料或多层厚叠增加肩部体积，建议换薄中层或垂顺外套')
      penalty *= .16
    }
    const fuzzy = items.filter(g=>g.texture==='fuzzy').length
    if (fuzzy >= 3) conflicts.push('三层绒感容易臃肿，建议加入光面材质')
    const texture = textureScore(fuzzy,items.filter(g=>g.texture==='smooth').length,items.length)
    const color = items.length === 1 ? .88 : paletteScore(items.map(swatch)).score
    const outerTop = upperLayers[upperLayers.length - 1]
    const proportion = upperLayers.length === 1 ? .94 : outerTop.length === 'cropped' || outerTop.length === 'mid_long' ? .96 : .88
    const trend = pack ? items.reduce((s,g)=>s+trendAffinity(g,pack),0)/items.length : 0
    const learnedRaw = scoreLearnedOutfitCompatibility(items)
    const ruleAesthetic = .46*color + .23*texture + .31*proportion
    const blendTrend = pack && pack.id !== 'neutral_all' && !pack.id.startsWith('trend_custom_')
    const styleWithLearned = (learned: number) => {
      const aesthetic = .72*ruleAesthetic + .28*(.25 + .75*learned)
      return penalty * (blendTrend ? .82*aesthetic + .18*trend : aesthetic)
    }
    const style = styleWithLearned(learnedRaw)
    return { fit:geometry, formula, style, conflicts, color, texture, proportion, trend, learned: learnedRaw, styleWithLearned }
  }

  const bottom = sorted.pop()
  const top = sorted[sorted.length-1]
  if (!bottom || bottom.roles[0] !== 'bottom' || !top)
    throw new Error('搭配需要独立的上装和下装实例')
  const formula = matchFormula(sorted,bottom)
  const conflicts: string[] = []
  const geometry = cachedFit ?? upperFit(sorted)
  if (!formula) conflicts.push('层次组合不符合穿搭公式')
  if (items.some(g=>isExcluded(g,c))) conflicts.push('这套搭配不符合当前颜色、面料或下装偏好')
  let penalty = conflicts.length ? 0 : 1
  if (geometry.kind === 'block') conflicts.push(zoneName[geometry.zone] + '松量不足，内层无法穿进外套')
  else if (geometry.factor <= warningFactor) conflicts.push('叠穿松量风险较高，请核对胸围和袖窿')
  const longLoose = (g: FiveDimGarment) => g.fit === 'relaxed' && (g.length === 'long' || g.length === 'mid_long')
  if (c.petiteRedline && sorted.some(longLoose) && longLoose(bottom)) {
    conflicts.push('上下都宽松且偏长，容易压低腰线，建议换短上装')
    penalty *= .08
  }
  if (c.pearBodyRedline && bottom.fit === 'slim' && swatch(bottom).l > .7 &&
    top.fit === 'slim' && top.length === 'cropped') {
    conflicts.push('短紧上衣与浅色紧身下装突出胯部，建议选遮胯上衣或阔腿裤')
    penalty *= .08
  }
  if (c.broadShoulderRedline && addsShoulderVolume(sorted)) {
    conflicts.push('蓬松面料或多层厚叠增加肩部体积，建议换薄中层或垂顺外套')
    penalty *= .16
  }
  const fuzzy = items.filter(g=>g.texture==='fuzzy').length
  if (fuzzy >= 3) conflicts.push('三层绒感容易臃肿，建议加入光面材质')
  const texture = textureScore(fuzzy,items.filter(g=>g.texture==='smooth').length,items.length)
  const color = paletteScore(items.map(swatch)).score
  let proportion = proportionScore(top.length==='cropped',bottom.length==='long',top.fit!==bottom.fit)
  if (c.pearBodyRedline && (top.length === 'mid_long' || bottom.fit === 'relaxed')) proportion = 1
  if (c.petiteRedline && (top.length === 'cropped' || top.length === 'regular')) proportion = 1
  const trend = pack ? items.reduce((s,g)=>s+trendAffinity(g,pack),0)/items.length : 0
  const learnedRaw = scoreLearnedOutfitCompatibility(items)
  // Gate 1 approved v0.6.0 end-side compatibility head: blends strictly into feasible-outfit
  // ranking priority while preserving all hard exclusions, GB/T 1335 blocks, redline penalties,
  // and calendar coverage thresholds (never inflates newlyCoveredDays).
  const ruleAesthetic = .46*color + .23*texture + .31*proportion
  // This score also gates ledger coverage. Personal preferences enter only the
  // post-qualification aesthetic rank and the optional style recommendation.
  const blendTrend = pack && pack.id !== 'neutral_all' && !pack.id.startsWith('trend_custom_')
  const styleWithLearned = (learned: number) => {
    const aesthetic = .72*ruleAesthetic + .28*(.25 + .75*learned)
    return penalty * (blendTrend ? .82*aesthetic + .18*trend : aesthetic)
  }
  const style = styleWithLearned(learnedRaw)
  return { fit:geometry, formula, style, conflicts, color, texture, proportion, trend, learned: learnedRaw, styleWithLearned }
}

export function scoreOutfitCompatibility(items: readonly FiveDimGarment[], cityProfile: ChinaCityProfile,
  cellId: string, constraints: UserConstraints, trendPack?: LocalTrendPack): CompatibilityBreakdown {
  const { fit, formula, style, conflicts, color, texture, proportion, trend, learned } = prepareOutfit(items,constraints,trendPack)
  const climate = evaluateClimateScore(items,cityProfile,cellId,constraints.thermalBias)
  return {
    quality: style * climate.score, fit, recipe: formula?.name ?? '', formulaId: formula?.id ?? '',
    breakdown: { color, texture, climate: climate.score, proportion, trend, learned },
    conflicts: [...conflicts,...climate.warnings],
  }
}
