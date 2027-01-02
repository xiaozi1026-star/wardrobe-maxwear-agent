import { SketchReveal, SketchSettings, XhsReference, useSketchStage } from './SketchStage.tsx'
import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  CloudFog,
  CloudSun,
  Flame,
  Home,
  Leaf,
  ShieldAlert,
  Shirt,
  Snowflake,
  Sparkles,
  Sun,
  Thermometer,
  Wind,
} from 'lucide-react'
import {
  ISO_9920_CLO_BASE,
  type ChinaCityProfile,
  type FiveDimGarment,
  type LayerRole,
  type LocalTrendPack,
  type MarginalResult,
} from '../engine/types.ts'
import {
  evaluateManipulatedStageClimate,
  isOnePieceDress,
  normalizeShapeFocuses,
  resolveGarmentHex,
  scoreOutfitCompatibility,
  type ExtremeScenario,
  type PersonalConstraints,
  type SceneMatchedSubstituteResult,
  type SeasonKey,
  type WardrobeCompleteness,
  type WeatherMood,
} from '../engine/index.ts'
import { formatCellLabel, ROLE_LABELS } from '../services/labels.ts'
import type { StagePreviewMode } from '../services/store.ts'
import {
  canToggleWaistTuck,
  GarmentIllustration,
  OutfitRigLayers,
  resolveDefaultWaistTuck,
} from './GarmentIllustration.tsx'

export function scrollStageIntoViewIfNeeded(
  targetId = 'mw-stage-viewport-anchor',
  behavior: ScrollBehavior = 'auto',
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const run = () => {
    const el = document.getElementById(targetId)
    if (!el) return

    let scrollParent: HTMLElement | null = el.parentElement
    while (
      scrollParent &&
      scrollParent !== document.body &&
      scrollParent !== document.documentElement
    ) {
      const style = window.getComputedStyle(scrollParent)
      const overflowY = style.overflowY
      if (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        scrollParent.scrollHeight > scrollParent.clientHeight + 4
      ) {
        break
      }
      scrollParent = scrollParent.parentElement
    }

    if (
      scrollParent &&
      scrollParent !== document.body &&
      scrollParent !== document.documentElement
    ) {
      const parentRect = scrollParent.getBoundingClientRect()
      let innerStickyBottom = 0
      const innerStickies = scrollParent.querySelectorAll<HTMLElement>(
        '.mw-topbar, .mw-sandbox-banner',
      )
      for (const node of innerStickies) {
        const pos = window.getComputedStyle(node).position
        if (pos === 'sticky' || pos === 'fixed') {
          const r = node.getBoundingClientRect()
          if (r.height > 0 && r.top <= parentRect.top + 4) {
            innerStickyBottom = Math.max(innerStickyBottom, Math.ceil(r.bottom - parentRect.top))
          }
        }
      }
      const stickyTopOffset = innerStickyBottom + 12
      const elRect = el.getBoundingClientRect()
      const relTop = elRect.top - parentRect.top
      if (
        relTop < stickyTopOffset ||
        relTop > Math.max(stickyTopOffset + 40, parentRect.height * 0.45)
      ) {
        const targetTop = Math.max(0, scrollParent.scrollTop + relTop - stickyTopOffset)
        scrollParent.scrollTo({ top: targetTop, behavior })
      }
      return
    }

    // Dynamically measure any sticky/fixed topbar or banner at the top of the viewport
    let stickyBottom = 0
    const stickyCandidates = document.querySelectorAll<HTMLElement>(
      '.mw-topbar, .mw-sandbox-banner',
    )
    for (const node of stickyCandidates) {
      const pos = window.getComputedStyle(node).position
      if (pos === 'sticky' || pos === 'fixed') {
        const r = node.getBoundingClientRect()
        if (r.height > 0 && r.top <= 4 && r.bottom > stickyBottom) {
          stickyBottom = Math.ceil(r.bottom)
        }
      }
    }
    const stickyTopOffset = stickyBottom + 12

    const rect = el.getBoundingClientRect()
    const vh = window.innerHeight || document.documentElement.clientHeight
    if (rect.top < stickyTopOffset || rect.top > Math.max(stickyTopOffset + 40, vh * 0.45)) {
      const targetY = Math.max(0, window.scrollY + rect.top - stickyTopOffset)
      window.scrollTo({ top: targetY, behavior })
    }
  }
  window.requestAnimationFrame(() => {
    run()
  })
}

export interface PresetOutfitOption {
  id: string
  label: string
  cellId: string
  itemIds: readonly string[]
  isDiagnosticFallback: boolean
}

interface OutfitStageCanvasProps {
  candidate: FiveDimGarment
  wardrobe: readonly FiveDimGarment[]
  marginal: MarginalResult
  cityProfile: ChinaCityProfile
  constraints: PersonalConstraints
  activeTrendPack: LocalTrendPack
  equippedIds: readonly string[]
  stagePreviewMode: StagePreviewMode
  qualifiedOutfitCount?: number
  wardrobeCompleteness?: WardrobeCompleteness
  sceneMatchedSubstitute: SceneMatchedSubstituteResult
  missingPreferredBottomNotice: string | null
  activeSeason: SeasonKey
  isIndoor: boolean
  manualOuterOff: boolean
  extremeScenario: ExtremeScenario
  savedThermalBias: -1 | 0 | 1
  sessionThermalBias: -1 | 0 | 1 | null
  isPivotPreview: boolean
  demoPendingMode?: boolean
  stageCityPreviewNote?: string | null
  onSelectPresetOutfit: (ids: readonly string[], mode?: StagePreviewMode) => void
  onBackToCandidateOutfit: () => void
  onToggleGarment: (garment: FiveDimGarment) => void
  onChangeSeason: (season: SeasonKey) => void
  onChangeIndoor: (indoor: boolean) => void
  onToggleManualOuterOff: (off: boolean) => void
  onChangeExtremeScenario: (scenario: ExtremeScenario) => void
  onThermalFeedback: (feedback: 'too_cold' | 'just_right' | 'too_warm') => void
  onCommitThermalBias: () => void
  onUndoSessionThermalBias: () => void
}

const VIRTUAL_NEUTRAL_BOTTOM: FiveDimGarment = {
  id: '__virtual_stage_bottom__',
  family: 'virtual_pants',
  name: '常规通勤长裤',
  roles: ['bottom'],
  bottomSubType: 'pants',
  color: 'black',
  length: 'long',
  fit: 'regular',
  texture: 'balanced',
  thickness: 'medium',
  confidence: { color: 1, length: 1, fit: 1, texture: 1, thickness: 1 },
  source: 'confirmed',
}

function parseIds(key: string): string[] {
  try {
    const parsed = JSON.parse(key) as unknown
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === 'string')
    }
  } catch {
    // Ignore malformed key
  }
  return []
}

function primaryRoleOf(g: FiveDimGarment): LayerRole {
  if (g.roles.includes('bottom')) return 'bottom'
  if (g.roles.includes('outer')) return 'outer'
  if (g.roles.includes('mid')) return 'mid'
  return 'inner'
}

