import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  Camera,
  ChevronDown,
  Compass,
  MapPin,
  Monitor,
  Shirt,
  Smartphone,
  Sparkles,
} from 'lucide-react'
import './index.css'
import type { FiveDimGarment } from './engine/types.ts'
import {
  buildCompositeClimateProfile,
  calibrateThermalBiasFromFeedback,
  evaluateCandidate,
  getCityProfile,
  getStyleCapsule,
  isOnePieceDress,
  PERSONA_PRESETS,
  recommendDualTrack,
  resolveSceneMatchedSubstitute,
  type BottomPreference,
  type PersonalConstraints,
  type SeasonKey,
} from './engine/index.ts'
import { fetchGatewayHealth } from './services/aiClient.ts'
import {
  bulkUpsertPersonalGarments,
  clearWardrobeForEmptyTest,
  db,
  ensureDatabaseSeeded,
  enterSampleWardrobeSandbox,
  exitSampleWardrobeSandbox,
  exportWardrobeBackupJson,
  importWardrobeBackupJson,
  isWardrobeIntentionallyEmpty,
  readSampleSandboxStatus,
  removeGarment,
  resolveEffectiveWardrobeOwnership,
  upsertGarment,
  type SampleSandboxStatus,
} from './services/db.ts'
import { questionWorkerClient } from './services/questionWorkerClient.ts'
import { useMaxWearStore, type MainNavTab } from './services/store.ts'
import { DualTrackTab } from './components/DualTrackTab.tsx'
import { ExpertDrawer } from './components/ExpertDrawer.tsx'
import { VISUAL_STYLE_CARDS } from './components/StylePreferencesPanel.tsx'
import { FittingStudioTab } from './components/FittingStudioTab.tsx'
import { GarmentModal } from './components/GarmentModal.tsx'
import {
  applyStageItemClick,
  resolveStageLayers,
  scrollStageIntoViewIfNeeded,
} from './components/OutfitStageCanvas.tsx'
import { PreferencesModal } from './components/PreferencesModal.tsx'
import {
  QuickWardrobeBuilderModal,
  type BuilderInitialTab,
} from './components/QuickWardrobeBuilderModal.tsx'
import type { PhotoModelingResult } from './services/garmentModeling.ts'
import type { QuickCategoryId } from './services/garmentQuickDraft.ts'
import { WardrobeTab } from './components/WardrobeTab.tsx'

const DEFAULT_PERSONA = PERSONA_PRESETS[0]

const THERMAL_SHORT_LABELS: Readonly<Record<-1 | 0 | 1, string>> = {
  1: '怕冷',
  0: '标准体感',
  [-1]: '怕热',
}

function isBottomAllowedByPreference(item: FiveDimGarment, pref: BottomPreference): boolean {
  if (!item.roles.includes('bottom') || pref === 'all') return true
  const sub =
    item.bottomSubType ??
    (/裙/.test(item.name) || item.family.toLowerCase().includes('skirt')
      ? 'skirt'
      : /短裤/.test(item.name)
        ? 'shorts'
        : 'pants')
  if (pref === 'skirts_only') return sub === 'skirt'
  if (pref === 'pants_only') return sub !== 'skirt'
  return true
}

function isTextInputElement(el: Element | null): boolean {
  if (!el) return false
  const tag = el.tagName.toLowerCase()
  if (tag === 'textarea') return true
  if (tag === 'input') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase()
    return ![
      'button',
      'submit',
      'reset',
      'checkbox',
      'radio',
      'file',
      'color',
      'range',
      'hidden',
    ].includes(type)
  }
  return false
}

function getEffectiveViewportHeight(): number {
  if (typeof window === 'undefined') return 800
  const inner = window.innerHeight || document.documentElement.clientHeight || 800
  const vv = window.visualViewport?.height
  return vv && vv > 0 ? Math.min(inner, vv) : inner
}

interface GarmentModalState {
  garment: FiveDimGarment | null
  defaultCategoryHint?: QuickCategoryId
  prefilledPhoto?: PhotoModelingResult | null
  initialError?: string | null
}

