import { z } from 'zod'

export const RERANK_MAX_BYTES = 2999
export const RERANK_ATTEMPT_MS = 5000
// Two sequential providers, plus time for the browser ↔ gateway round trip.
export const RERANK_CLIENT_MS = 2 * RERANK_ATTEMPT_MS + 2000

export const RERANK_SLOT_KEYS = ['c0', 'c1', 'c2', 'c3', 'c4', 'c5'] as const
export type RerankSlotKey = (typeof RERANK_SLOT_KEYS)[number]

export const STANDARD_CATEGORY_LABELS = [
  '圆领短袖 T 恤',
  '圆领长袖衫 / 打底衫',
  '高领罗纹针织',
  '建筑感翻领衬衫',
  '细肩带吊带衫',
  '无袖罗纹背心',
  '翻领短袖 Polo 衫',
  '一体收腰连衣裙',
  '圆领羊毛针织衫',
  'V 领开衫毛衣',
  '落肩连帽卫衣',
  '无袖马甲背心',
  '廓形通勤西装',
  '垂坠风衣 / 长大衣',
  '绗缝羽绒 / 棉服',
  '利落短款夹克',
  '高腰直筒裤',
  '松弛垂感阔腿裤',
  '利落短裤',
  '直筒半身裙',
  '百褶半身裙',
  '经典半身裙',
] as const
export type StandardCategoryLabel = (typeof STANDARD_CATEGORY_LABELS)[number]

export const STANDARD_COLOR_LABELS = [
  '炭墨黑',
  '柔白/本白',
  '高级灰',
  '燕麦米白',
  '焦糖驼棕',
  '深海藏青',
  '丹宁靛蓝',
  '橄榄卡其',
  '酒红安可拉',
  '浅色柔调',
  '高饱和点睛',
  '浅蓝',
  '牛仔蓝',
  '藏青',
  '纯白',
  '燕麦米',
  '浅灰',
  '炭灰',
  '曜石黑',
  '卡其',
  '焦糖驼',
  '橄榄绿',
  '酒红',
  '柔粉',
  '中性灰米',
] as const
export type StandardColorLabel = (typeof STANDARD_COLOR_LABELS)[number]

export const STANDARD_STYLE_PREFERENCES = [
  '百搭优先',
  '清爽日常',
  '极简职场静奢',
  '复古松弛工装',
  '学院知识分子',
  '都市轻户外',
  '温柔针织松弛',
] as const
export type StandardStylePreference = (typeof STANDARD_STYLE_PREFERENCES)[number]

const slotKey = z.enum(RERANK_SLOT_KEYS)

const fields = {
  role: z.enum(['inner', 'mid', 'outer', 'bottom']),
  standardCategory: z.enum(STANDARD_CATEGORY_LABELS),
  colorLabel: z.enum(STANDARD_COLOR_LABELS),
  pattern: z.enum(['solid', 'stripe', 'check', 'print']),
  texture: z.enum(['fuzzy', 'smooth', 'balanced']),
  length: z.enum(['cropped', 'regular', 'mid_long', 'long']),
  fit: z.enum(['slim', 'regular', 'relaxed']),
}

// Strict privacy-sanitized 7-field closed-set tuple: zero free-text names, zero persistent IDs, zero photos.
const compactItem = z.tuple([
  fields.role,
  fields.standardCategory,
  fields.colorLabel,
  fields.pattern,
  fields.texture,
  fields.length,
  fields.fit,
])

const item = z.union([
  compactItem,
  z
    .object(fields)
    .strict()
    .transform(
      (g): z.infer<typeof compactItem> => [
        g.role,
        g.standardCategory,
        g.colorLabel,
        g.pattern,
        g.texture,
        g.length,
        g.fit,
      ],
    ),
])

const context = {
  climateZone: z
    .enum([
      'north_heating',
      'jiangnan_humid_cold',
      'south_warm',
      'southwest_mild',
      'northwest_dry',
    ])
    .optional(),
  season: z.enum(['winter', 'transition', 'summer']).optional(),
  temperatureC: z.number().finite().min(-90).max(65).optional(),
  isHeatedIndoor: z.boolean().optional(),
  stylePreference: z.enum(STANDARD_STYLE_PREFERENCES).optional(),
  heightBand: z
    .enum([
      'unset',
      'lte_157',
      '158_167',
      '168_177',
      'gte_178',
      'under_160',
      '160_167',
      '168_175',
      '176_plus',
    ])
    .optional(),
  shapeFocus: z
    .enum([
      'unset',
      'leg_lengthen',
      'broad_shoulder',
      'narrow_shoulder',
      'neck_elongate',
      'arm_line',
      'waist_abdomen',
      'hip_thigh',
      'calf_line',
      'shoulder_back',
      'waist_belly',
    ])
    .optional(),
  shapeFocuses: z
    .array(
      z.enum([
        'leg_lengthen',
        'broad_shoulder',
        'narrow_shoulder',
        'neck_elongate',
        'arm_line',
        'waist_abdomen',
        'hip_thigh',
        'calf_line',
      ]),
    )
    .max(8)
    .optional(),
}