export interface StageLayers {
  bottom: FiveDimGarment | null
  inner: FiveDimGarment | null
  mid: FiveDimGarment | null
  outer: FiveDimGarment | null
}

function intrinsicGarmentClo(garment: FiveDimGarment): number {
  return garment.clo !== undefined && garment.clo > 0 && Number.isFinite(garment.clo)
    ? garment.clo
    : ISO_9920_CLO_BASE[garment.roles[0]][garment.thickness]
}

/**
 * Mirrors `solver.assign`: preserves a garment's intrinsic Clo insulation while
 * normalizing `roles` to its actual stage slot so multi-role ordering
 * (`['mid', 'outer']` vs `['outer', 'mid']`) produces identical thermal & fit results.
 */
export function normalizeStageGarmentRole(
  garment: FiveDimGarment,
  assignedSlot: LayerRole,
): FiveDimGarment {
  const intrinsicClo = intrinsicGarmentClo(garment)
  if (
    garment.roles.length === 1 &&
    garment.roles[0] === assignedSlot &&
    garment.clo === intrinsicClo
  ) {
    return garment
  }
  return {
    ...garment,
    clo: intrinsicClo,
    roles: [assignedSlot],
  }
}

function findOptimalSlotMatching(
  items: readonly FiveDimGarment[],
): Partial<Record<LayerRole, FiveDimGarment>> | null {
  if (items.length === 0) return {}
  if (items.length > 4) return null

  const uniqueItems: FiveDimGarment[] = []
  const seenIds = new Set<string>()
  for (const g of items) {
    if (seenIds.has(g.id)) continue
    seenIds.add(g.id)
    uniqueItems.push(g)
  }

  let bestScore = Number.NEGATIVE_INFINITY
  let bestAssign: Partial<Record<LayerRole, FiveDimGarment>> | null = null
  const current: Partial<Record<LayerRole, FiveDimGarment>> = {}
  const idxMap = new Map(uniqueItems.map((g, idx) => [g.id, idx]))

  function scoreAssignment(a: Partial<Record<LayerRole, FiveDimGarment>>): number {
    let score = 0
    if (a.outer) {
      score += 10
      if (a.mid) {
        const outerClo = intrinsicGarmentClo(a.outer)
        const midClo = intrinsicGarmentClo(a.mid)
        if (outerClo > midClo) score += 4
        else if (outerClo === midClo && (idxMap.get(a.outer.id) ?? 0) > (idxMap.get(a.mid.id) ?? 0)) {
          score += 1
        }
      }
    }
    return score
  }

  function backtrack(index: number) {
    if (index === uniqueItems.length) {
      if (current.inner && isOnePieceDress(current.inner) && current.bottom) {
        return
      }
      const s = scoreAssignment(current)
      if (s > bestScore) {
        bestScore = s
        bestAssign = { ...current }
      }
      return
    }
    const g = uniqueItems[index]
    const allowedSlots = [...new Set(g.roles)]
    for (const slot of allowedSlots) {
      if (current[slot]) continue
      if (slot === 'bottom' && current.inner && isOnePieceDress(current.inner)) continue
      if (slot === 'inner' && isOnePieceDress(g) && current.bottom) continue
      current[slot] = g
      backtrack(index + 1)
      delete current[slot]
    }
  }

  backtrack(0)
  return bestAssign
}

export function resolveStageLayers(equippedGarments: readonly FiveDimGarment[]): StageLayers {
  const matched = findOptimalSlotMatching(equippedGarments)
  if (matched) {
    return {
      bottom: matched.bottom ? normalizeStageGarmentRole(matched.bottom, 'bottom') : null,
      inner: matched.inner ? normalizeStageGarmentRole(matched.inner, 'inner') : null,
      mid: matched.mid ? normalizeStageGarmentRole(matched.mid, 'mid') : null,
      outer: matched.outer ? normalizeStageGarmentRole(matched.outer, 'outer') : null,
    }
  }

  const slots: StageLayers = { bottom: null, inner: null, mid: null, outer: null }
  const singleRole: FiveDimGarment[] = []
  const multiRole: FiveDimGarment[] = []
  for (const g of equippedGarments) {
    if (new Set(g.roles).size <= 1) singleRole.push(g)
    else multiRole.push(g)
  }
  for (const g of singleRole) {
    const role = primaryRoleOf(g)
    slots[role] = normalizeStageGarmentRole(g, role)
  }
  const slotPriority: readonly LayerRole[] = ['bottom', 'outer', 'mid', 'inner']
  for (const g of multiRole) {
    const freeMatch = slotPriority.find((r) => g.roles.includes(r) && slots[r] === null)
    const targetRole = freeMatch ?? primaryRoleOf(g)
    slots[targetRole] = normalizeStageGarmentRole(g, targetRole)
  }
  if (slots.inner && isOnePieceDress(slots.inner)) {
    slots.bottom = null
  }
  return slots
}

export function applyStageItemClick(
  currentIds: readonly string[],
  clickedId: string,
  garmentLookup: ReadonlyMap<string, FiveDimGarment>,
  mode: 'toggle' | 'wear',
): string[] {
  const clicked = garmentLookup.get(clickedId)
  if (!clicked) return [...currentIds]

  const isAlreadyOn = currentIds.includes(clickedId)
  if (mode === 'toggle' && isAlreadyOn) {
    if (currentIds.length <= 1) return [...currentIds]
    return currentIds.filter((id) => id !== clickedId)
  }
  if (mode === 'wear' && isAlreadyOn) {
    return [...currentIds]
  }

  const existing: FiveDimGarment[] = []
  const seen = new Set<string>()
  for (const id of currentIds) {
    if (id === clickedId || seen.has(id)) continue
    const item = garmentLookup.get(id)
    if (item) {
      seen.add(id)
      existing.push(item)
    }
  }

  if (findOptimalSlotMatching([...existing, clicked]) !== null) {
    return [...existing.map((g) => g.id), clickedId]
  }

  const currentMatched = findOptimalSlotMatching(existing)
  const slotOfExisting = new Map<string, LayerRole>()
  if (currentMatched) {
    for (const slot of ['bottom', 'inner', 'mid', 'outer'] as const) {
      const item = currentMatched[slot]
      if (item) slotOfExisting.set(item.id, slot)
    }
  }

  const clickedPrimary = clicked.roles[0]
  let bestEvictIdx = -1
  let bestEvictPriority = Number.NEGATIVE_INFINITY

  for (let i = 0; i < existing.length; i++) {
    const candidateKeep = existing.filter((_, idx) => idx !== i)
    if (findOptimalSlotMatching([...candidateKeep, clicked]) === null) continue
    const evicted = existing[i]
    const evictedSlot = slotOfExisting.get(evicted.id)
    let priority = 0
    if (evictedSlot === clickedPrimary) priority += 10
    else if (evictedSlot && clicked.roles.includes(evictedSlot)) priority += 5
    priority -= i * 0.01
    if (priority > bestEvictPriority) {
      bestEvictPriority = priority
      bestEvictIdx = i
    }
  }

  if (bestEvictIdx >= 0) {
    return [...existing.filter((_, idx) => idx !== bestEvictIdx).map((g) => g.id), clickedId]
  }

  const kept: FiveDimGarment[] = [clicked]
  for (let i = existing.length - 1; i >= 0; i--) {
    if (findOptimalSlotMatching([...kept, existing[i]]) !== null) {
      kept.unshift(existing[i])
    }
  }
  return kept.map((g) => g.id)
}

