import type {
  BottomSubType,
  ColorFamily,
  ExtendedFiveDimGarment,
  FitTier,
  GarmentPattern,
  LayerRole,
  LengthTier,
  TextureTier,
  ThicknessTier,
} from '../engine/index.ts'
import { COLOR_WORDS } from '../engine/index.ts'
import { PATTERN_LABELS, QUICK_COLOR_SWATCHES } from './labels.ts'

export type CatalogGroupId = 'inner' | 'mid' | 'outer' | 'bottom'

export interface CatalogStapleTemplate {
  readonly templateId: string
  readonly group: CatalogGroupId
  readonly name: string
  readonly baseName: string
  readonly defaultColorPrefix: string
  readonly family: string
  readonly roles: readonly LayerRole[]
  readonly bottomSubType?: BottomSubType
  readonly color: ColorFamily
  readonly colorHex: string
  readonly length: LengthTier
  readonly fit: FitTier
  readonly texture: TextureTier
  readonly thickness: ThicknessTier
  readonly pattern: GarmentPattern
}

export const CATALOG_GROUPS: readonly { id: CatalogGroupId; labelZh: string }[] = [
  { id: 'inner', labelZh: '内搭' },
  { id: 'mid', labelZh: '毛衣卫衣' },
  { id: 'outer', labelZh: '外套' },
  { id: 'bottom', labelZh: '裤装半裙' },
]

type Row = readonly [
  string, CatalogGroupId, string, string, string, readonly LayerRole[], ColorFamily,
  LengthTier, FitTier, TextureTier, ThicknessTier, GarmentPattern, string, BottomSubType?,
]

// [id, group, defaultColorPrefix, baseName, family, roles, color, length, fit, texture, thickness, pattern, colorHex, bottomSubType?]
const ROWS: readonly Row[] = [
  ['c01', 'inner', '纯白', '圆领棉 T 恤', 'T恤', ['inner'], 'white', 'regular', 'regular', 'balanced', 'thin', 'solid', '#FAFAF7'],
  ['c02', 'inner', '黑色', '修身打底衫', '长袖打底衫', ['inner'], 'black', 'regular', 'slim', 'balanced', 'thin', 'solid', '#1B1C20'],
  ['c03', 'inner', '浅蓝', '牛津纺衬衫', '衬衫', ['inner'], 'pastel_soft', 'regular', 'regular', 'balanced', 'medium', 'solid', '#ACD2F1'],
  ['c04', 'inner', '藏青', '长袖衫', '长袖衫', ['inner'], 'navy', 'regular', 'regular', 'balanced', 'thin', 'stripe', '#202E48'],
  ['c05', 'mid', '燕麦色', '圆领毛衣', '毛衣', ['mid'], 'beige_oat', 'regular', 'regular', 'fuzzy', 'medium', 'solid', '#E6DEC8'],
  ['c06', 'mid', '浅灰', '连帽卫衣', '卫衣', ['mid'], 'gray', 'regular', 'relaxed', 'balanced', 'thick', 'solid', '#A6AAB2'],
  ['c07', 'mid', '焦糖', '针织开衫', '开衫', ['mid', 'outer'], 'camel_brown', 'regular', 'regular', 'fuzzy', 'medium', 'solid', '#B66B32'],
  ['c08', 'mid', '深海蓝', '高领针织', '高领针织', ['mid'], 'navy', 'regular', 'slim', 'fuzzy', 'medium', 'solid', '#202E48'],
  ['c09', 'outer', '黑色', '通勤西装', '西装', ['outer'], 'black', 'mid_long', 'regular', 'balanced', 'medium', 'solid', '#1B1C20'],
  ['c10', 'outer', '卡其', '经典长风衣', '风衣', ['outer'], 'olive_khaki', 'long', 'relaxed', 'smooth', 'medium', 'solid', '#C3B091'],
  ['c11', 'outer', '炭灰', '双面呢大衣', '大衣', ['outer'], 'gray', 'long', 'relaxed', 'balanced', 'thick', 'solid', '#414449'],
  ['c12', 'outer', '橄榄绿', '短夹克', '夹克', ['outer'], 'olive_khaki', 'cropped', 'regular', 'balanced', 'medium', 'solid', '#737D4A'],
  ['c13', 'outer', '黑色', '保暖羽绒服', '羽绒服', ['outer'], 'black', 'mid_long', 'relaxed', 'smooth', 'thick', 'solid', '#1B1C20'],
  ['c14', 'bottom', '牛仔蓝', '直筒裤', '牛仔裤', ['bottom'], 'denim_blue', 'long', 'regular', 'balanced', 'medium', 'solid', '#4C7298', 'pants'],
  ['c15', 'bottom', '黑色', '垂感阔腿裤', '长裤', ['bottom'], 'black', 'long', 'relaxed', 'smooth', 'medium', 'solid', '#1B1C20', 'pants'],
  ['c16', 'bottom', '卡其', '休闲直筒裤', '休闲裤', ['bottom'], 'olive_khaki', 'long', 'regular', 'balanced', 'medium', 'solid', '#C3B091', 'pants'],
  ['c17', 'bottom', '燕麦色', '百褶半裙', '百褶裙', ['bottom'], 'beige_oat', 'mid_long', 'relaxed', 'balanced', 'thin', 'solid', '#E6DEC8', 'skirt'],
  ['c18', 'bottom', '深灰', '直筒裙', '直筒裙', ['bottom'], 'gray', 'mid_long', 'regular', 'balanced', 'medium', 'check', '#5C6068', 'skirt'],
]

