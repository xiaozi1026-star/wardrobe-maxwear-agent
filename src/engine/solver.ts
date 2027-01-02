import { marginal } from './types.ts'
import type { ChinaCityProfile, DualTrackRecommendation, FiveDimGarment, LayerRole, LocalTrendPack, Look, UserConstraints } from './types.ts'
import { climateRows, garmentClo } from './chinaClimateAndTrends.ts'
import { namedGarmentHex } from './garmentColors.ts'
import { isExcluded, prepareOutfit, trendAffinity } from './compatibility.ts'
import { makeSlots, visitOutfits, type Slots } from './outfitEnumeration.ts'

import { resolveClimate, type PersonalConstraints } from './chinaCitiesCatalog.ts'
import { beforePurchaseWardrobe, recordCoverage, type Coverage } from './incrementLedger.ts'
import { getStyleCapsule } from './styleCapsules.ts'
import { warningFactor } from './layerFit.ts'

type Item = FiveDimGarment
function enumerate(slots: Slots, city: ChinaCityProfile, c: UserConstraints, pack?: LocalTrendPack, candidate?: Item,
  rows = climateRows(city,c.thermalBias), truncate = false, coverage?:Coverage) {
  type Ranked = { look:Look; key:string; score:number; uncertain:boolean }
  const best:Ranked[][] = city.cells.map(()=>[])
  const looks: Look[] = []
  const conflicts = new Set<string>()
  let bestClimate = 0
  let feasible = false
  let suitableMass = 0
  const covered = new Set<number>()
  if (candidate && isExcluded(candidate,c)) {
    conflicts.add(c.blacklistColors.includes(candidate.color) || c.blacklistTextures.includes(candidate.texture)
      ? '候选命中颜色或面料黑名单' : '候选下装与当前裙裤偏好不符')
    return { looks, conflicts, suitableMass }
  }
  visitOutfits(slots,candidate,(items,geometry)=>{
    const prepared = prepareOutfit(items,c,pack,geometry)
    if (candidate) for (const reason of prepared.conflicts) conflicts.add(reason)
    if (!prepared.formula || prepared.fit.kind === 'block' || !prepared.style) return
    feasible = true
    const ids = items.map(g=>g.id)
    const climate = rows(items)
    let key: string | undefined
    for (let j=0;j<city.cells.length;j++) {
      const cell = city.cells[j]
      const thermal = climate[j]
      if (candidate && !thermal.peelable && items.some(g=>g.roles[0]==='outer'))
        conflicts.add(thermal.warnings[thermal.warnings.length-1])
      if (!thermal.peelable) continue
      bestClimate = Math.max(bestClimate,thermal.score)
      const quality = prepared.style * thermal.score
      if (quality <= .001) continue
      const score = quality*prepared.fit.factor
      if (thermal.comfortable && prepared.fit.factor>warningFactor && prepared.style>.18) {
        if (!covered.has(j)) { covered.add(j); suitableMass+=cell.mass }
        if (coverage) {
          key ??= JSON.stringify([...ids].sort())
          recordCoverage(coverage,key,ids,j,score)
        }
      }
      const bucket = best[j]
      if (truncate && bucket.length===cell.k && score<bucket[cell.k-1].score) continue
      const look = { ids, cell:cell.id, recipe:prepared.formula.name, quality, fit:prepared.fit }
      if (!truncate) {
        looks.push(look)
        continue
      }
      // Exact top-k ordered by the same score, physical key and tie rules as marginal.
      key ??= JSON.stringify([...ids].sort())
      const existing = bucket.findIndex(v=>v.key===key)
      const uncertain = look.fit.unknown.length>0
      if (existing>=0) {
        const old = bucket[existing]
        if (old.score>score || (old.score===score && (old.uncertain!==uncertain ? uncertain : old.look.recipe<=look.recipe))) continue
        bucket.splice(existing,1)
      }
      bucket.push({ look,key,score,uncertain })
      bucket.sort((a,b)=>b.score-a.score || (a.key<b.key ? -1 : 1))
      if (bucket.length>cell.k) bucket.pop()
    }
  })
  if (truncate) for (const bucket of best) for (const v of bucket) looks.push(v.look)
  if (candidate && !feasible) conflicts.add('衣柜缺少可与它组成完整搭配的上装或下装')
  else if (candidate && bestClimate < .5) conflicts.add('保暖量与常用温区不匹配')
  return { looks, conflicts, suitableMass }
}

export function generateWardrobeLooks(wardrobe: readonly Item[], cityProfile: ChinaCityProfile,
  constraints: UserConstraints, trendPack?: LocalTrendPack, candidate?: Item) {
  const slots = makeSlots(beforePurchaseWardrobe(wardrobe,candidate),constraints,trendPack,true)
  const baseLooks = enumerate(slots,cityProfile,constraints,trendPack).looks
  const freshLooks = candidate ? enumerate(slots,cityProfile,constraints,trendPack,candidate).looks : []
  return { baseLooks, freshLooks }
}

export function makeEvaluator(wardrobe: readonly Item[], c: PersonalConstraints, pack?: LocalTrendPack, exact=false) {
  const city = resolveClimate(c)
  const rows = climateRows(city,c.thermalBias)
  function prepareBaseline(items:readonly Item[]) {
    const slots = makeSlots(items,c,pack,exact)
    const owned = new Set(items.map(g=>g.id))
    const baseline:Coverage = new Map()
    const base = enumerate(slots,city,c,pack,undefined,rows,true,exact ? baseline : undefined).looks
    return { slots,owned,baseline,base }
  }
  let shared:ReturnType<typeof prepareBaseline> | undefined
  return (candidate:Item,collect=exact)=>{
    // A collision changes the top-k itself. Rebuild only for this candidate.
    const items = beforePurchaseWardrobe(wardrobe,candidate)
    const {slots,owned,baseline,base} = items===wardrobe
      ? (shared ??= prepareBaseline(items)) : prepareBaseline(items)
    const fresh:Coverage = new Map()
    const { looks, conflicts, suitableMass } = enumerate(slots,city,c,pack,candidate,rows,true,collect ? fresh : undefined)
    const stats = marginal(city.cells,owned,candidate.id,base,looks)
    return { stats, conflicts:[...conflicts], city, baseline, fresh, suitableMass }
  }
}

