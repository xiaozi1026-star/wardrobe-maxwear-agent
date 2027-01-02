import { calendarDays, type ExtremeScenario, type PersonalConstraints, type SeasonKey } from './chinaCitiesCatalog.ts'
import { evaluateManipulatedStageClimate, garmentClo, type ThermalComfortState } from './chinaClimateAndTrends.ts'
import { isExcluded, prepareOutfit } from './compatibility.ts'
import { isOnePieceDress } from './garmentExtensions.ts'
import { makeSlots, visitOutfits } from './outfitEnumeration.ts'
import { getStyleCapsule } from './styleCapsules.ts'
import type { ChinaCityProfile, FiveDimGarment as Item, MarginalResult } from './types.ts'

export type WardrobeCompleteness = 'empty' | 'missing_top' | 'missing_bottom' | 'ready'
export interface SceneMatchedSubstituteResult {
  outfitIds: string[]
  meetsCurrentSceneComfort: boolean
  thermalState: ThermalComfortState | null
  candidateFitsCurrentScene: boolean
  sceneSummaryZh: string
}

// A direct try-on needs an easy fit (the same 0.5 floor as the clearance
// regression matrix). Don't rely on marginal, tightly compressed stacks.
const minTryOnFit = .5

// Keep the original reference when the shared baseline is safe to reuse.
export function beforePurchaseWardrobe(wardrobe:readonly Item[], candidate?:Item) {
  if (!candidate || !wardrobe.some(g=>g.id===candidate.id)) return wardrobe
  return wardrobe.filter(g=>g.id!==candidate.id)
}

export function resolveSceneMatchedSubstitute(
  candidate: Item, wardrobe: readonly Item[], cityProfile: ChinaCityProfile,
  season: SeasonKey, isIndoor: boolean, thermalBias?: -1 | 0 | 1,
  extremeScenario: ExtremeScenario = 'none', constraints?: PersonalConstraints,
): SceneMatchedSubstituteResult {
  const bias = thermalBias ?? constraints?.thermalBias ?? 0
  const c: PersonalConstraints = constraints ?? {
    city:cityProfile.city, thermalBias:bias, blacklistColors:[], blacklistTextures:[],
    petiteRedline:false, pearBodyRedline:false, broadShoulderRedline:false,
  }
  const pack = getStyleCapsule(c.styleId)
  // Search every assignment, including looks that did not enter an annual
  // top-k. Never count virtual basics or a duplicate cart ID as owned.
  const owned = beforePurchaseWardrobe(wardrobe,candidate)
  const slots = makeSlots([...owned,candidate],c,pack,true)
  // A coat taken off in a heated room cannot earn credit for indoor comfort.
  if (isIndoor && season==='winter' && cityProfile.indoorHeatingC!==null) slots.outer = []
  const result: SceneMatchedSubstituteResult = {
    outfitIds:[], meetsCurrentSceneComfort:false, thermalState:null,
    candidateFitsCurrentScene:false, sceneSummaryZh:'',
  }
  let bestGap = Infinity, bestWarnings = Infinity, bestQuality = -Infinity
  visitOutfits(slots,undefined,(items,geometry)=>{
    const fresh = items.some(g=>g.id===candidate.id)
    if (fresh && result.candidateFitsCurrentScene) return
    if (geometry && (geometry.kind==='block' || geometry.factor<minTryOnFit)) return
    const look = prepareOutfit(items,c,pack,geometry)
    if (!look.formula || look.fit.kind==='block' || look.fit.factor<minTryOnFit || look.style<=.18) return
    const scene = evaluateManipulatedStageClimate(items,cityProfile,season,isIndoor,bias,extremeScenario)
    const comfortable = scene.thermalState==='comfortable'
    if (fresh) {
      result.candidateFitsCurrentScene = comfortable
      return
    }
    // Within the comfort band prefer protection from wind/rain. Outside
    // the band show the nearest viable look even if it is still too cold.
    const warnings = comfortable ? scene.materialWarnings.length : Infinity
    const gap = Math.abs(scene.thermalDeltaNorm)
    const quality = look.style*look.fit.factor
    if (warnings>bestWarnings || (warnings===bestWarnings &&
      (gap>bestGap || (gap===bestGap && quality<=bestQuality)))) return
    bestWarnings = warnings
    bestGap = gap
    bestQuality = quality
    result.outfitIds = items.map(g=>g.id)
    result.thermalState = scene.thermalState
    result.meetsCurrentSceneComfort = comfortable
  })
  const preference = c.bottomPreference ?? (c.pantsOnly ? 'pants_only' : 'all')
  const bottom = preference==='skirts_only' ? '半裙' : preference==='pants_only' ? '裤装' : '下装'
  const hasOwnedDress = slots.inner.some(g=>g.id!==candidate.id && isOnePieceDress(g))
  const missingBottom = !hasOwnedDress && !slots.bottom.some(g=>g.id!==candidate.id)
  const missingTop = !hasOwnedDress && ![...slots.inner,...slots.mid].some(g=>g.id!==candidate.id)
  const closest = result.thermalState==='cool' || result.thermalState==='freezing' ? '偏冷' : '偏热'
  if (result.meetsCurrentSceneComfort) {
    result.sceneSummaryZh = '这套旧衣适合当前场景，全年覆盖天数按多套旧衣跨季接力合并计算。'
  } else if (!result.outfitIds.length) {
    const reason = missingBottom ? '缺少符合偏好的'+bottom : missingTop ? '缺少符合偏好的上装' : '没有松量和偏好都合适的旧衣组合'
    result.sceneSummaryZh = '当前场景仍有缺口，衣橱里'+reason+
      (result.candidateFitsCurrentScene ? '，待购单品能补上这个缺口。' : '，暂时无法试穿旧衣替代方案。')
  } else if (result.candidateFitsCurrentScene) {
    result.sceneSummaryZh = '当前场景仍有缺口，最接近的旧衣组合仍'+closest+'，待购单品能搭出舒适的一套。'
  } else if (isExcluded(candidate,c)) {
    result.sceneSummaryZh = '最接近的旧衣组合仍'+closest+'，待购单品也不符合当前偏好。'
  } else {
    result.sceneSummaryZh = '当前场景仍有缺口，最接近的旧衣组合仍'+closest+'，待购单品也未能搭出舒适的一套，可切换季节查看替代方案。'
  }
  return result
}

