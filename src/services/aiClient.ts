import type { ColorFamily, FiveDimGarment, LocalTrendPack } from '../engine/types.ts'
import {
  compileTrendTextToPack,
  parseEcommerceTitle,
  resolveGarmentPattern,
  withGarmentPattern,
  type GarmentPattern,
  type RankedOutfitOption,
} from '../engine/index.ts'
import {
  encodeRerankRequest,
  RERANK_CLIENT_MS,
  RERANK_SLOT_KEYS,
  RerankSuccessSchema,
  STANDARD_CATEGORY_LABELS,
  STANDARD_COLOR_LABELS,
  withDeadline,
  type OutfitRerankPayload,
  type OutfitRerankResult,
  type RerankSlotKey,
  type StandardCategoryLabel,
  type StandardColorLabel,
} from './rerankContract.ts'
import { getArchetypeLabel, inferGarmentArchetype } from './garmentModeling.ts'
import { TrendRequestSchema, TrendSuccessSchema } from './trendContract.ts'
import { COLOR_LABELS, getGarmentColorLabel } from './labels.ts'

export type { OutfitRerankPayload, OutfitRerankResult, RerankSlotKey } from './rerankContract.ts'

const STANDARD_CATEGORY_SET = new Set<string>(STANDARD_CATEGORY_LABELS)
const STANDARD_COLOR_SET = new Set<string>(STANDARD_COLOR_LABELS)

function toStandardCategory(g: FiveDimGarment): StandardCategoryLabel {
  const label = getArchetypeLabel(inferGarmentArchetype(g))
  return STANDARD_CATEGORY_SET.has(label) ? (label as StandardCategoryLabel) : '圆领羊毛针织衫'
}

function toStandardColorLabel(g: FiveDimGarment): StandardColorLabel {
  const label = getGarmentColorLabel(g)
  if (STANDARD_COLOR_SET.has(label)) return label as StandardColorLabel
  const fallback = COLOR_LABELS[g.color]
  return STANDARD_COLOR_SET.has(fallback) ? (fallback as StandardColorLabel) : '中性灰米'
}

/**
 * Project ONLY privacy-sanitized closed-set fields using an ephemeral per-request slot key (`c0`..`c5`).
 * Never transmits persistent garment IDs, user-typed custom names, photos, or prices.
 */
export function toRerankCandidate(
  outfit: RankedOutfitOption,
  slotIndex: number,
): OutfitRerankPayload['candidates'][number] {
  const slotKey: RerankSlotKey = RERANK_SLOT_KEYS[Math.max(0, Math.min(5, slotIndex))] ?? 'c0'
  return {
    outfitKey: slotKey,
    localScore: outfit.finalRankScore,
    items: outfit.items.map((g) => ({
      role: g.roles[0] ?? 'mid',
      standardCategory: toStandardCategory(g),
      colorLabel: toStandardColorLabel(g),
      pattern: resolveGarmentPattern(g),
      texture: g.texture,
      length: g.length,
      fit: g.fit,
    })),
  }
}

export async function requestOutfitAestheticRerank(
  payload: OutfitRerankPayload, signal?: AbortSignal,
): Promise<OutfitRerankResult> {
  const fallback = {
    available: false, rankedKeys: payload.candidates.map(c => c.outfitKey), reason: 'UPSTREAM_FALLBACK',
  } as const
  try {
    return await withDeadline(signal, RERANK_CLIENT_MS, async (bounded) => {
      const body = encodeRerankRequest(payload)
      if (!body) return fallback
      const response = await fetch('/api/rerank', {
        method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error',
        body, signal: bounded,
      })
      if (!response.ok) return fallback
      const data = await response.json()
      if (data?.ok === true && data.available === false) {
        const reason: unknown = data.reason
        if (reason === 'NO_API_KEY' || reason === 'RATE_LIMITED') return { ...fallback, reason }
        return fallback
      }
      const parsed = RerankSuccessSchema.safeParse(data)
      if (!parsed.success) return fallback
      const keys = new Set(fallback.rankedKeys)
      const ranked = parsed.data.rankedKeys
      return ranked.length === keys.size && ranked.every(key => keys.delete(key)) ? parsed.data : fallback
    })
  } catch {
    return { ...fallback, reason: 'NETWORK_ERROR' }
  }
}

export interface GatewayHealthSnapshot {
  reachable: boolean
  ok: boolean
  service: string
  stage: string
  port: number
  zeroSpendEnforced: boolean
  providersConfigured: {
    zhipu: boolean
    siliconflow: boolean
  }
  freeModels?: {
    zhipu: { text: string; vision: string }
    siliconflow: { text: string; vision: string }
  }
  limits?: {
    ingress: number
    inputBytes: number
    maxPixels: number
    ipBurst: number
    ipPerMinute: number
  }
  cache: {
    size: number
    calculatedSize: number
    maxBytes: number
    maxEntries?: number
    ttlMs?: number
  }
  inFlight?: number
  checkedAt: string
}

