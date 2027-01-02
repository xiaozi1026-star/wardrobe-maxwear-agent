import { computeEnsembleClo, ISO_9920_CLO_BASE } from './types.ts'
import type { ChinaCityProfile, ChinaClimateZone, FiveDimGarment, LayerRole, LocalTrendPack } from './types.ts'
import { getCityMetadata } from './chinaCitiesCatalog.ts'
import type { SeasonKey, WeatherMood, ExtremeScenario, ClimateCell, PersonalConstraints } from './chinaCitiesCatalog.ts'
import { isOnePieceDress } from './garmentExtensions.ts'
import { isExcluded, upperFit, warningFactor } from './layerFit.ts'
import { colors } from './garmentColors.ts'
export { colors } from './garmentColors.ts'
export * from './chinaCitiesCatalog.ts'

export interface ClimateEvalResult {
  score: number
  outdoorClo: number
  indoorClo: number
  peelable: boolean
  warnings: string[]
}

const ONE_PIECE_DRESS_CLO = { thin: 0.27, medium: 0.42, thick: 0.58 } as const

export function garmentClo(g: FiveDimGarment): number {
  if (g.clo && g.clo > 0 && Number.isFinite(g.clo)) return g.clo
  if (isOnePieceDress(g)) return ONE_PIECE_DRESS_CLO[g.thickness]
  return ISO_9920_CLO_BASE[g.roles[0]][g.thickness]
}

export type ThermalComfortState = 'freezing' | 'cool' | 'comfortable' | 'warm' | 'hot'

export interface SeasonClimateContext {
  city: string
  zone: ChinaClimateZone
  season: SeasonKey
  seasonLabelZh: string
  outdoorTempC: number
  indoorTempC: number
  hasCentralHeating: boolean
  humidityPct: number
  weatherLabelZh: string
  outdoorMood: WeatherMood
  indoorMood: WeatherMood
  targetClo: number
  comfortRangeClo: readonly [number,number]
  currentClo: number
  thermalState: ThermalComfortState
  thermalDeltaNorm: number
  shortHintZh: string
  extremeScenario: ExtremeScenario
  existingEmergencyOutfitIds: string[]
  materialWarnings: string[]
  safetyNoteZh: string
}

const seasonLabels = { winter:'冬季', transition:'春秋', summer:'夏季' }
function cityClimate(profile:ChinaCityProfile) {
  return getCityMetadata(profile.city).climate
}

type ComfortWindow = { target:number; low:number; high:number }
function windowFor(profile:ChinaCityProfile,season:SeasonKey,indoor:boolean,bias:number):ComfortWindow {
  const climate = cityClimate(profile)
  const [,room,,,,nominal] = climate[season]
  const winter = season==='winter'
  if (indoor && winter && profile.indoorHeatingC!==null) {
    const shift = bias*.065
    return { low:.35+shift, target:(profile.indoorHeatingC>=23 ? .6 : .67)+shift, high:.85+shift }
  }
  if (winter) {
    // City targets already include the local damp chill. Only apply a user's
    // departure from that reference, avoiding a second humidity multiplier.
    const humidity = profile.humidityFactor/getCityMetadata(profile.city).humidityFactor
    const shift = nominal*(humidity-1) + bias*.11 - (indoor ? .035*(room-climate.winter[0]) : 0)
    return { target:nominal+shift,low:climate.winterRange[0]+shift,high:climate.winterRange[1]+shift }
  }
  const target = (indoor ? .53+(25-room)*.045 : nominal)+bias*.065
  const width = season==='summer' ? .135 : .195
  return { target, low:target-width, high:target+width }
}

