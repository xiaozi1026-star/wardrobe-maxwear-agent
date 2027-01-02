import type { ChinaCityProfile, LocalTrendPack } from '../engine/types.ts'
import {
  evaluateManipulatedStageClimate,
  normalizeHeightBand,
  normalizeShapeFocuses,
  type AnchoredOutfitRankingResult,
  type ExtremeScenario,
  type PersonalConstraints,
  type RankedOutfitOption,
  type SeasonKey,
} from '../engine/index.ts'
import {
  toRerankCandidate,
  type OutfitRerankPayload,
  type RerankSlotKey,
} from './aiClient.ts'
import {
  STANDARD_STYLE_PREFERENCES,
  type RerankFallbackReason,
  type StandardStylePreference,
} from './rerankContract.ts'

export type RerankContext = Omit<OutfitRerankPayload, 'candidates'>

export interface TopSixMergeResult {
  readonly outfits: readonly RankedOutfitOption[]
  readonly applied: boolean
}

export interface MannequinSyncCheck {
  readonly userManuallySelected: boolean
  readonly stagePreviewMode?: 'candidate' | 'substitute' | 'emergency'
  readonly manualOuterOff?: boolean
  readonly currentEquippedIds: readonly string[]
  readonly rerankedTopOutfit: RankedOutfitOption | undefined
}

interface RerankRequestIdentity {
  readonly sourceKey: string
  readonly generation: number
}

export type CloudRerankOverlayState = RerankRequestIdentity & (
  | { readonly status: 'loading' }
  | { readonly status: 'unavailable'; readonly fallbackReason: RerankFallbackReason }
  | { readonly status: 'applied'; readonly outfits: readonly RankedOutfitOption[]; readonly stylistNote: string }
)

export type RerankStatus = 'idle' | CloudRerankOverlayState['status']

export type RerankOverlayEvent =
  | { readonly type: 'disabled' }
  | (RerankRequestIdentity & { readonly type: 'request_start' })
  | (RerankRequestIdentity & { readonly type: 'unavailable'; readonly fallbackReason: RerankFallbackReason })
  | (RerankRequestIdentity & { readonly type: 'success'; readonly outfits: readonly RankedOutfitOption[]; readonly stylistNote: string })

const STANDARD_STYLE_SET = new Set<string>(STANDARD_STYLE_PREFERENCES)

/** The effect cleans up both pending and in-flight work whenever its request key changes. */
export function scheduleRerankRequest(start: (signal: AbortSignal) => void): () => void {
  const controller = new AbortController()
  const timer = setTimeout(() => start(controller.signal), 280)
  return () => {
    clearTimeout(timer)
    controller.abort()
  }
}

/**
 * Builds a 100% privacy-sanitized context containing ONLY closed-set enums and temperature numbers.
 * Never transmits city names, custom user trend text, or persistent IDs.
 */
export function buildRerankContext(params: {
  readonly stageCityProfile: ChinaCityProfile
  readonly activeSeason: SeasonKey
  readonly isIndoor: boolean
  readonly effectiveThermalBias: -1 | 0 | 1
  readonly extremeScenario: ExtremeScenario
  readonly constraints: PersonalConstraints
  readonly activeTrendPack: LocalTrendPack
}): RerankContext {
  const climate = evaluateManipulatedStageClimate(
    [],
    params.stageCityProfile,
    params.activeSeason,
    params.isIndoor,
    params.effectiveThermalBias,
    params.extremeScenario,
  )
  const temperatureC = params.isIndoor ? climate.indoorTempC : climate.outdoorTempC
  const isHeatedIndoor =
    params.isIndoor &&
    params.activeSeason === 'winter' &&
    params.stageCityProfile.indoorHeatingC !== null

  const labelZh =
    'labelZh' in params.activeTrendPack &&
    typeof (params.activeTrendPack as { labelZh?: unknown }).labelZh === 'string'
      ? (params.activeTrendPack as { labelZh: string }).labelZh
      : undefined
  const stylePreference: StandardStylePreference | undefined =
    labelZh && STANDARD_STYLE_SET.has(labelZh) ? (labelZh as StandardStylePreference) : undefined

  const heightBand = normalizeHeightBand(params.constraints.heightBand)
  const shapeFocuses = normalizeShapeFocuses(
    params.constraints.shapeFocuses,
    params.constraints.shapeFocus,
  )

  return {
    climateZone: params.stageCityProfile.zone,
    season: params.activeSeason,
    temperatureC: Math.max(-90, Math.min(65, Math.round(temperatureC * 10) / 10)),
    isHeatedIndoor,
    ...(stylePreference ? { stylePreference } : {}),
    heightBand,
    shapeFocus: shapeFocuses[0] ?? 'unset',
    ...(shapeFocuses.length > 0 ? { shapeFocuses } : {}),
  }
}

export function buildRerankRequestKey(
  localResult: AnchoredOutfitRankingResult,
  context: RerankContext,
): string {
  const headSig = localResult.outfits
    .slice(0, 6)
    .map((o, idx) => [o.key, toRerankCandidate(o, idx)])
  const shapeKey =
    context.shapeFocuses && context.shapeFocuses.length > 0
      ? context.shapeFocuses.join(',')
      : (context.shapeFocus ?? 'unset')
  return JSON.stringify([
    localResult.anchorId,
    localResult.outfits.length,
    headSig,
    context.climateZone ?? '',
    context.season ?? '',
    context.temperatureC ?? '',
    context.isHeatedIndoor ?? false,
    context.stylePreference ?? '',
    context.heightBand ?? 'unset',
    shapeKey,
  ])
}

