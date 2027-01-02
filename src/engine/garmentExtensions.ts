import type { FiveDimGarment } from './types.ts'

export type GarmentPattern = 'solid' | 'stripe' | 'check' | 'print'

export type CanonicalHeightBand = 'unset' | 'lte_157' | '158_167' | '168_177' | 'gte_178'
export type LegacyHeightBand =
  | 'under_160'
  | 'lt160'
  | 'petite'
  | '160_167'
  | '168_175'
  | '176_plus'
  | 'gte176'
export type HeightBand = CanonicalHeightBand | LegacyHeightBand

export type ShapeFocusId =
  | 'leg_lengthen'
  | 'broad_shoulder'
  | 'narrow_shoulder'
  | 'neck_elongate'
  | 'arm_line'
  | 'waist_abdomen'
  | 'hip_thigh'
  | 'calf_line'

export type LegacyShapeFocus = 'shoulder_back' | 'waist_belly'
export type ShapeFocus = 'unset' | ShapeFocusId | LegacyShapeFocus

export interface GarmentVisualExtension {
  pattern?: GarmentPattern
  patternEstimated?: boolean
  patternConfidence?: number
  autoNameBase?: string
  tags?: readonly string[]
}

export type ExtendedFiveDimGarment = FiveDimGarment & GarmentVisualExtension

export interface HeightBandOption {
  readonly id: CanonicalHeightBand
  readonly labelZh: string
  readonly shortLabelZh: string
  readonly gbt1335CodeZh: string
  readonly minCm: number | null
  readonly maxCm: number | null
}

export const HEIGHT_BAND_AUTHORITY_NOTE_ZH =
  '参考国标 GB/T 1335 服装号型 5cm 分档与服装视错觉比例原则，仅微调推荐先后顺序与温和比例贴士，不排除任何物理可穿组合。'

/**
 * Strictly disjoint, label-free height tiers aligned with GB/T 1335.1 / 1335.2
 * 5cm garment size series (±2.5 cm coverage per size):
 * <=157 (155 & below) | 158–167 (160/165) | 168–177 (170/175) | >=178 (180/185 & above).
 */
export const HEIGHT_BAND_OPTIONS: readonly HeightBandOption[] = [
  { id: 'unset', labelZh: '未设置', shortLabelZh: '未设置', gbt1335CodeZh: '不限号型', minCm: null, maxCm: null },
  { id: 'lte_157', labelZh: '≤ 157 cm', shortLabelZh: '≤157cm', gbt1335CodeZh: '155 号及以下', minCm: null, maxCm: 157.4 },
  { id: '158_167', labelZh: '158–167 cm', shortLabelZh: '158–167cm', gbt1335CodeZh: '160 / 165 基码', minCm: 157.5, maxCm: 167.4 },
  { id: '168_177', labelZh: '168–177 cm', shortLabelZh: '168–177cm', gbt1335CodeZh: '170 / 175 基码', minCm: 167.5, maxCm: 177.4 },
  { id: 'gte_178', labelZh: '≥ 178 cm', shortLabelZh: '≥178cm', gbt1335CodeZh: '180 / 185 及以上', minCm: 177.5, maxCm: null },
]

const LEGACY_HEIGHT_BAND_MAP: Readonly<Record<string, CanonicalHeightBand>> = {
  unset: 'unset',
  lte_157: 'lte_157',
  under_160: 'lte_157',
  lt160: 'lte_157',
  petite: 'lte_157',
  '158_167': '158_167',
  '160_167': '158_167',
  '168_177': '168_177',
  '168_175': '168_177',
  gte_178: 'gte_178',
  '176_plus': 'gte_178',
  gte176: 'gte_178',
}

export function normalizeHeightBand(raw: unknown): CanonicalHeightBand {
  if (typeof raw !== 'string') return 'unset'
  return LEGACY_HEIGHT_BAND_MAP[raw.trim()] ?? 'unset'
}

export interface ShapeFocusOption {
  readonly id: 'unset' | ShapeFocusId
  readonly labelZh: string
  readonly hintZh: string
  readonly shortPrincipleZh: string
  readonly mutexGroup?: 'shoulder'
}