function cellWindow(profile:ChinaCityProfile, cellId:string, bias:number):ComfortWindow {
  const cell = profile.cells.find(c=>c.id===cellId) as ClimateCell|undefined
  if (cell?.halfWidths) {
    const biasShift = (cell.season==='winter' ? .11 : .065)*bias
    const relativeHumidity = cell.season==='winter' && cell.city===profile.city
      ? profile.humidityFactor/getCityMetadata(profile.city).humidityFactor : 1
    const target = cell.targetClo*relativeHumidity+biasShift
    return { target,low:target-cell.halfWidths[0],high:target+cell.halfWidths[1] }
  }
  if (cellId.includes('winter')) return windowFor(profile,'winter',false,bias)
  if (cellId.includes('summer')) return windowFor(profile,'summer',cellId.includes('ac'),bias)
  const south = profile.zone==='south_warm'
  const target = cellId.includes('travel') ? 1.04*profile.humidityFactor+bias*.11
    : cellId.includes('weekend') ? (south ? .47 : .7)+bias*.065
    : cellId.includes('date') ? (south ? .55 : .8)+bias*.065 : null
  if (target===null) return windowFor(profile,'transition',false,bias)
  const width = target<.6 ? .135 : .195
  return { target,low:target-width,high:target+width }
}

export function thermalTarget(profile: ChinaCityProfile, cellId:string, thermalBias=0) {
  return cellWindow(profile,cellId,thermalBias).target
}

// Separate slopes for cold and warm sides. A flatter winter core accommodates
// multiple useful layering weights while preserving exactly ±1 at the edges.
function deviation(clo:number, { target,low,high }:ComfortWindow, winter:boolean) {
  const x = (clo-target)/(clo<target ? target-low : high-target)
  return winter && Math.abs(x)<1 ? x*(.5+.5*x*x) : x
}

export function materialWarnings(items:readonly FiveDimGarment[],wind:boolean,rain:boolean):string[] {
  const visible = items.find(g=>g.roles[0]==='outer') ?? items.find(g=>g.roles[0]==='mid') ?? items.find(g=>g.roles[0]==='inner')
  const warnings:string[] = []
  if (visible) {
    const windproof = /防风|硬壳|冲锋衣|挡风/.test(visible.name)
    const repellent = /防水|防泼水|硬壳|冲锋衣|雨衣/.test(visible.name)
    if (wind && !windproof && /针织|毛衣|抓绒|摇粒绒|粗棒针|开衫/.test(visible.name))
      warnings.push('外露针织或抓绒易透风，建议外叠防风衣')
    if (rain && !repellent && visible.texture==='fuzzy')
      warnings.push('湿冷雨天外露绒面易吸湿，建议换防泼水外层')
  }
  if (rain && items.some(g=>g.roles[0]==='bottom' && g.length==='long' && /拖地|超长|及地/.test(g.name)))
    warnings.push('超长裤脚或裙摆可能沾水，建议换短一些的防泼水下装')
  return warnings
}

// Stage-only search among owned items. Never feed a simulated event back
// into the annual marginal utility, and never fill slots with a new purchase.
function emergencyOutfit(wardrobe:readonly FiveDimGarment[],window:ComfortWindow,peel:boolean,wind:boolean,rain:boolean,
  constraints?:PersonalConstraints) {
  const owned = constraints ? wardrobe.filter(g=>!isExcluded(g,constraints)) : wardrobe
  const slot = (role:LayerRole)=>owned.filter(g=>g.roles.includes(role)).map(g=>
    g.roles[0]===role ? g : { ...g,roles:[role],clo:garmentClo(g) }).slice(0,10)
  const inners = slot('inner'), mids = slot('mid'), bottoms = slot('bottom')
  const shells = peel ? [] : slot('outer')
  let best = -Infinity, ids:string[] = []
  for (const inner of [undefined,...inners]) for (const mid of [undefined,...mids]) {
    if (!inner && !mid) continue
    for (const outer of [undefined,...shells]) {
      const tops = [inner,mid,outer].filter((g):g is FiveDimGarment=>!!g)
      const geometry = upperFit(tops)
      if (geometry.kind==='block' || geometry.factor<=warningFactor) continue
      for (const bottom of bottoms) {
        const items = [...tops,bottom]
        if (new Set(items.map(g=>g.id)).size!==items.length) continue
        const gap = Math.abs(deviation(computeEnsembleClo(items.map(garmentClo)),window,false))
        const score = -gap + .2*geometry.factor - .75*materialWarnings(items,wind,rain).length
        if (score>best) { best=score; ids=items.map(g=>g.id) }
      }
    }
  }
  return ids
}