export interface GarmentParseOutcome {
  garment: FiveDimGarment
  engine: 'gateway' | 'local_fallback'
  provider?: string
  model?: string
  cached?: boolean
  notice: string
  matchedKeywords: readonly string[]
}

export type TrendCompileOutcome = { pack: LocalTrendPack; notice: string } & (
  | { source: 'cloud'; engine: 'gateway'; provider: 'zhipu' | 'siliconflow-cn'; model: string }
  | { source: 'local'; engine: 'local_fallback'; fallbackReason: string }
)

export async function fetchGatewayHealth(): Promise<GatewayHealthSnapshot> {
  const checkedAt = new Date().toISOString()
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('offline')
    const res = await fetch('/api/health', { method: 'GET' })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    const json = (await res.json()) as Partial<GatewayHealthSnapshot>
    return {
      reachable: true,
      ok: Boolean(json.ok),
      service: json.service ?? 'maxwear-gateway',
      stage: json.stage ?? 'production',
      port: json.port ?? 7860,
      zeroSpendEnforced: json.zeroSpendEnforced ?? true,
      providersConfigured: json.providersConfigured ?? { zhipu: false, siliconflow: false },
      freeModels: json.freeModels,
      limits: json.limits,
      cache: json.cache ?? { size: 0, calculatedSize: 0, maxBytes: 16 * 1024 * 1024 },
      inFlight: json.inFlight ?? 0,
      checkedAt,
    }
  } catch {
    return {
      reachable: false,
      ok: false,
      service: 'maxwear-gateway',
      stage: 'offline-local-only',
      port: 7860,
      zeroSpendEnforced: true,
      providersConfigured: { zhipu: false, siliconflow: false },
      cache: { size: 0, calculatedSize: 0, maxBytes: 16 * 1024 * 1024 },
      inFlight: 0,
      checkedAt,
    }
  }
}

/**
 * Synchronous (<1ms) local title parser for instant candidate evaluation without ever blocking
 * on /api/ai network latency.
 */
export function buildLocalTitleCandidate(rawText: string, explicitId?: string): GarmentParseOutcome {
  const cleanedText = rawText.trim() || '实拍套头毛衣'
  const parsed = parseEcommerceTitle(cleanedText, 'cand')
  const garment: FiveDimGarment = {
    ...parsed.garment,
    id: explicitId ?? `cand_${Date.now()}`,
    name: cleanedText,
  }
  return {
    garment,
    engine: 'local_fallback',
    notice: '已由本地引擎即时解析商品特征并生成彩铅预览',
    matchedKeywords: parsed.matchedKeywords,
  }
}