export const SHAPE_FOCUS_OPTIONS: readonly ShapeFocusOption[] = [
  {
    id: 'unset',
    labelZh: '未设置',
    hintZh: '按均衡比例自然排序',
    shortPrincipleZh: '均衡比例',
  },
  {
    id: 'leg_lengthen',
    labelZh: '拉长腿部比例',
    hintZh: '优先高腰线、上短下长与下装顺色延伸，弱化长上衣盖臀五五分',
    shortPrincipleZh: '高腰上短下长组合',
  },
  {
    id: 'broad_shoulder',
    labelZh: '修饰肩背薄度',
    hintZh: '优先 V 领、开衫与简洁落肩纵向分割，弱化膨胀粗针高领与硬挺宽肩',
    shortPrincipleZh: 'V 领开衫与垂顺纵向分割',
    mutexGroup: 'shoulder',
  },
  {
    id: 'narrow_shoulder',
    labelZh: '撑起溜肩窄肩',
    hintZh: '优先正肩西装、挺括衬衫、连帽卫衣、结构感夹克或横条纹拓宽头肩比',
    shortPrincipleZh: '正肩挺括上装',
    mutexGroup: 'shoulder',
  },
  {
    id: 'neck_elongate',
    labelZh: '延伸颈部线条',
    hintZh: '优先 V 领开衫、翻领衬衫与敞怀外套营造颈胸纵向留白，弱化紧贴厚高领单穿',
    shortPrincipleZh: 'V 领与敞怀颈部留白',
  },
  {
    id: 'arm_line',
    labelZh: '修饰手臂线条',
    hintZh: '优先挺括衬衫袖、微宽松袖管与外搭自然遮臂，弱化无袖或紧窄袖单穿',
    shortPrincipleZh: '挺括微宽袖与外搭遮臂',
  },
  {
    id: 'waist_abdomen',
    labelZh: '柔和腰腹轮廓',
    hintZh: '优先 H 型微宽松直筒上装与敞怀外搭纵向遮挡，弱化紧身贴腹廓形',
    shortPrincipleZh: 'H 型微宽上装与敞怀遮挡',
  },
  {
    id: 'hip_thigh',
    labelZh: '优化臀胯大腿',
    hintZh: '优先高腰阔腿裤、A 字伞裙、直筒西裤或中长敞怀外套平衡量感',
    shortPrincipleZh: '高腰阔腿/A 字下装与中长外搭',
  },
  {
    id: 'calf_line',
    labelZh: '修饰小腿线条',
    hintZh: '优先垂感长款直筒裤、阔腿长裤与迷笛长裙延伸下肢线条，弱化短裤或卡小腿肚长度',
    shortPrincipleZh: '垂感长裤与过膝长裙',
  },
]

const SHAPE_FOCUS_ALIAS_MAP: Readonly<Record<string, ShapeFocusId>> = {
  leg_lengthen: 'leg_lengthen',
  broad_shoulder: 'broad_shoulder',
  shoulder_back: 'broad_shoulder',
  narrow_shoulder: 'narrow_shoulder',
  neck_elongate: 'neck_elongate',
  arm_line: 'arm_line',
  waist_abdomen: 'waist_abdomen',
  waist_belly: 'waist_abdomen',
  hip_thigh: 'hip_thigh',
  calf_line: 'calf_line',
}

export function normalizeSingleShapeFocus(raw: unknown): ShapeFocusId | null {
  if (typeof raw !== 'string') return null
  return SHAPE_FOCUS_ALIAS_MAP[raw.trim()] ?? null
}

/**
 * Normalizes multi-select array or legacy single-select string into a deduplicated
 * `ShapeFocusId[]` while enforcing shoulder-dimension mutual exclusion
 * (`broad_shoulder` vs `narrow_shoulder` — later entry wins).
 */
