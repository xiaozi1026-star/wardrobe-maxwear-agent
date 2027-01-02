import { differenceCiede2000 } from 'culori'
import type {
  BottomSubType,
  ChinaClimateZone,
  ColorFamily,
  FiveDimGarment,
  FitTier,
  LayerRole,
  LengthTier,
  TextureTier,
  ThicknessTier,
} from '../engine/types.ts'
import {
  COLOR_HEX_MAP,
  COLOR_WORDS,
  NEUTRAL_UNKNOWN_HEX,
  resolveGarmentHex,
} from '../engine/index.ts'

export const ROLE_LABELS: Readonly<Record<LayerRole, string>> = {
  inner: '内搭',
  mid: '中层',
  outer: '外套',
  bottom: '下装',
}

export const ROLE_ACCENTS: Readonly<Record<LayerRole, string>> = {
  inner: '#6D7A8C',
  mid: '#B58234',
  outer: '#C45C3E',
  bottom: '#3F6A52',
}

export const BOTTOM_SUBTYPE_LABELS: Readonly<Record<BottomSubType, string>> = {
  pants: '长裤',
  shorts: '短裤',
  skirt: '半裙',
}

export const COLOR_LABELS: Readonly<Record<ColorFamily, string>> = {
  black: '炭墨黑',
  white: '柔白/本白',
  gray: '高级灰',
  beige_oat: '燕麦米白',
  camel_brown: '焦糖驼棕',
  navy: '深海藏青',
  denim_blue: '丹宁靛蓝',
  olive_khaki: '橄榄卡其',
  burgundy_red: '酒红安可拉',
  pastel_soft: '浅色柔调',
  bright_accent: '高饱和点睛',
}

/** Single-source-of-truth swatch map synchronized directly from engine COLOR_HEX_MAP. */
export const COLOR_SWATCH_FALLBACK: Readonly<Record<ColorFamily, string>> = COLOR_HEX_MAP

export interface QuickColorSwatch {
  readonly label: string
  readonly hex: string
  readonly family: ColorFamily
}

/** Curated 13-shade one-click color corrector (matches Gate 0 color truth spec). */
export const QUICK_COLOR_SWATCHES: readonly QuickColorSwatch[] = [
  { label: '浅蓝', hex: '#ACD2F1', family: 'pastel_soft' },
  { label: '牛仔蓝', hex: '#4C7298', family: 'denim_blue' },
  { label: '藏青', hex: '#202E48', family: 'navy' },
  { label: '纯白', hex: '#FAFAF7', family: 'white' },
  { label: '燕麦米', hex: '#E6DEC8', family: 'beige_oat' },
  { label: '浅灰', hex: '#A6AAB2', family: 'gray' },
  { label: '炭灰', hex: '#414449', family: 'gray' },
  { label: '曜石黑', hex: COLOR_WORDS.black['曜石黑'], family: 'black' },
  { label: '卡其', hex: '#C3B091', family: 'olive_khaki' },
  { label: '焦糖驼', hex: '#B66B32', family: 'camel_brown' },
  { label: '橄榄绿', hex: '#737D4A', family: 'olive_khaki' },
  { label: '酒红', hex: '#83283D', family: 'burgundy_red' },
  { label: '柔粉', hex: '#E8B8C2', family: 'pastel_soft' },
]

const colorDifference = differenceCiede2000()