export interface WardrobeIncrementLedger {
  wardrobeCompleteness: WardrobeCompleteness
  suitableDaysPerYear: number
  baselineCoveredDays: number
  afterCoveredDays: number
  newlyCoveredDays: number
  /** Distinct qualified outfits, their union of owned partners, and the best full outfit. */
  qualifiedOutfitCount: number
  qualifiedPartnerIds: string[]
  bestQualifiedCandidateOutfitIds: string[]
  linkedExistingItemCount: number
  newValidLookCount: number
  functionalOverlap:'low'|'medium'|'high'
  existingSubstituteOutfitIds:string[]
  headlineSummaryZh:string
  opportunitySummaryZh:string
  bestNewOutfitIds:string[]
}

// Top-k marginal witnesses cannot recover the union of *all* usable outfits.
// Record each distinct physical set and its eligible cells during enumeration.
export type Coverage = Map<string,{ ids:string[]; scores:Map<number,number> }>
export function recordCoverage(coverage:Coverage,key:string,ids:string[],cell:number,score:number) {
  let look = coverage.get(key)
  if (!look) coverage.set(key,look={ ids,scores:new Map() })
  look.scores.set(cell,Math.max(score,look.scores.get(cell)??0))
}
export function completeness(wardrobe:readonly Item[],usable:readonly Item[]):WardrobeCompleteness {
  if (!wardrobe.length) return 'empty'
  if (usable.some(isOnePieceDress)) return 'ready'
  if (!usable.some(g=>g.roles.includes('bottom'))) return 'missing_bottom'
  if (!usable.some(g=>g.roles.some(r=>r==='inner'||r==='mid'))) return 'missing_top'
  return 'ready'
}