export function evaluateManipulatedStageClimate(
  items:readonly FiveDimGarment[], cityProfile:ChinaCityProfile, season:SeasonKey,
  isIndoor:boolean, thermalBias:-1|0|1=0, extremeScenario:ExtremeScenario='none',
  wardrobe:readonly FiveDimGarment[]=[], constraints?:PersonalConstraints,
):SeasonClimateContext {
  const meta = getCityMetadata(cityProfile.city)
  const [outdoor,room,rh,mood,label] = meta.climate[season]
  const hasCentralHeating = cityProfile.indoorHeatingC!==null
  const heating = season==='winter' && hasCentralHeating
  const cold = extremeScenario==='cold_snap', storm = extremeScenario==='strong_wind_rain', heat = extremeScenario==='heatwave'
  const shift = cold ? -meta.coldDropC : storm ? -3 : heat ? meta.heatRiseC : 0
  const outdoorTempC = outdoor+shift
  const indoorTempC = heating ? cityProfile.indoorHeatingC! : room
  const outdoorMood = cold ? 'snow' : storm ? 'cold_mist' : heat ? 'sun' : mood
  const humidityPct = storm ? Math.max(rh,90) : rh
  const window = windowFor(cityProfile,season,isIndoor,thermalBias)
  if (!isIndoor) {
    const adjust = Math.max(.32-window.target,-shift*(cold ? .026 : heat ? .021 : .043))
    window.target+=adjust
    window.low+=adjust
    window.high+=adjust
  }
  const state = insulation(items)
  const currentClo = isIndoor && heating ? state.indoorClo : state.outdoorClo
  const uncovered = (isIndoor ? indoorTempC : outdoorTempC)<12 && !state.hasBottom
  const delta = deviation(currentClo,window,season==='winter')
  const thermalDeltaNorm = uncovered ? Math.min(-1.1,delta) : delta
  const thermalState = thermalDeltaNorm < -2 ? 'freezing' : thermalDeltaNorm < -1 ? 'cool'
    : thermalDeltaNorm > 2 ? 'hot' : thermalDeltaNorm > 1 ? 'warm' : 'comfortable'
  const hint = {
    freezing:'保暖不足，请加保暖中层和外套', cool:'保暖不足，可加一层薄针织',
    comfortable:'体感舒适，厚薄合适', warm:'略偏热，建议减薄一层', hot:'体感闷热，建议换轻薄内搭',
  }
  const weatherLabelZh = isIndoor ? heating ? '暖气房' : season==='summer' ? '空调房' : '自然室温'
    : cold ? '寒潮大风' : storm ? '强风降雨' : heat ? '异常高温' : label
  const wind = !isIndoor && (cold || storm), rain = !isIndoor && storm
  const warnings = materialWarnings(items,wind,rain)
  const existingEmergencyOutfitIds = extremeScenario==='none' ? []
    : emergencyOutfit(wardrobe,window,isIndoor && heating,wind,rain,constraints)
  return {
    city:cityProfile.city, zone:cityProfile.zone, season, seasonLabelZh:seasonLabels[season],
    outdoorTempC, indoorTempC, hasCentralHeating, humidityPct, weatherLabelZh, outdoorMood,
    indoorMood:heating ? 'heated_indoor' : 'cool_indoor',
    targetClo:window.target, comfortRangeClo:[window.low,window.high], currentClo, thermalState, thermalDeltaNorm,
    shortHintZh:[uncovered ? '腿部保暖不足，请补上长裤或保暖下装' : hint[thermalState],...warnings].join('。'),
    extremeScenario, existingEmergencyOutfitIds, materialWarnings:warnings,
    safetyNoteZh:extremeScenario==='none' ? '' : '仅供试穿参考，不能判断极端天气下的人身安全。',
  }
}