export function normalizeShapeFocuses(rawList?: unknown, rawSingle?: unknown): ShapeFocusId[] {
  const candidates: unknown[] = Array.isArray(rawList)
    ? rawList
    : rawList !== undefined && rawList !== null
      ? [rawList]
      : []
  if (candidates.length === 0 && rawSingle !== undefined && rawSingle !== null) {
    if (Array.isArray(rawSingle)) candidates.push(...rawSingle)
    else candidates.push(rawSingle)
  }

  const result: ShapeFocusId[] = []
  for (const item of candidates) {
    const id = normalizeSingleShapeFocus(item)
    if (!id) continue
    if (id === 'broad_shoulder') {
      const conflictIdx = result.indexOf('narrow_shoulder')
      if (conflictIdx >= 0) result.splice(conflictIdx, 1)
    } else if (id === 'narrow_shoulder') {
      const conflictIdx = result.indexOf('broad_shoulder')
      if (conflictIdx >= 0) result.splice(conflictIdx, 1)
    }
    if (!result.includes(id)) {
      result.push(id)
    }
  }
  return result
}

export function toggleShapeFocusSelection(
  current: readonly ShapeFocusId[],
  clicked: 'unset' | ShapeFocusId,
): ShapeFocusId[] {
  if (clicked === 'unset') return []
  const normalized = normalizeShapeFocuses(current)
  if (normalized.includes(clicked)) {
    return normalized.filter((id) => id !== clicked)
  }
  const withoutMutex =
    clicked === 'broad_shoulder'
      ? normalized.filter((id) => id !== 'narrow_shoulder')
      : clicked === 'narrow_shoulder'
        ? normalized.filter((id) => id !== 'broad_shoulder')
        : normalized
  return [...withoutMutex, clicked]
}

const SHAPE_OPTION_BY_ID = new Map<ShapeFocusId, ShapeFocusOption>(
  SHAPE_FOCUS_OPTIONS.filter((o): o is ShapeFocusOption & { id: ShapeFocusId } => o.id !== 'unset').map(
    (o) => [o.id, o],
  ),
)

export function describeActiveShapeFocuses(selected: readonly ShapeFocusId[]): string | null {
  const clean = normalizeShapeFocuses(selected)
  if (clean.length === 0) return null
  const metas = clean.map((id) => SHAPE_OPTION_BY_ID.get(id)).filter((m): m is ShapeFocusOption => Boolean(m))
  if (metas.length === 0) return null
  const names = metas.map((m) => m.labelZh).join(' + ')
  const principles = metas.map((m) => m.shortPrincipleZh)
  const principleText =
    principles.length <= 2
      ? principles.join('与')
      : `${principles.slice(0, -1).join('、')}与${principles[principles.length - 1]}`
  return `已按「${names}」微调排序：优先${principleText}`
}

export const PATTERN_OPTIONS: readonly { id: GarmentPattern; labelZh: string }[] = [
  { id: 'solid', labelZh: '纯色' },
  { id: 'stripe', labelZh: '条纹' },
  { id: 'check', labelZh: '格纹' },
  { id: 'print', labelZh: '印花' },
]

const VALID_PATTERNS: ReadonlySet<string> = new Set(['solid', 'stripe', 'check', 'print'])

const PATTERN_REGEX: Readonly<Record<Exclude<GarmentPattern, 'solid'>, RegExp>> = {
  check:
    /格纹|格子|千鸟格|威尔士亲王格|苏格兰格|菱格|棋盘格|餐布格|格仔|格呢|plaid|gingham|houndstooth|tartan|check/i,
  stripe: /条纹|海魂|条子|竖条|横条|细条|宽条|间条|条纹衫|stripe/i,
  print:
    /彩花|碎花|印花|花朵|小花|大花|花卉|花纹|波点|圆点|豹纹|斑马纹|迷彩|扎染|提花|图案|腰果花|佩斯利|字母印|卡通印|floral|polka|paisley|camo|print/i,
}

export interface PatternTitleDetection {
  readonly pattern: GarmentPattern
  readonly patternEstimated: boolean
  readonly confidence: number
  readonly matchedKeyword?: string
}

/**
 * Conservatively detects garment pattern from product title / garment name.
 * Defaults to `'solid'` with `patternEstimated: true` whenever no explicit
 * stripe/check/print keyword is present — NEVER guesses check/print blindly!
 */