export function buildStageClimateItems(
  layers: StageLayers,
  autoHeatedPeel: boolean,
  manualOuterOff: boolean,
): FiveDimGarment[] {
  const list: FiveDimGarment[] = []
  if (layers.bottom) list.push(layers.bottom)
  if (layers.inner) list.push(layers.inner)
  if (layers.mid) list.push(layers.mid)
  if (layers.outer && (autoHeatedPeel || !manualOuterOff)) {
    list.push(layers.outer)
  }
  return list
}

export function buildCuratedOutfits(
  candidate: FiveDimGarment,
  wardrobe: readonly FiveDimGarment[],
  marginal: MarginalResult,
): PresetOutfitOption[] {
  const seen = new Set<string>()
  const presets: PresetOutfitOption[] = []

  const sortedWitnesses = [...marginal.witnesses].sort((a, b) => b.gain - a.gain)
  for (const w of sortedWitnesses) {
    const ids = parseIds(w.key)
    if (ids.length < 2) continue
    const sig = [...ids].sort().join('|')
    if (seen.has(sig)) continue
    seen.add(sig)
    presets.push({
      id: `w-${presets.length}`,
      label: `#${presets.length + 1} ${formatCellLabel(w.cell)}`,
      cellId: w.cell,
      itemIds: ids,
      isDiagnosticFallback: false,
    })
    if (presets.length >= 4) break
  }

  if (presets.length === 0) {
    const candRole = primaryRoleOf(candidate)
    const bottoms = wardrobe.filter((g) => g.roles.includes('bottom'))
    const inners = wardrobe.filter((g) => g.roles.includes('inner'))
    const outers = wardrobe.filter((g) => g.roles.includes('outer'))
    const mids = wardrobe.filter((g) => g.roles.includes('mid'))

    const combo1: string[] = [candidate.id]
    if (candRole !== 'bottom' && bottoms[0]) combo1.push(bottoms[0].id)
    if (candRole === 'outer' && (mids[0] ?? inners[0])) combo1.push((mids[0] ?? inners[0]).id)
    if (candRole === 'mid' && outers[0]) combo1.push(outers[0].id)
    if (candRole === 'mid' && inners[0]) combo1.push(inners[0].id)
    if (candRole === 'inner' && outers[0]) combo1.push(outers[0].id)
    if (candRole === 'bottom' && (inners[0] ?? mids[0])) combo1.push((inners[0] ?? mids[0]).id)
    if (candRole === 'bottom' && outers[0]) combo1.push(outers[0].id)

    presets.push({
      id: 'diag-1',
      label: '实穿对照 A',
      cellId: 'winter-commute',
      itemIds: [...new Set(combo1)],
      isDiagnosticFallback: true,
    })
  }

  return presets
}

const SNOW_FLAKES = [
  { x: 34, y: 26, r: 2.2, delay: '0s', dur: '5.5s' },
  { x: 76, y: 12, r: 1.8, delay: '1.1s', dur: '6.4s' },
  { x: 118, y: 22, r: 2.5, delay: '2.4s', dur: '5.8s' },
  { x: 168, y: 16, r: 1.7, delay: '0.6s', dur: '6.8s' },
  { x: 214, y: 30, r: 2.3, delay: '1.8s', dur: '5.2s' },
  { x: 252, y: 18, r: 1.9, delay: '3.1s', dur: '6.1s' },
] as const

const RAIN_STREAKS = [
  { x: 36, y: 24, delay: '0s' },
  { x: 78, y: 12, delay: '0.45s' },
  { x: 112, y: 34, delay: '0.9s' },
  { x: 174, y: 18, delay: '0.25s' },
  { x: 218, y: 30, delay: '0.7s' },
  { x: 252, y: 14, delay: '1.15s' },
] as const

const EXTREME_OPTIONS: readonly { id: ExtremeScenario; label: string }[] = [
  { id: 'none', label: '常规' },
  { id: 'cold_snap', label: '寒潮 -8°C' },
  { id: 'strong_wind_rain', label: '强风雨' },
  { id: 'heatwave', label: '高温 +6°C' },
]

export function resolveIncompleteThermalPrompt(params: {
  layers: StageLayers
  candidate: FiveDimGarment
  stagePreviewMode: StagePreviewMode
  demoPendingMode?: boolean
  qualifiedOutfitCount?: number
  wardrobeCompleteness?: WardrobeCompleteness
}): string | null {
  const {
    layers,
    candidate,
    stagePreviewMode,
    demoPendingMode,
    qualifiedOutfitCount,
    wardrobeCompleteness,
  } = params
  const hasOnePieceDress = Boolean(layers.inner && isOnePieceDress(layers.inner))
  const hasWearAloneTop = Boolean(layers.inner || layers.mid)
  const hasBottomOnStage = Boolean(layers.bottom) || hasOnePieceDress
  const missingComplementStage =
    (stagePreviewMode === 'candidate' &&
      (demoPendingMode ||
        (!hasOnePieceDress && qualifiedOutfitCount === 0 && wardrobeCompleteness !== 'ready'))) ||
    !hasWearAloneTop ||
    !hasBottomOnStage

  if (!missingComplementStage) return null
  if (wardrobeCompleteness === 'missing_top' || (!hasWearAloneTop && hasBottomOnStage)) {
    return '还缺上衣，暂不能判断整套冷暖'
  }
  if (wardrobeCompleteness === 'missing_bottom' || (hasWearAloneTop && !hasBottomOnStage)) {
    return '还缺下装，暂不能判断整套冷暖'
  }
  if (
    candidate.roles.includes('bottom') ||
    (candidate.roles.includes('outer') && !candidate.roles.includes('mid'))
  ) {
    return '还缺上衣，暂不能判断整套冷暖'
  }
  return '还缺下装，暂不能判断整套冷暖'
}