function conditions(profile:ChinaCityProfile,cellId:string,bias:number) {
  const cell = profile.cells.find(c=>c.id===cellId) as ClimateCell|undefined
  const winter = cell?.season ? cell.season==='winter' : cellId.includes('winter')
  const window = cellWindow(profile,cellId,bias)
  const heating = cell?.heatingC===undefined ? profile.indoorHeatingC : cell.heatingC
  const rain = cell?.extreme==='strong_wind_rain' || (winter && (cell?.humidityPct ?? 0)>=75) ||
    (!cell?.season && winter && profile.humidityFactor>1)
  const wind = cell?.extreme==='cold_snap' || cell?.extreme==='strong_wind_rain'
  return { winter,window,heating,rain,wind,roomShift:bias*.065,
    cold:winter && (cell?.outdoorTempC ?? cityClimate(profile).winter[0])<12 }
}
export function evaluateClimateScore(items: readonly FiveDimGarment[], cityProfile: ChinaCityProfile,
  cellId: string, thermalBias = 0): ClimateEvalResult {
  const c = conditions(cityProfile,cellId,thermalBias)
  const result = scoreClimate(insulation(items),c)
  result.warnings.push(...materialWarnings(items,c.wind,c.rain))
  return result
}

function insulation(items:readonly FiveDimGarment[]) {
  const outdoorClo = computeEnsembleClo(items.map(garmentClo))
  const inside = items.filter(g => g.roles[0] !== 'outer')
  const indoorClo = computeEnsembleClo(inside.map(garmentClo))
  const removable = inside.length < items.length && inside.some(g => g.roles[0] !== 'bottom')
  const hasBottom = items.some(g=>g.roles[0]==='bottom' || isOnePieceDress(g))
  return { outdoorClo,indoorClo,removable,hasBottom }
}

// Material advisories are qualitative. The thermal cache is independent of
// texture and never applies a guessed wet-clothing insulation multiplier.
export function climateRows(city:ChinaCityProfile, bias:number) {
  const cache = new Map<string,ReturnType<typeof scoreClimate>[]>()
  const contexts = city.cells.map(cell=>conditions(city,cell.id,bias))
  return (items:readonly FiveDimGarment[])=>{
    const state = insulation(items)
    const key = [state.outdoorClo,state.indoorClo,+state.removable,+state.hasBottom].join('/')
    let row = cache.get(key)
    if (!row) {
      row = contexts.map(c=>scoreClimate(state,c))
      cache.set(key,row)
    }
    return row
  }
}

function scoreClimate({ outdoorClo,indoorClo,removable,hasBottom }:ReturnType<typeof insulation>,
  {winter,window,heating,cold,roomShift}:ReturnType<typeof conditions>) {
  const delta = deviation(outdoorClo,window,winter)
  const warnings:string[] = []
  let score = Math.exp(-.5 * delta ** 2)
  if (cold && !hasBottom) {
    score *= .15
    warnings.push('腿部保暖不足，请补上长裤或保暖下装')
  } else if (Math.abs(delta)>1) warnings.push(delta>0 ? '这套在当前温区偏热，建议减薄一层' : '室外保暖不足，建议加防风外层')
  let peelable = true
  if (winter && heating !== null) {
    peelable = removable && indoorClo>=.35+roomShift && indoorClo<=.85+roomShift
    if (!peelable) {
      score *= .035
      warnings.push(heating + '°C 暖气房' + (!removable ? '缺少可脱卸外层或独立内搭'
        : indoorClo > .85+roomShift ? '脱外套后内层仍过厚，套头毛衣或卫衣建议换薄款' : '脱外套后内搭偏薄'))
    }
  }
  return { score, outdoorClo, indoorClo, peelable, warnings, comfortable:peelable && Math.abs(delta)<=1 && (!cold || hasBottom) }
}

