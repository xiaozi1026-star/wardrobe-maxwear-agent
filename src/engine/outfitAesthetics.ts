import type { ChinaCityProfile, FiveDimGarment, LocalTrendPack } from './types.ts'
import {
  resolveClimate,
  type ExtremeScenario,
  type PersonalConstraints,
  type SeasonKey,
} from './chinaCitiesCatalog.ts'
import {
  climateRows,
  evaluateManipulatedStageClimate,
  type ThermalComfortState,
} from './chinaClimateAndTrends.ts'
import { hasSleeves, isExcluded, prepareOutfit, swatch, trendAffinity } from './compatibility.ts'
import {
  isOnePieceDress,
  normalizeHeightBand,
  normalizeShapeFocuses,
  resolveGarmentPattern,
  type GarmentPattern,
  type HeightBand,
  type ShapeFocus,
  type ShapeFocusId,
} from './garmentExtensions.ts'
import { beforePurchaseWardrobe } from './incrementLedger.ts'
import { warningFactor } from './layerFit.ts'
import { makeSlots, visitOutfits } from './outfitEnumeration.ts'
import { getStyleCapsule } from './styleCapsules.ts'
import { scoreOutfitAesthetic } from './aestheticRanker.ts'

export interface AestheticScoreBreakdown {
  readonly total: number
  readonly patternBalance: number
  readonly colorToneHarmony: number
  readonly bodyProportion: number
  readonly formalityTexture: number
  readonly styleAffinity: number
  readonly tagsZh: readonly string[]
  readonly gentleTipZh: string | null
}

export interface RankedOutfitOption {
  readonly key: string
  readonly itemIds: readonly string[]
  readonly items: readonly FiveDimGarment[]
  readonly anchorId: string
  readonly recipe: string
  readonly aesthetic: AestheticScoreBreakdown
  readonly finalRankScore: number
  readonly coveredSeasons: readonly SeasonKey[]
  readonly stageThermalState: ThermalComfortState
  readonly stageComfortable: boolean
  readonly stageClimateBadgeZh: string
  readonly needsIndoorPeel: boolean
}

export interface AnchoredOutfitRankContext {
  readonly constraints: PersonalConstraints
  readonly trendPack?: LocalTrendPack
  readonly stageCityProfile?: ChinaCityProfile
  readonly activeSeason?: SeasonKey
  readonly isIndoor?: boolean
  readonly stageThermalBias?: -1 | 0 | 1
  readonly extremeScenario?: ExtremeScenario
}

export interface AnchoredOutfitRankingResult {
  readonly anchorId: string
  readonly totalQualifiedCount: number
  readonly qualifiedPartnerIds: readonly string[]
  readonly outfits: readonly RankedOutfitOption[]
  readonly elapsedMs: number
}

const WARM_COLORS = new Set(['beige_oat', 'camel_brown', 'olive_khaki', 'burgundy_red'])
const COOL_COLORS = new Set(['navy', 'denim_blue', 'gray', 'pastel_soft'])
const NEUTRAL_ANCHORS = new Set(['black', 'white', 'gray', 'beige_oat'])

function inferFormality(g: FiveDimGarment): number {
  const hay = `${g.name} ${g.family}`
  if (/卫裤|慢跑裤|运动裤|瑜伽裤|连帽卫衣|卫衣|短裤|热裤|抓绒|摇粒绒|冲锋衣/.test(hay)) return 0
  if (/西装|西服|西裤|双面呢|大衣|风衣|醋酸|真丝|铅笔裤|直身裙|马甲|衬衫|衬衣|连衣裙|茶歇裙|衬衫裙/.test(hay)) {
    return 2
  }
  return 1
}

function isBulkyKnit(g: FiveDimGarment): boolean {
  return (
    g.texture === 'fuzzy' &&
    (g.thickness === 'thick' || g.fit === 'relaxed') &&
    /毛衣|针织|羊羔|摇粒|粗针|绞花|马海毛|粗花呢|面包服/.test(`${g.name} ${g.family}`)
  )
}

function isStructuredShoulderTop(g: FiveDimGarment): boolean {
  const hay = `${g.name} ${g.family}`
  return /西装|西服|衬衫|衬衣|风衣|夹克|牛仔外套|皮衣|棒球|冲锋衣|连帽|卫衣|正肩|polo/i.test(hay)
}