export function standaloneCoverage(candidate:Item,city:ChinaCityProfile,c:PersonalConstraints) {
  const coverage:Coverage = new Map()
  // Simulate ordinary underlayers and one insulating layer without inventing
  // ownership or attributing gains to any of these virtual garments.
  const basics = capsulePool.filter(g=>g.id!==candidate.id).map(g=>({ ...g,id:'virtual-'+g.id }))
  const preferences = { ...c,petiteRedline:false,broadShoulderRedline:false,pearBodyRedline:false }
  enumerate(makeSlots(basics,preferences),city,preferences,undefined,candidate,climateRows(city,c.thermalBias),true,coverage)
  return coverage
}

export function redundant(a:Item, b:Item) {
  return a.roles.some(role=>b.roles.includes(role)) && a.bottomSubType===b.bottomSubType &&
    a.color===b.color && a.fit===b.fit && a.length===b.length &&
    (a.texture===b.texture || a.thickness===b.thickness) && Math.abs(garmentClo(a)-garmentClo(b))<.12
}

function basic(name:string, role:LayerRole, color:Item['color'], fit:Item['fit'], length:Item['length'],
  thickness:Item['thickness'], texture:Item['texture'], bottomSubType?:Item['bottomSubType']): Item {
  return { id:'capsule-'+name, family:name, name, roles:[role], color, colorHex:namedGarmentHex(name,color), fit, length, thickness, texture, bottomSubType,
    confidence:{ color:1,length:1,fit:1,texture:1,thickness:1 }, source:'confirmed' }
}
export const capsulePool: readonly Item[] = [
  basic('米白短款棉麻衫','inner','white','regular','cropped','thin','balanced'),
  basic('象牙白精梳打底衫','inner','white','slim','regular','thin','smooth'),
  basic('藏青短款醋酸衬衫','inner','navy','regular','cropped','thin','smooth'),
  basic('炭灰合身薄美利奴针织衫','mid','gray','regular','regular','thin','balanced'),
  basic('燕麦色短版开衫','mid','beige_oat','regular','cropped','medium','balanced'),
  basic('烟灰宽松防风羽绒服','outer','gray','relaxed','mid_long','thick','smooth'),
  basic('藏青短款宽松风衣','outer','navy','relaxed','cropped','medium','smooth'),
  basic('橄榄绿轻薄工装夹克','outer','olive_khaki','relaxed','regular','thin','balanced'),
  basic('驼色中长羊毛大衣','outer','camel_brown','relaxed','mid_long','thick','fuzzy'),
  basic('黑色垂顺阔腿裤','bottom','black','relaxed','long','medium','smooth','pants'),
  basic('藏青醋酸直筒裤','bottom','navy','regular','long','thin','smooth','pants'),
  basic('浅蓝高腰棉麻半裙','bottom','pastel_soft','relaxed','mid_long','thin','balanced','skirt'),
  basic('燕麦色高腰阔腿裤','bottom','beige_oat','relaxed','long','thin','balanced','pants'),
]

export function recommendDualTrack(wardrobe: readonly Item[], constraints: PersonalConstraints,
  trendPack?: LocalTrendPack, candidatePool: readonly Item[] = capsulePool): DualTrackRecommendation {
  const pack = trendPack ?? getStyleCapsule(constraints.styleId)
  const eligible = candidatePool.filter(g=>!isExcluded(g,constraints) && !wardrobe.some(w=>w.id===g.id))
  if (!eligible.length) throw new Error('候选池中没有符合限制且尚未拥有的单品')
  const stable = makeEvaluator(wardrobe,constraints)
  const local = pack.id==='neutral_all' ? stable : makeEvaluator(wardrobe,constraints,pack)
  function best(pool: readonly Item[], trend: boolean) {
    return pool.map(g=>{
      const { stats, suitableMass } = (trend ? local : stable)(g)
      const overlap = wardrobe.some(w=>redundant(g,w))
      // A narrowly usable emergency option is not a year-round hub.
      const score = stats.delta * Math.min(1,suitableMass*6) * (overlap ? .15 : 1) *
        (trend ? 1 + .45*trendAffinity(g,pack) : 1 + .1*stats.rescuedOrphans.length)
      return { g,stats,score }
    }).sort((a,b)=>b.score-a.score || garmentClo(a.g)-garmentClo(b.g))[0]
  }
  const anchor = best(eligible,false)
  const trend = best(eligible.filter(g=>g.id!==anchor.g.id && g.family!==anchor.g.family && !redundant(g,anchor.g)),true)
  const useful = trend?.stats.delta > 0 ? trend : null
  return { anchor:anchor.g, anchorStats:anchor.stats, trend:useful?.g ?? null, trendStats:useful?.stats ?? null,
    activeTrendPack:pack, rationale:anchor.stats.delta > 0 ?
      anchor.g.name + '按全年复用选出，可盘活 ' + anchor.stats.rescuedOrphans.length + ' 件孤品。' +
      (useful ? useful.g.name + '提供另一种搭配选择。' : '其余款式没有额外当季收益。')
      : '当前候选没有新增复用收益，建议先穿已有单品。' }
}