const SHORT_FAMILY_COLOR: Readonly<Record<ColorFamily, string>> = {
  black: '黑色', white: '白色', gray: '灰色', beige_oat: '燕麦米', camel_brown: '焦糖驼',
  navy: '藏青', denim_blue: '牛仔蓝', olive_khaki: '卡其', burgundy_red: '酒红',
  pastel_soft: '浅色', bright_accent: '亮色',
}

export function resolveShortColorPrefix(color: ColorFamily, colorHex?: string): string {
  if (colorHex) {
    const low = colorHex.toLowerCase()
    const sw = QUICK_COLOR_SWATCHES.find((s) => s.hex.toLowerCase() === low)
    if (sw) return sw.label
  }
  return SHORT_FAMILY_COLOR[color]
}

export function formatAutoGarmentName(
  baseName: string,
  colorPrefix: string,
  pattern: GarmentPattern,
): string {
  const pat = pattern === 'solid' ? '' : PATTERN_LABELS[pattern]
  return `${colorPrefix}${pat}${baseName}`
}

export const WARDROBE_CATALOG_STAPLES: readonly CatalogStapleTemplate[] = ROWS.map(
  ([templateId, group, defaultColorPrefix, baseName, family, roles, color, length, fit, texture, thickness, pattern, colorHex, bottomSubType]) => ({
    templateId,
    group,
    name: formatAutoGarmentName(baseName, defaultColorPrefix, pattern),
    baseName,
    defaultColorPrefix,
    family,
    roles,
    color,
    length,
    fit,
    texture,
    thickness,
    pattern,
    colorHex,
    ...(bottomSubType ? { bottomSubType } : {}),
  }),
)

const AUTO_COLOR_PREFIXES: readonly string[] = [
  ...new Set([
    ...ROWS.map((r) => r[2]),
    ...QUICK_COLOR_SWATCHES.map((s) => s.label),
    ...Object.values(SHORT_FAMILY_COLOR),
    ...Object.values(COLOR_WORDS).flatMap((d) => Object.keys(d)),
  ]),
].sort((a, b) => b.length - a.length)

const CATALOG_BASES: readonly string[] = [
  ...new Set(ROWS.map((r) => r[3])),
].sort((a, b) => b.length - a.length)

/**
 * Recognizes auto-generated catalog names (`[color][stripe|check|print?][catalogBase]`),
 * returning the base style noun while returning `null` for any custom hand-typed name.
 */
export function extractCatalogAutoBase(name: string): string | null {
  const trimmed = name.trim()
  for (const base of CATALOG_BASES) {
    if (!trimmed.endsWith(base) || trimmed.length <= base.length) continue
    let prefix = trimmed.slice(0, trimmed.length - base.length)
    for (const patWord of ['条纹', '格纹', '印花'] as const) {
      if (prefix.endsWith(patWord)) {
        prefix = prefix.slice(0, prefix.length - patWord.length)
        break
      }
    }
    if (AUTO_COLOR_PREFIXES.includes(prefix)) return base
  }
  return null
}

export function buildGarmentFromCatalogSelection(
  tpl: CatalogStapleTemplate,
  override?: {
    color?: ColorFamily
    colorHex?: string
    pattern?: GarmentPattern
    patternConfirmed?: boolean
    colorConfirmed?: boolean
  },
): ExtendedFiveDimGarment {
  const color = override?.color ?? tpl.color
  const colorHex = override?.colorHex ?? tpl.colorHex
  const pattern = override?.pattern ?? tpl.pattern
  const patternConfirmed = override?.patternConfirmed ?? tpl.pattern !== 'solid'
  const colorChanged = colorHex.toLowerCase() !== tpl.colorHex.toLowerCase() || color !== tpl.color
  const colorPrefix = colorChanged ? resolveShortColorPrefix(color, colorHex) : tpl.defaultColorPrefix
  const syncedName = formatAutoGarmentName(tpl.baseName, colorPrefix, pattern)
  return {
    id: `draft_${tpl.templateId}`,
    family: tpl.family,
    name: syncedName,
    autoNameBase: tpl.baseName,
    roles: [...tpl.roles],
    ...(tpl.bottomSubType ? { bottomSubType: tpl.bottomSubType } : {}),
    color,
    colorHex,
    length: tpl.length,
    fit: tpl.fit,
    texture: tpl.texture,
    thickness: tpl.thickness,
    pattern,
    patternEstimated: !patternConfirmed,
    patternConfidence: patternConfirmed ? 1 : 0.6,
    confidence: { color: override?.colorConfirmed ? 1 : 0.85, length: 0.72, fit: 0.72, texture: 0.72, thickness: 0.72 },
    source: 'inferred',
  }
}