/**
 * Builds an ephemeral, privacy-sanitized Top-6 wire payload using slot keys (`c0`..`c5`)
 * and returns the local mapping back to real outfit keys.
 */
export function buildDesensitizedRerankPayload(
  localOutfits: readonly RankedOutfitOption[],
  context: RerankContext,
): {
  readonly payload: OutfitRerankPayload
  readonly slotToOutfitKey: ReadonlyMap<RerankSlotKey, string>
} {
  const head = localOutfits.slice(0, 6)
  const slotToOutfitKey = new Map<RerankSlotKey, string>()
  const candidates = head.map((outfit, idx) => {
    const candidate = toRerankCandidate(outfit, idx)
    slotToOutfitKey.set(candidate.outfitKey, outfit.key)
    return candidate
  })
  return {
    payload: {
      ...context,
      candidates,
    },
    slotToOutfitKey,
  }
}

/**
 * Resolves server-returned ephemeral slot keys (`c0`..`c5`) back to local outfit keys,
 * enforcing an exact bijection over the submitted slot keys.
 */
export function resolveSlotRankingToOutfitKeys(
  rankedSlotKeys: readonly string[],
  slotToOutfitKey: ReadonlyMap<RerankSlotKey, string>,
): string[] | null {
  if (rankedSlotKeys.length !== slotToOutfitKey.size) return null
  const seen = new Set<string>()
  const resolved: string[] = []
  for (const slot of rankedSlotKeys) {
    if (seen.has(slot)) return null
    const outfitKey = slotToOutfitKey.get(slot as RerankSlotKey)
    if (!outfitKey) return null
    seen.add(slot)
    resolved.push(outfitKey)
  }
  return resolved
}

/**
 * Deterministic state transition for cloud rerank overlay.
 * Guarantees stale overlays from a prior season/context can NEVER resurrect when a later
 * request is unavailable, aborted, or cloud rerank is toggled off.
 */
export function resolveRerankOverlayTransition(
  prev: CloudRerankOverlayState | null,
  event: RerankOverlayEvent,
): CloudRerankOverlayState | null {
  if (event.type === 'disabled') return null
  const { sourceKey, generation } = event
  if (event.type === 'request_start') return { sourceKey, generation, status: 'loading' }
  if (prev?.status !== 'loading' || prev.sourceKey !== sourceKey || prev.generation !== generation) {
    return prev
  }
  if (event.type === 'unavailable') {
    return { sourceKey, generation, status: 'unavailable', fallbackReason: event.fallbackReason }
  }
  return { sourceKey, generation, status: 'applied', outfits: event.outfits, stylistNote: event.stylistNote }
}

/**
 * Smoothly merges cloud-reranked Top-6 keys into the local qualified ranking list.
 * Guarantees:
 * - Outfits at index >= 6 stay in exact original local order.
 * - Total outfit count and qualified key set remain 100% invariant.
 * - Invalid/non-permutation rankedKeys safely fall back to the original local order.
 */
export function mergeTopSixRerank(
  localOutfits: readonly RankedOutfitOption[],
  rankedKeys: readonly string[],
): TopSixMergeResult {
  const head = localOutfits.slice(0, 6)
  if (head.length < 2 || rankedKeys.length !== head.length) {
    return { outfits: localOutfits, applied: false }
  }
  const byKey = new Map<string, RankedOutfitOption>()
  for (const outfit of head) {
    byKey.set(outfit.key, outfit)
  }

  const seen = new Set<string>()
  const reorderedHead: RankedOutfitOption[] = []
  for (const key of rankedKeys) {
    if (seen.has(key)) return { outfits: localOutfits, applied: false }
    const found = byKey.get(key)
    if (!found) return { outfits: localOutfits, applied: false }
    seen.add(key)
    reorderedHead.push(found)
  }

  const tail = localOutfits.slice(head.length)
  return {
    outfits: [...reorderedHead, ...tail],
    applied: true,
  }
}

export function normalizeEquippedKey(ids: readonly string[]): string {
  return JSON.stringify([...new Set(ids)].sort())
}

/**
 * Anti-hijack guard for mannequin synchronization after async cloud rerank settles:
 * - Never override the mannequin if the user already manually clicked an outfit card (#2/#3/etc.)
 *   or toggled garments/outerwear on stage.
 * - Never override while the user is previewing an existing-wardrobe substitute or emergency outfit.
 * - Skip no-op updates if the mannequin is already wearing the reranked #1 outfit.
 */
export function shouldSyncMannequinToRerankedTop1(check: MannequinSyncCheck): boolean {
  if (check.userManuallySelected) return false
  if (check.stagePreviewMode && check.stagePreviewMode !== 'candidate') return false
  if (check.manualOuterOff) return false
  if (!check.rerankedTopOutfit) return false
  return normalizeEquippedKey(check.currentEquippedIds) !== check.rerankedTopOutfit.key
}