export function OutfitStageCanvas({
  candidate,
  wardrobe,
  marginal,
  cityProfile,
  constraints,
  activeTrendPack,
  equippedIds,
  stagePreviewMode,
  qualifiedOutfitCount,
  wardrobeCompleteness,
  sceneMatchedSubstitute,
  missingPreferredBottomNotice,
  activeSeason,
  isIndoor,
  manualOuterOff,
  extremeScenario,
  savedThermalBias,
  sessionThermalBias,
  isPivotPreview,
  demoPendingMode = false,
  stageCityPreviewNote = null,
  onSelectPresetOutfit,
  onBackToCandidateOutfit,
  onToggleGarment,
  onChangeSeason,
  onChangeIndoor,
  onToggleManualOuterOff,
  onChangeExtremeScenario,
  onThermalFeedback,
  onCommitThermalBias,
  onUndoSessionThermalBias,
}: OutfitStageCanvasProps) {
  const [rackFilter, setRackFilter] = useState<'all' | LayerRole>('all')
  const [rackOpen, setRackOpen] = useState(false)
  const [weatherPanelOpen, setWeatherPanelOpen] = useState(false)
  const [thermalPanelOpen, setThermalPanelOpen] = useState(false)
  const [thermalInlineNote, setThermalInlineNote] = useState('')
  const [manualWaistTuck, setManualWaistTuck] = useState<{ key: string; value: boolean } | null>(
    null,
  )

  const garmentMap = useMemo(() => {
    const map = new Map<string, FiveDimGarment>()
    map.set(candidate.id, candidate)
    for (const item of wardrobe) map.set(item.id, item)
    return map
  }, [candidate, wardrobe])

  const curatedOutfits = useMemo(
    () => buildCuratedOutfits(candidate, wardrobe, marginal),
    [candidate, wardrobe, marginal],
  )

  const orphanSet = useMemo(() => new Set(marginal.rescuedOrphans), [marginal.rescuedOrphans])

  const equippedGarments = useMemo(
    () =>
      equippedIds
        .map((id) => garmentMap.get(id))
        .filter((g): g is FiveDimGarment => Boolean(g)),
    [equippedIds, garmentMap],
  )

  const layers = useMemo(() => resolveStageLayers(equippedGarments), [equippedGarments])

  const hasNonOuterLayer = Boolean(layers.inner || layers.mid || layers.bottom)
  const autoHeatedPeel =
    isIndoor && activeSeason === 'winter' && cityProfile.indoorHeatingC !== null && hasNonOuterLayer
  const outerHiddenOnStage = Boolean(layers.outer) && (autoHeatedPeel || manualOuterOff)
  const visibleOuter = outerHiddenOnStage ? null : layers.outer

  const visibleOutfitOnStage = useMemo(
    () =>
      [layers.bottom, layers.inner, layers.mid, visibleOuter].filter(
        (g): g is FiveDimGarment => Boolean(g),
      ),
    [layers.bottom, layers.inner, layers.mid, visibleOuter],
  )
  const sketch = useSketchStage(visibleOutfitOnStage)

  const effectiveThermalBias: -1 | 0 | 1 = sessionThermalBias ?? savedThermalBias

  // 8-argument Stage 1 climate & extreme-weather evaluation (strictly stage-only!)
  const climateCtx = useMemo(() => {
    const stageItemsForClimate = buildStageClimateItems(layers, autoHeatedPeel, manualOuterOff)
    const stageConstraints: PersonalConstraints = {
      ...constraints,
      thermalBias: effectiveThermalBias,
    }
    return evaluateManipulatedStageClimate(
      stageItemsForClimate,
      cityProfile,
      activeSeason,
      isIndoor,
      effectiveThermalBias,
      extremeScenario,
      wardrobe,
      stageConstraints,
    )
  }, [
    layers,
    autoHeatedPeel,
    manualOuterOff,
    cityProfile,
    activeSeason,
    isIndoor,
    effectiveThermalBias,
    extremeScenario,
    wardrobe,
    constraints,
  ])

  // Single-source-of-truth physical compatibility via `scoreOutfitCompatibility`
  const compatEval = useMemo(() => {
    const tops = [layers.inner, layers.mid, visibleOuter].filter(
      (g): g is FiveDimGarment => Boolean(g),
    )
    if (tops.length === 0) return null
    const hasDressOnStage = Boolean(layers.inner && isOnePieceDress(layers.inner))
    const itemsWithBottom = hasDressOnStage
      ? tops
      : layers.bottom
        ? [...tops, layers.bottom]
        : [...tops, VIRTUAL_NEUTRAL_BOTTOM]
    const cellId =
      activeSeason === 'winter'
        ? `${cityProfile.city}-winter-commute`
        : activeSeason === 'summer'
          ? `${cityProfile.city}-${isIndoor ? 'summer-ac' : 'summer-outdoor'}`
          : `${cityProfile.city}-transition-commute`
    try {
      return scoreOutfitCompatibility(itemsWithBottom, cityProfile, cellId, constraints, activeTrendPack)
    } catch {
      return null
    }
  }, [layers, visibleOuter, activeSeason, isIndoor, cityProfile, constraints, activeTrendPack])

  const armholeConflict = useMemo(() => {
    if (!compatEval) return null
    if (compatEval.fit.kind === 'block') {
      return compatEval.conflicts.find((c) => /松量|胸围|袖窿/.test(c)) ?? '松量不足，内层难以穿进外套'
    }
    return compatEval.conflicts.find((c) => /松量风险|胸围|袖窿/.test(c)) ?? null
  }, [compatEval])

  const shoulderConflict = useMemo(
    () => compatEval?.conflicts.find((c) => /肩部/.test(c)) ?? null,
    [compatEval],
  )

  const waistConflict = useMemo(
    () => compatEval?.conflicts.find((c) => /腰线|压低/.test(c)) ?? null,
    [compatEval],
  )

  const rescuedNames = useMemo(
    () =>
      equippedGarments
        .filter((g) => g.id !== candidate.id && orphanSet.has(g.id))
        .map((g) => g.name),
    [equippedGarments, candidate.id, orphanSet],
  )

  const activeMood: WeatherMood = isIndoor ? climateCtx.indoorMood : climateCtx.outdoorMood
  const activeTempC = isIndoor ? climateCtx.indoorTempC : climateCtx.outdoorTempC

  const incompleteThermalPrompt = resolveIncompleteThermalPrompt({
    layers,
    candidate,
    stagePreviewMode,
    demoPendingMode,
    qualifiedOutfitCount,
    wardrobeCompleteness,
  })

  const auraTier: 'cold' | 'comfort' | 'hot' | 'pending' = incompleteThermalPrompt
    ? 'pending'
    : climateCtx.thermalDeltaNorm < -1
      ? 'cold'
      : climateCtx.thermalDeltaNorm > 1
        ? 'hot'
        : 'comfort'

  const auraColor =
    auraTier === 'pending'
      ? '#9B9488'
      : auraTier === 'cold'
        ? '#3B82D6'
        : auraTier === 'hot'
          ? '#E36B2C'
          : '#3A664E'

  const clampedDelta = Math.max(-2.6, Math.min(2.6, climateCtx.thermalDeltaNorm))
  const gaugePct = Math.round(((clampedDelta + 2.6) / 5.2) * 100)

  const filteredRack = useMemo(() => {
    if (rackFilter === 'all') return wardrobe
    return wardrobe.filter((g) => g.roles.includes(rackFilter))
  }, [wardrobe, rackFilter])

  const activeStageIdSet = useMemo(() => {
    const ids = new Set<string>()
    if (layers.bottom) ids.add(layers.bottom.id)
    if (layers.inner) ids.add(layers.inner.id)
    if (layers.mid) ids.add(layers.mid.id)
    if (layers.outer) ids.add(layers.outer.id)
    return ids
  }, [layers])

  const candidateOnStage = activeStageIdSet.has(candidate.id)
  const activePresetSig = useMemo(() => [...activeStageIdSet].sort().join('|'), [activeStageIdSet])

  const cleanThermalDetail = useMemo(() => {
    const firstSentence = climateCtx.shortHintZh.split('。')[0] ?? ''
    return firstSentence
      .replace(/^(?:体感舒适|体感偏冷|体感闷热|略偏热|偏冷|偏热)[，,、·：\s]*/u, '')
      .trim()
  }, [climateCtx.shortHintZh])

  const hasTempSessionOverride =
    sessionThermalBias !== null && sessionThermalBias !== savedThermalBias

  const handleHangerClick = () => {
    if (autoHeatedPeel) {
      onChangeIndoor(false)
      return
    }
    onToggleManualOuterOff(!manualOuterOff)
  }

  return (
    <section
      id="mw-stage-viewport-anchor"
      className="mw-stage-shell"
      aria-label="彩铅试衣与气候压力测试舞台"
    >
      {/* Two-Row Normal-Flow Stage Header (ZERO position:absolute overlays!) */}
      <div className="mw-stage-flow-header">
        {/* Row 1: City + Temperature + Thermal State (natural flex-wrap for long city names) */}
        <div className="mw-stage-status-row">
          <span className="mw-stage-city-temp">
            {stageCityPreviewNote && <em className="mw-stage-preview-prefix">人台预览：</em>}
            <strong>{cityProfile.city}</strong>
            <span className="mw-mono">{activeTempC}°C</span>
            <span className="mw-stage-weather-sep">·</span>
            <span className={`mw-thermal-inline tier-${auraTier}`}>
              {incompleteThermalPrompt
                ? incompleteThermalPrompt
                : auraTier === 'cold'
                  ? '❄️ 偏冷'
                  : auraTier === 'hot'
                    ? '🔥 偏热'
                    : '🌿 舒适'}
            </span>
          </span>
          <span className="mw-stage-scene-tag">
            {isIndoor
              ? climateCtx.hasCentralHeating && activeSeason === 'winter'
                ? '暖气室内'
                : '室内'
              : climateCtx.weatherLabelZh}
            {extremeScenario !== 'none'
              ? ` · ${EXTREME_OPTIONS.find((o) => o.id === extremeScenario)?.label ?? '极端'}`
              : ''}
          </span>
        </div>

        {/* Row 2: Flex-Wrap Action Bar (换天气 / 调整体感 / 脱外套) */}
        <div className="mw-stage-action-row">
          <button
            type="button"
            className={`mw-stage-action-btn ${weatherPanelOpen || extremeScenario !== 'none' || isIndoor ? 'is-active' : ''}`}
            aria-expanded={weatherPanelOpen}
            onClick={() => setWeatherPanelOpen((v) => !v)}
          >
            <CloudSun size={14} />
            <span>换天气</span>
            {weatherPanelOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>

          <button
            type="button"
            className={`mw-stage-action-btn ${thermalPanelOpen || hasTempSessionOverride ? 'is-active' : ''}`}
            aria-expanded={thermalPanelOpen}
            onClick={() => setThermalPanelOpen((v) => !v)}
          >
            <Thermometer size={14} />
            <span>调整体感</span>
            {thermalPanelOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>

          {layers.outer && hasNonOuterLayer && (
            <button
              type="button"
              className={`mw-stage-action-btn mw-stage-outer-btn ${outerHiddenOnStage ? 'is-hung' : ''}`}
              onClick={handleHangerClick}
              title={
                autoHeatedPeel
                  ? '暖气室内已自动挂起外套，点击切回室外穿外套'
                  : outerHiddenOnStage
                    ? '点击穿回外套'
                    : '点击脱下外套看内搭体感'
              }
            >
              <span>🧥</span>
              <span>{outerHiddenOnStage ? '穿回外套' : '脱外套'}</span>
            </button>
          )}

          {(() => {
            const visibleLayers = {
              bottom: layers.bottom,
              inner: layers.inner,
              mid: layers.mid,
              outer: visibleOuter,
            }
            if (!canToggleWaistTuck(visibleLayers)) return null
            const tuckKey = [
              ...equippedIds,
              constraints.heightBand ?? 'unset',
              ...normalizeShapeFocuses(constraints.shapeFocuses, constraints.shapeFocus),
            ].join('|')
            const defaultTuck = resolveDefaultWaistTuck(visibleLayers, constraints)
            const activeTuck =
              manualWaistTuck?.key === tuckKey ? manualWaistTuck.value : defaultTuck
            return (
              <button
                type="button"
                data-testid="stage-waist-tuck-toggle"
                aria-pressed={activeTuck}
                className={`mw-stage-action-btn mw-stage-tuck-btn ${activeTuck ? 'is-active' : ''}`}
                onClick={() => setManualWaistTuck({ key: tuckKey, value: !activeTuck })}
                title={
                  activeTuck
                    ? '当前已塞衣角展示高腰比例，点击切换自然放摆'
                    : '当前为上衣自然放摆盖住裤腰，点击切换塞衣角看高腰'
                }
              >
                <span>↕</span>
                <span>{activeTuck ? '放衣摆自然穿' : '塞衣角看高腰'}</span>
              </button>
            )
          })()}
        </div>

        {/* Inline Weather Drawer (Season / Indoor-Outdoor / Stage-Only Extreme Scenarios) */}
        {weatherPanelOpen && (
          <div className="mw-stage-inline-panel" role="region" aria-label="换天气与极端情景试穿">
            <div className="mw-stage-panel-row">
              <span className="mw-stage-panel-label">季节</span>
              <div className="mw-season-pills" role="group" aria-label="季节切换">
                {(
                  [
                    ['winter', '❄️', '冬'],
                    ['transition', '🍂', '春秋'],
                    ['summer', '☀️', '夏'],
                  ] as const
                ).map(([key, emoji, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`mw-stage-pill ${activeSeason === key && extremeScenario === 'none' ? 'is-active' : ''}`}
                    onClick={() => onChangeSeason(key)}
                  >
                    <span>{emoji}</span>
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="mw-stage-panel-row">
              <span className="mw-stage-panel-label">场景</span>
              <div className="mw-inout-pills" role="group" aria-label="室外与室内切换">
                <button
                  type="button"
                  className={`mw-stage-pill ${!isIndoor ? 'is-active' : ''}`}
                  onClick={() => onChangeIndoor(false)}
                >
                  {climateCtx.outdoorMood === 'snow' ? (
                    <Snowflake size={13} />
                  ) : climateCtx.outdoorMood === 'cold_mist' ? (
                    <CloudFog size={13} />
                  ) : climateCtx.outdoorMood === 'sun' ? (
                    <Sun size={13} />
                  ) : (
                    <Wind size={13} />
                  )}
                  <span>室外 {climateCtx.outdoorTempC}°C</span>
                </button>
                <button
                  type="button"
                  className={`mw-stage-pill ${isIndoor ? 'is-active' : ''}`}
                  onClick={() => onChangeIndoor(true)}
                >
                  <Home size={13} />
                  <span>
                    {climateCtx.hasCentralHeating && activeSeason === 'winter'
                      ? `暖气房 ${climateCtx.indoorTempC}°C`
                      : `室内 ${climateCtx.indoorTempC}°C`}
                  </span>
                </button>
              </div>
            </div>

            <div className="mw-stage-panel-row">
              <span className="mw-stage-panel-label">特殊天气</span>
              <div className="mw-chip-row">
                {EXTREME_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`mw-chip ${extremeScenario === opt.id ? 'is-active' : ''}`}
                    onClick={() => {
                      onChangeExtremeScenario(opt.id)
                      if (
                        opt.id === 'cold_snap' ||
                        opt.id === 'strong_wind_rain' ||
                        opt.id === 'heatwave'
                      ) {
                        onChangeIndoor(false)
                      }
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Inline Thermal Feedback Drawer (Session-Only unless explicitly saved!) */}
        {thermalPanelOpen && (
          <div className="mw-stage-inline-panel" role="region" aria-label="临时体感试穿调整">
            <div className="mw-stage-panel-row">
              <span className="mw-stage-panel-label">本次试穿感觉</span>
              <div className="mw-chip-row">
                <button
                  type="button"
                  className={`mw-chip ${effectiveThermalBias === 1 ? 'is-active' : ''}`}
                  onClick={() => {
                    if (effectiveThermalBias === 1) {
                      setThermalInlineNote('当前已处于最怕冷档位，无需继续调高保暖需求。')
                    } else {
                      setThermalInlineNote('')
                    }
                    onThermalFeedback('too_cold')
                  }}
                >
                  觉得偏冷
                </button>
                <button
                  type="button"
                  className={`mw-chip ${effectiveThermalBias === 0 ? 'is-active' : ''}`}
                  onClick={() => {
                    setThermalInlineNote('当前体感刚好，保持现有保暖判定。')
                    onThermalFeedback('just_right')
                  }}
                >
                  正好
                </button>
                <button
                  type="button"
                  className={`mw-chip ${effectiveThermalBias === -1 ? 'is-active' : ''}`}
                  onClick={() => {
                    if (effectiveThermalBias === -1) {
                      setThermalInlineNote('当前已处于最怕热档位，无需继续降低保暖需求。')
                    } else {
                      setThermalInlineNote('')
                    }
                    onThermalFeedback('too_warm')
                  }}
                >
                  觉得偏热
                </button>
              </div>
            </div>

            {hasTempSessionOverride ? (
              <div className="mw-temp-bias-banner" style={{ marginTop: 0 }}>
                <span>
                  已临时按<strong>{sessionThermalBias > savedThermalBias ? '偏冷' : '偏热'}</strong>试穿
                  （不影响全年默认判断）
                </span>
                <div className="mw-temp-bias-actions">
                  <button
                    type="button"
                    className="mw-temp-bias-link is-save"
                    onClick={() => {
                      setThermalInlineNote('')
                      onCommitThermalBias()
                    }}
                  >
                    存为长期偏好
                  </button>
                  <button
                    type="button"
                    className="mw-temp-bias-link"
                    onClick={() => {
                      setThermalInlineNote('')
                      onUndoSessionThermalBias()
                    }}
                  >
                    撤销
                  </button>
                </div>
              </div>
            ) : (
              <p className="mw-stage-panel-hint">
                {thermalInlineNote ||
                  '仅用于本次试穿看效果，不会自动改动全年判断；微调后可在此直接点「存为长期偏好」。'}
              </p>
            )}
          </div>
        )}

        {/* Active Extreme Weather Warning Strip (Stage-Only) */}
        {extremeScenario !== 'none' && (
          <div className="mw-extreme-feedback">
            {climateCtx.materialWarnings.length > 0 && (
              <div className="mw-extreme-warns">
                {climateCtx.materialWarnings.map((w, i) => (
                  <span key={i}>
                    <AlertTriangle size={12} /> {w}
                  </span>
                ))}
              </div>
            )}
            <div className="mw-extreme-foot">
              <span className="mw-extreme-safety">
                <ShieldAlert size={12} /> {climateCtx.safetyNoteZh}（不改变全年推荐排名）
              </span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {climateCtx.existingEmergencyOutfitIds.length > 0 && (
                  <button
                    type="button"
                    className="mw-btn mw-btn-sm mw-btn-primary"
                    onClick={() =>
                      onSelectPresetOutfit(climateCtx.existingEmergencyOutfitIds, 'emergency')
                    }
                  >
                    试穿旧衣应急组合
                  </button>
                )}
                <button
                  type="button"
                  className="mw-btn mw-btn-sm"
                  onClick={() => onChangeExtremeScenario('none')}
                >
                  恢复常规天气
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Pending Temporary Thermal Override Strip when drawer is closed */}
        {hasTempSessionOverride && !thermalPanelOpen && (
          <div className="mw-temp-bias-banner">
            <span>
              已临时按<strong>{sessionThermalBias > savedThermalBias ? '偏冷' : '偏热'}</strong>试穿
            </span>
            <div className="mw-temp-bias-actions">
              <button
                type="button"
                className="mw-temp-bias-link is-save"
                onClick={onCommitThermalBias}
              >
                存为长期偏好
              </button>
              <button
                type="button"
                className="mw-temp-bias-link"
                onClick={onUndoSessionThermalBias}
              >
                撤销
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Stage Preview Mode Banner (Substitute / Emergency / 0-Qualified Candidate) + Curated Quick Strip */}
      {stagePreviewMode !== 'candidate' ? (
        <div className="mw-stage-mode-strip">
          <div className="mw-stage-mode-copy">
            <strong>
              {stagePreviewMode === 'substitute'
                ? sceneMatchedSubstitute.meetsCurrentSceneComfort
                  ? '当前人台：适配当前气候的现有旧衣替代搭配（未穿待购新衣）'
                  : '当前人台：最接近的现有旧衣（当前气候仍有缺口）'
                : '当前人台：旧衣极端天气应急组合'}
            </strong>
            {stagePreviewMode === 'substitute' && sceneMatchedSubstitute.sceneSummaryZh && (
              <span>{sceneMatchedSubstitute.sceneSummaryZh}</span>
            )}
          </div>
          <button
            type="button"
            className="mw-btn mw-btn-sm"
            onClick={onBackToCandidateOutfit}
          >
            <ArrowLeft size={12} /> 切回待购新衣
          </button>
        </div>
      ) : demoPendingMode ? (
        <div className="mw-stage-mode-strip" role="status">
          <div className="mw-stage-mode-copy">
            <strong>当前人台：待购「{candidate.name}」单件示意</strong>
            <span>录入一件常穿旧衣，或选示例衣橱体验</span>
          </div>
        </div>
      ) : qualifiedOutfitCount === 0 ? (
        <div className="mw-stage-mode-strip" role="status">
          <div className="mw-stage-mode-copy">
            <strong>
              {wardrobeCompleteness === 'empty'
                ? `当前人台：待购「${candidate.name}」单件上身示意（当前衣橱为空，补录旧衣后可匹配成套搭配）`
                : wardrobeCompleteness === 'missing_bottom'
                  ? `当前人台：待购「${candidate.name}」单件上身示意（还缺下装，暂不能判断整套冷暖）`
                  : wardrobeCompleteness === 'missing_top'
                    ? `当前人台：待购「${candidate.name}」单件上身示意（还缺上衣，暂不能判断整套冷暖）`
                    : `当前人台：待购「${candidate.name}」上身示意（${cityProfile.city}气候条件或现有外套松量限制下暂无达标成套搭配）`}
            </strong>
            {isPivotPreview && <span>正在对比平替单品上身效果</span>}
          </div>
        </div>
      ) : (
        <div className="mw-preset-pills">
          {curatedOutfits.map((preset) => {
            const sig = [...preset.itemIds].sort().join('|')
            const isActive = sig === activePresetSig
            return (
              <button
                key={preset.id}
                type="button"
                className={`mw-preset-pill ${isActive ? 'is-active' : ''}`}
                onClick={() => onSelectPresetOutfit(preset.itemIds, 'candidate')}
              >
                <Sparkles size={11} />
                <span>{preset.label}</span>
              </button>
            )
          })}
          {isPivotPreview && <span className="mw-pill mw-pill-sage">平替对比中</span>}
        </div>
      )}

      {/* High-Contrast Weather & Thermal Stage (Background strictly separated from foreground garments!) */}
      <div className={`mw-weather-stage mood-${activeMood} aura-${auraTier}`}>
        {/* Strictly isolated background aura/frost/heat frame (NEVER filters foreground garments!) */}
        <SketchSettings stage={sketch} />
        <div className={`mw-stage-bg-frame tier-${auraTier}`} aria-hidden="true" />

        {/* Layered Stage: Background Weather SVG + Color-True Foreground 2.5D Mannequin */}
        <div className="mw-stage-center">
          <div className="mw-mannequin-stack">
            {/* Layer 0: Background Weather & Thermal Aura SVG (strictly behind clothes) */}
            <svg
              viewBox="0 0 280 318"
              className="mw-stage-bg-svg"
              aria-hidden="true"
            >
              <defs>
                <radialGradient id="mwThermalAuraBg" cx="50%" cy="46%" r="50%">
                  <stop offset="0%" stopColor={auraColor} stopOpacity={auraTier === 'pending' ? 0.14 : auraTier === 'comfort' ? 0.24 : 0.44} />
                  <stop offset="58%" stopColor={auraColor} stopOpacity={auraTier === 'pending' ? 0.05 : auraTier === 'comfort' ? 0.08 : 0.18} />
                  <stop offset="100%" stopColor={auraColor} stopOpacity="0" />
                </radialGradient>
                <linearGradient id="mwHeatRiseBg" x1="0%" y1="100%" x2="0%" y2="0%">
                  <stop offset="0%" stopColor="#E36B2C" stopOpacity="0.34" />
                  <stop offset="100%" stopColor="#E36B2C" stopOpacity="0" />
                </linearGradient>
              </defs>

              {(activeMood === 'heated_indoor' || activeMood === 'cool_indoor') && (
                <g className="mw-indoor-arch">
                  <rect
                    x="22"
                    y="16"
                    width="64"
                    height="96"
                    rx="4"
                    fill={activeMood === 'heated_indoor' ? '#FFF5E6' : '#EAF2F9'}
                    stroke="#DDD7CC"
                    strokeWidth="1"
                  />
                  <line x1="54" y1="16" x2="54" y2="112" stroke="#DDD7CC" strokeWidth="1" />
                  <line x1="22" y1="64" x2="86" y2="64" stroke="#DDD7CC" strokeWidth="1" />
                  <line x1="8" y1="278" x2="272" y2="278" stroke="#E2DCD2" strokeWidth="1" />
                </g>
              )}

              {(activeMood === 'snow' || auraTier === 'cold') && (
                <g>
                  <g fill="#FFFFFF" opacity="0.88">
                    {SNOW_FLAKES.map((f, i) => (
                      <circle
                        key={i}
                        cx={f.x}
                        cy={f.y}
                        r={f.r}
                        className="mw-snow-particle"
                        style={{ animationDelay: f.delay, animationDuration: f.dur }}
                      />
                    ))}
                  </g>
                  <g fill="none" stroke="#6CAEE8" strokeWidth="1.2" strokeLinecap="round" opacity="0.5">
                    <path d="M12 72 Q46 62 78 72" className="mw-breeze-line" />
                    <path d="M202 108 Q234 98 268 108" className="mw-breeze-line" style={{ animationDelay: '0.9s' }} />
                  </g>
                </g>
              )}

              {(activeMood === 'cold_mist' || extremeScenario === 'strong_wind_rain') && (
                <g>
                  <ellipse cx="140" cy="252" rx="132" ry="30" fill="#D5E3EE" opacity="0.52" className="mw-mist-drift" />
                  {RAIN_STREAKS.map((r, i) => (
                    <line
                      key={i}
                      x1={r.x}
                      y1={r.y}
                      x2={r.x - 6}
                      y2={r.y + 18}
                      stroke="#7D9AB2"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      opacity="0.62"
                      className="mw-rain-streak"
                      style={{ animationDelay: r.delay }}
                    />
                  ))}
                </g>
              )}

              {activeMood === 'breeze' && auraTier === 'comfort' && (
                <g fill="none" stroke="#C5B9A5" strokeWidth="1.2" strokeLinecap="round" opacity="0.5">
                  <path d="M18 68 Q54 58 88 68" className="mw-breeze-line" />
                  <path d="M196 92 Q228 84 262 92" className="mw-breeze-line" style={{ animationDelay: '1.2s' }} />
                </g>
              )}

              {(activeMood === 'sun' || activeMood === 'heated_indoor' || auraTier === 'hot') && (
                <g>
                  <circle cx="236" cy="40" r="34" fill="#F2AE52" opacity={auraTier === 'hot' ? 0.36 : 0.22} className="mw-sun-glow" />
                  {auraTier === 'hot' && (
                    <>
                      <rect x="8" y="210" width="264" height="92" fill="url(#mwHeatRiseBg)" className="mw-heat-glow" />
                      <g fill="none" stroke="#E36B2C" strokeWidth="1.3" opacity="0.45" strokeLinecap="round">
                        <path d="M26 236 Q34 220 26 204" className="mw-heat-wave" />
                        <path d="M254 242 Q246 226 254 210" className="mw-heat-wave" style={{ animationDelay: '0.8s' }} />
                      </g>
                    </>
                  )}
                </g>
              )}

              <circle cx="140" cy="144" r="122" fill="url(#mwThermalAuraBg)" className="mw-aura-pulse" />
            </svg>

            {/* Layer 2: Color-True Foreground 2.5D Garment Mannequin SVG (ZERO color filters/tinting!) */}
            <svg
              viewBox="0 0 280 318"
              className="mw-mannequin-svg mw-stage-fg-svg"
              role="img"
              aria-label={`${cityProfile.city} ${activeTempC}°C 彩铅试衣人台`}
            >
              <defs>
                <radialGradient id="mwFloorShadow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#181716" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="#181716" stopOpacity="0" />
                </radialGradient>
              </defs>

              <ellipse cx="140" cy="300" rx="64" ry="9" fill="url(#mwFloorShadow)" />

              {waistConflict && (
                <line
                  x1="56"
                  y1="145"
                  x2="224"
                  y2="145"
                  stroke="#C45C3E"
                  strokeWidth="1.4"
                  strokeDasharray="4 4"
                />
              )}

              {/* 4-Layer Unified Anatomical 2.5D Outfit Rig */}
              <g transform="translate(40, 9)">
                <SketchReveal run={sketch.run}>
                  {(() => {
                    const visibleLayers = {
                      bottom: layers.bottom,
                      inner: layers.inner,
                      mid: layers.mid,
                      outer: visibleOuter,
                    }
                    const tuckKey = [
                      ...equippedIds,
                      constraints.heightBand ?? 'unset',
                      ...normalizeShapeFocuses(constraints.shapeFocuses, constraints.shapeFocus),
                    ].join('|')
                    const defaultTuck = resolveDefaultWaistTuck(visibleLayers, constraints)
                    const activeTuck =
                      manualWaistTuck?.key === tuckKey ? manualWaistTuck.value : defaultTuck
                    return (
                      <OutfitRigLayers
                        bottom={layers.bottom}
                        inner={layers.inner}
                        mid={layers.mid}
                        outer={visibleOuter}
                        tucked={activeTuck}
                        bodyPrefs={constraints}
                      />
                    )
                  })()}
                </SketchReveal>
              </g>

              {armholeConflict && (
                <g transform="translate(192, 66)" className="mw-tension-arc">
                  <circle r="15" fill="#C45C3E" fillOpacity="0.16" />
                  <path
                    d="M-7 -6 L-2 0 L-7 6 M7 -6 L2 0 L7 6"
                    fill="none"
                    stroke="#C45C3E"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              )}
            </svg>
          </div>

          {/* Concise Visual Status Chips */}
          <div className="mw-stage-chips-overlay">
            {missingPreferredBottomNotice && (
              <span className="mw-visual-chip is-warn">
                <AlertTriangle size={12} /> {missingPreferredBottomNotice}
              </span>
            )}
            {armholeConflict && (
              <span className="mw-visual-chip is-warn">
                <AlertTriangle size={12} /> {armholeConflict}
              </span>
            )}
            {shoulderConflict && (
              <span className="mw-visual-chip is-warn">
                <AlertTriangle size={12} /> {shoulderConflict}
              </span>
            )}
            {waistConflict && (
              <span className="mw-visual-chip is-warn">
                <AlertTriangle size={12} /> 压腰线 · 换短上衣
              </span>
            )}
            {rescuedNames.length > 0 && stagePreviewMode === 'candidate' && (
              <span className="mw-visual-chip is-sage">
                <Leaf size={12} /> 盘活「{rescuedNames[0]}」
              </span>
            )}
            {!armholeConflict && !shoulderConflict && !waistConflict && visibleOutfitOnStage.length >= 2 && (
              <span className="mw-visual-chip is-sage">
                <Check size={12} /> 叠穿顺畅 · 合身不卡袖
              </span>
            )}
          </div>
        </div>

        {/* Minimalist Visual Thermal Gauge + Active Wearing Summary */}
        <div className="mw-thermal-gauge">
          <div className="mw-gauge-track-row">
            <Snowflake size={14} style={{ color: '#3B82D6', flexShrink: 0 }} />
            <div className="mw-gauge-bar">
              <div className="mw-gauge-sweetspot" />
              {!incompleteThermalPrompt && (
                <div
                  className={`mw-gauge-thumb tier-${auraTier}`}
                  style={{ left: `${gaugePct}%` }}
                />
              )}
            </div>
            <Flame size={14} style={{ color: '#E36B2C', flexShrink: 0 }} />
          </div>

          <div className="mw-gauge-caption">
            <span className={`mw-thermal-dot tier-${auraTier}`} />
            {incompleteThermalPrompt ? (
              <>
                <strong>{incompleteThermalPrompt}</strong>
                <span>· 补齐后再评估整套冷暖</span>
              </>
            ) : (
              <>
                <strong>
                  {auraTier === 'cold' ? '❄️ 偏冷' : auraTier === 'hot' ? '🔥 偏热' : '🌿 舒适'}
                </strong>
                {cleanThermalDetail && <span>· {cleanThermalDetail}</span>}
              </>
            )}
          </div>

          {visibleOutfitOnStage.length > 0 && (
            <div className="mw-stage-worn-pills" aria-label="当前人台上身单品">
              {visibleOutfitOnStage.map((item) => (
                <span key={item.id} className="mw-stage-worn-pill">
                  <i
                    className="mw-swatch-dot"
                    style={{ backgroundColor: resolveGarmentHex(item) }}
                  />
                  <span>{item.name}</span>
                  {item.id === candidate.id && (
                    <em className="mw-new-pill">{isPivotPreview ? '平替' : '新衣'}</em>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <XhsReference items={visibleOutfitOnStage} />

      {/* Default-Collapsed 0ms Click-to-Wear 2.5D Owned-Garment Rack (换件旧衣) */}
      {!demoPendingMode && (
        <div className="mw-rack-section">
        <button
          type="button"
          className="mw-rack-collapse-trigger"
          aria-expanded={rackOpen}
          onClick={() => setRackOpen((v) => !v)}
        >
          <span className="mw-rack-title">
            <Shirt size={14} />
            <strong>换件旧衣</strong>
            <span className="mw-rack-count">（{wardrobe.length} 件可点选混搭或脱下）</span>
          </span>
          {rackOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>

        {rackOpen && (
          <>
            <div className="mw-rack-filters">
              {(['all', 'inner', 'mid', 'outer', 'bottom'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`mw-rack-filter-btn ${rackFilter === r ? 'is-active' : ''}`}
                  onClick={() => setRackFilter(r)}
                >
                  {r === 'all' ? '全部' : ROLE_LABELS[r]}
                </button>
              ))}
            </div>

            <div className="mw-rack-scroller">
              <button
                type="button"
                className={`mw-rack-tile mw-rack-tile-candidate ${candidateOnStage ? 'is-equipped' : ''}`}
                onClick={() => onToggleGarment(candidate)}
              >
                <span className="mw-tile-badge mw-tile-badge-new">
                  {isPivotPreview ? '平替' : '新衣'}
                </span>
                {candidateOnStage && (
                  <span className="mw-tile-check" aria-label="已上身">
                    <Check size={11} />
                  </span>
                )}
                <div className="mw-tile-art">
                  <GarmentIllustration garment={candidate} size={56} />
                </div>
                <span className="mw-tile-name">{candidate.name}</span>
              </button>

              {filteredRack.map((item) => {
                const equipped = activeStageIdSet.has(item.id)
                const isOrphan = orphanSet.has(item.id)
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`mw-rack-tile ${equipped ? 'is-equipped' : ''}`}
                    onClick={() => onToggleGarment(item)}
                  >
                    {isOrphan && <span className="mw-tile-badge mw-tile-badge-orphan">盘活</span>}
                    {equipped && (
                      <span className="mw-tile-check" aria-label="已上身">
                        <Check size={11} />
                      </span>
                    )}
                    <div className="mw-tile-art">
                      <GarmentIllustration garment={item} size={56} />
                    </div>
                    <span className="mw-tile-name">{item.name}</span>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </div>
      )}
    </section>
  )
}