export const compactWool = /双面呢|精纺呢|麦尔登呢|双面羊毛呢|精纺羊毛呢/
export const loftyPile = /羊羔毛|羊羔绒|泰迪绒|马海毛|粗花呢|摇粒绒|珊瑚绒|粗棒针|面包服/
const balancedFabric = compactWool.source + '|棉|麻|丹宁|牛仔|哑光|精纺|斜纹|挺括'
export const textures = {
  smooth: /光面|丝滑|真丝|缎|皮革|尼龙|醋酸|防风|速干|丝质|光泽/,
  fuzzy: new RegExp(loftyPile.source + '|毛绒|摇粒|磨毛|(?<!羽)绒|毛呢|羊毛'),
  balanced: new RegExp(balancedFabric + '|针织'),
}
export const fits = {
  slim: /修身|紧身|贴身|收腰|合体|内紧/, relaxed: /宽松|阔腿|廓形|松弛|落肩|oversize|外松|宽版/i,
  regular: /合身|常规版|正肩|直筒|标准版|合身剪裁/,
}
export const lengths = {
  cropped: /短款|短版|露腰|露脐|超短|上短|截短|及腰/,
  mid_long: /中长|遮胯|盖臀|过臀|及膝|过膝/, long: /(?<!中)长款|及踝|拖地|长裤|长裙|下长|九分|及地/,
  regular: /常规长|标准长|齐胯|齐臀|常规款/,
}
const styles = ['巴恩风','Gorpcore','摩卡慕斯','安可拉红','静奢','通勤','老钱','知识分子','机能','山系','Clean Fit','松弛','复古','街头','工装','极简','美拉德','学院','法式','新中式','轻户外','叠穿','多巴胺','芭蕾']

type Hints = Partial<Pick<LocalTrendPack, 'colorBoosts' | 'fitBoosts' | 'lengthBoosts' | 'textureBoosts'>>
const styleHints: readonly [RegExp, string, Hints][] = [
  [/老钱|静奢/, '静奢', { colorBoosts: { camel_brown: .34, beige_oat: .32, navy: .22, bright_accent: -.2 } }],
  [/日杂|日系/, '日杂', { colorBoosts: { beige_oat: .24, olive_khaki: .2 }, fitBoosts: { relaxed: .28 } }],
  [/韩系|韩式/, '韩系', { colorBoosts: { gray: .24, beige_oat: .22 }, fitBoosts: { relaxed: .28 } }],
  [/美式(?:休闲|复古)?|常春藤|\bIvy\b/i, '美式', {
    colorBoosts: { denim_blue: .3, navy: .26, olive_khaki: .22, burgundy_red: .16 },
    // 棉卫衣、丹宁和工装斜纹都归入均衡肌理。
    fitBoosts: { relaxed: .26, regular: .18, slim: -.1 }, textureBoosts: { balanced: .22 },
  }],
  [/慵懒法式|法式/, '法式', {
    colorBoosts: { beige_oat: .28, burgundy_red: .22, navy: .2 },
    textureBoosts: { balanced: .22, smooth: .18 }, fitBoosts: { regular: .16 },
  }],
  [/复古港风|港风/, '港风', {
    colorBoosts: { black: .28, burgundy_red: .22, denim_blue: .24 },
    fitBoosts: { relaxed: .24 }, lengthBoosts: { cropped: .16 },
  }],
  [/山系|轻户外|户外|露营|\bGorpcore\b/i, '山系', {
    colorBoosts: { olive_khaki: .3, black: .2 }, fitBoosts: { relaxed: .26 },
    textureBoosts: { balanced: .2, smooth: .18 },
  }],
  [/街头|嘻哈|潮流|潮酷/, '街头', {
    colorBoosts: { black: .28, gray: .22, bright_accent: .1 }, fitBoosts: { relaxed: .3 },
  }],
  [/工装|巴恩风|阿美咔叽/, '工装', {
    colorBoosts: { olive_khaki: .3, camel_brown: .26, denim_blue: .24, navy: .2 },
    fitBoosts: { relaxed: .32, slim: -.18 }, textureBoosts: { balanced: .28 },
  }],
  [/休闲运动|运动|\bAthleisure\b/i, '运动', {
    colorBoosts: { gray: .26, black: .22, navy: .2 },
    fitBoosts: { relaxed: .26, regular: .16 }, textureBoosts: { smooth: .18 },
  }],
  [/通勤|利落|干练|知性/, '利落', { colorBoosts: { gray: .2, navy: .24 }, textureBoosts: { balanced: .24 }, fitBoosts: { regular: .2 } }],
  [/耐脏|显瘦|深色/, '深色', { colorBoosts: { black: .32, navy: .3, gray: .22, white: -.22 } }],
  [/低调|低饱和|素雅|极简/, '低调', { colorBoosts: { bright_accent: -.3 } }],
  [/显高|小个子|高腰/, '显高', { lengthBoosts: { cropped: .35 } }],
  [/温柔|柔和|软糯/, '温柔', { colorBoosts: { pastel_soft: .3, beige_oat: .28 }, textureBoosts: { fuzzy: .25 } }],
  [/酷感|酷帅|酷一点|酷酷|酷飒|帅气/, '酷感', { colorBoosts: { black: .34, gray: .28 }, textureBoosts: { smooth: .24 } }],
  [/学院|知识分子/, '学院', { colorBoosts: { navy: .3, burgundy_red: .25, camel_brown: .2 }, textureBoosts: { fuzzy: .2 } }],
  [/好脱穿|好穿脱|方便穿脱|叠穿/, '叠穿', { fitBoosts: { relaxed: .24 }, lengthBoosts: { regular: .2 } }],
]

