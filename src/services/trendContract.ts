import { z } from 'zod'
import type { ColorFamily, FitTier, LengthTier, LocalTrendPack, TextureTier } from '../engine/types.ts'

export const COLOR_FAMILY_VALUES = [
  'black',
  'white',
  'gray',
  'beige_oat',
  'camel_brown',
  'navy',
  'denim_blue',
  'olive_khaki',
  'burgundy_red',
  'pastel_soft',
  'bright_accent',
] as const satisfies readonly ColorFamily[]
export const LENGTH_TIER_VALUES = ['cropped', 'regular', 'mid_long', 'long'] as const satisfies readonly LengthTier[]
export const FIT_TIER_VALUES = ['slim', 'regular', 'relaxed'] as const satisfies readonly FitTier[]
export const TEXTURE_TIER_VALUES = ['fuzzy', 'smooth', 'balanced'] as const satisfies readonly TextureTier[]

export const TrendRequestSchema = z.object({
  task: z.literal('compile_trend'),
  text: z.string().trim().min(4).max(200),
  region: z.enum(['全国', '华北', '东北', '华东', '华中', '华南', '西北', '西南']).default('全国'),
  season: z.enum(['四季', '春夏', '秋冬', '春秋', '春季', '夏季', '秋季', '冬季']).default('四季'),
  imageDataUrl: z.never().optional(),
}).strict()

const boost = z.number().finite().min(-2).max(2)
  .transform(v => Math.max(-0.35, Math.min(0.45, Number(v.toFixed(3)))))

function boostGroup<K extends string>(keys: readonly K[]) {
  // Only validate known dimensions. Unknown provider keys never enter the ranking weights.
  const shape = Object.fromEntries(keys.map(key => [key, boost])) as Record<K, typeof boost>
  return z.object(shape).partial()
}

const chinese = z.string().regex(/^[\p{Script=Han}A-Za-z0-9\p{P}\p{Zs}+&]+$/u).trim().regex(/\p{Script=Han}/u)
const styleAliases = new Map([['workwear', '工装 Workwear'], ['ivy', '常春藤 Ivy'], ['clean fit', '简约 Clean Fit']])
const styleTag = z.string().transform(tag => styleAliases.get(tag.toLowerCase()) ?? tag)
  .pipe(chinese.min(1).max(24))

export const ExtractedTrendPackSchema = z.object({
  region: TrendRequestSchema.shape.region.catch('全国'),
  season: TrendRequestSchema.shape.season.catch('四季'),
  summary: chinese.min(2).max(80),
  colorBoosts: boostGroup(COLOR_FAMILY_VALUES).default({}),
  textureBoosts: boostGroup(TEXTURE_TIER_VALUES).default({}),
  fitBoosts: boostGroup(FIT_TIER_VALUES).default({}),
  lengthBoosts: boostGroup(LENGTH_TIER_VALUES).default({}),
  styleTags: z.array(styleTag).min(1).max(8),
}).strict().refine(pack =>
  [pack.colorBoosts, pack.textureBoosts, pack.fitBoosts, pack.lengthBoosts]
    .some(group => Object.values(group).some(value => value !== 0)),
  'No style preference',
) satisfies z.ZodType<Omit<LocalTrendPack, 'id' | 'updatedAt'>, z.ZodTypeDef, unknown>

export type ExtractedTrendPackPayload = z.infer<typeof ExtractedTrendPackSchema>

export const TrendSuccessSchema = z.object({
  ok: z.literal(true),
  task: z.literal('compile_trend'),
  zeroSpendEnforced: z.literal(true),
  provider: z.enum(['zhipu', 'siliconflow-cn']),
  model: z.string().trim().min(1).max(64),
  data: ExtractedTrendPackSchema,
})