const identity = { outfitKey: slotKey, localScore: z.number().finite() }

export const RerankRequestSchema = z
  .object({
    ...context,
    candidates: z
      .array(z.object({ ...identity, items: z.array(item).min(1).max(4) }).strict())
      .min(2)
      .max(6),
  })
  .strict()
  .refine((v) => new Set(v.candidates.map((c) => c.outfitKey)).size === v.candidates.length)

export type OutfitRerankPayload = z.input<typeof RerankRequestSchema>
export type RerankRequest = z.output<typeof RerankRequestSchema>

// Large four-layer slates repeat shared garments. Index sanitized summaries once,
// then expand and validate through the same strict schema before hashing or prompting.
const indexedRequest = z
  .object({
    ...context,
    catalog: z.array(compactItem).min(1).max(24),
    candidates: z
      .array(
        z
          .object({
            ...identity,
            items: z.array(z.number().int().min(0).max(23)).min(1).max(4),
          })
          .strict(),
      )
      .min(2)
      .max(6),
  })
  .strict()
  .transform(({ catalog, candidates, ...rest }) => ({
    ...rest,
    candidates: candidates.map((c) => ({ ...c, items: c.items.map((i) => catalog[i]) })),
  }))
  .pipe(RerankRequestSchema)

export const RerankWireSchema = z.union([RerankRequestSchema, indexedRequest])

export function encodeRerankRequest(payload: OutfitRerankPayload) {
  const req = RerankRequestSchema.parse(payload)
  const plain = JSON.stringify(req)
  const encoder = new TextEncoder()
  if (encoder.encode(plain).length <= RERANK_MAX_BYTES) return plain
  const catalog: z.infer<typeof compactItem>[] = []
  const index = new Map<string, number>()
  const candidates = req.candidates.map((c) => ({
    ...c,
    items: c.items.map((summary) => {
      const id = JSON.stringify(summary)
      if (!index.has(id)) index.set(id, catalog.push(summary) - 1)
      return index.get(id)!
    }),
  }))
  const packed = JSON.stringify({ ...req, catalog, candidates })
  return encoder.encode(packed).length <= RERANK_MAX_BYTES ? packed : null
}

function cleanNote(raw: string) {
  const note = raw
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}*_~#>\[\]()<>{}|\\\x60!+-]/gu, '')
    .trim()
  const normalized = note.normalize('NFKC').replace(/\s/g, '')
  if (/必买|必入|准确率|百分之|%|下单|抢购|保证|https?:|www\./i.test(normalized)) return ''
  return Array.from(note).slice(0, 42).join('')
}

const modelOutput = z
  .object({
    rankedKeys: z.array(z.string().max(16)).max(64),
    stylistNote: z.string().max(2048).transform(cleanNote),
  })
  .strict()

export const RerankSuccessSchema = z
  .object({
    ok: z.literal(true),
    available: z.literal(true),
    rankedKeys: z.array(slotKey).min(2).max(6),
    stylistNote: z.string().max(84).transform(cleanNote),
  })
  .strict()
export type RerankSuccess = z.infer<typeof RerankSuccessSchema>
export type RerankGatewayFallbackReason = 'NO_API_KEY' | 'RATE_LIMITED' | 'UPSTREAM_FALLBACK'
export type RerankFallbackReason = RerankGatewayFallbackReason | 'NETWORK_ERROR'
export type OutfitRerankResult = RerankSuccess | {
  available: false
  rankedKeys: RerankSlotKey[]
  reason: RerankFallbackReason
}

/**
 * Strict exact-bijection permutation validator.
 * Rejects empty, partial, duplicate, or unknown rankedKeys by throwing so the gateway
 * fails over to the backup provider (or returns available: false) rather than disguising
 * an incomplete LLM output as a successful cloud rerank.
 */
export function validateRanking(raw: unknown, req: RerankRequest): RerankSuccess {
  const { rankedKeys, stylistNote } = modelOutput.parse(raw)
  const expected = new Set<string>(req.candidates.map((c) => c.outfitKey))
  if (rankedKeys.length !== expected.size) {
    throw new Error('INVALID_RANKING_LENGTH')
  }
  const seen = new Set<string>()
  for (const k of rankedKeys) {
    if (!expected.has(k) || seen.has(k)) {
      throw new Error('INVALID_RANKING_PERMUTATION')
    }
    seen.add(k)
  }
  return RerankSuccessSchema.parse({
    ok: true,
    available: true,
    rankedKeys,
    stylistNote,
  })
}

/** Bound fetch AND body reads, even if a transport ignores abort. */
export async function withDeadline<T>(
  parent: AbortSignal | undefined,
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  parent?.throwIfAborted()
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, ms)
  parent?.addEventListener('abort', abort, { once: true })
  const signal = controller.signal
  const end = performance.now() + ms
  try {
    const value = await new Promise<T>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      work(signal).then(resolve, reject)
    })
    if (performance.now() >= end) throw new Error('Timeout')
    signal.throwIfAborted()
    return value
  } finally {
    clearTimeout(timer)
    parent?.removeEventListener('abort', abort)
    abort()
  }
}
