import { photoToPencilShader } from './photoToPencilShader.ts'
import imageCompression from 'browser-image-compression'
import { differenceCiede2000, formatHex, oklch, parse } from 'culori'
import type {
  BottomSubType,
  ColorFamily,
  FiveDimGarment,
  FitTier,
  LayerRole,
  LengthTier,
  TextureTier,
  ThicknessTier,
} from '../engine/types.ts'
import { isOnePieceDress, type GarmentPattern } from '../engine/index.ts'
import { COLOR_SWATCH_FALLBACK } from './labels.ts'

export type GarmentArchetype =
  | 'tee'
  | 'long_sleeve'
  | 'turtleneck'
  | 'shirt'
  | 'camisole'
  | 'tank'
  | 'polo'
  | 'dress'
  | 'knit_crew'
  | 'cardigan'
  | 'hoodie'
  | 'vest'
  | 'blazer'
  | 'trench'
  | 'puffer'
  | 'jacket'
  | 'straight_pants'
  | 'wide_pants'
  | 'shorts'
  | 'straight_skirt'
  | 'pleated_skirt'
  | 'skirt'

export interface OklchShadingPalette {
  base: string
  highlight: string
  sideShadow: string
  cavity: string
  stitch: string
  accentHardware: string
  isDark: boolean
  isVeryLight: boolean
}

export interface StructuralVisionFeatures {
  aspectRatio: number
  torsoLengthRatio: number
  flareRatio: number
  textureVariance: number
  foregroundCoverage: number
  centerPlacketVerticalEdgeScore: number
  centerSplitBgRatio: number
  neckNotchDepthRatio: number
  crotchSplitScore: number
  sleeveProtrusionRatio: number
}

export interface StructureClassification {
  inferredRoles: readonly LayerRole[]
  inferredBottomSubType?: BottomSubType
  inferredThickness: ThicknessTier
  inferredGarmentName: string
  inferredFamily: string
}

export interface PatternDetectionResult {
  pattern: GarmentPattern
  patternEstimated: boolean
  patternConfidence: number
  patternDetectMs: number
  horizontalEnergy: number
  verticalEnergy: number
  colorEntropy: number
}

export interface PhotoModelingResult extends StructuralVisionFeatures, StructureClassification {
  dataUrl: string
  originalBytes: number
  compressedBytes: number
  width: number
  height: number
  primaryHex: string
  secondaryHex: string
  colorFamily: ColorFamily
  inferredLength: LengthTier
  inferredFit: FitTier
  inferredTexture: TextureTier
  inferredPattern: GarmentPattern
  patternEstimated: boolean
  patternConfidence: number
  decodeCompressMs: number
  patternDetectMs: number
  totalModelMs: number
}

const ARCHETYPE_LABELS: Readonly<Record<GarmentArchetype, string>> = {
  tee: '圆领短袖 T 恤',
  long_sleeve: '圆领长袖衫 / 打底衫',
  turtleneck: '高领罗纹针织',
  shirt: '建筑感翻领衬衫',
  camisole: '细肩带吊带衫',
  tank: '无袖罗纹背心',
  polo: '翻领短袖 Polo 衫',
  dress: '一体收腰连衣裙',
  knit_crew: '圆领羊毛针织衫',
  cardigan: 'V 领开衫毛衣',
  hoodie: '落肩连帽卫衣',
  vest: '无袖马甲背心',
  blazer: '廓形通勤西装',
  trench: '垂坠风衣 / 长大衣',
  puffer: '绗缝羽绒 / 棉服',
  jacket: '利落短款夹克',
  straight_pants: '高腰直筒裤',
  wide_pants: '松弛垂感阔腿裤',
  shorts: '利落短裤',
  straight_skirt: '直筒半身裙',
  pleated_skirt: '百褶半身裙',
  skirt: '经典半身裙',
}

export function getArchetypeLabel(archetype: GarmentArchetype): string {
  return ARCHETYPE_LABELS[archetype]
}

/**
 * Maps any FiveDimGarment to one of 15 parametric 2.5D ghost-mannequin SVG archetypes.
 */