const palette = {
  ...colors,
  white: new RegExp('(?<!奶油)(?:' + colors.white.source + ')'),
  bright_accent: new RegExp('(?<!酒)(?:' + colors.bright_accent.source + ')|(?<!漂)亮|鲜艳|艳丽?|多巴胺'),
}
const fabric = {
  fuzzy: new RegExp(textures.fuzzy.source + '|毛茸茸|针织|软糯'),
  balanced: new RegExp(balancedFabric + '|垂顺|垂感|硬挺|耐磨'),
  smooth: textures.smooth,
}
const negative = /(?:不要|不想要?|不喜欢|不爱|不穿|别|避开|避免|拒绝|少用|不)(?:太过?|那么|很|过于|特别|偏|用|穿|选|显得|\s)*$/
function boosts<K extends string>(text: string, patterns: Record<K,RegExp>, explicit: number) {
  const scores: Partial<Record<K,number>> = {}
  for (const k of Object.keys(patterns) as K[]) {
    const pattern = patterns[k]
    for (const match of text.matchAll(new RegExp(pattern.source, pattern.flags + 'g'))) {
      scores[k] = negative.test(text.slice(0,match.index)) ? -.35 : explicit
    }
  }
  return scores
}

// Legacy trend imports use unit keyword hits. Personal preferences use the same scale as the gateway.
export function compileTrendTextToPack(rawText: string, region = '全国', season = '四季', mode: 'trend' | 'preference' = 'trend'): LocalTrendPack {
  const explicit = mode === 'preference' ? .4 : 1
  const summary = rawText.normalize('NFKC').replace(/\s+/g,' ').trim()
  const text = summary.replace(/clean\s*fit/ig, 'Clean Fit')
  let hash = 0
  for (const ch of [region, season, text].join('|')) hash = (Math.imul(31, hash) + ch.charCodeAt(0)) >>> 0
  const tags = new Set(styles.filter(s => text.includes(s) && !negative.test(text.slice(0, text.indexOf(s)))))
  const matched = styleHints.filter(([pattern]) => {
    const match = pattern.exec(text)
    return match && !negative.test(text.slice(0, match.index))
  })
  const workwear = matched.find(([, tag]) => tag === '工装')?.[2]
  const hints: Required<Hints> = { colorBoosts: {}, textureBoosts: {}, fitBoosts: {}, lengthBoosts: {} }
  for (const [, tag, suggestion] of matched) {
    tags.add(tag)
    if (workwear && tag === '美式') continue
    for (const key of Object.keys(suggestion) as (keyof Hints)[]) {
      Object.assign(hints[key], suggestion[key])
    }
  }
  // Prefer a specific cut over generic associations, retaining negative weights.
  const explicitFits = boosts(text, fits, explicit)
  const inferredFits = Object.entries(workwear?.fitBoosts ?? hints.fitBoosts)
  const hasExplicitFit = Object.values(explicitFits).some(weight => weight > 0)
  const strongest = Math.max(...inferredFits.map(([, weight]) => weight))
  const fitBoosts = Object.fromEntries(inferredFits.filter(([, weight]) =>
    weight < 0 || (!hasExplicitFit && (matched.length < 2 || weight === strongest))))
  // Explicit words, including negated ones, override inferred associations.
  return {
    id: (mode === 'preference' ? 'trend_custom_local_' : 'local-') + hash.toString(36),
    region, season, updatedAt: '2026-12-01', summary,
    colorBoosts: { ...hints.colorBoosts, ...boosts(text, palette, explicit) },
    textureBoosts: { ...(workwear?.textureBoosts ?? hints.textureBoosts), ...boosts(text, fabric, explicit) },
    fitBoosts: { ...fitBoosts, ...explicitFits },
    lengthBoosts: { ...hints.lengthBoosts, ...boosts(text, lengths, explicit) },
    styleTags: [...tags].slice(0, 8),
  }
}

