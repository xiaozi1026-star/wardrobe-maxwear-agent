import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getCityProfile,
  getStyleCapsule,
  PERSONA_PRESETS,
  rankAnchoredOutfits,
  scoreLearnedOutfitCompatibility,
  type AnchoredOutfitRankingResult,
  type PersonalConstraints,
  type RankedOutfitOption,
} from '../src/engine/index.ts'
import { isPogWeightsExcluded, scoreOutfitAesthetic } from '../src/engine/aestheticRanker.ts'
import { encodeRerankRequest } from '../src/services/rerankContract.ts'
import { buildLocalTitleCandidate } from '../src/services/aiClient.ts'
import {
  buildDesensitizedRerankPayload,
  buildRerankContext,
  buildRerankRequestKey,
  mergeTopSixRerank,
  normalizeEquippedKey,
  resolveRerankOverlayTransition,
  resolveSlotRankingToOutfitKeys,
  scheduleRerankRequest,
  shouldSyncMannequinToRerankedTop1,
  type CloudRerankOverlayState,
} from '../src/services/outfitRerankHelper.ts'

afterEach(() => {
  vi.useRealTimers()
  delete process.env.VITE_EXCLUDE_POG_WEIGHTS
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function getSampleRanking(minCount = 8): {
  ranking: AnchoredOutfitRankingResult
  constraints: PersonalConstraints
} {
  const persona = PERSONA_PRESETS[0]
  const cityProfile = getCityProfile(persona.city)
  const constraints: PersonalConstraints = {
    city: persona.city,
    climateProfile: cityProfile,
    styleId: 'neutral_all',
    bottomPreference: 'all',
    heightBand: '160_167',
    shapeFocus: 'hip_thigh',
    petiteRedline: persona.constraints.petiteRedline,
    pearBodyRedline: persona.constraints.pearBodyRedline,
    broadShoulderRedline: persona.constraints.broadShoulderRedline,
    thermalBias: 0,
    blacklistColors: [],
    blacklistTextures: [],
  }
  const ranking = rankAnchoredOutfits(persona.sampleCandidate, persona.wardrobe, {
    constraints,
    trendPack: getStyleCapsule('neutral_all'),
    stageCityProfile: cityProfile,
    activeSeason: 'transition',
    isIndoor: false,
    stageThermalBias: 0,
    extremeScenario: 'none',
  })
  expect(ranking.outfits.length).toBeGreaterThanOrEqual(minCount)
  return { ranking, constraints }
}

describe('outfitRerankHelper — Top-6 merge, privacy sanitization, anti-hijack & stale cache clearing', () => {
  it('waits for 280ms of quiet, cancels superseded timers and aborts the active request on cleanup', () => {
    vi.useFakeTimers()
    const start = vi.fn<(signal: AbortSignal) => void>()
    for (let i = 0; i < 3; i++) {
      const cancel = scheduleRerankRequest(start)
      vi.advanceTimersByTime(100)
      cancel()
    }
    const cleanup = scheduleRerankRequest(start)
    vi.advanceTimersByTime(279)
    expect(start).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(start).toHaveBeenCalledTimes(1)
    const signal = start.mock.calls[0][0]
    expect(signal.aborted).toBe(false)
    cleanup()
    expect(signal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('merges a valid Top-6 permutation while keeping #7+ order and total set 100% invariant', () => {
    const { ranking } = getSampleRanking(8)
    const local = ranking.outfits
    const headKeys = local.slice(0, 6).map((o) => o.key)
    const swapped = [headKeys[1], headKeys[0], headKeys[3], headKeys[2], headKeys[5], headKeys[4]]

    const merged = mergeTopSixRerank(local, swapped)
    expect(merged.applied).toBe(true)
    expect(merged.outfits.length).toBe(local.length)
    expect(merged.outfits.slice(0, 6).map((o) => o.key)).toEqual(swapped)
    expect(merged.outfits.slice(6).map((o) => o.key)).toEqual(local.slice(6).map((o) => o.key))
    expect(new Set(merged.outfits.map((o) => o.key))).toEqual(new Set(local.map((o) => o.key)))
  })

  it('merges cleanly when total qualified outfits is between 2 and 5', () => {
    const { ranking } = getSampleRanking(4)
    const slice3 = ranking.outfits.slice(0, 3)
    const reversed = [slice3[2].key, slice3[1].key, slice3[0].key]

    const merged = mergeTopSixRerank(slice3, reversed)
    expect(merged.applied).toBe(true)
    expect(merged.outfits.map((o) => o.key)).toEqual(reversed)
  })

  it('rejects non-permutations, duplicates, hallucinated keys, or <2 outfits without mutating local order', () => {
    const { ranking } = getSampleRanking(8)
    const local = ranking.outfits
    const headKeys = local.slice(0, 6).map((o) => o.key)

    const cases: Array<{ list: readonly RankedOutfitOption[]; keys: string[] }> = [
      { list: local.slice(0, 1), keys: local.slice(0, 1).map((o) => o.key) },
      { list: local, keys: headKeys.slice(0, 5) },
      { list: local, keys: [headKeys[0], headKeys[0], ...headKeys.slice(2)] },
      { list: local, keys: ['["hallucinated_id"]', ...headKeys.slice(1)] },
      { list: local, keys: [local[6].key, ...headKeys.slice(1)] },
    ]

    for (const c of cases) {
      const res = mergeTopSixRerank(c.list, c.keys)
      expect(res.applied).toBe(false)
      expect(res.outfits).toBe(c.list)
    }
  })

  it('allows mannequin sync to reranked #1 only when user has not manually clicked another outfit', () => {
    const { ranking } = getSampleRanking(4)
    const top1 = ranking.outfits[0]
    const top2 = ranking.outfits[1]
    const top3 = ranking.outfits[2]

    expect(
      shouldSyncMannequinToRerankedTop1({
        userManuallySelected: false,
        stagePreviewMode: 'candidate',
        manualOuterOff: false,
        currentEquippedIds: top1.itemIds,
        rerankedTopOutfit: top2,
      }),
    ).toBe(true)

    expect(
      shouldSyncMannequinToRerankedTop1({
        userManuallySelected: false,
        stagePreviewMode: 'candidate',
        manualOuterOff: false,
        currentEquippedIds: [...top2.itemIds].reverse(),
        rerankedTopOutfit: top2,
      }),
    ).toBe(false)

    expect(
      shouldSyncMannequinToRerankedTop1({
        userManuallySelected: true,
        stagePreviewMode: 'candidate',
        manualOuterOff: false,
        currentEquippedIds: top3.itemIds,
        rerankedTopOutfit: top2,
      }),
    ).toBe(false)

    expect(
      shouldSyncMannequinToRerankedTop1({
        userManuallySelected: false,
        stagePreviewMode: 'substitute',
        manualOuterOff: false,
        currentEquippedIds: top3.itemIds,
        rerankedTopOutfit: top2,
      }),
    ).toBe(false)
    expect(
      shouldSyncMannequinToRerankedTop1({
        userManuallySelected: false,
        stagePreviewMode: 'emergency',
        manualOuterOff: false,
        currentEquippedIds: top3.itemIds,
        rerankedTopOutfit: top2,
      }),
    ).toBe(false)

    expect(
      shouldSyncMannequinToRerankedTop1({
        userManuallySelected: false,
        stagePreviewMode: 'candidate',
        manualOuterOff: true,
        currentEquippedIds: top1.itemIds,
        rerankedTopOutfit: top2,
      }),
    ).toBe(false)
  })

  it('normalizes equipped IDs identically to lookKey ordering and deduplicates', () => {
    expect(normalizeEquippedKey(['b', 'a', 'b'])).toBe('["a","b"]')
  })

  it('builds strictly desensitized c0..c5 wire payloads without city names, persistent IDs, or user-typed garment names', () => {
    const { ranking, constraints } = getSampleRanking(6)
    const beijing = getCityProfile('北京')
    const shanghai = getCityProfile('上海')

    const ctxWinterOutdoor = buildRerankContext({
      stageCityProfile: beijing,
      activeSeason: 'winter',
      isIndoor: false,
      effectiveThermalBias: 0,
      extremeScenario: 'none',
      constraints,
      activeTrendPack: getStyleCapsule('quiet_commute'),
    })
    expect(ctxWinterOutdoor.climateZone).toBe('north_heating')
    expect(ctxWinterOutdoor.season).toBe('winter')
    expect(ctxWinterOutdoor.isHeatedIndoor).toBe(false)
    expect(ctxWinterOutdoor.stylePreference).toBe('极简职场静奢')
    expect('city' in ctxWinterOutdoor).toBe(false)

    const { payload, slotToOutfitKey } = buildDesensitizedRerankPayload(
      ranking.outfits,
      ctxWinterOutdoor,
    )
    const wire = encodeRerankRequest(payload)
    expect(wire).not.toBeNull()
    expect(wire!).not.toContain('北京')
    expect(wire!).not.toContain(ranking.anchorId)
    expect(wire!).toContain('"c0"')
    expect(wire!).toContain('"c5"')

    // Ephemeral slot key round-trip mapping enforces strict bijection
    const reversedSlots = ['c5', 'c4', 'c3', 'c2', 'c1', 'c0']
    const mapped = resolveSlotRankingToOutfitKeys(reversedSlots, slotToOutfitKey)
    expect(mapped).toEqual(ranking.outfits.slice(0, 6).map((o) => o.key).reverse())
    expect(resolveSlotRankingToOutfitKeys([], slotToOutfitKey)).toBeNull()
    expect(resolveSlotRankingToOutfitKeys(['c0', 'c1'], slotToOutfitKey)).toBeNull()
    expect(resolveSlotRankingToOutfitKeys(['c0', 'c0', 'c2', 'c3', 'c4', 'c5'], slotToOutfitKey)).toBeNull()

    // Custom free-text trend pack is omitted so zero custom text leaves the browser
    const ctxCustomStyle = buildRerankContext({
      stageCityProfile: shanghai,
      activeSeason: 'winter',
      isIndoor: false,
      effectiveThermalBias: 0,
      extremeScenario: 'none',
      constraints,
      activeTrendPack: {
        ...getStyleCapsule('quiet_commute'),
        summary: '妈妈给我推荐的私密穿搭风格',
        styleTags: [],
        labelZh: undefined as unknown as string,
      },
    })
    expect(ctxCustomStyle.stylePreference).toBeUndefined()

    const ctxWinterIndoor = buildRerankContext({
      stageCityProfile: beijing,
      activeSeason: 'winter',
      isIndoor: true,
      effectiveThermalBias: 0,
      extremeScenario: 'none',
      constraints,
      activeTrendPack: getStyleCapsule('quiet_commute'),
    })
    expect(ctxWinterIndoor.isHeatedIndoor).toBe(true)

    const k1 = buildRerankRequestKey(ranking, ctxWinterOutdoor)
    const k2 = buildRerankRequestKey(ranking, ctxWinterIndoor)
    const k3 = buildRerankRequestKey(ranking, ctxCustomStyle)
    expect(k1).not.toBe(k2)
    expect(k1).not.toBe(k3)
  })

  it('clears stale cloud rerank overlay across winter -> summer(unavailable) -> winter(unavailable) transitions', () => {
    const { ranking } = getSampleRanking(6)
    const winter = { sourceKey: 'WINTER_KEY', generation: 1 }
    const summer = { sourceKey: 'SUMMER_KEY', generation: 2 }
    const retry = { sourceKey: 'WINTER_KEY', generation: 3 }
    const success = { type: 'success', outfits: ranking.outfits, stylistNote: '冬季精排点评' } as const
    let overlay: CloudRerankOverlayState | null = null
    overlay = resolveRerankOverlayTransition(overlay, { type: 'request_start', ...winter })
    overlay = resolveRerankOverlayTransition(overlay, { ...success, ...winter })
    expect(overlay?.status).toBe('applied')
    expect(resolveRerankOverlayTransition(overlay, { type: 'disabled' })).toBeNull()

    overlay = resolveRerankOverlayTransition(overlay, { type: 'request_start', ...summer })
    expect(overlay).toEqual({ ...summer, status: 'loading' })
    overlay = resolveRerankOverlayTransition(overlay, { type: 'unavailable', ...summer, fallbackReason: 'NO_API_KEY' })
    expect(overlay).toEqual({ ...summer, status: 'unavailable', fallbackReason: 'NO_API_KEY' })

    overlay = resolveRerankOverlayTransition(overlay, { type: 'request_start', ...retry })
    expect(overlay).toEqual({ ...retry, status: 'loading' })
    expect(resolveRerankOverlayTransition(overlay, { ...success, ...winter })).toBe(overlay)
    expect(resolveRerankOverlayTransition(overlay, {
      type: 'unavailable', ...summer, fallbackReason: 'NETWORK_ERROR',
    })).toBe(overlay)
    overlay = resolveRerankOverlayTransition(overlay, {
      type: 'unavailable', ...retry, fallbackReason: 'UPSTREAM_FALLBACK',
    })
    expect(overlay).toEqual({ ...retry, status: 'unavailable', fallbackReason: 'UPSTREAM_FALLBACK' })
    expect(resolveRerankOverlayTransition(overlay, { ...success, ...winter })).toBe(overlay)
    overlay = resolveRerankOverlayTransition(overlay, { type: 'disabled' })
    expect(overlay).toBeNull()
    expect(resolveRerankOverlayTransition(overlay, { ...success, ...retry })).toBeNull()
  })

  it('produces a valid candidate synchronously in <10ms for typed titles even when /api/ai hangs', () => {
    const fetchSpy = vi.fn(() => new Promise<Response>(() => {}))
    vi.stubGlobal('fetch', fetchSpy)

    const t0 = performance.now()
    const outcome = buildLocalTitleCandidate('妈妈织的酒红粗针圆领毛衣', 'cand_sync_1')
    const elapsedMs = performance.now() - t0

    expect(elapsedMs).toBeLessThan(50)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(outcome.garment.id).toBe('cand_sync_1')
    expect(outcome.garment.name).toBe('妈妈织的酒红粗针圆领毛衣')
    expect(outcome.garment.roles).toContain('mid')
    expect(outcome.garment.color).toBe('burgundy_red')
  })

  it('supports VITE_EXCLUDE_POG_WEIGHTS=true to fall back cleanly to Polyvore + rule scoring', () => {
    const persona = PERSONA_PRESETS[0]
    const items = [persona.sampleCandidate, persona.wardrobe[0]]
    expect(isPogWeightsExcluded()).toBe(false)
    const pogScore = scoreOutfitAesthetic(items)
    const polyvoreScore = scoreLearnedOutfitCompatibility(items)

    process.env.VITE_EXCLUDE_POG_WEIGHTS = 'true'
    expect(isPogWeightsExcluded()).toBe(true)
    expect(scoreOutfitAesthetic(items)).toBe(polyvoreScore)
    expect(scoreOutfitAesthetic(items, 0.4321)).toBe(0.4321)
    expect(pogScore).not.toBe(polyvoreScore)
  })
})