export default function App() {
  const [modalState, setModalState] = useState<GarmentModalState | null>(null)
  const [builderModalTab, setBuilderModalTab] = useState<BuilderInitialTab | null>(null)
  const [demoEvaluationOptIn, setDemoEvaluationOptIn] = useState(false)
  const pendingTryOnGarmentIdRef = useRef<string | null>(null)
  const [seeded, setSeeded] = useState(false)
  const [bootstrapGarments, setBootstrapGarments] = useState<FiveDimGarment[] | null>(null)
  const [keyboardOpen, setKeyboardOpen] = useState(false)
  const [candidateSwitcherOpen, setCandidateSwitcherOpen] = useState(false)
  const [switcherTriggerSeq, setSwitcherTriggerSeq] = useState(0)

  const handleOpenCandidateSwitcher = () => {
    setActiveTab('fitting')
    setCandidateSwitcherOpen(true)
    setSwitcherTriggerSeq((n) => n + 1)
  }

  const handleCloseCandidateSwitcher = () => {
    setCandidateSwitcherOpen(false)
  }

  const {
    activeTab,
    viewportMode,
    preferencesOpen,
    expertDrawerOpen,
    expertTab,
    topologyTarget,
    personalPrefs,
    cloudRerankEnabled,
    sessionThermalBias,
    customTrendPack,
    hasSelectedCandidate,
    adoptedNotice,
    candidate,
    originalCandidateBackup,
    candidateInputText,
    photoModeling,
    equippedIds,
    stagePreviewMode,
    stagePreviewCity,
    activeSeason,
    isIndoor,
    manualOuterOff,
    extremeScenario,
    selectedNodeId,
    questionOutput,
    answeredQuestions,
    wardrobeRev,
    posteriorRev,
    contextRev,
    gatewayHealth,
    toast,
    setActiveTab,
    setViewportMode,
    setPreferencesOpen,
    setExpertDrawerOpen,
    setExpertTab,
    setTopologyTarget,
    updatePersonalPrefs,
    setCloudRerankEnabled,
    restorePersonalPrefsSnapshot,
    resetAllPrefsToDefault,
    setSessionThermalBias,
    commitSessionThermalBias,
    setCustomTrendPack,
    setHasSelectedCandidate,
    setAdoptedNotice,
    setCandidate,
    patchCandidate,
    previewPivotCandidate,
    restoreOriginalCandidate,
    setCandidateInputText,
    setParseNotice,
    setPhotoModeling,
    setEquippedIds,
    setStagePreviewCity,
    setActiveSeason,
    setIsIndoor,
    setManualOuterOff,
    setExtremeScenario,
    setSelectedNodeId,
    setQuestionOutput,
    setQuestionLoading,
    recordAnsweredQuestion,
    bumpWardrobeRev,
    bumpContextRev,
    setGatewayHealth,
    pushToast,
    clearToast,
  } = useMaxWearStore()

  useEffect(() => {
    void ensureDatabaseSeeded()
      .then(() => db.garments.toArray())
      .then((rows) => {
        setBootstrapGarments(rows)
        setSeeded(true)
        bumpWardrobeRev()
      })
    void fetchGatewayHealth().then(setGatewayHealth)
  }, [setGatewayHealth, bumpWardrobeRev])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(clearToast, 3200)
    return () => window.clearTimeout(timer)
  }, [toast, clearToast])

  // Detect compact soft-keyboard viewport while any text input is focused so fixed
  // bottom navigation hides cleanly in both (800->420 after focus) and (420 before focus) orders.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    let blurTimer: number | null = null

    const computeKeyboardOpen = (explicitTarget?: Element | null) => {
      const focusedText =
        isTextInputElement(explicitTarget ?? null) || isTextInputElement(document.activeElement)
      const compactViewport = getEffectiveViewportHeight() <= 540
      setKeyboardOpen(focusedText && compactViewport)
    }

    const onFocusIn = (e: Event) => {
      if (blurTimer !== null) {
        window.clearTimeout(blurTimer)
        blurTimer = null
      }
      computeKeyboardOpen(e.target instanceof Element ? e.target : null)
    }

    const onFocusOut = () => {
      if (blurTimer !== null) window.clearTimeout(blurTimer)
      // Delay clearing slightly so tapping submit buttons near the input is never interrupted
      blurTimer = window.setTimeout(() => {
        blurTimer = null
        computeKeyboardOpen()
      }, 120)
    }

    const onViewportOrSync = () => {
      if (blurTimer !== null) {
        window.clearTimeout(blurTimer)
        blurTimer = null
      }
      computeKeyboardOpen()
    }

    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('focus', onFocusIn, true)
    document.addEventListener('focusout', onFocusOut, true)
    window.addEventListener('resize', onViewportOrSync)
    window.addEventListener('mw-input-focus-sync', onViewportOrSync)
    window.visualViewport?.addEventListener('resize', onViewportOrSync)
    computeKeyboardOpen()

    return () => {
      if (blurTimer !== null) window.clearTimeout(blurTimer)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focus', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
      window.removeEventListener('resize', onViewportOrSync)
      window.removeEventListener('mw-input-focus-sync', onViewportOrSync)
      window.visualViewport?.removeEventListener('resize', onViewportOrSync)
    }
  }, [])

  const dbGarments = useLiveQuery(() => db.garments.toArray(), [])
  const dbSettings = useLiveQuery(() => db.settings.get('active'), [])
  const dbSandboxBackup = useLiveQuery(() => db.sandboxBackups.get('user_original'), [])

  const sampleSandbox: SampleSandboxStatus = useMemo(() => {
    if (dbSandboxBackup !== undefined) {
      return dbSandboxBackup
        ? {
            active: true,
            backupCount: dbSandboxBackup.garments.length,
            createdAt: dbSandboxBackup.createdAt,
          }
        : { active: false, backupCount: 0, createdAt: null }
    }
    return readSampleSandboxStatus()
  }, [dbSandboxBackup])

  // Respect empty wardrobe cleanly once DB seeding completes (never force-refill an explicitly cleared wardrobe!)
  const wardrobe: readonly FiveDimGarment[] = useMemo(() => {
    if (dbGarments !== undefined) return dbGarments
    if (bootstrapGarments !== null) return bootstrapGarments
    if (!seeded && DEFAULT_PERSONA && !isWardrobeIntentionallyEmpty()) {
      return DEFAULT_PERSONA.wardrobe
    }
    return []
  }, [dbGarments, bootstrapGarments, seeded])

  const activePersonaId = dbSettings?.activePersonaId ?? DEFAULT_PERSONA?.id ?? 'default'
  const activePresetMeta =
    PERSONA_PRESETS.find((p) => p.id === activePersonaId) ?? DEFAULT_PERSONA
  const wardrobeOwnership = useMemo(
    () => resolveEffectiveWardrobeOwnership(wardrobe, sampleSandbox.active),
    [wardrobe, sampleSandbox.active, wardrobeRev],
  )
  const isDemoWardrobe =
    !sampleSandbox.active && wardrobeOwnership === 'demo_default' && wardrobe.length > 0
  const isDemoPending = isDemoWardrobe && !demoEvaluationOptIn
  const hasCustomPersonalItems = wardrobeOwnership === 'personal' && !sampleSandbox.active && wardrobe.length > 0

  // Always compile fresh multi-city 365-day climate profile (never stale cache across city changes!)
  const compositeClimateProfile = useMemo(
    () =>
      buildCompositeClimateProfile(
        personalPrefs.city,
        personalPrefs.stays,
        personalPrefs.heatingOverride,
      ),
    [personalPrefs.city, personalPrefs.stays, personalPrefs.heatingOverride],
  )

  // Stage preview city profile: defaults to compositeClimateProfile (home city), or switches to clicked stay city
  const stageCityProfile = useMemo(() => {
    if (!stagePreviewCity || stagePreviewCity === personalPrefs.city) {
      return compositeClimateProfile
    }
    return getCityProfile(stagePreviewCity)
  }, [stagePreviewCity, personalPrefs.city, compositeClimateProfile])

  // Annual evaluations (increment ledger, dual-track gap ranking, question planning)
  // MUST strictly use persisted long-term thermalBias — NEVER temporary stage sessionThermalBias!
  const personalConstraints: PersonalConstraints = useMemo(
    () => ({
      city: personalPrefs.city,
      stays: personalPrefs.stays,
      heatingOverride: personalPrefs.heatingOverride,
      climateProfile: compositeClimateProfile,
      styleId: personalPrefs.styleId,
      bottomPreference: personalPrefs.bottomPreference,
      heightBand: personalPrefs.heightBand,
      shapeFocus: personalPrefs.shapeFocus,
      shapeFocuses: personalPrefs.shapeFocuses,
      petiteRedline: personalPrefs.petiteRedline,
      pearBodyRedline: personalPrefs.pearBodyRedline,
      broadShoulderRedline: personalPrefs.broadShoulderRedline,
      thermalBias: personalPrefs.thermalBias,
      blacklistColors: [],
      blacklistTextures: [],
    }),
    [personalPrefs, compositeClimateProfile],
  )

  const activeStyleCapsule = useMemo(
    () => getStyleCapsule(personalPrefs.styleId),
    [personalPrefs.styleId],
  )

  const effectiveTrendPack = useMemo(
    () => customTrendPack ?? activeStyleCapsule,
    [customTrendPack, activeStyleCapsule],
  )

  // Preserve candidate ID verbatim so Stage 1 `beforePurchaseWardrobe` same-ID exclusion
  // guarantees a candidate can never act as its own owned substitute.
  const safeCandidate: FiveDimGarment = candidate

  // Omit explicit trendPack argument when using built-in styleId (Stage 1 contract!)
  const evaluation = useMemo(
    () =>
      customTrendPack
        ? evaluateCandidate(wardrobe, safeCandidate, personalConstraints, customTrendPack)
        : evaluateCandidate(wardrobe, safeCandidate, personalConstraints),
    [wardrobe, safeCandidate, personalConstraints, customTrendPack],
  )

  const dualTrack = useMemo(
    () =>
      customTrendPack
        ? recommendDualTrack(wardrobe, personalConstraints, customTrendPack)
        : recommendDualTrack(wardrobe, personalConstraints),
    [wardrobe, personalConstraints, customTrendPack],
  )

  const garmentLookup = useMemo(() => {
    const m = new Map<string, FiveDimGarment>()
    for (const g of wardrobe) m.set(g.id, g)
    m.set(safeCandidate.id, safeCandidate)
    return m
  }, [safeCandidate, wardrobe])

  const effectiveStageThermalBias: -1 | 0 | 1 = sessionThermalBias ?? personalPrefs.thermalBias

  // P1-2: Scene-matched substitute resolution synced with stage climate, indoor/outdoor,
  // temporary stage thermal bias, extreme scenario, and bottom preference (never mutating annual eval!)
  const sceneMatchedSubstitute = useMemo(
    () =>
      resolveSceneMatchedSubstitute(
        safeCandidate,
        wardrobe,
        stageCityProfile,
        activeSeason,
        isIndoor,
        effectiveStageThermalBias,
        extremeScenario,
        personalConstraints,
      ),
    [
      safeCandidate,
      wardrobe,
      stageCityProfile,
      activeSeason,
      isIndoor,
      effectiveStageThermalBias,
      extremeScenario,
      personalConstraints,
    ],
  )

  const compliantBottoms = useMemo(
    () =>
      wardrobe.filter(
        (g) =>
          g.roles.includes('bottom') &&
          isBottomAllowedByPreference(g, personalPrefs.bottomPreference),
      ),
    [wardrobe, personalPrefs.bottomPreference],
  )

  const missingPreferredBottomNotice: string | null = useMemo(() => {
    if (wardrobe.length === 0) return null
    if (personalPrefs.bottomPreference === 'skirts_only' && compliantBottoms.length === 0) {
      return '当前衣橱暂无裙装单品，请添加半裙或切回「不限」'
    }
    if (personalPrefs.bottomPreference === 'pants_only' && compliantBottoms.length === 0) {
      return '当前衣橱暂无裤装单品，请添加裤装或切回「不限」'
    }
    return null
  }, [wardrobe.length, personalPrefs.bottomPreference, compliantBottoms.length])

  const userManuallyUnsetBottomRef = useRef(false)
  const prevBottomPrefRef = useRef<BottomPreference>(personalPrefs.bottomPreference)
  const prevStageResetKeyRef = useRef<string>('')

  const wardrobeSignature = useMemo(() => wardrobe.map((g) => g.id).join(','), [wardrobe])
  const qualifiedBestKey = evaluation.incrementLedger.bestQualifiedCandidateOutfitIds.join(',')
  const candidateIsDress = isOnePieceDress(safeCandidate)
  const isMissingComplementSolo =
    !candidateIsDress &&
    evaluation.incrementLedger.qualifiedOutfitCount === 0 &&
    evaluation.incrementLedger.wardrobeCompleteness !== 'ready'

  const buildDefaultCandidateStageIds = (respectManualBottomUnset = false): string[] => {
    if (isDemoPending || isMissingComplementSolo) {
      return [safeCandidate.id]
    }
    const pendingId = pendingTryOnGarmentIdRef.current
    if (pendingId) {
      const pendingItem = garmentLookup.get(pendingId)
      if (pendingItem) {
        pendingTryOnGarmentIdRef.current = null
        const pairItems: FiveDimGarment[] = [safeCandidate, pendingItem]
        if (
          !pairItems.some((g) => g.roles.includes('bottom') || isOnePieceDress(g)) &&
          compliantBottoms[0] &&
          !(respectManualBottomUnset && userManuallyUnsetBottomRef.current)
        ) {
          pairItems.push(compliantBottoms[0])
        }
        const resolved = resolveStageLayers(pairItems)
        const cleanIds = [
          resolved.bottom?.id,
          resolved.inner?.id,
          resolved.mid?.id,
          resolved.outer?.id,
        ].filter((id): id is string => Boolean(id))
        if (cleanIds.includes(safeCandidate.id) && cleanIds.includes(pendingId)) {
          return cleanIds
        }
        return [safeCandidate.id, pendingId]
      }
    }

    const qualifiedBest = evaluation.incrementLedger.bestQualifiedCandidateOutfitIds
    if (qualifiedBest.length > 0) {
      const rawItems = qualifiedBest
        .map((id) => garmentLookup.get(id))
        .filter(
          (g): g is FiveDimGarment =>
            g !== undefined &&
            (g.id === safeCandidate.id ||
              isBottomAllowedByPreference(g, personalPrefs.bottomPreference)),
        )
      if (!rawItems.some((g) => g.id === safeCandidate.id)) {
        rawItems.push(safeCandidate)
      }
      if (
        !rawItems.some((g) => g.roles.includes('bottom') || isOnePieceDress(g)) &&
        compliantBottoms[0] &&
        !(respectManualBottomUnset && userManuallyUnsetBottomRef.current)
      ) {
        rawItems.push(compliantBottoms[0])
      }
      const resolved = resolveStageLayers(rawItems)
      const cleanIds = [
        resolved.bottom?.id,
        resolved.inner?.id,
        resolved.mid?.id,
        resolved.outer?.id,
      ].filter((id): id is string => Boolean(id))
      return cleanIds.includes(safeCandidate.id) ? cleanIds : [safeCandidate.id]
    }

    // Zero qualified candidate outfits: mannequin MUST wear the candidate itself
    // (paired with a compliant base bottom only when candidate is neither a bottom nor a one-piece dress).
    const soloItems: FiveDimGarment[] = [safeCandidate]
    if (
      !safeCandidate.roles.includes('bottom') &&
      !candidateIsDress &&
      compliantBottoms[0] &&
      !(respectManualBottomUnset && userManuallyUnsetBottomRef.current)
    ) {
      soloItems.push(compliantBottoms[0])
    }
    const resolved = resolveStageLayers(soloItems)
    const cleanIds = [
      resolved.bottom?.id,
      resolved.inner?.id,
      resolved.mid?.id,
      resolved.outer?.id,
    ].filter((id): id is string => Boolean(id))
    return cleanIds.includes(safeCandidate.id) ? cleanIds : [safeCandidate.id]
  }

  useEffect(() => {
    const resetKey = `${safeCandidate.id}|${wardrobeSignature}|${wardrobeRev}|${String(isDemoPending)}|${String(isMissingComplementSolo)}`
    const hardReset = prevStageResetKeyRef.current !== resetKey
    prevStageResetKeyRef.current = resetKey

    if (hardReset) {
      userManuallyUnsetBottomRef.current = false
      const cleanIds = buildDefaultCandidateStageIds(false)
      setEquippedIds(cleanIds, 'candidate')
      return
    }

    if (stagePreviewMode === 'candidate') {
      const cleanIds = buildDefaultCandidateStageIds(true)
      const same =
        cleanIds.length === equippedIds.length && cleanIds.every((id, idx) => id === equippedIds[idx])
      if (!same) {
        setEquippedIds(cleanIds, 'candidate')
      }
    }
  }, [safeCandidate.id, wardrobeSignature, wardrobeRev, isDemoPending, isMissingComplementSolo, qualifiedBestKey, setEquippedIds])

  // P1-1, P1-2 & P1-B:
  // 1) Auto-equip a compliant bottom once async wardrobe seeding completes (unless user explicitly took it off).
  // 2) Immediately re-sync mannequin when bottomPreference changes (even if mannequin previously wore no bottom).
  // 3) Dynamically refresh substitute outfit when stage climate / season / preference changes.
  const prevSceneSubKeyRef = useRef<string>('')
  useEffect(() => {
    const bottomPrefChanged = prevBottomPrefRef.current !== personalPrefs.bottomPreference
    if (bottomPrefChanged) {
      prevBottomPrefRef.current = personalPrefs.bottomPreference
      userManuallyUnsetBottomRef.current = false
    }

    const sameIds = (a: readonly string[], b: readonly string[]) =>
      a.length === b.length && a.every((id, i) => id === b[i])

    const sceneSubKey = [
      stageCityProfile.city,
      activeSeason,
      String(isIndoor),
      String(effectiveStageThermalBias),
      extremeScenario,
      personalPrefs.bottomPreference,
      String(wardrobeRev),
      safeCandidate.id,
    ].join('|')
    const sceneChanged = prevSceneSubKeyRef.current !== sceneSubKey
    prevSceneSubKeyRef.current = sceneSubKey

    if (stagePreviewMode === 'substitute' && sceneChanged) {
      const nextSubItems = sceneMatchedSubstitute.outfitIds
        .map((id) => garmentLookup.get(id))
        .filter(
          (g): g is FiveDimGarment =>
            g !== undefined && isBottomAllowedByPreference(g, personalPrefs.bottomPreference),
        )
      if (nextSubItems.length > 0) {
        const resolved = resolveStageLayers(nextSubItems)
        const cleanIds = [
          resolved.bottom?.id,
          resolved.inner?.id,
          resolved.mid?.id,
          resolved.outer?.id,
        ].filter((id): id is string => Boolean(id))
        if (cleanIds.length > 0) {
          if (!sameIds(cleanIds, equippedIds)) {
            setEquippedIds(cleanIds, 'substitute')
          }
          return
        }
      }
    }

    if (isDemoPending || (stagePreviewMode === 'candidate' && isMissingComplementSolo)) {
      if (!sameIds([safeCandidate.id], equippedIds)) {
        setEquippedIds([safeCandidate.id], 'candidate')
      }
      return
    }

    // Enforce bottomPreference, wardrobe membership, and first-load/pref-change auto-bottom equip
    const currentItems = equippedIds
      .map((id) => garmentLookup.get(id))
      .filter((g): g is FiveDimGarment => Boolean(g))
    const currentLayers = resolveStageLayers(currentItems)
    const hasViolatingBottom = currentItems.some(
      (g) => !isBottomAllowedByPreference(g, personalPrefs.bottomPreference),
    )
    const droppedMissingItem = currentItems.length !== equippedIds.length
    const hasDressNow = Boolean(currentLayers.inner && isOnePieceDress(currentLayers.inner))
    const needsAutoBottom =
      stagePreviewMode === 'candidate' &&
      !hasDressNow &&
      currentLayers.bottom === null &&
      compliantBottoms.length > 0 &&
      !userManuallyUnsetBottomRef.current

    if (!hasViolatingBottom && !droppedMissingItem && !needsAutoBottom && !bottomPrefChanged) {
      return
    }

    if (stagePreviewMode === 'candidate') {
      const bestCompliant = evaluation.incrementLedger.bestQualifiedCandidateOutfitIds
        .map((id) => garmentLookup.get(id))
        .filter(
          (g): g is FiveDimGarment =>
            g !== undefined &&
            (g.id === safeCandidate.id ||
              isBottomAllowedByPreference(g, personalPrefs.bottomPreference)),
        )
      if (bestCompliant.length > 0) {
        const resolvedBest = resolveStageLayers(bestCompliant)
        let candidateIds = [
          resolvedBest.bottom?.id,
          resolvedBest.inner?.id,
          resolvedBest.mid?.id,
          resolvedBest.outer?.id,
        ].filter((id): id is string => Boolean(id))
        const bestHasDress = Boolean(resolvedBest.inner && isOnePieceDress(resolvedBest.inner))
        if (
          !bestHasDress &&
          resolvedBest.bottom === null &&
          compliantBottoms[0] &&
          !userManuallyUnsetBottomRef.current
        ) {
          candidateIds = applyStageItemClick(
            candidateIds,
            compliantBottoms[0].id,
            garmentLookup,
            'wear',
          )
        }
        if (candidateIds.length > 0) {
          if (!sameIds(candidateIds, equippedIds)) {
            setEquippedIds(candidateIds, 'candidate')
          }
          return
        }
      }
    }

    // Fallback: strip any forbidden bottom (never strip the candidate itself when previewing candidate)
    const compliantCurrent = currentItems.filter(
      (g) =>
        (stagePreviewMode === 'candidate' && g.id === safeCandidate.id) ||
        isBottomAllowedByPreference(g, personalPrefs.bottomPreference),
    )
    if (
      stagePreviewMode === 'candidate' &&
      !compliantCurrent.some((g) => g.id === safeCandidate.id)
    ) {
      compliantCurrent.unshift(safeCandidate)
    }
    let cleanIds = (() => {
      const resolved = resolveStageLayers(compliantCurrent)
      return [
        resolved.bottom?.id,
        resolved.inner?.id,
        resolved.mid?.id,
        resolved.outer?.id,
      ].filter((id): id is string => Boolean(id))
    })()

    const hasLowerNow = compliantCurrent.some(
      (g) => g.roles.includes('bottom') || isOnePieceDress(g),
    )
    if (
      !hasLowerNow &&
      !(
        stagePreviewMode === 'candidate' &&
        (safeCandidate.roles.includes('bottom') || candidateIsDress)
      ) &&
      compliantBottoms[0] &&
      !userManuallyUnsetBottomRef.current
    ) {
      cleanIds = applyStageItemClick(cleanIds, compliantBottoms[0].id, garmentLookup, 'wear')
    }
    if (!sameIds(cleanIds, equippedIds)) {
      setEquippedIds(cleanIds, stagePreviewMode)
    }
  }, [
    stageCityProfile.city,
    activeSeason,
    isIndoor,
    effectiveStageThermalBias,
    extremeScenario,
    personalPrefs.bottomPreference,
    wardrobeRev,
    safeCandidate,
    stagePreviewMode,
    sceneMatchedSubstitute,
    evaluation.incrementLedger.bestQualifiedCandidateOutfitIds,
    equippedIds,
    garmentLookup,
    compliantBottoms,
    isDemoPending,
    isMissingComplementSolo,
    setEquippedIds,
  ])

  useEffect(() => {
    setQuestionLoading(true)
    questionWorkerClient.plan(
      wardrobe,
      safeCandidate,
      personalConstraints,
      { wardrobeRev, posteriorRev, contextRev },
      {
        onProgress: (out) => setQuestionOutput(out, true),
        onReady: (out) => setQuestionOutput(out, false),
      },
    )
  }, [
    wardrobe,
    safeCandidate,
    personalConstraints,
    wardrobeRev,
    posteriorRev,
    contextRev,
    setQuestionLoading,
    setQuestionOutput,
  ])

  const handleToggleGarmentOnStage = (target: FiveDimGarment) => {
    const targetId = target.id === candidate.id ? safeCandidate.id : target.id
    const prevGarments = equippedIds
      .map((id) => garmentLookup.get(id))
      .filter((g): g is FiveDimGarment => Boolean(g))
    const prevLayers = resolveStageLayers(prevGarments)

    const nextIds = applyStageItemClick(equippedIds, targetId, garmentLookup, 'toggle')
    const nextGarments = nextIds
      .map((id) => garmentLookup.get(id))
      .filter((g): g is FiveDimGarment => Boolean(g))
    const nextLayers = resolveStageLayers(nextGarments)

    if (prevLayers.bottom !== null && nextLayers.bottom === null) {
      userManuallyUnsetBottomRef.current = true
    } else if (nextLayers.bottom !== null) {
      userManuallyUnsetBottomRef.current = false
    }

    const includesCandidate = nextIds.includes(safeCandidate.id)
    setEquippedIds(nextIds, includesCandidate ? 'candidate' : 'substitute')
    if (manualOuterOff && nextIds.includes(targetId) && nextLayers.outer?.id === targetId) {
      setManualOuterOff(false)
    }
  }

  const handleTrySubstituteOutfit = (ids: readonly string[]) => {
    userManuallyUnsetBottomRef.current = false
    const items = ids
      .map((id) => garmentLookup.get(id))
      .filter(
        (g): g is FiveDimGarment =>
          g !== undefined && isBottomAllowedByPreference(g, personalPrefs.bottomPreference),
      )
    const resolved = resolveStageLayers(items)
    const cleanIds = [
      resolved.bottom?.id,
      resolved.inner?.id,
      resolved.mid?.id,
      resolved.outer?.id,
    ].filter((id): id is string => Boolean(id))
    if (cleanIds.length > 0) {
      setEquippedIds(cleanIds, 'substitute')
      setManualOuterOff(false)
      scrollStageIntoViewIfNeeded()
    }
  }

  const handleBackToCandidateOutfit = () => {
    userManuallyUnsetBottomRef.current = false
    const cleanIds = buildDefaultCandidateStageIds()
    setEquippedIds(cleanIds, 'candidate')
    setManualOuterOff(false)
    scrollStageIntoViewIfNeeded()
  }

  const handleThermalFeedback = (feedback: 'too_cold' | 'just_right' | 'too_warm') => {
    const currentEffective: -1 | 0 | 1 = sessionThermalBias ?? personalPrefs.thermalBias
    const nextBias = calibrateThermalBiasFromFeedback(currentEffective, feedback)

    if (feedback === 'just_right' || nextBias === currentEffective) {
      return
    }

    if (nextBias === personalPrefs.thermalBias) {
      setSessionThermalBias(null)
      return
    }

    setSessionThermalBias(nextBias)
  }

  const handleCommitThermalBias = () => {
    commitSessionThermalBias()
    pushToast('success', '已将新的冷热体感保存为长期偏好')
  }

  const handleUndoSessionThermalBias = () => {
    setSessionThermalBias(null)
  }

  const handleSwitchPersona = async (personaId: string) => {
    userManuallyUnsetBottomRef.current = false
    setDemoEvaluationOptIn(true)
    const res = await enterSampleWardrobeSandbox(personaId, personalPrefs)
    bumpWardrobeRev()
    setPhotoModeling(null)
    const found = PERSONA_PRESETS.find((p) => p.id === personaId)
    if (found) {
      // Switch city & sample wardrobe, NEVER reset user's chosen styleId!
      updatePersonalPrefs({
        city: found.city,
        petiteRedline: found.constraints.petiteRedline,
        pearBodyRedline: found.constraints.pearBodyRedline,
        broadShoulderRedline: found.constraints.broadShoulderRedline,
      })
    }
    if (res?.sampleCandidate) {
      setCandidate(res.sampleCandidate, true, true)
      setCandidateInputText(res.sampleCandidate.name)
      setTopologyTarget('candidate')
    }
    if (found && res) {
      pushToast(
        'success',
        res.switchedDemoOnly
          ? `已切换示例衣橱：${found.name}`
          : res.alreadyInSandbox
            ? `已切换示例衣橱：${found.name}（原衣橱 ${res.backupCount} 件与原设置备份保留）`
            : `已备份你的原衣橱（${res.backupCount} 件）与个人偏好，进入示例：${found.name}`,
      )
    }
  }

  const handleClearWardrobe = async () => {
    userManuallyUnsetBottomRef.current = false
    await clearWardrobeForEmptyTest()
    setAdoptedNotice(null)
    bumpWardrobeRev()
    setEquippedIds([safeCandidate.id], 'candidate')
    pushToast('info', '已清空衣橱，可体验空衣橱模式或从零添加衣物')
  }

  const handleRestoreSampleWardrobe = async () => {
    userManuallyUnsetBottomRef.current = false
    setDemoEvaluationOptIn(true)
    const res = await enterSampleWardrobeSandbox(activePersonaId, personalPrefs)
    bumpWardrobeRev()
    if (res?.sampleCandidate) {
      setCandidate(res.sampleCandidate, true, true)
      setCandidateInputText(res.sampleCandidate.name)
    }
    if (res) {
      pushToast(
        'success',
        res.switchedDemoOnly
          ? '已载入示例衣橱演示'
          : res.alreadyInSandbox
            ? `已重置示例衣橱（原衣橱 ${res.backupCount} 件与原设置备份保留）`
            : `已自动备份你的原衣橱（${res.backupCount} 件）与个人偏好，进入示例体验`,
      )
    }
  }

  const handleExitSampleSandbox = async () => {
    userManuallyUnsetBottomRef.current = false
    const res = await exitSampleWardrobeSandbox()
    if (res.restoredPrefs) {
      restorePersonalPrefsSnapshot(res.restoredPrefs)
    } else {
      setSessionThermalBias(null)
    }
    bumpWardrobeRev()
    if (res.hadBackup) {
      pushToast(
        'success',
        `已退出示例体验，原样恢复你的 ${res.restoredCount} 件原衣橱与个人偏好`,
      )
    }
  }

  const handleSaveGarment = async (
    g: FiveDimGarment,
    opts?: { tryWithCandidate?: boolean },
  ) => {
    const isEditingExisting = Boolean(modalState?.garment)
    const res = await upsertGarment(g, { forceNewId: !isEditingExisting })
    if (res.restoredPrefs) {
      restorePersonalPrefsSnapshot(res.restoredPrefs)
    }
    setAdoptedNotice(null)
    if (opts?.tryWithCandidate && hasSelectedCandidate) {
      pendingTryOnGarmentIdRef.current = res.savedId
      setActiveTab('fitting')
      setManualOuterOff(false)
      scrollStageIntoViewIfNeeded()
    }
    bumpWardrobeRev()
    pushToast(
      'success',
      opts?.tryWithCandidate && hasSelectedCandidate
        ? `已保存「${g.name}」并穿回试衣台（我的衣橱共 ${res.totalCount} 件）`
        : res.clearedDemo
          ? `已清空示例并建立我的衣橱：${g.name}（共 ${res.totalCount} 件）`
          : res.exitedSandbox
            ? `已恢复个人衣橱并加入：${g.name}（共 ${res.totalCount} 件）`
            : `已收入衣橱：${g.name}`,
    )
  }

  const handleBulkSaveGarments = async (items: readonly FiveDimGarment[]) => {
    const res = await bulkUpsertPersonalGarments(items)
    if (res.restoredPrefs) {
      restorePersonalPrefsSnapshot(res.restoredPrefs)
    }
    setAdoptedNotice(null)
    setDemoEvaluationOptIn(false)
    bumpWardrobeRev()
    pushToast(
      'success',
      res.clearedDemo
        ? `已清空示例并建立我的衣橱：成功加入 ${res.addedCount} 件（共 ${res.totalCount} 件）`
        : res.exitedSandbox
          ? `已退出示例并加入 ${res.addedCount} 件到你的衣橱（共 ${res.totalCount} 件）`
          : `已成功加入 ${res.addedCount} 件到我的衣橱（共 ${res.totalCount} 件）`,
    )
  }

  const handleSelectStagePreviewCity = (city: string | null, preferredSeason?: SeasonKey) => {
    setStagePreviewCity(city)
    if (preferredSeason) {
      setActiveSeason(preferredSeason)
      setIsIndoor(false)
    }
  }

  const handleDeleteGarment = async (id: string) => {
    await removeGarment(id)
    bumpWardrobeRev()
    pushToast('info', '已移出衣橱')
  }

  const handleAdoptCandidate = async (g: FiveDimGarment) => {
    const res = await upsertGarment({ ...g, source: 'confirmed' }, { forceNewId: true })
    if (res.restoredPrefs) {
      restorePersonalPrefsSnapshot(res.restoredPrefs)
    }
    bumpWardrobeRev()
    // Once adopted into the user's wardrobe, immediately conclude this pre-purchase evaluation
    setCandidateSwitcherOpen(false)
    setHasSelectedCandidate(false)
    setCandidateInputText('')
    setPhotoModeling(null)
    setAdoptedNotice({
      garmentName: g.name,
      totalPersonalCount: res.totalCount,
      restoredFromSandbox: res.exitedSandbox,
    })
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' })
    }
  }

  const handleExportJson = async () => {
    const json = await exportWardrobeBackupJson()
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `maxwear-wardrobe-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    pushToast('success', '已导出衣橱 JSON')
  }

  const handleImportJson = async (raw: string) => {
    try {
      const res = await importWardrobeBackupJson(raw)
      bumpWardrobeRev()
      bumpContextRev()
      pushToast('success', `已恢复 ${res.garmentsCount} 件衣物`)
    } catch {
      pushToast('warn', 'JSON 格式无效')
    }
  }

  const handleRefreshHealth = async () => {
    const health = await fetchGatewayHealth()
    setGatewayHealth(health)
    pushToast(health.reachable ? 'success' : 'info', health.reachable ? '7860 网关在线' : '本地离线模式')
  }

  const handleTryGapOnStage = (garment: FiveDimGarment) => {
    userManuallyUnsetBottomRef.current = false
    setPhotoModeling(null)
    setCandidate({ ...garment, id: `gap_${Date.now()}` }, true, true)
    setCandidateInputText(garment.name)
    setActiveTab('fitting')
    scrollStageIntoViewIfNeeded()
    pushToast('info', `已上身试搭：${garment.name}`)
  }

  const handleWearFromCloset = (garment: FiveDimGarment) => {
    userManuallyUnsetBottomRef.current = false
    setHasSelectedCandidate(true)
    setActiveTab('fitting')
    const nextIds = applyStageItemClick(equippedIds, garment.id, garmentLookup, 'wear')
    setEquippedIds(nextIds, nextIds.includes(safeCandidate.id) ? 'candidate' : 'substitute')
    if (manualOuterOff && nextIds.includes(garment.id)) {
      const nextGarments = nextIds
        .map((id) => garmentLookup.get(id))
        .filter((g): g is FiveDimGarment => Boolean(g))
      const nextLayers = resolveStageLayers(nextGarments)
      if (nextLayers.outer?.id === garment.id) {
        setManualOuterOff(false)
      }
    }
    scrollStageIntoViewIfNeeded()
    pushToast('info', `已换上：${garment.name}`)
  }

  const isShowingDemoLabel = isDemoWardrobe || sampleSandbox.active
  const navItems: readonly { id: MainNavTab; label: string; shortLabel: string; icon: typeof Sparkles }[] = [
    { id: 'fitting', label: '试衣台', shortLabel: '试衣台', icon: Sparkles },
    {
      id: 'wardrobe',
      label: isShowingDemoLabel ? '我的衣橱 (示例)' : `我的衣橱 (${wardrobe.length})`,
      shortLabel: isShowingDemoLabel ? '衣橱(示例)' : `衣橱(${wardrobe.length})`,
      icon: Shirt,
    },
    { id: 'gaps', label: '缺口与风格', shortLabel: '缺口风格', icon: Compass },
  ]

  const isMobilePreview = viewportMode === 'mobile'
  const staysBadge = personalPrefs.stays.length > 0 ? ` +${personalPrefs.stays.length}城` : ''
  const staysCompact = personalPrefs.stays.length > 0 ? ` (+${personalPrefs.stays.length})` : ''

  return (
    <div className={`mw-viewport-outer ${isMobilePreview ? 'is-mobile-preview' : ''}`}>
      {isMobilePreview && (
        <div className="mw-preview-exit-bar">
          <span>📱 手机画幅预览 (390×844)</span>
          <button
            type="button"
            className="mw-btn mw-btn-sm mw-btn-primary"
            onClick={() => setViewportMode('desktop')}
          >
            <Monitor size={13} /> 返回桌面宽屏
          </button>
        </div>
      )}

      <div
        className={`mw-app ${isMobilePreview ? 'is-mobile-frame' : ''} ${keyboardOpen ? 'is-keyboard-open' : ''}`}
      >
        <header className="mw-topbar">
          <div className="mw-topbar-inner">
            <div className="mw-topbar-row">
              <div className="mw-brand-row">
                <h1 className="mw-wordmark">MaxWear · 衣橱枢纽</h1>
                <span className="mw-version-tag mw-hide-compact">v1.0.1</span>
              </div>

              <nav className="mw-main-nav" aria-label="主导航">
                {navItems.map((item) => {
                  const Icon = item.icon
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`mw-main-nav-btn ${activeTab === item.id ? 'is-active' : ''}`}
                      onClick={() => setActiveTab(item.id)}
                    >
                      <Icon size={14} />
                      <span>{item.label}</span>
                    </button>
                  )
                })}
              </nav>

              <div
                className={`mw-utility-actions ${activeTab === 'fitting' && hasSelectedCandidate ? 'has-repick' : ''}`}
              >
                {activeTab === 'fitting' && hasSelectedCandidate && (
                  <button
                    type="button"
                    className={`mw-util-btn mw-topbar-repick-btn ${candidateSwitcherOpen ? 'is-active' : ''}`}
                    aria-expanded={candidateSwitcherOpen}
                    aria-label="换一件新衣服或重新拍照"
                    onClick={handleOpenCandidateSwitcher}
                    title="不丢失当前评估，换一件新衣或重新拍照"
                  >
                    <Camera size={13} aria-hidden="true" />
                    <span>换新衣 / 重拍</span>
                  </button>
                )}

                {/* Unified Progressive Preference Status Pill (NO 原理评测 in topbar!) */}
                <button
                  type="button"
                  className="mw-util-btn mw-pref-status-pill"
                  onClick={() => setPreferencesOpen(true)}
                  title="点击定制城市、多城行程、冷热体感、穿搭风格与品类限制"
                >
                  <MapPin size={13} />
                  <span className="mw-pill-full">
                    {personalPrefs.city}
                    {staysBadge} · {THERMAL_SHORT_LABELS[personalPrefs.thermalBias]} ·{' '}
                    {customTrendPack ? '自定义风格' : activeStyleCapsule.labelZh}
                  </span>
                  <span className="mw-pill-compact">
                    {personalPrefs.city}
                    {staysCompact} · 偏好
                  </span>
                  <ChevronDown size={12} />
                </button>

                <div className="mw-viewport-switch" role="group" aria-label="画幅预览切换">
                  <button
                    type="button"
                    className={viewportMode === 'desktop' ? 'is-active' : ''}
                    onClick={() => setViewportMode('desktop')}
                    title="桌面宽屏画册"
                  >
                    <Monitor size={14} />
                  </button>
                  <button
                    type="button"
                    className={viewportMode === 'mobile' ? 'is-active' : ''}
                    onClick={() => setViewportMode('mobile')}
                    title="390×844 手机真机画幅预览"
                  >
                    <Smartphone size={14} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </header>

        {sampleSandbox.active && (
          <div className="mw-sandbox-banner" role="status">
            <span>
              当前为示例体验 · 已备份你的原衣橱（<strong>{sampleSandbox.backupCount}</strong>{' '}
              件）与个人偏好
            </span>
            <button
              type="button"
              className="mw-btn mw-btn-sm mw-btn-primary"
              onClick={() => void handleExitSampleSandbox()}
            >
              ← 退出并恢复我的衣橱与设置
            </button>
          </div>
        )}

        <main className="mw-canvas">
          {activeTab === 'fitting' && (
            <FittingStudioTab
              hasSelectedCandidate={hasSelectedCandidate}
              candidateSwitcherOpen={candidateSwitcherOpen}
              switcherTriggerSeq={switcherTriggerSeq}
              adoptedNotice={adoptedNotice}
              wardrobe={wardrobe}
              isDemoWardrobe={isDemoWardrobe}
              demoEvaluationOptIn={demoEvaluationOptIn}
              hasCustomPersonalItems={hasCustomPersonalItems}
              demoWardrobeCity={activePresetMeta?.city ?? '上海'}
              candidate={safeCandidate}
              originalCandidateBackup={originalCandidateBackup}
              candidateInputText={candidateInputText}
              photoModeling={photoModeling}
              evaluation={evaluation}
              constraints={personalConstraints}
              activeTrendPack={effectiveTrendPack}
              cloudRerankEnabled={cloudRerankEnabled}
              onToggleCloudRerank={setCloudRerankEnabled}
              questionOutput={questionOutput}
              answeredQuestions={answeredQuestions}
              equippedIds={equippedIds}
              stagePreviewMode={stagePreviewMode}
              stageCityProfile={stageCityProfile}
              stagePreviewCity={stagePreviewCity}
              sceneMatchedSubstitute={sceneMatchedSubstitute}
              missingPreferredBottomNotice={missingPreferredBottomNotice}
              sampleSandbox={sampleSandbox}
              activeSeason={activeSeason}
              isIndoor={isIndoor}
              manualOuterOff={manualOuterOff}
              extremeScenario={extremeScenario}
              savedThermalBias={personalPrefs.thermalBias}
              sessionThermalBias={sessionThermalBias}
              selectedNodeId={selectedNodeId}
              onSelectNode={setSelectedNodeId}
              onChangeInputText={setCandidateInputText}
              onSetParseNotice={setParseNotice}
              onSetPhotoModeling={setPhotoModeling}
              onSetCandidate={(g, reset, clearBackup) => {
                setCandidateSwitcherOpen(false)
                setCandidate(g, reset, clearBackup)
                setTopologyTarget('candidate')
              }}
              onPatchCandidate={(patch) => {
                patchCandidate(patch, true)
                setTopologyTarget('candidate')
              }}
              onPreviewPivot={(pivot) => {
                setCandidateSwitcherOpen(false)
                previewPivotCandidate(pivot)
              }}
              onRestoreOriginal={() => {
                restoreOriginalCandidate()
              }}
              onRecordAnswer={recordAnsweredQuestion}
              onSelectPresetOutfit={(ids, mode) => {
                userManuallyUnsetBottomRef.current = false
                const items = ids
                  .map((id) => garmentLookup.get(id))
                  .filter((g): g is FiveDimGarment => Boolean(g))
                const resolved = resolveStageLayers(items)
                const cleanIds = [
                  resolved.bottom?.id,
                  resolved.inner?.id,
                  resolved.mid?.id,
                  resolved.outer?.id,
                ].filter((id): id is string => Boolean(id))
                setEquippedIds(cleanIds.length > 0 ? cleanIds : ids, mode ?? 'candidate')
                setManualOuterOff(false)
              }}
              onTrySubstituteOutfit={handleTrySubstituteOutfit}
              onBackToCandidateOutfit={handleBackToCandidateOutfit}
              onToggleGarmentOnStage={handleToggleGarmentOnStage}
              onChangeSeason={setActiveSeason}
              onChangeIndoor={setIsIndoor}
              onToggleManualOuterOff={setManualOuterOff}
              onChangeExtremeScenario={setExtremeScenario}
              onThermalFeedback={handleThermalFeedback}
              onCommitThermalBias={handleCommitThermalBias}
              onUndoSessionThermalBias={handleUndoSessionThermalBias}
              onAdoptCandidateToWardrobe={handleAdoptCandidate}
              onOpenCandidateSwitcher={handleOpenCandidateSwitcher}
              onCloseCandidateSwitcher={handleCloseCandidateSwitcher}
              onDismissAdoptedNotice={() => setAdoptedNotice(null)}
              onLoadSampleWardrobe={handleRestoreSampleWardrobe}
              onSetDemoEvaluationOptIn={setDemoEvaluationOptIn}
              onOpenQuickAddGarment={(opts) =>
                setModalState({
                  garment: null,
                  defaultCategoryHint: opts?.defaultCategoryHint,
                  prefilledPhoto: opts?.prefilledPhoto ?? null,
                  initialError: opts?.initialError ?? null,
                })
              }
              onOpenQuickBuilder={(tab) => setBuilderModalTab(tab ?? 'catalog')}
              onUpdateStays={(stays) => updatePersonalPrefs({ stays })}
              onSelectStagePreviewCity={handleSelectStagePreviewCity}
              onUpdateBodyPrefs={(patch) => updatePersonalPrefs(patch)}
              onGoToWardrobeTab={() => {
                setAdoptedNotice(null)
                setActiveTab('wardrobe')
              }}
              onOpenExpertTopology={() => {
                setTopologyTarget('candidate')
                setExpertDrawerOpen(true, 'topology')
              }}
              onPushToast={pushToast}
            />
          )}

          {activeTab === 'wardrobe' && (
            <WardrobeTab
              garments={wardrobe}
              isDemoWardrobe={isDemoWardrobe}
              sampleSandboxActive={sampleSandbox.active}
              constraints={personalConstraints}
              activeTrendPack={effectiveTrendPack}
              cloudRerankEnabled={cloudRerankEnabled}
              onToggleCloudRerank={setCloudRerankEnabled}
              stageCityProfile={stageCityProfile}
              activeSeason={activeSeason}
              isIndoor={isIndoor}
              effectiveStageThermalBias={effectiveStageThermalBias}
              extremeScenario={extremeScenario}
              onOpenQuickBuilder={(tab) => setBuilderModalTab(tab ?? 'catalog')}
              onAddNew={() => setModalState({ garment: null })}
              onEditGarment={(g) => setModalState({ garment: g })}
              onDeleteGarment={handleDeleteGarment}
              onTryOnStage={handleWearFromCloset}
              onExportJson={handleExportJson}
              onImportJson={handleImportJson}
            />
          )}

          {activeTab === 'gaps' && (
            <DualTrackTab
              dualTrack={dualTrack}
              cityProfile={compositeClimateProfile}
              stays={personalPrefs.stays}
              styleId={personalPrefs.styleId}
              bottomPreference={personalPrefs.bottomPreference}
              customTrendPack={customTrendPack}
              onSelectStyleId={(id) => {
                updatePersonalPrefs({ styleId: id })
                const label =
                  VISUAL_STYLE_CARDS.find((c) => c.id === id)?.title.replace(/（.*）/, '') ??
                  getStyleCapsule(id).labelZh
                pushToast('info', `已切换穿搭风格：${label}`)
              }}
              onApplyCustomPreference={(pack, summary) => {
                setCustomTrendPack(pack)
                if (pack && summary) {
                  pushToast('success', `已为你优先推荐：${summary}`)
                }
              }}
              onOpenPreferences={() => setPreferencesOpen(true)}
              onTryOnFittingStage={handleTryGapOnStage}
            />
          )}
          <footer className="mw-app-footer" aria-label="关于与技术验证">
            <span>MaxWear · 衣橱枢纽 v1.0.1 · 衣橱数据存本地 · 云端精排默认关闭</span>
            <button
              type="button"
              className="mw-footer-report-link"
              onClick={() => setExpertDrawerOpen(true, 'benchmark')}
            >
              技术验证报告
            </button>
          </footer>
        </main>

        <nav className="mw-mobile-bottom-nav" aria-label="移动端主导航">
          {navItems.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                type="button"
                className={`mw-mobile-nav-btn ${activeTab === item.id ? 'is-active' : ''}`}
                onClick={() => setActiveTab(item.id)}
              >
                <Icon size={18} />
                <span>{item.shortLabel}</span>
              </button>
            )
          })}
        </nav>
      </div>

      {preferencesOpen && (
        <PreferencesModal
          prefs={personalPrefs}
          activePersonaId={activePersonaId}
          wardrobeCount={wardrobe.length}
          isPersonalWardrobe={wardrobeOwnership === 'personal'}
          sampleSandbox={sampleSandbox}
          onClose={() => setPreferencesOpen(false)}
          onUpdatePrefs={(patch) => {
            updatePersonalPrefs(patch)
            if (patch.city) {
              pushToast('info', `已切换常住城市至 ${patch.city}（穿搭风格保持不变）`)
            }
          }}
          onResetDefaults={() => {
            userManuallyUnsetBottomRef.current = false
            resetAllPrefsToDefault()
            pushToast('success', '已恢复全部默认偏好')
          }}
          onSwitchPersona={handleSwitchPersona}
          onClearWardrobe={handleClearWardrobe}
          onRestoreSampleWardrobe={handleRestoreSampleWardrobe}
          onExitSampleSandbox={handleExitSampleSandbox}
        />
      )}

      <ExpertDrawer
        open={expertDrawerOpen}
        activeTab={expertTab}
        topologyTarget={topologyTarget}
        wardrobe={wardrobe}
        candidate={safeCandidate}
        evaluation={evaluation}
        dualTrack={dualTrack}
        constraints={personalConstraints}
        styleId={personalPrefs.styleId}
        customTrendPack={customTrendPack}
        selectedNodeId={selectedNodeId}
        gatewayHealth={gatewayHealth}
        onClose={() => setExpertDrawerOpen(false)}
        onChangeTab={setExpertTab}
        onChangeTopologyTarget={setTopologyTarget}
        onSelectNode={setSelectedNodeId}
        onSelectStyleId={(id) => {
          updatePersonalPrefs({ styleId: id })
          const label =
            VISUAL_STYLE_CARDS.find((c) => c.id === id)?.title.replace(/（.*）/, '') ??
            getStyleCapsule(id).labelZh
          pushToast('info', `已切换穿搭风格：${label}`)
        }}
        onApplyCustomPreference={(pack, summary) => {
          setCustomTrendPack(pack)
          if (pack && summary) {
            pushToast('success', `已为你优先推荐：${summary}`)
          }
        }}
        onRefreshHealth={handleRefreshHealth}
      />

      {modalState !== null && (
        <GarmentModal
          initial={modalState.garment}
          hasSelectedCandidate={hasSelectedCandidate}
          defaultCategoryHint={modalState.defaultCategoryHint}
          prefilledPhoto={modalState.prefilledPhoto}
          initialError={modalState.initialError}
          onClose={() => setModalState(null)}
          onSave={handleSaveGarment}
        />
      )}

      {builderModalTab !== null && (
        <QuickWardrobeBuilderModal
          initialTab={builderModalTab}
          existingPersonalCount={hasCustomPersonalItems ? wardrobe.length : 0}
          isDemoWardrobe={isDemoWardrobe}
          onClose={() => setBuilderModalTab(null)}
          onConfirmBatchSave={handleBulkSaveGarments}
          onSwitchToSingleAdd={() => setModalState({ garment: null })}
        />
      )}

      {toast && (
        <div className={`mw-toast tone-${toast.tone}`} role="status" aria-live="polite">
          {toast.text}
        </div>
      )}
    </div>
  )
}