export async function parseGarmentWithFallback(input: {
  text?: string
  imageDataUrl?: string
  dominantColor?: ColorFamily
  dominantHex?: string
  inferredLength?: FiveDimGarment['length']
  inferredFit?: FiveDimGarment['fit']
  inferredTexture?: FiveDimGarment['texture']
  inferredRoles?: FiveDimGarment['roles']
  inferredBottomSubType?: FiveDimGarment['bottomSubType']
  inferredThickness?: FiveDimGarment['thickness']
  inferredPattern?: GarmentPattern
  patternEstimated?: boolean
  inferredGarmentName?: string
  inferredFamily?: string
  allowCloud?: boolean
  timeoutMs?: number
  signal?: AbortSignal
}): Promise<GarmentParseOutcome> {
  const cleanedText = input.text?.trim() ?? ''
  const shouldUseCloud = !input.imageDataUrl && (input.allowCloud ?? true)
  const timeoutMs = input.timeoutMs ?? 1800

  if (shouldUseCloud) {
    try {
      const outcome = await withDeadline(input.signal, timeoutMs, async (bounded) => {
        const res = await fetch('/api/ai', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: bounded,
          body: JSON.stringify({
            task: 'parse_title',
            text: cleanedText || undefined,
          }),
        })

        if (!res.ok) return null
        const payload = (await res.json()) as {
          ok: boolean
          cached?: boolean
          provider?: string
          model?: string
          data?: {
            name: string
            family: string
            roles: FiveDimGarment['roles']
            bottomSubType?: FiveDimGarment['bottomSubType']
            color: ColorFamily
            colorHex?: string
            length: FiveDimGarment['length']
            fit: FiveDimGarment['fit']
            texture: FiveDimGarment['texture']
            thickness: FiveDimGarment['thickness']
            confidence?: FiveDimGarment['confidence']
            priceCny?: number
          }
        }
        if (!payload.ok || !payload.data) return null
        const d = payload.data
        const garment: FiveDimGarment = {
          id: `cand_${Date.now()}`,
          family: d.family || 'custom_item',
          name: d.name,
          roles: d.roles.length > 0 ? d.roles : ['outer'],
          bottomSubType: d.roles.includes('bottom') ? d.bottomSubType ?? 'pants' : undefined,
          color: d.color,
          colorHex: input.dominantHex ?? d.colorHex,
          length: d.length,
          fit: d.fit,
          texture: d.texture,
          thickness: d.thickness,
          confidence: d.confidence ?? { color: 0.85, length: 0.8, fit: 0.75, texture: 0.8, thickness: 0.78 },
          source: 'ocr',
          priceCny: d.priceCny,
        }
        return {
          garment,
          engine: 'gateway' as const,
          provider: payload.provider,
          model: payload.model,
          cached: Boolean(payload.cached),
          notice: `已识别商品标题并生成彩铅预览`,
          matchedKeywords: [] as readonly string[],
        }
      })
      if (outcome) return outcome
    } catch {
      // Fall through cleanly to local deterministic parser
    }
  }

  const fallbackTitle = cleanedText || input.inferredGarmentName || '实拍套头毛衣'
  const parsed = parseEcommerceTitle(fallbackTitle, 'cand')
  const useVisionStructure = !cleanedText && Boolean(input.inferredRoles?.length)
  const resolvedRoles = useVisionStructure && input.inferredRoles ? [...input.inferredRoles] : parsed.garment.roles
  const resolvedBottomSub = resolvedRoles.includes('bottom')
    ? (useVisionStructure ? input.inferredBottomSubType : parsed.garment.bottomSubType) ?? 'pants'
    : undefined
  const garment: FiveDimGarment = {
    ...parsed.garment,
    id: `cand_${Date.now()}`,
    name: cleanedText || input.inferredGarmentName || parsed.garment.name,
    family: useVisionStructure && input.inferredFamily ? input.inferredFamily : parsed.garment.family,
    roles: resolvedRoles,
    bottomSubType: resolvedBottomSub,
    color: !cleanedText && input.dominantColor ? input.dominantColor : parsed.garment.color,
    colorHex: input.dominantHex ?? parsed.garment.colorHex,
    length: !cleanedText && input.inferredLength ? input.inferredLength : parsed.garment.length,
    fit: !cleanedText && input.inferredFit ? input.inferredFit : parsed.garment.fit,
    texture: !cleanedText && input.inferredTexture ? input.inferredTexture : parsed.garment.texture,
    thickness: !cleanedText && input.inferredThickness ? input.inferredThickness : parsed.garment.thickness,
    imageThumb: input.imageDataUrl ?? parsed.garment.imageThumb,
  }
  const finalGarment =
    !cleanedText && input.inferredPattern
      ? withGarmentPattern(garment, input.inferredPattern, !(input.patternEstimated ?? true))
      : garment

  return {
    garment: finalGarment,
    engine: 'local_fallback',
    notice: input.imageDataUrl
      ? '已提取实拍色票、门襟结构与面料纹理，生成彩铅预览（如有误差可点顶部品类一键纠正）'
      : '已解析商品特征并生成彩铅预览',
    matchedKeywords: parsed.matchedKeywords,
  }
}

export async function compileTrendWithFallback(
  rawText: string,
  region = '全国',
  season = '四季',
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<TrendCompileOutcome> {
  const text = rawText.trim()
  const request = TrendRequestSchema.safeParse({ task: 'compile_trend', text, region, season })
  const local = (fallbackReason: string): TrendCompileOutcome => {
    return {
      pack: compileTrendTextToPack(text, region, season, 'preference'),
      source: 'local', engine: 'local_fallback', fallbackReason,
      notice: '本地词典已对齐（离线可用）',
    }
  }
  if (!request.success) return local(text.length < 4 ? '短于四个字，直接在本机解析' : '这次只在本机解析')
  const fallback = (reason: string) => local(`${reason}，已改用本地词典识别`)
  try {
    return await withDeadline(options.signal, options.timeoutMs ?? 12000, async (signal): Promise<TrendCompileOutcome> => {
      const response = await fetch('/api/ai', {
        method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error',
        body: JSON.stringify(request.data), signal,
      })
      if (response.status === 429) return fallback('云端免费通道繁忙')
      const body = await response.json()
      if (body?.reason === 'NO_API_KEY' || body?.code === 'NO_API_KEY') return fallback('云端未配置密钥')
      if (body?.reason === 'attempt_timeout' || body?.reason === 'deadline') return fallback('云端响应超时')
      if (body?.reason === 'rate') return fallback('云端免费通道繁忙')
      if (body?.reason === 'schema') return fallback('云端返回格式异常')
      if (!response.ok) return fallback('云端暂时不可用')
      const parsed = TrendSuccessSchema.safeParse(body)
      if (!parsed.success) return fallback('云端返回格式异常')
      const { data, provider, model } = parsed.data
      return {
        pack: { ...data, region, season, id: 'trend_custom_' + Date.now(), updatedAt: new Date().toISOString().slice(0, 10) },
        source: 'cloud', engine: 'gateway', provider, model,
        notice: provider === 'zhipu' ? '已由智谱免费模型对齐' : '已由硅基流动免费模型对齐',
      }
    })
  } catch (error) {
    if (options.signal?.aborted) return local('已取消云端请求')
    if (error instanceof SyntaxError) return fallback('云端返回格式异常')
    if (error instanceof Error && (error.name === 'AbortError' || error.message === 'Timeout')) {
      return fallback('云端响应超时')
    }
    return fallback('网络暂时不可用')
  }
}