/** A custom picker can show the actual shade. Compact palettes approximate it for display only. */
export function findActiveQuickSwatchIndex(
  color: ColorFamily,
  colorHex?: string,
  picker: 'nearest' | 'custom' = 'nearest',
): number {
  const hex = colorHex?.trim().toLowerCase().match(/^#(?:[\da-f]{3}|[\da-f]{6})$/)?.[0]
  if (hex) {
    const exact = QUICK_COLOR_SWATCHES.findIndex(s => s.hex.toLowerCase() === hex)
    if (exact >= 0 || picker === 'custom') return exact
  }
  const target = hex ?? COLOR_HEX_MAP[color]
  let closest = -1
  let minimum = Infinity
  QUICK_COLOR_SWATCHES.forEach((swatch, index) => {
    const distance = colorDifference(target, swatch.hex)
    if (distance < minimum) {
      minimum = distance
      closest = index
    }
  })
  return closest
}

export function getCustomPickerSelection(garment: FiveDimGarment, resolvedHex: string) {
  // A legacy garment may have only a family, or a named shade recovered from its title.
  const familyOnly = !garment.colorHex && resolvedHex === COLOR_HEX_MAP[garment.color]
  const activeSwatch = findActiveQuickSwatchIndex(garment.color, familyOnly ? undefined : resolvedHex, 'custom')
  const customColor = activeSwatch < 0 && resolvedHex.toUpperCase() !== NEUTRAL_UNKNOWN_HEX
  return { activeSwatch, customColor }
}

const HEX_TO_QUICK_LABEL = new Map<string, string>(
  QUICK_COLOR_SWATCHES.map((s) => [s.hex.toLowerCase(), s.label]),
)

const HEX_TO_WORD_FAMILY = new Map<string, ColorFamily>()
const HEX_TO_WORD_LABEL = new Map<string, string>()
for (const [family, familyWords] of Object.entries(COLOR_WORDS) as [
  ColorFamily,
  Readonly<Record<string, string>>,
][]) {
  for (const [word, hex] of Object.entries(familyWords)) {
    const key = hex.toLowerCase()
    if (!HEX_TO_WORD_LABEL.has(key)) {
      HEX_TO_WORD_LABEL.set(key, word)
    }
    if (!HEX_TO_WORD_FAMILY.has(key)) {
      HEX_TO_WORD_FAMILY.set(key, family)
    }
  }
}

export function findBuiltInColorFamilyByHex(hex: string): ColorFamily | null {
  return HEX_TO_WORD_FAMILY.get(hex.toLowerCase()) ?? null
}

export function getGarmentColorLabel(garment: FiveDimGarment): string {
  const hex = resolveGarmentHex(garment).toLowerCase()
  const quick = HEX_TO_QUICK_LABEL.get(hex)
  if (quick) return quick
  if (hex === NEUTRAL_UNKNOWN_HEX.toLowerCase()) {
    return '中性灰米'
  }
  const word = HEX_TO_WORD_LABEL.get(hex)
  if (word) return word
  return COLOR_LABELS[garment.color]
}

export const LENGTH_LABELS: Readonly<Record<LengthTier, string>> = {
  cropped: '短款',
  regular: '常规衣长',
  mid_long: '中长款',
  long: '长款',
}

export const FIT_LABELS: Readonly<Record<FitTier, string>> = {
  slim: '修身',
  regular: '合身',
  relaxed: '宽松',
}

export const TEXTURE_LABELS: Readonly<Record<TextureTier, string>> = {
  fuzzy: '毛绒肌理',
  smooth: '挺括光滑',
  balanced: '平衡棉织',
}

export const THICKNESS_LABELS: Readonly<Record<ThicknessTier, string>> = {
  thin: '轻薄',
  medium: '适中',
  thick: '厚实',
}

export const PATTERN_LABELS: Readonly<Record<'solid' | 'stripe' | 'check' | 'print', string>> = {
  solid: '纯色',
  stripe: '条纹',
  check: '格纹',
  print: '印花',
}

export const CLIMATE_ZONE_LABELS: Readonly<Record<ChinaClimateZone, string>> = {
  north_heating: '北方集中供暖 · 室内外大温差',
  jiangnan_humid_cold: '江南湿冷 · 无集中暖气',
  south_warm: '华南暖湿 · 空调与梅雨',
  southwest_mild: '西南温和 · 早晚微凉',
  northwest_dry: '西北干冷 · 大风强温差',
}

export function formatCellLabel(cellId: string): string {
  const map: Record<string, string> = {
    'winter-commute': '冬季日常',
    'winter-mild': '冬季晴暖',
    'winter-cold_snap': '冬季寒潮',
    'transition-commute': '春秋通勤',
    'transition-weekend': '春秋周末',
    'transition-summerlike': '春秋暖日',
    'transition-cool': '春秋偏凉',
    'transition-strong_wind_rain': '春秋风雨',
    'summer-ac': '盛夏空调房',
    'summer-outdoor': '盛夏户外',
    'summer-heatwave': '盛夏酷暑',
    weekend: '周末休闲',
    date: '约会看展',
    travel: '差旅出行',
    winter_commute: '冬季通勤',
    winter_weekend: '冬季周末',
    winter_indoor_office: '暖气室内办公',
    winter_damp_commute: '湿冷通勤',
    autumn_commute: '春秋通勤',
    autumn_weekend: '春秋休闲',
    spring_commute: '春季通勤',
    spring_autumn_commute: '春秋通勤',
    spring_autumn_weekend: '春秋周末',
    summer_commute: '夏季通勤',
    summer_ac_office: '空调房办公',
    summer_weekend: '夏季周末',
    rainy_commute: '阴雨通勤',
    date_smart_casual: '轻社交约会',
  }
  if (map[cellId]) return map[cellId]
  const dashIdx = cellId.indexOf('-')
  if (dashIdx > 0) {
    const cityPrefix = cellId.slice(0, dashIdx)
    const suffix = cellId.slice(dashIdx + 1)
    if (map[suffix]) return `${cityPrefix}·${map[suffix]}`
  }
  return cellId
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase())
}

export function formatDelta(v: number): string {
  const sign = v >= 0 ? '+' : ''
  return `${sign}${(v * 100).toFixed(1)}`
}

export function formatPercent(v: number, digits = 1): string {
  return `${(v * 100).toFixed(digits)}%`
}
