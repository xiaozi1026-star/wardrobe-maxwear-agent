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
import {
  isGarmentPatternEstimated,
  isOnePieceDress,
  NEUTRAL_UNKNOWN_HEX,
  parseEcommerceTitle,
  resolveGarmentHex,
  resolveGarmentPattern,
  type ExtendedFiveDimGarment,
  type GarmentPattern,
} from '../engine/index.ts'

export type QuickCategoryId =
  | 'inner'
  | 'mid'
  | 'cardigan'
  | 'outer'
  | 'dress'
  | 'pants'
  | 'skirt'

export interface QuickCategoryPreset {
  readonly id: QuickCategoryId
  readonly shortLabel: string
  readonly label: string
  readonly roles: readonly LayerRole[]
  readonly bottomSubType?: BottomSubType
  readonly family: string
  readonly defaultThickness: ThicknessTier
  readonly defaultLength?: LengthTier
  readonly autoPhotoName: string
  readonly tags?: readonly string[]
}

export const QUICK_CATEGORY_PRESETS: readonly QuickCategoryPreset[] = [
  {
    id: 'inner',
    shortLabel: '内搭(T恤/衬衫/吊带)',
    label: '内搭(T恤/衬衫/吊带)',
    roles: ['inner'],
    family: '上衣',
    defaultThickness: 'thin',
    autoPhotoName: '实拍上衣内搭',
    tags: ['separate_top'],
  },
  {
    id: 'mid',
    shortLabel: '毛衣/卫衣(中层)',
    label: '毛衣/卫衣(中层)',
    roles: ['mid'],
    family: '毛衣',
    defaultThickness: 'medium',
    autoPhotoName: '实拍套头毛衣',
    tags: ['separate_top'],
  },
  {
    id: 'cardigan',
    shortLabel: '两穿开衫',
    label: '两穿开衫',
    roles: ['mid', 'outer'],
    family: '开衫',
    defaultThickness: 'medium',
    autoPhotoName: '实拍针织开衫',
    tags: ['separate_top'],
  },
  {
    id: 'outer',
    shortLabel: '外套(大衣/夹克/羽绒)',
    label: '外套(大衣/夹克/羽绒)',
    roles: ['outer'],
    family: '外套',
    defaultThickness: 'thick',
    autoPhotoName: '实拍开合外套',
    tags: ['separate_top'],
  },
  {
    id: 'dress',
    shortLabel: '连衣裙',
    label: '连衣裙(上下一体)',
    roles: ['inner'],
    family: '连衣裙',
    defaultThickness: 'thin',
    defaultLength: 'mid_long',
    autoPhotoName: '实拍连衣裙',
    tags: ['one_piece_dress'],
  },
  {
    id: 'pants',
    shortLabel: '裤装',
    label: '裤装',
    roles: ['bottom'],
    bottomSubType: 'pants',
    family: '长裤',
    defaultThickness: 'medium',
    defaultLength: 'long',
    autoPhotoName: '实拍长裤',
    tags: [],
  },
  {
    id: 'skirt',
    shortLabel: '半裙',
    label: '半裙',
    roles: ['bottom'],
    bottomSubType: 'skirt',
    family: '半身裙',
    defaultThickness: 'thin',
    defaultLength: 'mid_long',
    autoPhotoName: '实拍半身裙',
    tags: [],
  },
]

export function getQuickCategoryPreset(id: QuickCategoryId): QuickCategoryPreset {
  return QUICK_CATEGORY_PRESETS.find((p) => p.id === id) ?? QUICK_CATEGORY_PRESETS[1]
}

export function resolveQuickCategoryId(
  g: Pick<FiveDimGarment, 'roles' | 'bottomSubType'> &
    Partial<Pick<ExtendedFiveDimGarment, 'name' | 'family' | 'tags'>>,
): QuickCategoryId {
  if (g.roles.includes('bottom')) {
    return g.bottomSubType === 'skirt' ? 'skirt' : 'pants'
  }
  if (g.roles.includes('mid') && g.roles.includes('outer')) return 'cardigan'
  if (g.roles.includes('outer')) return 'outer'
  if (g.roles.includes('mid')) return 'mid'
  if (
    isOnePieceDress({
      name: g.name ?? '',
      family: g.family ?? '',
      roles: g.roles,
      bottomSubType: g.bottomSubType,
      ...(g.tags ? { tags: g.tags } : {}),
    } as FiveDimGarment)
  ) {
    return 'dress'
  }
  return 'inner'
}