function isOpenNeckOrVLineTop(g: FiveDimGarment): boolean {
  const hay = `${g.name} ${g.family}`
  return /V\s*领|开衫|衬衫|衬衣|西装|西服|风衣|大衣|吊带|背心|方领|茶歇裙|polo/i.test(hay)
}

function isHighClosedNeckTop(g: FiveDimGarment): boolean {
  const hay = `${g.name} ${g.family}`
  return /高领|半高领|堆堆领|turtleneck/i.test(hay)
}

function isFlaredOrCleanBottom(g: FiveDimGarment): boolean {
  if (!g.roles.includes('bottom')) return false
  if (g.bottomSubType === 'skirt') {
    return g.fit !== 'slim' || /A字|百褶|伞裙|直筒|迷笛/i.test(g.name)
  }
  return g.fit === 'relaxed' || g.fit === 'regular' || /直筒|阔腿|锥形/.test(g.name)
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

/**
 * Chinese Everyday Aesthetics 4-Law Soft Scorer (strictly soft ranking among
 * physically & climatically qualified outfits — NEVER excludes or blocks!).
 */
export function scoreChineseEverydayAesthetics(
  items: readonly FiveDimGarment[],
  opts: {
    heightBand?: HeightBand
    shapeFocus?: ShapeFocus | readonly ShapeFocus[]
    shapeFocuses?: readonly ShapeFocusId[]
    trendPack?: LocalTrendPack
  } = {},
): AestheticScoreBreakdown {
  const heightBand = normalizeHeightBand(opts.heightBand)
  const activeFocuses = normalizeShapeFocuses(opts.shapeFocuses, opts.shapeFocus)
  const tags: string[] = []
  let gentleTipZh: string | null = null

  const dress = items.find(isOnePieceDress)
  const bottom = items.find((g) => g.roles.includes('bottom'))
  const tops = items.filter((g) => !g.roles.includes('bottom'))
  const outer = tops.find((g) => g.roles.includes('outer'))
  const mid = tops.find((g) => g.roles.includes('mid') && g !== outer)
  const inner = tops.find((g) => g.roles.includes('inner') && g !== outer && g !== mid)
  const mainTop = outer ?? mid ?? inner ?? tops[0]

  // 1) 繁简平衡 (Pattern Balance)
  const patterns: GarmentPattern[] = items.map(resolveGarmentPattern)
  const nonSolidCount = patterns.filter((p) => p !== 'solid').length
  let patternBalance = 0.88
  if (nonSolidCount === 1) {
    patternBalance = 1.0
    tags.push('繁简平衡')
  } else if (nonSolidCount === 2) {
    patternBalance = 0.44
    gentleTipZh ??= '两件图案单品叠穿较抢眼，可优先选纯色单品过渡'
  } else if (nonSolidCount >= 3) {
    patternBalance = 0.24
    gentleTipZh ??= '全身多件图案较繁复，留一件纯色基础款更耐看'
  }

  // 2) 不过三色与冷暖同调 (Max-3-Color & Warm/Cool Tone Harmony)
  const colorClusters = new Set(items.map((g) => g.color))
  let vividCount = 0
  let warmCount = 0
  let coolCount = 0
  let nonNeutralCount = 0
  for (const g of items) {
    const sw = swatch(g)
    if (g.color === 'bright_accent' || sw.c > 0.145) vividCount++
    if (!NEUTRAL_ANCHORS.has(g.color)) nonNeutralCount++
    if (WARM_COLORS.has(g.color)) warmCount++
    if (COOL_COLORS.has(g.color)) coolCount++
  }
  let colorToneHarmony = 0.82
  if (colorClusters.size <= 3 && vividCount <= 1) {
    colorToneHarmony += 0.1
    if (
      nonNeutralCount === 0 ||
      (warmCount > 0 && coolCount === 0) ||
      (coolCount > 0 && warmCount === 0)
    ) {
      colorToneHarmony += 0.08
      tags.push(warmCount > 0 && coolCount === 0 ? '暖调顺色' : '不过三色')
    } else {
      tags.push('不过三色')
    }
  } else {
    if (colorClusters.size > 3) colorToneHarmony -= 0.24
    if (vividCount >= 2) colorToneHarmony -= 0.3
    gentleTipZh ??= '全身色彩重点较多，收束到三色以内更清爽'
  }
  colorToneHarmony = clamp01(colorToneHarmony)

  // 3) 国标 GB/T 1335 身高比例美学 + 8 维正交视错觉身形修饰
  let bodyProportion = 0.78
  const outerLooseInnerSlim = Boolean(
    outer?.fit === 'relaxed' && (inner?.fit === 'slim' || (mid && mid.fit !== 'relaxed')),
  )
  const innerBase = inner ?? mid ?? mainTop
  const shortTopLongBottom = Boolean(
    !dress &&
      (mainTop?.length === 'cropped' || (!outer && mainTop?.length === 'regular')) &&
      (bottom?.length === 'long' || bottom?.length === 'mid_long'),
  )
  const openLongOuterShortInner = Boolean(
    outer &&
      (outer.length === 'mid_long' || outer.length === 'long') &&
      ((inner && (inner.length === 'cropped' || inner.length === 'regular')) ||
        (mid && mid.length === 'cropped')),
  )
  const verticalSameTone = Boolean(
    dress ||
      (innerBase &&
        bottom &&
        (innerBase.color === bottom.color ||
          Math.abs(swatch(innerBase).l - swatch(bottom).l) <= 0.16)),
  )
  const fitContrast = Boolean(mainTop && bottom && mainTop.fit !== bottom.fit)
  const doubleLongLoose = Boolean(
    !dress &&
      (mainTop?.length === 'long' || mainTop?.length === 'mid_long') &&
      mainTop.fit === 'relaxed' &&
      bottom?.fit === 'relaxed' &&
      bottom.length === 'long' &&
      !openLongOuterShortInner,
  )

  if (dress) {
    bodyProportion += 0.11
    tags.push('一体收腰')
  } else if (outerLooseInnerSlim) {
    bodyProportion += 0.12
    tags.push('外松内紧')
  } else if (shortTopLongBottom) {
    bodyProportion += 0.1
    tags.push('比例利落')
  } else if (fitContrast) {
    bodyProportion += 0.08
  }

  // GB/T 1335 4-tier soft proportion preference
  if (heightBand === 'lte_157') {
    if ((mainTop?.length === 'cropped' || (!outer && mainTop?.length === 'regular')) && bottom?.length === 'long') {
      bodyProportion += 0.16
      if (!tags.includes('比例利落')) tags.push('高腰比例')
    } else if (openLongOuterShortInner) {
      bodyProportion += 0.11
      tags.push('纵向引导')
    }
    if (verticalSameTone) {
      bodyProportion += 0.07
    }
    if (
      !dress &&
      (mainTop?.length === 'long' || mainTop?.length === 'mid_long') &&
      mainTop.fit === 'relaxed' &&
      bottom?.fit === 'relaxed' &&
      bottom.length === 'long'
    ) {
      bodyProportion -= 0.32
      gentleTipZh = '长款宽松上装叠搭宽长下装较易压身高重心，选短款上衣或敞怀露高腰线更利落'
    }
  } else if (heightBand === '158_167') {
    if (shortTopLongBottom || fitContrast || outerLooseInnerSlim) bodyProportion += 0.08
    if (doubleLongLoose) bodyProportion -= 0.1
  } else if (heightBand === '168_177') {
    if (shortTopLongBottom || fitContrast || outerLooseInnerSlim) bodyProportion += 0.06
    if (mainTop?.length === 'mid_long' || mainTop?.length === 'long' || dress) {
      bodyProportion += 0.08
      if (!tags.includes('比例利落')) tags.push('舒展合度')
    }
  } else if (heightBand === 'gte_178') {
    if (mainTop?.length === 'mid_long' || mainTop?.length === 'long') {
      bodyProportion += 0.14
      if (!tags.includes('比例利落')) tags.push('垂坠大气')
    }
    if (tops.length >= 2) {
      bodyProportion += 0.07
    }
    const hasColorBlock = Boolean(
      mainTop &&
        bottom &&
        mainTop.color !== bottom.color &&
        Math.abs(swatch(mainTop).l - swatch(bottom).l) >= 0.2,
    )
    if (hasColorBlock) {
      bodyProportion += 0.07
      tags.push('层次分割')
    }
    if (tops.length === 1 && mainTop?.length === 'cropped' && (!bottom || bottom.length === 'cropped')) {
      bodyProportion -= 0.18
      gentleTipZh = '超短单薄组合纵向留白较多，尝试中长款外搭或上下撞色更有层次感'
    }
  }

  // 8-Dimensional Orthogonal Visual-Illusion Body Modifiers (multi-select additive, clamped safely)
  for (const focus of activeFocuses) {
    if (focus === 'leg_lengthen') {
      if (
        (mainTop?.length === 'cropped' && (bottom?.length === 'long' || bottom?.length === 'mid_long')) ||
        (openLongOuterShortInner && bottom?.length === 'long')
      ) {
        bodyProportion += 0.15
        tags.push('拉长腿线')
      } else if (shortTopLongBottom || dress) {
        bodyProportion += 0.09
        tags.push('拉长腿线')
      }
      if (verticalSameTone) bodyProportion += 0.05
      if (!dress && !outer && (mainTop?.length === 'long' || mainTop?.length === 'mid_long')) {
        bodyProportion -= 0.22
        gentleTipZh ??= '中长上衣单穿易模糊高腰线，优先短上衣或下装顺色延伸腿长'
      }
    } else if (focus === 'broad_shoulder') {
      if (tops.filter(isBulkyKnit).length >= 2 || (outer && isBulkyKnit(outer)) || (tops.length === 1 && mainTop && isHighClosedNeckTop(mainTop) && mainTop.thickness === 'thick')) {
        bodyProportion -= 0.26
        gentleTipZh = '粗针蓬松或厚高领较增加肩背量感，V 领开衫或垂顺外层更轻盈'
      } else if (
        tops.some((t) => /开衫|V\s*领/i.test(`${t.name} ${t.family}`)) ||
        mainTop?.texture === 'smooth' ||
        mainTop?.texture === 'balanced'
      ) {
        bodyProportion += 0.13
        tags.push('舒展肩背')
      }
    } else if (focus === 'narrow_shoulder') {
      const hasStructure = tops.some(isStructuredShoulderTop)
      const hasHorizontalStripeTop = tops.some((t) => resolveGarmentPattern(t) === 'stripe')
      if (hasStructure || hasHorizontalStripeTop) {
        bodyProportion += 0.16
        tags.push('挺括肩线')
      } else if (
        tops.length === 1 &&
        !outer &&
        (mainTop?.fit === 'slim' || /吊带|背心|打底/i.test(`${mainTop?.name ?? ''} ${mainTop?.family ?? ''}`))
      ) {
        bodyProportion -= 0.22
        gentleTipZh ??= '软贴单穿较难撑起肩线，优先正肩西装、夹克、挺括衬衫或连帽卫衣'
      }
    } else if (focus === 'neck_elongate') {
      const hasHighNeck = tops.some(isHighClosedNeckTop)
      const hasOpenV = Boolean(outer) || tops.some(isOpenNeckOrVLineTop)
      if (hasHighNeck && !outer) {
        bodyProportion -= 0.24
        gentleTipZh ??= '高领单穿颈部留白较少，V 领开衫、翻领衬衫或敞怀外套更延伸颈线'
      } else if (hasOpenV && !hasHighNeck) {
        bodyProportion += 0.14
        tags.push('颈部留白')
      }
    } else if (focus === 'arm_line') {
      const hasOuterOrCardigan = Boolean(
        outer || (mid && /开衫|衬衫|卫衣/.test(`${mid.name} ${mid.family}`)),
      )
      const exposedSleeveless =
        !hasOuterOrCardigan && tops.every((t) => !hasSleeves(t))
      const tightSoloSleeve =
        !hasOuterOrCardigan && tops.length === 1 && mainTop?.fit === 'slim'
      if (exposedSleeveless || tightSoloSleeve) {
        bodyProportion -= 0.24
        gentleTipZh ??= '无袖或紧身窄袖单穿较凸显手臂轮廓，搭微宽松袖管或薄外搭更修饰'
      } else if (hasOuterOrCardigan || (mainTop && hasSleeves(mainTop) && mainTop.fit !== 'slim')) {
        bodyProportion += 0.13
        tags.push('修饰手臂')
      }
    } else if (focus === 'waist_abdomen') {
      if (outer || (mid && mid.fit !== 'slim') || dress || (mainTop && mainTop.fit !== 'slim' && mainTop.length !== 'cropped')) {
        bodyProportion += 0.12
        tags.push('柔和腰腹')
      } else if (tops.length === 1 && mainTop?.fit === 'slim') {
        bodyProportion -= 0.24
        gentleTipZh = '贴身单穿较勾勒腰腹线条，选 H 型微宽松上装或敞怀外搭更从容'
      }
    } else if (focus === 'hip_thigh') {
      if (dress || (bottom && (isFlaredOrCleanBottom(bottom) || mainTop?.length === 'mid_long'))) {
        bodyProportion += 0.14
        tags.push('平衡臀胯')
      }
      if (
        bottom &&
        bottom.fit === 'slim' &&
        (swatch(bottom).l > 0.65 || !outer || outer.length === 'cropped')
      ) {
        bodyProportion -= 0.26
        gentleTipZh = '紧身下装较凸显臀胯轮廓，高腰阔腿裤、直筒裤或 A 字裙更舒展'
      }
    } else if (focus === 'calf_line') {
      const coversCalf = Boolean(
        (dress && (dress.length === 'mid_long' || dress.length === 'long')) ||
          (bottom &&
            ((bottom.bottomSubType === 'pants' && bottom.length === 'long' && bottom.fit !== 'slim') ||
              (bottom.bottomSubType === 'skirt' &&
                (bottom.length === 'mid_long' || bottom.length === 'long')))),
      )
      const exposesCalf = Boolean(
        bottom &&
          (bottom.bottomSubType === 'shorts' ||
            bottom.length === 'cropped' ||
            (bottom.bottomSubType === 'pants' && bottom.fit === 'slim')),
      )
      if (coversCalf) {
        bodyProportion += 0.14
        tags.push('延伸下肢')
      } else if (exposesCalf) {
        bodyProportion -= 0.24
        gentleTipZh ??= '短裤或紧身小脚裤较暴露小腿线条，垂感长直筒裤、阔腿裤或过膝长裙更修饰'
      }
    }
  }
  bodyProportion = clamp01(bodyProportion)

  // 4) 正式度与质感协调 (Formality & Texture Cohesion)
  const formalities = items.map(inferFormality)
  const formalitySpread = Math.max(...formalities) - Math.min(...formalities)
  let formalityTexture = 0.84
  if (formalitySpread >= 2) {
    formalityTexture -= 0.32
    gentleTipZh ??= '正式通勤外套与运动休闲单品风格跨度较大'
  } else if (formalitySpread === 0) {
    formalityTexture += 0.1
    tags.push('质感协调')
  }
  const hasSmooth = items.some((g) => g.texture === 'smooth')
  const hasFuzzy = items.some((g) => g.texture === 'fuzzy')
  const hasBalanced = items.some((g) => g.texture === 'balanced')
  if ((hasSmooth && hasFuzzy) || (hasSmooth && hasBalanced)) {
    formalityTexture += 0.06
  }
  formalityTexture = clamp01(formalityTexture)

  const styleAffinity =
    opts.trendPack && opts.trendPack.id !== 'neutral_all'
      ? items.reduce((s, g) => s + trendAffinity(g, opts.trendPack!), 0) / Math.max(1, items.length)
      : 0.5

  const baseAesthetic =
    0.26 * patternBalance +
    0.28 * colorToneHarmony +
    0.26 * bodyProportion +
    0.2 * formalityTexture
  const total =
    opts.trendPack && opts.trendPack.id !== 'neutral_all'
      ? 0.78 * baseAesthetic + 0.22 * styleAffinity
      : baseAesthetic

  return {
    total: Number(clamp01(total).toFixed(4)),
    patternBalance: Number(patternBalance.toFixed(3)),
    colorToneHarmony: Number(colorToneHarmony.toFixed(3)),
    bodyProportion: Number(bodyProportion.toFixed(3)),
    formalityTexture: Number(formalityTexture.toFixed(3)),
    styleAffinity: Number(styleAffinity.toFixed(3)),
    tagsZh: [...new Set(tags)].slice(0, 3),
    gentleTipZh,
  }
}

function buildStageClimateBadge(
  items: readonly FiveDimGarment[],
  stageCityProfile: ChinaCityProfile,
  activeSeason: SeasonKey,
  isIndoor: boolean,
  thermalBias: -1 | 0 | 1,
  extremeScenario: ExtremeScenario,
  coveredSeasons: readonly SeasonKey[],
): {
  stageThermalState: ThermalComfortState
  stageComfortable: boolean
  stageClimateBadgeZh: string
  needsIndoorPeel: boolean
} {
  const outdoorCtx = evaluateManipulatedStageClimate(
    items,
    stageCityProfile,
    activeSeason,
    false,
    thermalBias,
    extremeScenario,
  )
  const stageCtx = isIndoor
    ? evaluateManipulatedStageClimate(
        items,
        stageCityProfile,
        activeSeason,
        true,
        thermalBias,
        extremeScenario,
      )
    : outdoorCtx
  const hasOuter = items.some((g) => g.roles.includes('outer'))
  const needsIndoorPeel =
    activeSeason === 'winter' && stageCityProfile.indoorHeatingC !== null && hasOuter
  const activeTemp = isIndoor ? stageCtx.indoorTempC : stageCtx.outdoorTempC
  const sceneName = isIndoor
    ? stageCtx.hasCentralHeating && activeSeason === 'winter'
      ? `${stageCtx.indoorTempC}°C 暖气室内`
      : `${stageCtx.indoorTempC}°C 室内`
    : `${activeTemp}°C ${stageCtx.seasonLabelZh}${stageCtx.weatherLabelZh}`

  if (stageCtx.thermalState === 'comfortable') {
    if (!isIndoor && needsIndoorPeel) {
      return {
        stageThermalState: stageCtx.thermalState,
        stageComfortable: true,
        stageClimateBadgeZh: `适配当前 ${activeTemp}°C · 进 ${stageCityProfile.indoorHeatingC}°C 室内脱外套`,
        needsIndoorPeel: true,
      }
    }
    return {
      stageThermalState: stageCtx.thermalState,
      stageComfortable: true,
      stageClimateBadgeZh: `适配当前 ${sceneName}`,
      needsIndoorPeel,
    }
  }

  const seasonZh: Record<SeasonKey, string> = { winter: '冬季', transition: '春秋', summer: '夏季' }
  const suitedLabel = coveredSeasons.map((s) => seasonZh[s]).join('/')
  const diffHint =
    stageCtx.thermalState === 'freezing' || stageCtx.thermalState === 'cool'
      ? '当前偏冷'
      : '当前偏暖'
  return {
    stageThermalState: stageCtx.thermalState,
    stageComfortable: false,
    stageClimateBadgeZh: suitedLabel
      ? `适穿${suitedLabel}（${stageCityProfile.city} ${activeTemp}°C ${diffHint}）`
      : `${stageCityProfile.city} ${activeTemp}°C ${diffHint}`,
    needsIndoorPeel,
  }
}

const ROLE_SORT_ORDER: Readonly<Record<string, number>> = {
  bottom: 0,
  inner: 1,
  mid: 2,
  outer: 3,
}

/**
 * Unified same-source anchored outfit ranking engine.
 * Used identically for BOTH:
 *   1) Pre-purchase candidate + existing wardrobe (Fitting Studio)
 *   2) Owned garment + rest of wardrobe ("旧衣互搭" in Wardrobe Tab)
 *
 * Hard invariants:
 * - Anchor is strictly excluded from the partner pool (ZERO self-pairing).
 * - Outfits are strictly deduplicated by sorted item-ID set.
 * - Qualified set strictly matches solver physical/climate qualification;
 *   styleId, heightBand, shapeFocuses & pattern ONLY affect soft ranking order!
 */
export function rankAnchoredOutfits(
  anchor: FiveDimGarment,
  poolWardrobe: readonly FiveDimGarment[],
  context: AnchoredOutfitRankContext,
): AnchoredOutfitRankingResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const { constraints } = context
  const annualCity = resolveClimate(constraints)
  const stageCity = context.stageCityProfile ?? annualCity
  const activeSeason: SeasonKey = context.activeSeason ?? 'winter'
  const isIndoor = context.isIndoor ?? false
  const stageThermalBias = context.stageThermalBias ?? constraints.thermalBias
  const extremeScenario = context.extremeScenario ?? 'none'
  const trendPack = context.trendPack ?? getStyleCapsule(constraints.styleId)

  if (isExcluded(anchor, constraints)) {
    const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0
    return {
      anchorId: anchor.id,
      totalQualifiedCount: 0,
      qualifiedPartnerIds: [],
      outfits: [],
      elapsedMs,
    }
  }

  // Strictly remove anchor from partner pool so self-pairing is impossible
  const partners = beforePurchaseWardrobe(poolWardrobe, anchor)
  const slots = makeSlots(partners, constraints, trendPack, true)
  const rows = climateRows(annualCity, constraints.thermalBias)

  // Map deduplicated physical outfit key -> best role assignment & climate coverage
  const qualifiedMap = new Map<
    string,
    {
      items: FiveDimGarment[]
      recipe: string
      bestPhysicalScore: number
      rankPhysicalScore: number
      coveredSeasons: Set<SeasonKey>
    }
  >()
  const partnerIdSet = new Set<string>()

  visitOutfits(slots, anchor, (items, geometry) => {
    const prepared = prepareOutfit(items, constraints, trendPack, geometry)
    if (!prepared.formula || prepared.fit.kind === 'block' || !prepared.style) return
    if (prepared.fit.factor <= warningFactor || prepared.style <= 0.18) return

    const thermalRow = rows(items)
    let bestCellScore = 0
    let bestThermalScore = 0
    const seasons = new Set<SeasonKey>()
    for (let j = 0; j < annualCity.cells.length; j++) {
      const thermal = thermalRow[j]
      if (!thermal.peelable || !thermal.comfortable) continue
      const quality = prepared.style * thermal.score
      if (quality <= 0.001) continue
      const score = quality * prepared.fit.factor
      if (score > bestCellScore) {
        bestCellScore = score
        bestThermalScore = thermal.score
      }
      const cell = annualCity.cells[j] as { season?: SeasonKey; id: string }
      const s: SeasonKey =
        cell.season ??
        (cell.id.includes('winter')
          ? 'winter'
          : cell.id.includes('summer')
            ? 'summer'
            : 'transition')
      seasons.add(s)
    }

    if (bestCellScore <= 0) return

    const ids = items.map((g) => g.id)
    // Hard invariant check: must contain anchor and zero duplicates
    if (!ids.includes(anchor.id) || new Set(ids).size !== ids.length) return

    const key = JSON.stringify([...ids].sort())
    for (const id of ids) {
      if (id !== anchor.id) partnerIdSet.add(id)
    }

    const existing = qualifiedMap.get(key)
    if (existing) {
      for (const s of seasons) existing.coveredSeasons.add(s)
      if (bestCellScore <= existing.bestPhysicalScore) return
    }
    // Preserve the winning physical assignment and every eligibility threshold.
    // Only replace the learned term in the presentation score, with the original weights.
    const learned = scoreOutfitAesthetic(items, prepared.learned)
    const rankPhysicalScore =
      prepared.styleWithLearned(learned) * bestThermalScore * prepared.fit.factor
    qualifiedMap.set(key, {
      items: [...items].sort(
        (a, b) => (ROLE_SORT_ORDER[a.roles[0]] ?? 9) - (ROLE_SORT_ORDER[b.roles[0]] ?? 9),
      ),
      recipe: prepared.formula.name,
      bestPhysicalScore: bestCellScore,
      rankPhysicalScore,
      coveredSeasons: existing?.coveredSeasons ?? seasons,
    })
  })

  const outfits: RankedOutfitOption[] = []
  for (const [key, entry] of qualifiedMap.entries()) {
    const coveredSeasons = (['winter', 'transition', 'summer'] as const).filter((s) =>
      entry.coveredSeasons.has(s),
    )
    const aesthetic = scoreChineseEverydayAesthetics(entry.items, {
      heightBand: constraints.heightBand,
      shapeFocus: constraints.shapeFocus,
      shapeFocuses: constraints.shapeFocuses,
      trendPack,
    })
    const stageInfo = buildStageClimateBadge(
      entry.items,
      stageCity,
      activeSeason,
      isIndoor,
      stageThermalBias,
      extremeScenario,
      coveredSeasons,
    )
    // Soft ranking prioritizes aesthetic 4-laws + base physical/learned compatibility + slight boost for current stage season comfort
    const finalRankScore = Number(
      (
        0.54 * aesthetic.total +
        0.34 * Math.min(1, entry.rankPhysicalScore) +
        (stageInfo.stageComfortable ? 0.12 : 0)
      ).toFixed(5),
    )
    outfits.push({
      key,
      itemIds: entry.items.map((g) => g.id),
      items: entry.items,
      anchorId: anchor.id,
      recipe: entry.recipe,
      aesthetic,
      finalRankScore,
      coveredSeasons,
      ...stageInfo,
    })
  }

  outfits.sort((a, b) => b.finalRankScore - a.finalRankScore || (a.key < b.key ? -1 : 1))
  const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0

  return {
    anchorId: anchor.id,
    totalQualifiedCount: outfits.length,
    qualifiedPartnerIds: [...partnerIdSet].sort(),
    outfits,
    elapsedMs,
  }
}