// Evidence and provenance are recorded in the solver log. City pairings and
// relative weights are editorial mappings to the frozen palette, not sales data.
type Edit = Omit<LocalTrendPack,'updatedAt'|'season'> & { season?:string }
function collection(edit:Edit):LocalTrendPack {
  return { updatedAt:'2026-12-29', season:'2026/27 秋冬', ...edit }
}

const barn = collection({
  id:'aw26-barn', region:'成都 / 川渝',
  summary:'巴恩风复古混搭与松弛叠穿。橄榄绿防风工装外套搭摩卡棕细针织，水洗丹宁露出一截裤脚。',
  styleTags:['巴恩风','复古混搭','松弛叠穿','工装','灯芯绒','斜纹丹宁'],
  colorBoosts:{ olive_khaki:1, camel_brown:.94, denim_blue:.86, beige_oat:.64 },
  textureBoosts:{ balanced:1, smooth:.78, fuzzy:.32 }, fitBoosts:{ relaxed:1, regular:.76 }, lengthBoosts:{ regular:1, mid_long:.85, cropped:.65 },
})
const commute = collection({
  id:'aw26-tailored', region:'上海 / 沪杭',
  summary:'静奢老钱通勤。中长双面呢包住醋酸衬衣，燕麦与藏青分出层次，湿冷天加一层可脱的防风壳。',
  styleTags:['静奢','老钱','通勤','双面呢','醋酸','精纺'],
  colorBoosts:{ navy:1, beige_oat:1, gray:.42, camel_brown:.35 },
  textureBoosts:{ smooth:.9, balanced:1 }, fitBoosts:{ regular:1, slim:.25 }, lengthBoosts:{ regular:1, mid_long:.72 },
})
const heating = collection({
  id:'aw26-modular', region:'北京 / 华北',
  summary:'智感知识分子与机能暖冬。炭灰轻量羽绒罩住薄针织，进暖气房脱去外层，海王星冷调绿只作点缀。',
  styleTags:['知识分子','机能暖冬','可脱卸','轻量绗缝','精梳','冷调蓝绿'],
  colorBoosts:{ gray:1, navy:.95, olive_khaki:.48, black:.32 },
  textureBoosts:{ smooth:1, balanced:.45 }, fitBoosts:{ relaxed:1, regular:.4 }, lengthBoosts:{ mid_long:1, regular:.32 },
})
const clean = collection({
  id:'ss27-air', region:'广深 / 华南', season:'2027 早春至长夏',
  summary:'呼吸感 Clean Fit 轻薄层叠。米白短衫搭浅蓝长裤，用一件透气衬衫应对室内外温差。',
  styleTags:['Clean Fit','呼吸感','轻薄层叠','棉麻','速干','短上长下'],
  colorBoosts:{ white:1, beige_oat:.97, pastel_soft:.9, denim_blue:.4 },
  textureBoosts:{ balanced:1, smooth:.92 }, fitBoosts:{ relaxed:1, regular:.44 }, lengthBoosts:{ cropped:1, regular:.35 },
})
const mocha = collection({
  id:'aw26-mocha-ancora', region:'全国秋冬主推',
  summary:'摩卡慕斯与安可拉红质感碰撞。用摩卡棕毛呢延续暖中性色调，露出一小块酒红缎面或皮革。',
  styleTags:['摩卡慕斯','安可拉红','美拉德','异材质','缎面','皮革'],
  colorBoosts:{ camel_brown:1, burgundy_red:.98, beige_oat:.63, black:.36 },
  textureBoosts:{ smooth:1, balanced:.84, fuzzy:.52 }, fitBoosts:{ regular:1, relaxed:.58 }, lengthBoosts:{ mid_long:1, long:.7 },
})
const gorpcore = collection({
  id:'ss27-gorpcore', region:'全国早春前瞻', season:'2027 早春',
  summary:'都市轻户外 Gorpcore 防风混搭。草甸绿轻壳配泥土棕长裤，耀光蓝或能量橙只选一个亮点。',
  styleTags:['Gorpcore','都市轻户外','防风','轻壳','草甸绿','耀光蓝'],
  colorBoosts:{ olive_khaki:1, bright_accent:.78, camel_brown:.72, denim_blue:.5 },
  textureBoosts:{ smooth:1, balanced:.68 }, fitBoosts:{ relaxed:1, regular:.72 }, lengthBoosts:{ regular:1, cropped:.8 },
})
const dry = collection({
  id:'aw26-earth', region:'西安 / 西北',
  summary:'干冷街区的大地色叠穿。驼色防风长外套配卡其直筒裤，用象牙白打底提亮领口。',
  styleTags:['大地色','防风','叠穿','精纺呢','干燥通勤'],
  colorBoosts:{ camel_brown:1, olive_khaki:.85, beige_oat:.82, white:.5 },
  textureBoosts:{ balanced:1, smooth:.87 }, fitBoosts:{ regular:1, relaxed:.7 }, lengthBoosts:{ mid_long:1, long:.78 },
})
const plateau = collection({
  id:'ss27-plateau', region:'昆明 / 云南', season:'2027 早春',
  summary:'高原暖阳下的轻针织。薄开衫搭草甸绿下装，粉色或蜡纸白内衫露出领口，早晚加短夹克。',
  styleTags:['轻针织','高原日常','短夹克','草甸绿','蜡纸白','柔和粉彩'],
  colorBoosts:{ pastel_soft:1, olive_khaki:.82, white:.79, beige_oat:.62 },
  textureBoosts:{ balanced:1, smooth:.63 }, fitBoosts:{ regular:1, relaxed:.7 }, lengthBoosts:{ cropped:1, regular:.91 },
})
export const DEFAULT_TREND_PACKS:readonly LocalTrendPack[] = [barn,commute,heating,clean,mocha,gorpcore,dry,plateau]

const localPacks = new Map<string,LocalTrendPack>([
  ['成都',barn],['重庆',barn],['昆明',plateau],['上海',commute],['杭州',commute],['武汉',commute],
  ['北京',heating],['哈尔滨',heating],['天津',heating],['广州',clean],['深圳',clean],['西安',dry],
])
const zonePacks:Record<ChinaClimateZone,LocalTrendPack> = {
  north_heating:heating, jiangnan_humid_cold:commute, south_warm:clean, southwest_mild:barn, northwest_dry:dry,
}
export function getDefaultTrendPack(city:string | ChinaCityProfile):LocalTrendPack {
  const name = typeof city==='string' ? city : city.city
  for (const [key,pack] of localPacks) if (name.includes(key)) return pack
  return typeof city==='string' ? mocha : zonePacks[city.zone]
}