export function buildLedger(city:ChinaCityProfile,baseline:Coverage,fresh:Coverage,candidate:Item,usable:readonly Item[],
  status:WardrobeCompleteness,stats:MarginalResult,virtual?:Coverage,redundancyHit=false):WardrobeIncrementLedger {
  const days = calendarDays(city)
  const oldDays = new Set<number>(), newDays = new Set<number>(), linked = new Set<string>()
  const slots = new Set(usable.filter(g=>g.roles.some(r=>candidate.roles.includes(r)) &&
    Math.abs(garmentClo(g)-garmentClo(candidate))<=.12).map(g=>g.id))
  const overlapping = new Set<number>()
  let bestQualifiedCandidateOutfitIds:string[] = [],existingSubstituteOutfitIds:string[] = []
  let newValue = -Infinity,oldValue = 0
  for (const look of fresh.values()) {
    let value = 0
    for (const [i,q] of look.scores) { newDays.add(i); value+=days[i]*q }
    for (const id of look.ids) if (id!==candidate.id) linked.add(id)
    if (value>newValue) { newValue=value; bestQualifiedCandidateOutfitIds=look.ids }
  }
  const qualifiedOutfitCount = fresh.size
  const qualifiedPartnerIds = [...linked]
  for (const look of baseline.values()) {
    const sameSlot = look.ids.some(id=>slots.has(id))
    let value = 0
    for (const [i,q] of look.scores) {
      oldDays.add(i)
      if (newDays.has(i)) {
        if (sameSlot) overlapping.add(i)
        value+=days[i]*q
      }
    }
    if (value>oldValue) { oldValue=value; existingSubstituteOutfitIds=look.ids }
  }
  const count = (indices:Set<number>)=>[...indices].reduce((n,i)=>n+days[i],0)
  const baselineCoveredDays = count(oldDays)
  // Virtual basics are only evidence for standalone suitability. Do not
  // count them as owned items, try-on IDs or real wardrobe gains.
  const afterCoveredDays = count(new Set([...oldDays,...newDays]))
  const newlyCoveredDays = afterCoveredDays-baselineCoveredDays
  if (virtual) for (const look of virtual.values()) for (const i of look.scores.keys()) newDays.add(i)
  const suitableDaysPerYear = count(newDays)
  const overlap = count(overlapping)/Math.max(1,suitableDaysPerYear)
  const functionalOverlap = overlap>=.8 ? 'high' : overlap>=.35 || slots.size>0 ? 'medium' : 'low'
  const recovered = stats.rescuedOrphans.filter(id=>linked.has(id)).length
  const deferDuplicate = newlyCoveredDays<=3 && functionalOverlap==='high' &&
    (stats.delta<.035 || (redundancyHit && !stats.rescuedOrphans.length))
  const headlineSummaryZh = status!=='ready'
    ? (status==='empty' ? '衣橱还是空的' : status==='missing_top' ? '还缺基础上装' : '还缺裤装或裙装') +
      '，先按基础单品估算，补齐衣物或载入示例后再决定。'
    : !suitableDaysPerYear ? '现有衣物暂时搭不出舒适的一套，建议先试穿。'
    : newlyCoveredDays<=3 && recovered ? '适穿温区变化不大，但能盘活 '+recovered+' 件闲置旧衣。'
    : deferDuplicate ? (365-afterCoveredDays>=15
      ? '该单品适穿时段已有旧衣覆盖、未填补剩余温区缺口，建议暂缓购买。'
      : '该单品适穿时段现有衣橱已可覆盖，建议暂缓购买。')
    : newlyCoveredDays<=3 && stats.delta>=.035 ? '温区基本不变，但新增搭配有助于日常换洗。'
    : newlyCoveredDays<=3 ? '现有衣物已覆盖大部分适穿机会，建议先穿旧衣。'
    : '这件能补上约 '+newlyCoveredDays+' 天的穿衣空缺。'
  return {
    wardrobeCompleteness:status,suitableDaysPerYear,baselineCoveredDays,afterCoveredDays,newlyCoveredDays,
    qualifiedOutfitCount,qualifiedPartnerIds,bestQualifiedCandidateOutfitIds,
    linkedExistingItemCount:qualifiedPartnerIds.length,newValidLookCount:qualifiedOutfitCount,functionalOverlap,
    existingSubstituteOutfitIds,headlineSummaryZh,bestNewOutfitIds:bestQualifiedCandidateOutfitIds,
    opportunitySummaryZh:'历史气候适穿机会估算（约 '+suitableDaysPerYear+' 天）',
  }
}