export function detectPatternFromTitle(rawText: string): PatternTitleDetection {
  const text = rawText.normalize('NFKC').replace(/\s+/g, '')
  const positive = text.replace(
    /无(?:印花|图案|花纹|条纹|格纹)|(?:印花|图案|花纹)(?:未知|不详|未明)/g,
    '',
  )
  const hits: [Exclude<GarmentPattern, 'solid'>, string][] = []
  for (const key of ['check', 'stripe', 'print'] as const) {
    const m = positive.match(PATTERN_REGEX[key])?.[0]
    if (m) hits.push([key, m])
  }
  if (hits.length === 0) {
    const explicitSolid = text.match(/纯色|素色|净色|无印花|无图案|无花纹/)?.[0]
    return {
      pattern: 'solid',
      patternEstimated: !explicitSolid,
      confidence: explicitSolid ? 0.94 : 0.55,
      matchedKeyword: explicitSolid,
    }
  }
  hits.sort((a, b) => b[1].length - a[1].length)
  return {
    pattern: hits[0][0],
    patternEstimated: false,
    confidence: 0.94,
    matchedKeyword: hits[0][1],
  }
}

export function isValidGarmentPattern(val: unknown): val is GarmentPattern {
  return typeof val === 'string' && VALID_PATTERNS.has(val)
}

export function resolveGarmentPattern(garment: FiveDimGarment): GarmentPattern {
  const ext = garment as ExtendedFiveDimGarment
  if (isValidGarmentPattern(ext.pattern)) {
    return ext.pattern
  }
  const detected = detectPatternFromTitle(`${garment.name} ${garment.family}`)
  return detected.pattern
}

export function isGarmentPatternEstimated(garment: FiveDimGarment): boolean {
  const ext = garment as ExtendedFiveDimGarment
  if (typeof ext.patternEstimated === 'boolean') return ext.patternEstimated
  if (typeof ext.patternConfidence === 'number' && ext.patternConfidence >= 0.9) return false
  if (isValidGarmentPattern(ext.pattern) && ext.pattern !== 'solid') return false
  return detectPatternFromTitle(`${garment.name} ${garment.family}`).patternEstimated
}

export function withGarmentPattern(
  garment: FiveDimGarment,
  pattern: GarmentPattern,
  confirmed = true,
): ExtendedFiveDimGarment {
  return {
    ...(garment as ExtendedFiveDimGarment),
    pattern,
    patternEstimated: !confirmed,
    patternConfidence: confirmed ? 1 : 0.55,
  }
}

const ONE_PIECE_DRESS_EXPLICIT_RE =
  /(?<!半身|半)(?:连衣裙|连身裙|茶歇裙|衬衫裙|吊带裙|背心裙|卫衣裙|毛衣裙|针织裙(?:连衣)?|T恤裙|polo裙|西装裙|礼服裙|沙滩裙|旗袍)/i
const ONE_PIECE_MAXI_DRESS_RE =
  /(?:碎花|彩花|印花|小花|花朵|波点|法式|度假|雪纺|真丝|吊带|无袖|收腰|方领|V领)长裙/i
const HALF_SKIRT_GUARD_RE = /半身|半裙|百褶|直筒|直身|包臀|一步|鱼尾|伞裙|A字裙|短裙/i

export function matchesOnePieceDressTitle(rawText: string): boolean {
  const text = rawText.normalize('NFKC').replace(/\s+/g, '')
  if (ONE_PIECE_DRESS_EXPLICIT_RE.test(text)) return true
  if (!HALF_SKIRT_GUARD_RE.test(text) && ONE_PIECE_MAXI_DRESS_RE.test(text)) return true
  return false
}

/**
 * Deterministic one-piece dress detector without mutating frozen `src/engine/types.ts`.
 * A one-piece dress uses `roles: ['inner']` under the hood while covering both upper
 * and lower body (never paired with pants/skirts; wearable solo or under open mid/outer layers).
 */
export function isOnePieceDress(
  garment: Pick<FiveDimGarment, 'name' | 'family' | 'roles' | 'bottomSubType'>,
): boolean {
  if (garment.roles.includes('bottom') || garment.roles.includes('outer')) return false
  if (garment.roles.includes('mid') && !garment.roles.includes('inner')) return false
  const ext = garment as Partial<GarmentVisualExtension>
  if (ext.tags?.includes('separate_top')) return false
  if (ext.tags?.includes('one_piece_dress')) return true
  if (garment.family === '连衣裙') return true
  return matchesOnePieceDressTitle(`${garment.name} ${garment.family}`)
}