export function inferGarmentArchetype(
  garment: Pick<FiveDimGarment, 'name' | 'family' | 'roles' | 'bottomSubType' | 'length' | 'fit' | 'thickness'>,
): GarmentArchetype {
  if (isOnePieceDress(garment)) return 'dress'
  const hay = `${garment.name} ${garment.family}`.toLowerCase()
  const isBottom = garment.roles.includes('bottom')
  const isOuter = garment.roles.includes('outer')
  const isMid = garment.roles.includes('mid')
  const isTwoWayCardigan = isMid && isOuter

  if (isBottom) {
    if (garment.bottomSubType === 'shorts') return 'shorts'
    if (garment.bottomSubType === 'skirt') {
      if (/百褶|压褶|风琴褶|pleat/.test(hay)) return 'pleated_skirt'
      if (/直筒|直身|一步|包臀|铅笔|pencil|column|straight/.test(hay)) return 'straight_skirt'
      return 'skirt'
    }
    if (garment.bottomSubType === 'pants') {
      return garment.fit === 'relaxed' || /阔腿|宽腿|垂坠|垂感|香蕉裤|弯刀裤|拖地|wide|palazzo/.test(hay)
        ? 'wide_pants'
        : 'straight_pants'
    }
    if (/短裤|五分裤|热裤|shorts/.test(hay)) return 'shorts'
    if (/裙|半裙|百褶|直身裙|直筒裙|skirt/.test(hay)) {
      if (/百褶|压褶|风琴褶|pleat/.test(hay)) return 'pleated_skirt'
      if (/直筒|直身|一步|包臀|铅笔|pencil|column|straight/.test(hay)) return 'straight_skirt'
      return 'skirt'
    }
    if (garment.fit === 'relaxed' || /阔腿|宽腿|垂坠|垂感|香蕉裤|弯刀裤|拖地|wide|palazzo/.test(hay)) {
      return 'wide_pants'
    }
    return 'straight_pants'
  }

  if (isTwoWayCardigan) return 'cardigan'

  if (isOuter) {
    if (/羽绒|鹅绒|鸭绒|棉服|棉袄|泡芙|面包服|puffer|down/.test(hay)) return 'puffer'
    if (/西装|西服|blazer|suit/.test(hay)) return 'blazer'
    if (/风衣|大衣|双面呢|羊绒大衣|毛呢外套|呢大衣|呢子|毛呢|麦尔登呢|trench|coat|overcoat/.test(hay)) return 'trench'
    if (/防晒衣|皮肤衣|冲锋衣|飞行员|夹克|牛仔外套|工装外套|灯芯绒|皮衣|皮夹克|棒球|教练|jacket|blouson/.test(hay)) return 'jacket'
    if (garment.length === 'long' || garment.length === 'mid_long') return 'trench'
    if (garment.thickness === 'thick') return 'puffer'
    return 'jacket'
  }

  if (isMid) {
    if (/卫衣|连帽|hoodie|sweatshirt/.test(hay)) return 'hoodie'
    if (/高领|半高领|堆堆领|turtleneck|mock/.test(hay)) return 'turtleneck'
    if (garment.family === '毛衣') return 'knit_crew'
    if (/马甲|背心|坎肩|vest|gilet/.test(hay)) return 'vest'
    if (/开衫|cardigan/.test(hay)) return 'cardigan'
    return 'knit_crew'
  }

  if (/吊带|细肩带|抹胸|camisole/.test(hay)) return 'camisole'
  if (/(?:针织|毛衣|羊毛|羊绒|毛线|粗针|绞花)背心|马甲|坎肩|\b(?:vest|gilet)\b/.test(hay)) return 'vest'
  if (/工字背心|无袖\s*t|无袖衫|老头衫|背心|tank/.test(hay)) return 'tank'
  if (/\bpolo\b|翻领短袖|翻领\s*t\s*恤?/.test(hay)) return 'polo'
  if (/衬衫|衬衣|牛津纺|shirt/.test(hay)) return 'shirt'
  if (/高领|半高领|堆堆领|turtleneck|mock/.test(hay)) return 'turtleneck'
  if (!/短袖|半袖|五分袖|无袖|吊带/.test(hay) && /长袖|打底衫|打底|long[- ]?sleeve/.test(hay)) {
    return 'long_sleeve'
  }
  return 'tee'
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

/**
 * Generates a 5-step perceptual OKLCH lighting palette using `culori`
 * so dark garments show crisp charcoal seams and white garments retain warm sculpted depth.
 */
export function buildOklchShadingPalette(hexInput: string): OklchShadingPalette {
  const parsed = parse(hexInput) ?? parse('#A6754B')!
  const baseLch = oklch(parsed)
  const L = baseLch.l ?? 0.5
  const C = baseLch.c ?? 0.02
  const H = baseLch.h ?? 70

  const isDark = L < 0.34
  const isVeryLight = L > 0.86

  const highlightL = isVeryLight ? Math.min(0.99, L + 0.025) : isDark ? L + 0.11 : Math.min(0.96, L + 0.075)
  const sideShadowL = isVeryLight ? Math.max(0.14, L - 0.135) : isDark ? Math.max(0.06, L - 0.05) : Math.max(0.14, L - 0.095)
  const cavityL = isVeryLight ? Math.max(0.1, L - 0.25) : isDark ? Math.max(0.03, L - 0.09) : Math.max(0.1, L - 0.21)

  const highlight =
    formatHex({ mode: 'oklch', l: clamp01(highlightL), c: Math.max(0, C * 0.86), h: H }) ?? hexInput
  const base = formatHex({ mode: 'oklch', l: clamp01(L), c: C, h: H }) ?? hexInput
  const sideShadow =
    formatHex({ mode: 'oklch', l: clamp01(sideShadowL), c: Math.min(0.28, C * 1.06), h: H }) ?? hexInput
  const cavity =
    formatHex({ mode: 'oklch', l: clamp01(cavityL), c: Math.max(0, C * 0.82), h: H }) ?? '#181716'

  const stitch = isDark
    ? formatHex({ mode: 'oklch', l: clamp01(L + 0.22), c: Math.min(0.04, C * 0.5), h: H }) ?? '#5E5B56'
    : isVeryLight
      ? '#9E9588'
      : formatHex({ mode: 'oklch', l: clamp01(L - 0.16), c: Math.max(0, C * 0.9), h: H }) ?? '#5A554E'

  const accentHardware = isDark ? '#54504B' : isVeryLight ? '#8E867B' : '#2E2B28'

  return {
    base,
    highlight,
    sideShadow,
    cavity,
    stitch,
    accentHardware,
    isDark,
    isVeryLight,
  }
}

const ciede2000 = differenceCiede2000()

export function mapHexToColorFamily(hex: string): ColorFamily {
  const target = parse(hex)
  if (!target) return 'beige_oat'
  const lch = oklch(target)
  const l = lch.l ?? 0.5
  const c = lch.c ?? 0

  if (c < 0.025) {
    if (l < 0.28) return 'black'
    if (l > 0.87) return 'white'
    return 'gray'
  }

  let best: ColorFamily = 'beige_oat'
  let bestDist = Number.POSITIVE_INFINITY
  for (const [family, refHex] of Object.entries(COLOR_SWATCH_FALLBACK) as [ColorFamily, string][]) {
    const ref = parse(refHex)
    if (!ref) continue
    const d = ciede2000(target, ref)
    if (d < bestDist) {
      bestDist = d
      best = family
    }
  }
  return best
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)))
  return `#${[clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

function fileToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('Failed to read compressed WebP DataURL'))
    }
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'))
    reader.readAsDataURL(blob)
  })
}

export interface SilhouetteAnalysis extends StructuralVisionFeatures, StructureClassification {
  width: number
  height: number
  primaryHex: string
  secondaryHex: string
  colorFamily: ColorFamily
  inferredLength: LengthTier
  inferredFit: FitTier
  inferredTexture: TextureTier
  inferredPattern: GarmentPattern
  patternEstimated: boolean
  patternConfidence: number
  patternDetectMs: number
}

/**
 * Pure TS ultra-lightweight geometric pattern detector on existing 160x160 Canvas
 * foreground pixels (<2 ms). Evaluates directional first-order gradient periodicity
 * (horizontal vs vertical alternating bands) and quantized foreground color entropy.
 * Conservatively defaults to `'solid'` (`patternEstimated: true`) whenever signal is weak!
 */
export function detectGarmentPatternFromCanvas(
  data: Uint8ClampedArray,
  mask: Uint8Array,
  size: number,
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
): PatternDetectionResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const y0 = Math.max(2, bounds.minY + 2)
  const y1 = Math.min(size - 3, bounds.maxY - 2)
  const x0 = Math.max(2, bounds.minX + 2)
  const x1 = Math.min(size - 3, bounds.maxX - 2)

  if (y1 - y0 < 10 || x1 - x0 < 10) {
    return {
      pattern: 'solid',
      patternEstimated: true,
      patternConfidence: 0.55,
      patternDetectMs: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
      horizontalEnergy: 0,
      verticalEnergy: 0,
      colorEntropy: 0,
    }
  }

  let gxSum = 0
  let gySum = 0
  let gradCnt = 0

  // Row & column mean luminance profiles for 1D periodicity (zero-crossings around mean)
  const rowSums = new Float32Array(size)
  const rowCnts = new Uint16Array(size)
  const colSums = new Float32Array(size)
  const colCnts = new Uint16Array(size)

  // Quantized 64-bin RGB color histogram (4x4x4) for foreground multi-hue local entropy
  const colorBins = new Uint32Array(64)
  let fgPixels = 0

  for (let y = y0; y <= y1; y++) {
    const rowOff = y * size
    for (let x = x0; x <= x1; x++) {
      const idx = rowOff + x
      if (!mask[idx]) continue
      const i = idx * 4
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      const lum = 0.299 * r + 0.587 * g + 0.114 * b

      rowSums[y] += lum
      rowCnts[y]++
      colSums[x] += lum
      colCnts[x]++

      const bin = ((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6)
      colorBins[bin]++
      fgPixels++

      if (mask[idx - 1] && mask[idx + 1] && mask[idx - size] && mask[idx + size]) {
        const iL = (idx - 1) * 4
        const iR = (idx + 1) * 4
        const iT = (idx - size) * 4
        const iB = (idx + size) * 4
        const lumL = 0.299 * data[iL] + 0.587 * data[iL + 1] + 0.114 * data[iL + 2]
        const lumR = 0.299 * data[iR] + 0.587 * data[iR + 1] + 0.114 * data[iR + 2]
        const lumT = 0.299 * data[iT] + 0.587 * data[iT + 1] + 0.114 * data[iT + 2]
        const lumB = 0.299 * data[iB] + 0.587 * data[iB + 1] + 0.114 * data[iB + 2]
        gxSum += Math.abs(lumR - lumL) * 0.5
        gySum += Math.abs(lumB - lumT) * 0.5
        gradCnt++
      }
    }
  }

  const measureAxisPeriodicity = (sums: Float32Array, cnts: Uint16Array, start: number, end: number) => {
    const vals: number[] = []
    let mean = 0
    for (let k = start; k <= end; k++) {
      if (cnts[k] >= 6) {
        const v = sums[k] / cnts[k]
        vals.push(v)
        mean += v
      }
    }
    if (vals.length < 10) return { crossings: 0, std: 0, energy: 0 }
    mean /= vals.length
    let varSum = 0
    for (const v of vals) {
      const d = v - mean
      varSum += d * d
    }
    const std = Math.sqrt(varSum / vals.length)
    let crossings = 0
    let prevSign = 0
    const band = Math.max(4, std * 0.32)
    for (const v of vals) {
      const d = v - mean
      const sign = d > band ? 1 : d < -band ? -1 : 0
      if (sign !== 0) {
        if (prevSign !== 0 && sign !== prevSign) crossings++
        prevSign = sign
      }
    }
    const energy = crossings >= 4 && std >= 8 ? (std * crossings) / vals.length : 0
    return { crossings, std, energy }
  }

  const rowPeriod = measureAxisPeriodicity(rowSums, rowCnts, y0, y1) // horizontal stripes vary along y
  const colPeriod = measureAxisPeriodicity(colSums, colCnts, x0, x1) // vertical stripes vary along x

  const meanGx = gradCnt > 0 ? gxSum / gradCnt : 0
  const meanGy = gradCnt > 0 ? gySum / gradCnt : 0

  let colorEntropy = 0
  if (fgPixels > 0) {
    for (let b = 0; b < 64; b++) {
      if (colorBins[b] === 0) continue
      const p = colorBins[b] / fgPixels
      colorEntropy -= p * Math.log2(p)
    }
  }

  let pattern: GarmentPattern = 'solid'
  let patternEstimated = true
  let patternConfidence = 0.58

  const strongRowBands = rowPeriod.crossings >= 5 && rowPeriod.std >= 11 && meanGy >= 7.5
  const strongColBands = colPeriod.crossings >= 5 && colPeriod.std >= 11 && meanGx >= 7.5

  if (strongRowBands && strongColBands) {
    pattern = 'check'
    patternEstimated = false
    patternConfidence = 0.82
  } else if (
    (strongRowBands && meanGy / Math.max(1.5, meanGx) >= 1.65) ||
    (strongColBands && meanGx / Math.max(1.5, meanGy) >= 1.65)
  ) {
    pattern = 'stripe'
    patternEstimated = false
    patternConfidence = 0.84
  } else if (colorEntropy >= 2.85 && (meanGx + meanGy) * 0.5 >= 13.5) {
    pattern = 'print'
    patternEstimated = false
    patternConfidence = 0.78
  }

  const patternDetectMs = Number(
    ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0).toFixed(3),
  )

  return {
    pattern,
    patternEstimated,
    patternConfidence,
    patternDetectMs,
    horizontalEnergy: Number(rowPeriod.energy.toFixed(3)),
    verticalEnergy: Number(colPeriod.energy.toFixed(3)),
    colorEntropy: Number(colorEntropy.toFixed(3)),
  }
}

/**
 * Calibrated structural garment classifier using center-placket vertical edge energy,
 * collar V-notch depth, sleeve-invariant torso aspect ratio, and lower crotch split.
 * Prevents closed-front knit sweaters / hoodies from being misclassified as outerwear.
 */
export function classifyGarmentStructure(
  f: StructuralVisionFeatures,
  inferredTexture: TextureTier,
): StructureClassification {
  // 1. Lower-body pants / shorts via clear lower-center leg split
  if (f.crotchSplitScore >= 0.42 || (f.crotchSplitScore >= 0.3 && f.torsoLengthRatio >= 1.35)) {
    const isShorts = f.torsoLengthRatio < 1.15
    return {
      inferredRoles: ['bottom'],
      inferredBottomSubType: isShorts ? 'shorts' : 'pants',
      inferredThickness: inferredTexture === 'fuzzy' ? 'thick' : inferredTexture === 'smooth' ? 'thin' : 'medium',
      inferredGarmentName: isShorts ? '实拍短裤' : '实拍长裤',
      inferredFamily: isShorts ? '短裤' : '长裤',
    }
  }

  // 2. Skirt: solid lower trapezoid with flared hem, no sleeve protrusion, flat waistband top
  if (
    f.crotchSplitScore < 0.15 &&
    f.flareRatio >= 1.24 &&
    f.sleeveProtrusionRatio < 1.12 &&
    f.neckNotchDepthRatio < 0.04
  ) {
    return {
      inferredRoles: ['bottom'],
      inferredBottomSubType: 'skirt',
      inferredThickness: inferredTexture === 'fuzzy' ? 'medium' : 'thin',
      inferredGarmentName: '实拍半身裙',
      inferredFamily: '半身裙',
    }
  }

  // 3. Outerwear structural cues: center placket / zipper / open front, deep V lapel, or true long coat torso
  const hasCenterPlacket = f.centerPlacketVerticalEdgeScore >= 1.45 || f.centerSplitBgRatio >= 0.22
  const hasStrongPlacket = f.centerPlacketVerticalEdgeScore >= 1.85 || f.centerSplitBgRatio >= 0.3
  const hasDeepLapel = f.neckNotchDepthRatio >= 0.14
  // Pure-length fallback threshold raised to 1.68 for closed-front tops without placket/split/deep-V
  // so slightly longer or hanger-hung pullover sweaters (1.45-1.62) still classify as `mid`.
  const isLongCoat = f.torsoLengthRatio >= 1.68

  // Two-way knit cardigan: visible front placket on fuzzy knit body without long coat proportion
  if (hasCenterPlacket && !isLongCoat && !hasDeepLapel && !hasStrongPlacket && inferredTexture === 'fuzzy') {
    return {
      inferredRoles: ['mid', 'outer'],
      inferredThickness: f.textureVariance >= 20 ? 'thick' : 'medium',
      inferredGarmentName: '实拍针织开衫',
      inferredFamily: '开衫',
    }
  }

  if (isLongCoat || (hasCenterPlacket && hasDeepLapel) || hasStrongPlacket) {
    const thick: ThicknessTier =
      isLongCoat || inferredTexture === 'fuzzy' || f.textureVariance >= 18
        ? 'thick'
        : inferredTexture === 'smooth'
          ? 'thin'
          : 'medium'
    return {
      inferredRoles: ['outer'],
      inferredThickness: thick,
      inferredGarmentName: isLongCoat ? '实拍长款外套' : '实拍开合外套',
      inferredFamily: isLongCoat ? '大衣' : '外套',
    }
  }

  // 4. Closed-front upper garment (NO center placket/zipper and NOT a long coat):
  // Default knit / medium-heavy closed tops to `mid` (sweater/hoodie), thin smooth tops to `inner`.
  if (inferredTexture === 'smooth' && f.textureVariance <= 9.5 && f.torsoLengthRatio < 1.25) {
    return {
      inferredRoles: ['inner'],
      inferredThickness: 'thin',
      inferredGarmentName: '实拍上衣内搭',
      inferredFamily: '上衣',
    }
  }

  const midThick: ThicknessTier =
    inferredTexture === 'fuzzy' || f.textureVariance >= 18 ? 'thick' : 'medium'
  return {
    inferredRoles: ['mid'],
    inferredThickness: midThick,
    inferredGarmentName: midThick === 'thick' ? '实拍厚款套头毛衣' : '实拍套头毛衣',
    inferredFamily: '毛衣',
  }
}

/**
 * Pure RGBA buffer structural + color + micro-texture analyzer (DOM-free, unit-testable).
 */
export function analyzeSilhouetteFromRgba(
  data: Uint8ClampedArray,
  size: number,
  natW: number,
  natH: number,
): SilhouetteAnalysis {
  // 1. Sample 4 corners (12x12 patches) to estimate studio/bedsheet background color
  const cornerPatch = Math.max(4, Math.min(12, Math.floor(size / 12)))
  let bgR = 0
  let bgG = 0
  let bgB = 0
  let bgCount = 0
  const corners = [
    [0, 0],
    [size - cornerPatch, 0],
    [0, size - cornerPatch],
    [size - cornerPatch, size - cornerPatch],
  ] as const

  for (const [cx, cy] of corners) {
    for (let y = cy; y < cy + cornerPatch; y++) {
      for (let x = cx; x < cx + cornerPatch; x++) {
        const i = (y * size + x) * 4
        if (data[i + 3] < 40) continue
        bgR += data[i]
        bgG += data[i + 1]
        bgB += data[i + 2]
        bgCount++
      }
    }
  }
  if (bgCount > 0) {
    bgR /= bgCount
    bgG /= bgCount
    bgB /= bgCount
  } else {
    bgR = 248
    bgG = 246
    bgB = 242
  }

  // 2. Corner-matting foreground segmentation + bounding box + row width profile
  const mask = new Uint8Array(size * size)
  let minX = size
  let maxX = 0
  let minY = size
  let maxY = 0
  let fgCount = 0
  const rowMinX = new Int16Array(size).fill(size)
  const rowMaxX = new Int16Array(size).fill(-1)

  const distThreshold = 26
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x
      const i = idx * 4
      const a = data[i + 3]
      if (a < 80) continue
      const dr = data[i] - bgR
      const dg = data[i + 1] - bgG
      const db = data[i + 2] - bgB
      const dist = Math.sqrt(dr * dr + dg * dg + db * db)
      if (dist > distThreshold) {
        mask[idx] = 1
        fgCount++
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
        if (x < rowMinX[y]) rowMinX[y] = x
        if (x > rowMaxX[y]) rowMaxX[y] = x
      }
    }
  }

  // Fallback to center 60% crop if background and garment are nearly identical
  const coverage = fgCount / (size * size)
  if (coverage < 0.06 || maxX <= minX || maxY <= minY) {
    minX = Math.floor(size * 0.2)
    maxX = Math.floor(size * 0.8)
    minY = Math.floor(size * 0.15)
    maxY = Math.floor(size * 0.85)
    fgCount = 0
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        mask[y * size + x] = 1
        fgCount++
        if (x < rowMinX[y]) rowMinX[y] = x
        if (x > rowMaxX[y]) rowMaxX[y] = x
      }
    }
  }

  const fgW = Math.max(1, maxX - minX + 1)
  const fgH = Math.max(1, maxY - minY + 1)
  const centerX = Math.round((minX + maxX) / 2)

  // Compensate for original aspect ratio when canvas was squashed to square
  const realW = (fgW / size) * natW
  const realH = (fgH / size) * natH
  const aspectRatio = Number((realH / Math.max(1, realW)).toFixed(2))

  // Upper span (25%-45%, includes sleeves on tops) vs mid-torso (50%-75%) vs lower hem (75%-92%)
  const avgSpan = (y0: number, y1: number) => {
    let sum = 0
    let cnt = 0
    for (let y = Math.max(0, y0); y <= Math.min(size - 1, y1); y++) {
      if (rowMaxX[y] > rowMinX[y]) {
        sum += rowMaxX[y] - rowMinX[y]
        cnt++
      }
    }
    return cnt > 0 ? sum / cnt : fgW * 0.6
  }
  const upperSpan = avgSpan(Math.floor(minY + fgH * 0.25), Math.floor(minY + fgH * 0.45))
  const midTorsoSpan = avgSpan(Math.floor(minY + fgH * 0.5), Math.floor(minY + fgH * 0.75))
  const lowerSpan = avgSpan(Math.floor(minY + fgH * 0.75), Math.floor(minY + fgH * 0.92))
  const flareRatio = Number((lowerSpan / Math.max(1, upperSpan)).toFixed(2))
  const sleeveProtrusionRatio = Number((upperSpan / Math.max(1, midTorsoSpan)).toFixed(2))

  // Sleeve-invariant torso aspect ratio using lower-mid torso width (52%-85%)
  const torsoWidthPx = avgSpan(Math.floor(minY + fgH * 0.52), Math.floor(minY + fgH * 0.85))
  const realTorsoW = (torsoWidthPx / size) * natW
  const torsoLengthRatio = Number((realH / Math.max(1, realTorsoW)).toFixed(2))

  // 3. Structural Feature A: Center placket / zipper vertical edge energy (x in [0.45, 0.55], y in [0.22, 0.82])
  const plY0 = Math.max(1, Math.floor(minY + fgH * 0.22))
  const plY1 = Math.min(size - 2, Math.floor(minY + fgH * 0.82))
  let centerGradSum = 0
  let centerGradCnt = 0
  let flankGradSum = 0
  let flankGradCnt = 0
  let centerBgCnt = 0
  let centerRowTotal = 0

  for (let y = plY0; y <= plY1; y++) {
    const rMin = rowMinX[y]
    const rMax = rowMaxX[y]
    if (rMax - rMin < 12) continue
    const halfTorso = Math.max(6, Math.round(torsoWidthPx * 0.5))
    const tLeft = Math.max(rMin + 2, centerX - halfTorso)
    const tRight = Math.min(rMax - 2, centerX + halfTorso)
    const tSpan = tRight - tLeft
    if (tSpan < 10) continue

    const cStart = Math.max(1, Math.floor(tLeft + tSpan * 0.45))
    const cEnd = Math.min(size - 2, Math.ceil(tLeft + tSpan * 0.55))
    const flLStart = Math.max(1, Math.floor(tLeft + tSpan * 0.2))
    const flLEnd = Math.min(size - 2, Math.floor(tLeft + tSpan * 0.36))
    const flRStart = Math.max(1, Math.floor(tLeft + tSpan * 0.64))
    const flREnd = Math.min(size - 2, Math.floor(tLeft + tSpan * 0.8))

    let rowHasCenterBg = false
    for (let x = cStart; x <= cEnd; x++) {
      const idx = y * size + x
      if (!mask[idx]) {
        rowHasCenterBg = true
        continue
      }
      const iL = (idx - 1) * 4
      const iR = (idx + 1) * 4
      const dR = data[iR] - data[iL]
      const dG = data[iR + 1] - data[iL + 1]
      const dB = data[iR + 2] - data[iL + 2]
      centerGradSum += Math.sqrt(dR * dR + dG * dG + dB * dB)
      centerGradCnt++
    }
    centerRowTotal++
    if (rowHasCenterBg) centerBgCnt++

    for (const [sX, eX] of [
      [flLStart, flLEnd],
      [flRStart, flREnd],
    ] as const) {
      for (let x = sX; x <= eX; x++) {
        const idx = y * size + x
        if (!mask[idx] || !mask[idx - 1] || !mask[idx + 1]) continue
        const iL = (idx - 1) * 4
        const iR = (idx + 1) * 4
        const dR = data[iR] - data[iL]
        const dG = data[iR + 1] - data[iL + 1]
        const dB = data[iR + 2] - data[iL + 2]
        flankGradSum += Math.sqrt(dR * dR + dG * dG + dB * dB)
        flankGradCnt++
      }
    }
  }
  const centerGradMean = centerGradCnt > 0 ? centerGradSum / centerGradCnt : 0
  const flankGradMean = flankGradCnt > 0 ? flankGradSum / flankGradCnt : 0
  const centerPlacketVerticalEdgeScore = Number(
    (centerGradMean / Math.max(8, flankGradMean + 6)).toFixed(2),
  )
  const centerSplitBgRatio = Number(
    (centerRowTotal > 0 ? centerBgCnt / centerRowTotal : 0).toFixed(2),
  )

  // 4. Structural Feature B: Collar V-notch depth ratio
  const shoulderOff = Math.max(4, Math.round(torsoWidthPx * 0.28))
  const findTopY = (xProbe: number) => {
    const cx = Math.max(0, Math.min(size - 1, xProbe))
    for (let y = minY; y <= Math.min(maxY, minY + Math.floor(fgH * 0.45)); y++) {
      if (mask[y * size + cx]) return y
    }
    return minY + Math.floor(fgH * 0.45)
  }
  const shoulderY = Math.min(findTopY(centerX - shoulderOff), findTopY(centerX + shoulderOff))
  const neckY = Math.max(
    findTopY(centerX),
    Math.min(findTopY(centerX - 1), findTopY(centerX + 1)),
  )
  const neckNotchDepthRatio = Number(Math.max(0, (neckY - shoulderY) / Math.max(1, fgH)).toFixed(2))

  // 5. Structural Feature C: Lower-half crotch split score (distinguishes pants/shorts from skirts & tops)
  const crY0 = Math.floor(minY + fgH * 0.48)
  const crY1 = Math.floor(minY + fgH * 0.94)
  let legRows = 0
  let splitRows = 0
  const splitBandHalf = Math.max(1, Math.round(torsoWidthPx * 0.04))
  for (let y = crY0; y <= crY1; y++) {
    const rMin = rowMinX[y]
    const rMax = rowMaxX[y]
    if (rMin >= centerX - 3 || rMax <= centerX + 3) continue
    legRows++
    let bgInMid = 0
    for (let x = centerX - splitBandHalf; x <= centerX + splitBandHalf; x++) {
      if (x >= 0 && x < size && !mask[y * size + x]) bgInMid++
    }
    if (bgInMid >= Math.max(1, splitBandHalf)) splitRows++
  }
  const crotchSplitScore = Number((legRows > 0 ? splitRows / legRows : 0).toFixed(2))

  // 6. Extract primary fabric color & darker secondary tone + micro-texture luminance variance
  let rSum = 0
  let gSum = 0
  let bSum = 0
  let darkR = 0
  let darkG = 0
  let darkB = 0
  let darkCount = 0
  let lumSum = 0
  let lumDiffSum = 0
  let lumDiffCount = 0
  let sampleCount = 0

  for (let y = minY + 1; y < maxY; y++) {
    for (let x = minX + 1; x < maxX; x++) {
      const idx = y * size + x
      if (!mask[idx]) continue
      const i = idx * 4
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      const lum = 0.299 * r + 0.587 * g + 0.114 * b
      rSum += r
      gSum += g
      bSum += b
      lumSum += lum
      sampleCount++

      if (mask[idx - 1] && mask[idx - size]) {
        const iL = (idx - 1) * 4
        const iT = (idx - size) * 4
        const lumL = 0.299 * data[iL] + 0.587 * data[iL + 1] + 0.114 * data[iL + 2]
        const lumT = 0.299 * data[iT] + 0.587 * data[iT + 1] + 0.114 * data[iT + 2]
        lumDiffSum += Math.abs(lum - lumL) + Math.abs(lum - lumT)
        lumDiffCount += 2
      }
    }
  }

  const meanR = sampleCount > 0 ? rSum / sampleCount : 166
  const meanG = sampleCount > 0 ? gSum / sampleCount : 117
  const meanB = sampleCount > 0 ? bSum / sampleCount : 75
  const meanLum = sampleCount > 0 ? lumSum / sampleCount : 128

  for (let y = minY + 1; y < maxY; y++) {
    for (let x = minX + 1; x < maxX; x++) {
      const idx = y * size + x
      if (!mask[idx]) continue
      const i = idx * 4
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
      if (lum < meanLum * 0.88) {
        darkR += data[i]
        darkG += data[i + 1]
        darkB += data[i + 2]
        darkCount++
      }
    }
  }

  const primaryHex = rgbToHex(meanR, meanG, meanB)
  const secondaryHex =
    darkCount > 12
      ? rgbToHex(darkR / darkCount, darkG / darkCount, darkB / darkCount)
      : buildOklchShadingPalette(primaryHex).sideShadow
  const colorFamily = mapHexToColorFamily(primaryHex)
  const textureVariance = Number((lumDiffCount > 0 ? lumDiffSum / lumDiffCount : 14).toFixed(1))

  const inferredLength: LengthTier =
    torsoLengthRatio < 0.92
      ? 'cropped'
      : torsoLengthRatio < 1.28
        ? 'regular'
        : torsoLengthRatio < 1.56
          ? 'mid_long'
          : 'long'

  const inferredFit: FitTier =
    flareRatio > 1.12 || aspectRatio < 0.88
      ? 'relaxed'
      : flareRatio < 0.88
        ? 'slim'
        : 'regular'

  const inferredTexture: TextureTier =
    textureVariance >= 18 ? 'fuzzy' : textureVariance <= 9.5 ? 'smooth' : 'balanced'

  const structuralFeatures: StructuralVisionFeatures = {
    aspectRatio,
    torsoLengthRatio,
    flareRatio,
    textureVariance,
    foregroundCoverage: Number(coverage.toFixed(2)),
    centerPlacketVerticalEdgeScore,
    centerSplitBgRatio,
    neckNotchDepthRatio,
    crotchSplitScore,
    sleeveProtrusionRatio,
  }

  const classification = classifyGarmentStructure(structuralFeatures, inferredTexture)
  const patternResult = detectGarmentPatternFromCanvas(data, mask, size, {
    minX,
    maxX,
    minY,
    maxY,
  })

  return {
    width: natW,
    height: natH,
    primaryHex,
    secondaryHex,
    colorFamily,
    ...structuralFeatures,
    ...classification,
    inferredLength,
    inferredFit,
    inferredTexture,
    inferredPattern: patternResult.pattern,
    patternEstimated: patternResult.patternEstimated,
    patternConfidence: patternResult.patternConfidence,
    patternDetectMs: patternResult.patternDetectMs,
  }
}

function analyzeSilhouetteOnCanvas(dataUrl: string): Promise<SilhouetteAnalysis> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const natW = img.naturalWidth
      const natH = img.naturalHeight
      if (!natW || !natH) {
        reject(new Error('IMAGE_DECODE_FAILED'))
        return
      }
      try {
        const size = 160
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) {
          reject(new Error('CANVAS_CONTEXT_UNAVAILABLE'))
          return
        }
        ctx.drawImage(img, 0, 0, size, size)
        const { data } = ctx.getImageData(0, 0, size, size)
        void photoToPencilShader(dataUrl, img).catch(() => {})
        resolve(analyzeSilhouetteFromRgba(data, size, natW, natH))
      } catch (err) {
        reject(err instanceof Error ? err : new Error('IMAGE_ANALYSIS_FAILED'))
      }
    }
    img.onerror = () => reject(new Error('IMAGE_DECODE_FAILED'))
    img.src = dataUrl
  })
}

/**
 * Compresses an uploaded garment photo on-device to <=800px WebP and runs
 * zero-latency Canvas silhouette + OKLCH color + micro-texture modeling.
 */
export async function modelGarmentFromPhoto(file: File): Promise<PhotoModelingResult> {
  if (!file || file.size === 0 || (file.type && !file.type.startsWith('image/'))) {
    throw new Error('INVALID_IMAGE_FILE')
  }
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const compressed = await imageCompression(file, {
    maxSizeMB: 0.35,
    maxWidthOrHeight: 800,
    fileType: 'image/webp',
    useWebWorker: false,
    initialQuality: 0.82,
  })
  const dataUrl = await fileToDataUrl(compressed)
  const analysis = await analyzeSilhouetteOnCanvas(dataUrl)
  const totalModelMs = Number(
    ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - tStart).toFixed(2),
  )
  const decodeCompressMs = Number(Math.max(0, totalModelMs - analysis.patternDetectMs).toFixed(2))
  return {
    dataUrl,
    originalBytes: file.size,
    compressedBytes: compressed.size,
    decodeCompressMs,
    totalModelMs,
    ...analysis,
  }
}