export interface MinimalDraftInference {
  readonly hasCategorySignal: boolean
  readonly categoryId: QuickCategoryId
  readonly roles: LayerRole[]
  readonly bottomSubType?: BottomSubType
  readonly family: string
  readonly tags?: readonly string[]
  readonly hasColorSignal: boolean
  readonly color: ColorFamily
  readonly colorHex?: string
  readonly length: LengthTier
  readonly fit: FitTier
  readonly texture: TextureTier
  readonly thickness: ThicknessTier
  readonly pattern: GarmentPattern
  readonly patternEstimated: boolean
  readonly priceCny?: number
}

const EXPLICIT_CATEGORY_RE =
  /连衣裙|连身裙|茶歇裙|衬衫裙|吊带裙|背心裙|卫衣裙|毛衣裙|沙滩裙|旗袍|短裤|五分裤|热裤|百慕大|半裙|半身裙|A字裙|百褶裙|伞裙|直筒裙|牛仔裙|针织裙|包臀裙|一步裙|铅笔裙|鱼尾裙|长裙|短裙|裙|牛仔裤|西装裤|西裤|阔腿裤|香蕉裤|弯刀裤|拖地裤|直筒裤|铅笔裤|烟管裤|鲨鱼裤|小脚裤|微喇裤|伞兵裤|工装裤|卫裤|运动裤|慢跑裤|休闲裤|打底裤|瑜伽裤|裤|羽绒服|羽绒|鹅绒服|鸭绒服|泡芙服|大衣|双面呢|羊绒大衣|毛呢外套|毛呢大衣|呢大衣|麦尔登呢|风衣|西装|西服|夹克|皮衣|皮夹克|棉服|棉袄|棉衣|防晒衣|皮肤衣|面包服|冲锋衣|派克|外套|棒球服|飞行员|牛仔外套|工装外套|开衫|罩衫|毛衣|羊毛衫|羊绒衫|针织衫|针织|套头衫|套头|卫衣|抓绒|摇粒绒|马甲|坎肩|背心|衬衫|衬衣|牛津纺|长袖T恤|长袖衫|长袖|T恤|短袖|打底衫|打底|雪纺衫|吊带|细肩带|抹胸|POLO|polo/i

/**
 * Pure deterministic real-time draft inference for the minimal add-garment modal.
 * Syncs category (7 presets including one-piece dress), color swatch (OKLCH/sRGB truth),
 * and collapsible physical attributes as the user types a garment title.
 */
export function inferMinimalDraftFromTitle(rawTitle: string): MinimalDraftInference | null {
  const cleaned = rawTitle.trim()
  if (!cleaned) return null
  const parsed = parseEcommerceTitle(cleaned)
  const g = parsed.garment as ExtendedFiveDimGarment
  const hasCategorySignal = EXPLICIT_CATEGORY_RE.test(cleaned)
  const categoryId = resolveQuickCategoryId(g)
  const resolvedHex = resolveGarmentHex(g)
  const hasColorSignal =
    (g.confidence.color ?? 0) >= 0.6 ||
    resolvedHex.toLowerCase() !== NEUTRAL_UNKNOWN_HEX.toLowerCase()

  return {
    hasCategorySignal,
    categoryId,
    roles: [...g.roles],
    bottomSubType: g.roles.includes('bottom') ? (g.bottomSubType ?? 'pants') : undefined,
    family: g.family,
    tags: g.tags,
    hasColorSignal,
    color: g.color,
    colorHex: hasColorSignal ? resolvedHex : undefined,
    length: g.length,
    fit: g.fit,
    texture: g.texture,
    thickness: g.thickness,
    pattern: resolveGarmentPattern(g),
    patternEstimated: isGarmentPatternEstimated(g),
    priceCny: g.priceCny,
  }
}
