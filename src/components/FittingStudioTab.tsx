import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Image as ImageIcon,
  Palette,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Zap,
} from 'lucide-react'
import type {
  ChinaCityProfile,
  FiveDimGarment,
  FitTier,
  LayerRole,
  LengthTier,
  LocalTrendPack,
  TextureTier,
  ThicknessTier,
} from '../engine/types.ts'
import {
  applyQuestionAnswer,
  evaluateManipulatedStageClimate,
  isGarmentPatternEstimated,
  NEUTRAL_UNKNOWN_HEX,
  PERSONA_PRESETS,
  rankAnchoredOutfits,
  resolveGarmentHex,
  resolveGarmentPattern,
  scoreOutfitCompatibility,
  type CandidateEvaluation,
  type CanonicalHeightBand,
  type ExtendedFiveDimGarment,
  type ExtremeScenario,
  type GarmentPattern,
  type PersonalConstraints,
  type QuestionPlanOutput,
  type SceneMatchedSubstituteResult,
  type SeasonKey,
  type SeasonalCityStay,
  type ShapeFocus,
  type ShapeFocusId,
  isOnePieceDress,
} from '../engine/index.ts'
import { buildLocalTitleCandidate, parseGarmentWithFallback } from '../services/aiClient.ts'
import { buildRerankContext } from '../services/outfitRerankHelper.ts'
import { useProgressiveOutfitRerank } from '../services/useProgressiveOutfitRerank.ts'
import type { SampleSandboxStatus } from '../services/db.ts'
import {
  mapHexToColorFamily,
  modelGarmentFromPhoto,
  type PhotoModelingResult,
} from '../services/garmentModeling.ts'
import {
  QUICK_CATEGORY_PRESETS,
  resolveQuickCategoryId,
  type QuickCategoryId,
} from '../services/garmentQuickDraft.ts'
import {
  findBuiltInColorFamilyByHex,
  FIT_LABELS,
  getCustomPickerSelection,
  getGarmentColorLabel,
  LENGTH_LABELS,
  PATTERN_LABELS,
  QUICK_COLOR_SWATCHES,
  ROLE_LABELS,
  TEXTURE_LABELS,
  THICKNESS_LABELS,
} from '../services/labels.ts'
import type {
  AdoptedGarmentNotice,
  AnsweredQuestionRecord,
  PhotoModelingSummary,
  StagePreviewMode,
} from '../services/store.ts'
import { GarmentIllustration } from './GarmentIllustration.tsx'
import { HubTopologyGraph } from './HubTopologyGraph.tsx'
import { MultiCityTimelineBar } from './MultiCityTimelineBar.tsx'
import { OutfitRecommendationGallery } from './OutfitRecommendationGallery.tsx'
import {
  OutfitStageCanvas,
  resolveStageLayers,
  scrollStageIntoViewIfNeeded,
} from './OutfitStageCanvas.tsx'
import { PatternPills } from './PatternPills.tsx'
import type { BuilderInitialTab } from './QuickWardrobeBuilderModal.tsx'

interface FittingStudioTabProps {
  hasSelectedCandidate: boolean
  candidateSwitcherOpen: boolean
  switcherTriggerSeq: number
  adoptedNotice: AdoptedGarmentNotice | null
  wardrobe: readonly FiveDimGarment[]
  isDemoWardrobe: boolean
  demoEvaluationOptIn: boolean
  hasCustomPersonalItems: boolean
  demoWardrobeCity: string
  candidate: FiveDimGarment
  originalCandidateBackup: FiveDimGarment | null
  candidateInputText: string
  photoModeling: PhotoModelingSummary | null
  evaluation: CandidateEvaluation
  constraints: PersonalConstraints
  activeTrendPack: LocalTrendPack
  cloudRerankEnabled: boolean
  onToggleCloudRerank: (enabled: boolean) => void
  questionOutput: QuestionPlanOutput | null
  answeredQuestions: readonly AnsweredQuestionRecord[]
  equippedIds: readonly string[]
  stagePreviewMode: StagePreviewMode
  stageCityProfile: ChinaCityProfile
  stagePreviewCity: string | null
  sceneMatchedSubstitute: SceneMatchedSubstituteResult
  missingPreferredBottomNotice: string | null
  sampleSandbox: SampleSandboxStatus
  activeSeason: SeasonKey
  isIndoor: boolean
  manualOuterOff: boolean
  extremeScenario: ExtremeScenario
  savedThermalBias: -1 | 0 | 1
  sessionThermalBias: -1 | 0 | 1 | null
  selectedNodeId: string | null
  onSelectNode: (id: string | null) => void
  onChangeInputText: (text: string) => void
  onSetParseNotice: (notice: string) => void
  onSetPhotoModeling: (meta: PhotoModelingSummary | null) => void
  onSetCandidate: (g: FiveDimGarment, resetQuestions?: boolean, clearBackup?: boolean) => void
  onPatchCandidate: (patch: Partial<FiveDimGarment> & { pattern?: GarmentPattern; patternEstimated?: boolean; patternConfidence?: number }) => void
  onPreviewPivot: (pivotGarment: FiveDimGarment) => void
  onRestoreOriginal: () => void
  onRecordAnswer: (record: AnsweredQuestionRecord) => void
  onSelectPresetOutfit: (ids: readonly string[], mode?: StagePreviewMode) => void
  onTrySubstituteOutfit: (ids: readonly string[]) => void
  onBackToCandidateOutfit: () => void
  onToggleGarmentOnStage: (garment: FiveDimGarment) => void
  onChangeSeason: (season: SeasonKey) => void
  onChangeIndoor: (indoor: boolean) => void
  onToggleManualOuterOff: (off: boolean) => void
  onChangeExtremeScenario: (scenario: ExtremeScenario) => void
  onThermalFeedback: (feedback: 'too_cold' | 'just_right' | 'too_warm') => void
  onCommitThermalBias: () => void
  onUndoSessionThermalBias: () => void
  onAdoptCandidateToWardrobe: (g: FiveDimGarment) => Promise<void>
  onOpenCandidateSwitcher: () => void
  onCloseCandidateSwitcher: () => void
  onDismissAdoptedNotice: () => void
  onLoadSampleWardrobe: () => Promise<void>
  onSetDemoEvaluationOptIn: (optIn: boolean) => void
  onOpenQuickAddGarment: (opts?: {
    defaultCategoryHint?: QuickCategoryId
    prefilledPhoto?: PhotoModelingResult | null
    initialError?: string | null
  }) => void
  onOpenQuickBuilder: (tab?: BuilderInitialTab) => void
  onUpdateStays: (stays: SeasonalCityStay[]) => void
  onSelectStagePreviewCity: (city: string | null, preferredSeason?: SeasonKey) => void
  onUpdateBodyPrefs: (patch: {
    heightBand?: CanonicalHeightBand
    shapeFocus?: ShapeFocus
    shapeFocuses?: ShapeFocusId[]
  }) => void
  onGoToWardrobeTab: () => void
  onOpenExpertTopology: () => void
  onPushToast: (tone: 'info' | 'success' | 'warn', text: string) => void
}

interface QuickTrySample {
  readonly label: string
  readonly query: string
  readonly presetGarment?: FiveDimGarment
}

const LIGHT_BLUE_OXFORD_PRESET: FiveDimGarment = {
  id: 'cand_light_blue_oxford',
  family: '衬衫',
  name: '浅蓝牛津纺衬衫',
  roles: ['inner'],
  color: 'pastel_soft',
  colorHex: '#ACD2F1',
  length: 'regular',
  fit: 'regular',
  texture: 'balanced',
  thickness: 'medium',
  confidence: { color: 0.94, length: 0.9, fit: 0.9, texture: 0.9, thickness: 0.9 },
  source: 'confirmed',
  priceCny: 299,
}

const CARAMEL_KNIT_PRESET: FiveDimGarment = PERSONA_PRESETS[0]?.sampleCandidate ?? {
  id: 'cand_caramel_knit',
  family: '毛衣',
  name: '焦糖色粗针短款厚毛衣',
  roles: ['mid'],
  color: 'camel_brown',
  colorHex: '#B66B32',
  length: 'cropped',
  fit: 'relaxed',
  texture: 'fuzzy',
  thickness: 'thick',
  confidence: { color: 0.94, length: 0.85, fit: 0.85, texture: 0.9, thickness: 0.9 },
  source: 'confirmed',
  priceCny: 699,
}

const POLAR_DOWN_PRESET: FiveDimGarment = {
  id: 'cand_polar_down_699',
  family: 'down_jacket',
  name: '极寒加厚长款鹅绒服',
  roles: ['outer'],
  color: 'black',
  colorHex: '#222428',
  length: 'long',
  fit: 'relaxed',
  texture: 'smooth',
  thickness: 'thick',
  clo: 1.8,
  confidence: { color: 0.95, length: 0.92, fit: 0.9, texture: 0.92, thickness: 0.95 },
  source: 'confirmed',
  priceCny: 699,
}

const QUICK_TRY_SAMPLES: readonly QuickTrySample[] = [
  {
    label: '浅蓝牛津纺衬衫',
    query: '浅蓝牛津纺衬衫',
    presetGarment: LIGHT_BLUE_OXFORD_PRESET,
  },
  {
    label: '焦糖色粗针短款厚毛衣',
    query: '焦糖色粗针短款厚毛衣',
    presetGarment: CARAMEL_KNIT_PRESET,
  },
  {
    label: '极寒加厚长款鹅绒服',
    query: '极寒加厚长款鹅绒服',
    presetGarment: POLAR_DOWN_PRESET,
  },
]

const ALL_ROLES: readonly LayerRole[] = ['inner', 'mid', 'outer', 'bottom']
const ALL_LENGTHS: readonly LengthTier[] = ['cropped', 'regular', 'mid_long', 'long']
const ALL_FITS: readonly FitTier[] = ['slim', 'regular', 'relaxed']
const ALL_TEXTURES: readonly TextureTier[] = ['smooth', 'balanced', 'fuzzy']
const ALL_THICKNESSES: readonly ThicknessTier[] = ['thin', 'medium', 'thick']

const VERDICT_PLAIN = {
  BUY: { headline: '值得考虑入手', toneClass: 'is-buy' },
  CONSIDER: { headline: '试穿后再定', toneClass: 'is-consider' },
  NO_BUY: { headline: '建议暂缓购买', toneClass: 'is-nobuy' },
} as const

const OVERLAP_LABELS = {
  low: '低（明显互补）',
  medium: '中（部分重叠）',
  high: '高（衣橱已有相近功能）',
} as const

export function FittingStudioTab({
  hasSelectedCandidate,
  candidateSwitcherOpen,
  switcherTriggerSeq,
  adoptedNotice,
  wardrobe,
  isDemoWardrobe,
  demoEvaluationOptIn,
  hasCustomPersonalItems,
  demoWardrobeCity,
  candidate,
  originalCandidateBackup,
  candidateInputText,
  photoModeling,
  evaluation,
  constraints,
  activeTrendPack,
  cloudRerankEnabled,
  onToggleCloudRerank,
  questionOutput,
  answeredQuestions,
  equippedIds,
  stagePreviewMode,
  stageCityProfile,
  stagePreviewCity,
  sceneMatchedSubstitute,
  missingPreferredBottomNotice,
  sampleSandbox,
  activeSeason,
  isIndoor,
  manualOuterOff,
  extremeScenario,
  savedThermalBias,
  sessionThermalBias,
  selectedNodeId,
  onSelectNode,
  onChangeInputText,
  onSetParseNotice,
  onSetPhotoModeling,
  onSetCandidate,
  onPatchCandidate,
  onPreviewPivot,
  onRestoreOriginal,
  onRecordAnswer,
  onSelectPresetOutfit,
  onTrySubstituteOutfit,
  onBackToCandidateOutfit,
  onToggleGarmentOnStage,
  onChangeSeason,
  onChangeIndoor,
  onToggleManualOuterOff,
  onChangeExtremeScenario,
  onThermalFeedback,
  onCommitThermalBias,
  onUndoSessionThermalBias,
  onAdoptCandidateToWardrobe,
  onOpenCandidateSwitcher,
  onCloseCandidateSwitcher,
  onDismissAdoptedNotice,
  onLoadSampleWardrobe,
  onSetDemoEvaluationOptIn,
  onOpenQuickAddGarment,
  onOpenQuickBuilder,
  onUpdateStays,
  onSelectStagePreviewCity,
  onUpdateBodyPrefs,
  onGoToWardrobeTab,
  onOpenExpertTopology,
  onPushToast,
}: FittingStudioTabProps) {
  const [parsing, setParsing] = useState(false)
  const [chooserExpanded, setChooserExpanded] = useState(false)
  const [switcherDraftText, setSwitcherDraftText] = useState('')
  const [chooserError, setChooserError] = useState<string | null>(null)
  const [complementaryDismissed, setComplementaryDismissed] = useState(false)
  const [complementaryPhotoLoading, setComplementaryPhotoLoading] = useState(false)
  const [colorPickerOpen, setColorPickerOpen] = useState(false)
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false)
  const [patternPickerOpen, setPatternPickerOpen] = useState(false)
  const [showTuner, setShowTuner] = useState(false)
  const [showWhyDetails, setShowWhyDetails] = useState(false)
  const [confirmSampleLoad, setConfirmSampleLoad] = useState(false)

  const titleInputRef = useRef<HTMLInputElement | null>(null)
  const switcherSectionRef = useRef<HTMLElement | null>(null)
  const switchSeqRef = useRef(0)
  const titleRefineAbortRef = useRef<AbortController | null>(null)

  // Clear per-candidate ephemeral UI drawers whenever candidate changes cleanly
  useEffect(() => {
    setColorPickerOpen(false)
    setCategoryPickerOpen(false)
    setPatternPickerOpen(false)
    setShowTuner(false)
    setShowWhyDetails(false)
    setConfirmSampleLoad(false)
    setSwitcherDraftText('')
    setChooserError(null)
  }, [candidate.id])

  useEffect(() => {
    return () => {
      titleRefineAbortRef.current?.abort()
    }
  }, [])

  const wardrobeLookup = useMemo(() => {
    const map = new Map<string, FiveDimGarment>()
    for (const item of wardrobe) map.set(item.id, item)
    return map
  }, [wardrobe])

  // Single source of truth from Stage 1 `incrementLedger.qualifiedPartnerIds`:
  // strictly zero fallback to marginal itemGains, bestNewOutfitIds, or substitute lists!
  const qualifiedPartnerItems = useMemo(() => {
    if (evaluation.incrementLedger.qualifiedOutfitCount === 0) return []
    return evaluation.incrementLedger.qualifiedPartnerIds
      .map((id) => wardrobeLookup.get(id))
      .filter((g): g is FiveDimGarment => Boolean(g))
  }, [
    evaluation.incrementLedger.qualifiedOutfitCount,
    evaluation.incrementLedger.qualifiedPartnerIds,
    wardrobeLookup,
  ])

  const substituteItems = useMemo(
    () =>
      sceneMatchedSubstitute.outfitIds
        .map((id) => wardrobeLookup.get(id))
        .filter((g): g is FiveDimGarment => Boolean(g)),
    [sceneMatchedSubstitute.outfitIds, wardrobeLookup],
  )

  const ensureChooserRowVisible = useCallback((el: HTMLElement | null) => {
    if (!el || typeof window === 'undefined' || typeof document === 'undefined') return
    const row = (el.closest('.mw-search-row') as HTMLElement | null) ?? el

    const adjust = () => {
      let stickyBottom = 0
      const stickies = document.querySelectorAll<HTMLElement>('.mw-topbar, .mw-sandbox-banner')
      for (const node of stickies) {
        const pos = window.getComputedStyle(node).position
        if (pos === 'sticky' || pos === 'fixed') {
          const r = node.getBoundingClientRect()
          if (r.height > 0 && r.top <= 4 && r.bottom > stickyBottom) {
            stickyBottom = Math.ceil(r.bottom)
          }
        }
      }

      let bottomNavHeight = 0
      const bottomNav = document.querySelector<HTMLElement>('.mw-mobile-bottom-nav')
      if (bottomNav) {
        const navStyle = window.getComputedStyle(bottomNav)
        if (navStyle.display !== 'none' && navStyle.position === 'fixed') {
          bottomNavHeight = Math.ceil(bottomNav.getBoundingClientRect().height)
        }
      }

      const innerH = window.innerHeight || document.documentElement.clientHeight
      const vvH = window.visualViewport?.height
      const vh = vvH && vvH > 0 ? Math.min(innerH, vvH) : innerH
      const safeTop = stickyBottom + 6
      const safeBottom = vh - bottomNavHeight - 8

      let scrollParent: HTMLElement | null = row.parentElement
      while (
        scrollParent &&
        scrollParent !== document.body &&
        scrollParent !== document.documentElement
      ) {
        const style = window.getComputedStyle(scrollParent)
        if (
          (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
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
        const rowRect = row.getBoundingClientRect()
        const relTop = rowRect.top - parentRect.top
        const relBottom = rowRect.bottom - parentRect.top
        const innerSafeTop = 64
        const innerSafeBottom = parentRect.height - bottomNavHeight - 8
        if (relTop < innerSafeTop || relBottom > innerSafeBottom) {
          const desiredRelTop = Math.max(
            innerSafeTop,
            Math.min(innerSafeTop + 44, (innerSafeTop + innerSafeBottom - rowRect.height) / 2),
          )
          const targetTop = Math.max(0, scrollParent.scrollTop + relTop - desiredRelTop)
          scrollParent.scrollTo({ top: targetTop, behavior: 'auto' })
        }
        return
      }

      const rect = row.getBoundingClientRect()
      if (rect.top < safeTop || rect.bottom > safeBottom) {
        const desiredTop = Math.max(
          safeTop,
          Math.min(safeTop + 48, (safeTop + safeBottom - rect.height) / 2),
        )
        const targetY = Math.max(0, window.scrollY + rect.top - desiredTop)
        window.scrollTo({ top: targetY, behavior: 'auto' })
      }
    }

    window.requestAnimationFrame(() => {
      adjust()
      // Second frame settles after `.is-keyboard-open` hides fixed bottom nav
      window.requestAnimationFrame(() => {
        adjust()
      })
    })
  }, [])

  const focusTitleInput = useCallback(() => {
    window.requestAnimationFrame(() => {
      const el = titleInputRef.current
      if (!el) return
      try {
        el.focus({ preventScroll: true })
      } catch {
        el.focus()
      }
      window.dispatchEvent(new Event('mw-input-focus-sync'))
      ensureChooserRowVisible(el)
    })
  }, [ensureChooserRowVisible])

  // Keep focused chooser input & submit button visible when soft keyboard shrinks viewport
  // in BOTH sequences: (360x420 -> focus) and (360x800 focus -> shrink to 360x420).
  useEffect(() => {
    if (!chooserExpanded && !candidateSwitcherOpen) return
    if (typeof window === 'undefined') return

    const onViewportResize = () => {
      const el = titleInputRef.current
      if (!el) return
      const innerH = window.innerHeight || document.documentElement.clientHeight
      const vvH = window.visualViewport?.height
      const vh = vvH && vvH > 0 ? Math.min(innerH, vvH) : innerH
      if (document.activeElement === el || vh <= 540) {
        ensureChooserRowVisible(el)
      }
    }

    window.addEventListener('resize', onViewportResize)
    window.visualViewport?.addEventListener('resize', onViewportResize)
    return () => {
      window.removeEventListener('resize', onViewportResize)
      window.visualViewport?.removeEventListener('resize', onViewportResize)
    }
  }, [chooserExpanded, candidateSwitcherOpen, ensureChooserRowVisible])

  const scrollSwitcherIntoView = useCallback(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    const run = () => {
      const el = switcherSectionRef.current ?? document.getElementById('mw-candidate-switcher-anchor')
      if (!el) return

      // Because `.mw-result-step-bar` and `#mw-candidate-switcher-anchor` sit at the very top
      // of the fitting studio view, scrolling back to `top: 0` keeps BOTH step ① (`① 选新衣`)
      // and the full chooser panel (photo / album / input / cancel) cleanly below sticky `.mw-topbar`.
      let scrollParent: HTMLElement | null = el.parentElement
      while (
        scrollParent &&
        scrollParent !== document.body &&
        scrollParent !== document.documentElement
      ) {
        const style = window.getComputedStyle(scrollParent)
        if (
          (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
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
        scrollParent.scrollTo({ top: 0, behavior: 'smooth' })
        return
      }

      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
    window.requestAnimationFrame(() => {
      run()
    })
  }, [])

  useEffect(() => {
    if (!hasSelectedCandidate || !candidateSwitcherOpen || switcherTriggerSeq === 0) return
    setSwitcherDraftText('')
    setChooserError(null)
    scrollSwitcherIntoView()
  }, [hasSelectedCandidate, candidateSwitcherOpen, switcherTriggerSeq, scrollSwitcherIntoView])

  const handleCancelSwitcher = useCallback(() => {
    setSwitcherDraftText('')
    setChooserError(null)
    onCloseCandidateSwitcher()
  }, [onCloseCandidateSwitcher])

  const nextUniqueCandidateId = (baseId: string) => {
    switchSeqRef.current += 1
    return `${baseId}_${switchSeqRef.current}`
  }

  const handleAnalyzeTitle = (overrideText?: string, isSwitcherMode = false) => {
    const raw = (overrideText ?? (isSwitcherMode ? switcherDraftText : candidateInputText)).trim()
    if (!raw) {
      setChooserError('请输入衣服名称或粘贴商品标题，例如：浅蓝牛津纺衬衫')
      focusTitleInput()
      return
    }
    setChooserError(null)
    titleRefineAbortRef.current?.abort()
    titleRefineAbortRef.current = null

    // Step 1 (<10ms synchronous): render local deterministic candidate & outfit cards immediately.
    // Never block candidate entry or gallery rendering on /api/ai latency!
    const freshId = nextUniqueCandidateId(`cand_${Date.now()}`)
    const localOutcome = buildLocalTitleCandidate(raw, freshId)
    const freshGarment = localOutcome.garment
    onSetPhotoModeling(null)
    onChangeInputText(freshGarment.name)
    if (!isSwitcherMode) onSetDemoEvaluationOptIn(false)
    onSetCandidate(freshGarment, true, true)
    onSetParseNotice(localOutcome.notice)
    setChooserExpanded(false)
    setSwitcherDraftText('')
    setChooserError(null)
    onCloseCandidateSwitcher()
  }

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>, isSwitcherMode = false) => {
    const file = e.target.files?.[0]
    if (!file) return
    setChooserError(null)
    titleRefineAbortRef.current?.abort()
    titleRefineAbortRef.current = null
    setParsing(true)
    try {
      const modeled = await modelGarmentFromPhoto(file)
      const draftTitle = isSwitcherMode ? switcherDraftText : candidateInputText
      const outcome = await parseGarmentWithFallback({
        text: draftTitle,
        imageDataUrl: modeled.dataUrl,
        dominantColor: modeled.colorFamily,
        dominantHex: modeled.primaryHex,
        inferredLength: modeled.inferredLength,
        inferredFit: modeled.inferredFit,
        inferredTexture: modeled.inferredTexture,
        inferredRoles: modeled.inferredRoles,
        inferredBottomSubType: modeled.inferredBottomSubType,
        inferredThickness: modeled.inferredThickness,
        inferredPattern: modeled.inferredPattern,
        patternEstimated: modeled.patternEstimated,
        inferredGarmentName: modeled.inferredGarmentName,
        inferredFamily: modeled.inferredFamily,
        allowCloud: false,
        timeoutMs: 1800,
      })
      const freshGarment: FiveDimGarment = {
        ...outcome.garment,
        id: nextUniqueCandidateId(outcome.garment.id),
      }
      onSetPhotoModeling({
        thumbUrl: modeled.dataUrl,
        primaryHex: modeled.primaryHex,
        aspectRatio: modeled.aspectRatio,
        summaryText: `${modeled.primaryHex.toUpperCase()} · ${LENGTH_LABELS[freshGarment.length]} · ${FIT_LABELS[freshGarment.fit]}`,
      })
      onChangeInputText(freshGarment.name)
      if (!isSwitcherMode) onSetDemoEvaluationOptIn(false)
      onSetCandidate(freshGarment, true, true)
      onSetParseNotice(outcome.notice)
      setChooserExpanded(false)
      setSwitcherDraftText('')
      setChooserError(null)
      onCloseCandidateSwitcher()
    } catch {
      // Non-destructive inline failure: preserve previous candidate & never cover Step ① on 360/390
      setChooserError('照片解析失败，已保留当前评估结果，请重选清晰衣物图或改输名称')
    } finally {
      setParsing(false)
      e.target.value = ''
    }
  }

  const handleComplementaryPhotoPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const fallbackHint: QuickCategoryId = candidate.roles.includes('bottom') ? 'mid' : 'pants'
    setComplementaryPhotoLoading(true)
    try {
      const modeled = await modelGarmentFromPhoto(file)
      onOpenQuickAddGarment({
        defaultCategoryHint: fallbackHint,
        prefilledPhoto: modeled,
      })
    } catch {
      onOpenQuickAddGarment({
        defaultCategoryHint: fallbackHint,
        prefilledPhoto: null,
        initialError: '图片无法识别，请重新选择清晰照片，或直接输入衣物名称（如：黑色直筒裤）',
      })
    } finally {
      setComplementaryPhotoLoading(false)
      e.target.value = ''
    }
  }

  const handlePickSample = (sample: QuickTrySample, isSwitcherMode = false) => {
    if (sample.presetGarment) {
      onSetPhotoModeling(null)
      onChangeInputText(sample.query)
      if (!isSwitcherMode) onSetDemoEvaluationOptIn(false)
      onSetCandidate(
        {
          ...sample.presetGarment,
          id: nextUniqueCandidateId(`${sample.presetGarment.id}_${Date.now()}`),
        },
        true,
        true,
      )
      onSetParseNotice(`已选入示例：${sample.presetGarment.name}`)
      setChooserExpanded(false)
      setSwitcherDraftText('')
      onCloseCandidateSwitcher()
    } else {
      void handleAnalyzeTitle(sample.query, isSwitcherMode)
    }
  }

  const handleTrySampleOnce = () => {
    const cityPreset =
      PERSONA_PRESETS.find((p) => p.city === constraints.city) ?? PERSONA_PRESETS[0]
    const sample = cityPreset?.sampleCandidate ?? CARAMEL_KNIT_PRESET
    onSetPhotoModeling(null)
    onChangeInputText(sample.name)
    onSetDemoEvaluationOptIn(true)
    onSetCandidate(
      { ...sample, id: nextUniqueCandidateId(`${sample.id}_${Date.now()}`) },
      true,
      true,
    )
    onSetParseNotice(`已用示例试穿：${sample.name}`)
    setChooserExpanded(false)
    setSwitcherDraftText('')
    onCloseCandidateSwitcher()
  }

  const handleAnswerQuestion = (answerIndex: number, answerLabel: string) => {
    const meta = questionOutput?.selectedCardMeta
    if (!meta) return
    const updated = applyQuestionAnswer(candidate, meta.id, answerIndex)
    onRecordAnswer({ id: meta.id, promptZh: meta.promptZh, answerLabel })
    onSetCandidate(updated, false, false)
    onPushToast('success', `已确认「${answerLabel}」`)
  }

  const renderChooserPanel = (compact = false, isSwitcherMode = false) => {
    const inputVal = isSwitcherMode ? switcherDraftText : candidateInputText
    const onInputValChange = (val: string) => {
      if (chooserError) setChooserError(null)
      if (isSwitcherMode) setSwitcherDraftText(val)
      else onChangeInputText(val)
    }

    return (
      <div className={`mw-chooser-panel ${compact ? 'is-compact' : ''}`}>
        {chooserError && (
          <div className="mw-chooser-inline-error" role="alert">
            <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{chooserError}</span>
          </div>
        )}

        <div className="mw-photo-action-grid">
          <label className="mw-photo-action-btn">
            <Camera size={16} />
            <span>{parsing ? '识别中…' : '拍照识衣'}</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handlePhotoUpload(e, isSwitcherMode)}
              style={{ display: 'none' }}
            />
          </label>
          <label className="mw-photo-action-btn">
            <ImageIcon size={16} />
            <span>相册选图</span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => void handlePhotoUpload(e, isSwitcherMode)}
              style={{ display: 'none' }}
            />
          </label>
        </div>

        <div className="mw-search-row" style={{ marginBottom: 8 }}>
          <input
            ref={titleInputRef}
            className="mw-input"
            value={inputVal}
            onChange={(e) => onInputValChange(e.target.value)}
            onFocus={(e) => {
              window.dispatchEvent(new Event('mw-input-focus-sync'))
              ensureChooserRowVisible(e.currentTarget)
            }}
            placeholder="输入或粘贴衣服名称/商品标题，如：浅蓝牛津纺衬衫"
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleAnalyzeTitle(undefined, isSwitcherMode)
              if (e.key === 'Escape' && isSwitcherMode) handleCancelSwitcher()
            }}
          />
          <button
            type="button"
            className="mw-btn mw-btn-primary"
            style={{ flexShrink: 0 }}
            disabled={parsing}
            onClick={() => void handleAnalyzeTitle(undefined, isSwitcherMode)}
          >
            开始试搭
          </button>
        </div>

        <div className="mw-quick-try-row">
          <span className="mw-quick-try-label">一键换试：</span>
          <div className="mw-sample-chips" style={{ marginBottom: 0 }}>
            {QUICK_TRY_SAMPLES.map((s) => (
              <button
                key={s.label}
                type="button"
                className="mw-sample-chip"
                onClick={() => handlePickSample(s, isSwitcherMode)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    )
  }

  const renderStepIndicator = (completedToResult: boolean) => (
    <div
      className={`mw-flow-steps ${completedToResult ? 'is-result-mode' : ''}`}
      role={completedToResult ? 'navigation' : 'status'}
      aria-label="使用流程：第一步选新衣，第二步自动搭旧衣，第三步看值不值"
    >
      {completedToResult ? (
        <button
          type="button"
          className={`mw-flow-step mw-flow-back-btn ${candidateSwitcherOpen ? 'is-active' : ''}`}
          aria-label="重新选或拍一件新衣服"
          aria-expanded={candidateSwitcherOpen}
          onClick={onOpenCandidateSwitcher}
        >
          <ArrowLeft size={11} aria-hidden="true" />
          <span>① 选新衣</span>
        </button>
      ) : (
        <span className="mw-flow-step is-current">① 选新衣</span>
      )}
      <span className="mw-flow-trail">
        <span className="mw-flow-arrow" aria-hidden="true">
          →
        </span>
        <span className={`mw-flow-step ${completedToResult ? 'is-done' : ''}`}>② 自动搭旧衣</span>
        <span className="mw-flow-arrow" aria-hidden="true">
          →
        </span>
        <span className={`mw-flow-step ${completedToResult ? 'is-current' : ''}`}>③ 看值不值</span>
      </span>
    </div>
  )

  const verdict = evaluation.verdict
  const marginal = evaluation.marginal
  const ledger = evaluation.incrementLedger

  // Same-source aesthetic soft-ranking gallery for candidate + wardrobe
  const isDemoPendingEarly = isDemoWardrobe && !demoEvaluationOptIn
  const effectiveStageThermalBias: -1 | 0 | 1 = sessionThermalBias ?? savedThermalBias
  const candidateRankedGallery = useMemo(() => {
    if (!hasSelectedCandidate) return null
    return rankAnchoredOutfits(candidate, wardrobe, {
      constraints,
      trendPack: activeTrendPack,
      stageCityProfile,
      activeSeason,
      isIndoor,
      stageThermalBias: effectiveStageThermalBias,
      extremeScenario,
    })
  }, [
    hasSelectedCandidate,
    candidate,
    wardrobe,
    constraints,
    activeTrendPack,
    stageCityProfile,
    activeSeason,
    isIndoor,
    effectiveStageThermalBias,
    extremeScenario,
  ])

  const candidateRerankContext = useMemo(
    () =>
      buildRerankContext({
        stageCityProfile,
        activeSeason,
        isIndoor,
        effectiveThermalBias: effectiveStageThermalBias,
        extremeScenario,
        constraints,
        activeTrendPack,
      }),
    [
      stageCityProfile,
      activeSeason,
      isIndoor,
      effectiveStageThermalBias,
      extremeScenario,
      constraints,
      activeTrendPack,
    ],
  )

  const handleAutoSyncCandidateTop1 = useCallback(
    (topOutfit: { readonly itemIds: readonly string[] }) => {
      onSelectPresetOutfit(topOutfit.itemIds, 'candidate')
    },
    [onSelectPresetOutfit],
  )

  const candidateRerank = useProgressiveOutfitRerank({
    enabled: cloudRerankEnabled && hasSelectedCandidate && !isDemoPendingEarly,
    localResult: candidateRankedGallery,
    context: candidateRerankContext,
    currentEquippedIds: equippedIds,
    stagePreviewMode,
    manualOuterOff,
    onAutoSyncTop1: handleAutoSyncCandidateTop1,
  })

  const annualScopeSummaryText = useMemo(() => {
    const stays = constraints.stays ?? []
    if (stays.length === 0) return null
    const homeDays = evaluation.cityProfile.cells
      .filter((c) => (c as { city?: string }).city === evaluation.cityProfile.city)
      .reduce((s, c) => s + ((c as { days?: number }).days ?? Math.round(c.mass * 365)), 0)
    const stayMap = new Map<string, number>()
    for (const c of evaluation.cityProfile.cells) {
      const city = (c as { city?: string }).city
      if (!city || city === evaluation.cityProfile.city) continue
      const d = (c as { days?: number }).days ?? Math.round(c.mass * 365)
      stayMap.set(city, (stayMap.get(city) ?? 0) + d)
    }
    const parts = [`${evaluation.cityProfile.city} ${homeDays}天`]
    for (const [city, d] of stayMap.entries()) parts.push(`${city} ${d}天`)
    return `全年购买建议：按 ${parts.join(' + ')}（共 365 天）合算`
  }, [constraints.stays, evaluation.cityProfile])

  const autoPeel = isIndoor && activeSeason === 'winter' && stageCityProfile.indoorHeatingC !== null
  const layersFor = useCallback((ids: readonly string[]) => resolveStageLayers(
    ids.map((id) => (id === candidate.id ? candidate : wardrobeLookup.get(id)))
      .filter((g): g is FiveDimGarment => Boolean(g)),
  ), [candidate, wardrobeLookup])

  const hardConflict = useMemo(() => {
    if (!hasSelectedCandidate) return null

    // 1. Always surface explicit preference/blacklist exclusion conflicts
    const prefExclusion =
      verdict.conflicts.find((c) => /黑名单|不符合当前颜色、面料或下装偏好/.test(c)) ?? null
    if (prefExclusion) return prefExclusion

    const cellId =
      activeSeason === 'winter'
        ? `${evaluation.cityProfile.city}-winter-commute`
        : activeSeason === 'summer'
          ? `${evaluation.cityProfile.city}-${isIndoor ? 'summer-ac' : 'summer-outdoor'}`
          : `${evaluation.cityProfile.city}-transition-commute`

    const checkFitConflictForIds = (ids: readonly string[], peelOuter: boolean): string | null => {
      const layers = layersFor(ids)
      const activeItems = [
        layers.bottom,
        layers.inner,
        layers.mid,
        peelOuter ? null : layers.outer,
      ].filter((g): g is FiveDimGarment => Boolean(g))
      const hasTop = activeItems.some((g) => !g.roles.includes('bottom'))
      const hasBottom = activeItems.some((g) => g.roles.includes('bottom'))
      if (!hasTop || !hasBottom) return null
      try {
        const res = scoreOutfitCompatibility(
          activeItems,
          evaluation.cityProfile,
          cellId,
          constraints,
          activeTrendPack,
        )
        if (res.fit.kind === 'block') {
          return (
            res.conflicts.find((c) => /松量|胸围|袖窿/.test(c)) ??
            '当前叠穿松量不足，内层难以穿进外套'
          )
        }
        return res.conflicts.find((c) => /松量风险|胸围|袖窿/.test(c)) ?? null
      } catch {
        return null
      }
    }

    const stageConflict = checkFitConflictForIds(equippedIds, autoPeel || manualOuterOff)
    if (stageConflict) return stageConflict

    // When user is trying a clean substitute outfit, never contradict the stage with a rejected candidate combo error
    if (stagePreviewMode !== 'candidate') return null

    // If the candidate's own best qualified outfit fits cleanly, do not surface rejected-combo clearance warnings as a global error
    if (ledger.bestQualifiedCandidateOutfitIds.length > 0) {
      return checkFitConflictForIds(ledger.bestQualifiedCandidateOutfitIds, false)
    }

    // Only when candidate has zero qualified looks at all, surface the global clearance conflict
    if (ledger.qualifiedOutfitCount === 0) {
      return verdict.conflicts.find((c) => /松量不足|松量风险/.test(c)) ?? null
    }
    return null
  }, [
    hasSelectedCandidate,
    verdict.conflicts,
    activeSeason,
    isIndoor,
    manualOuterOff,
    evaluation.cityProfile,
    constraints,
    activeTrendPack,
    autoPeel,
    layersFor,
    equippedIds,
    stagePreviewMode,
    ledger.bestQualifiedCandidateOutfitIds,
    ledger.qualifiedOutfitCount,
  ])

  const isSmallPersonalWardrobe =
    !isDemoWardrobe && !sampleSandbox.active && wardrobe.length >= 1 && wardrobe.length <= 2

  const smallWardrobePairCheck = useMemo(() => {
    if (!hasSelectedCandidate || !isSmallPersonalWardrobe || ledger.qualifiedOutfitCount === 0) {
      return null
    }
    const bestIds =
      ledger.bestQualifiedCandidateOutfitIds.length > 0
        ? ledger.bestQualifiedCandidateOutfitIds
        : [candidate.id, ...ledger.qualifiedPartnerIds]
    const items = bestIds
      .map((id) => (id === candidate.id ? candidate : wardrobeLookup.get(id)))
      .filter((g): g is FiveDimGarment => Boolean(g))
    if (items.length < 2) return null
    const cellId =
      activeSeason === 'winter'
        ? `${evaluation.cityProfile.city}-winter-commute`
        : activeSeason === 'summer'
          ? `${evaluation.cityProfile.city}-${isIndoor ? 'summer-ac' : 'summer-outdoor'}`
          : `${evaluation.cityProfile.city}-transition-commute`
    const compat = scoreOutfitCompatibility(
      items,
      evaluation.cityProfile,
      cellId,
      constraints,
      activeTrendPack,
    )
    const effectiveBias: -1 | 0 | 1 = sessionThermalBias ?? savedThermalBias
    const climate = evaluateManipulatedStageClimate(
      items,
      stageCityProfile,
      activeSeason,
      isIndoor,
      effectiveBias,
      extremeScenario,
    )
    const partnerNames = qualifiedPartnerItems.map((g) => g.name).join('、')
    const temp = isIndoor ? climate.indoorTempC : climate.outdoorTempC
    const thermalText =
      climate.thermalState === 'comfortable'
        ? `${stageCityProfile.city} ${temp}°C 穿着舒适`
        : climate.thermalState === 'cool' || climate.thermalState === 'freezing'
          ? `${stageCityProfile.city} ${temp}°C 偏冷，需叠穿保暖层`
          : `${stageCityProfile.city} ${temp}°C 偏暖`
    const fitText =
      compat.fit.kind === 'block'
        ? '叠穿松量不足'
        : compat.fit.factor < 0.72
          ? '叠穿松量略紧'
          : '叠穿松量顺畅'
    const colorText = compat.breakdown.color >= 0.72 ? '色彩和谐协调' : '对比度较明显'
    return { partnerNames, fitText, colorText, thermalText }
  }, [
    hasSelectedCandidate,
    isSmallPersonalWardrobe,
    stageCityProfile,
    ledger.qualifiedOutfitCount,
    ledger.bestQualifiedCandidateOutfitIds,
    ledger.qualifiedPartnerIds,
    candidate,
    wardrobeLookup,
    activeSeason,
    isIndoor,
    evaluation.cityProfile,
    constraints,
    activeTrendPack,
    sessionThermalBias,
    savedThermalBias,
    extremeScenario,
    qualifiedPartnerItems,
  ])

  // =========================================================================
  // UNSELECTED FIRST SCREEN (hasSelectedCandidate === false)
  // =========================================================================
  if (!hasSelectedCandidate) {
    const needsPersonalCloset = !hasCustomPersonalItems
    return (
      <div className="mw-onboarding-wrap">
        {/* First-Screen Directly Visible Migratory Multi-City Timeline & Body Capsule */}
        <MultiCityTimelineBar
          primaryCity={constraints.city}
          stays={constraints.stays ?? []}
          heatingOverride={constraints.heatingOverride ?? null}
          stagePreviewCity={stagePreviewCity}
          heightBand={constraints.heightBand ?? 'unset'}
          shapeFocus={constraints.shapeFocus ?? 'unset'}
          shapeFocuses={constraints.shapeFocuses}
          onUpdateStays={onUpdateStays}
          onSelectStagePreviewCity={onSelectStagePreviewCity}
          onUpdateBodyPrefs={onUpdateBodyPrefs}
        />

        <section className="mw-onboarding-hero" aria-label="买前试搭入口">
          {adoptedNotice && (
            <div className="mw-adopted-banner" role="status">
              <div className="mw-adopted-banner-copy">
                <strong>
                  <CheckCircle2 size={14} /> 已将「{adoptedNotice.garmentName}」收入我的衣橱（当前我的衣橱共{' '}
                  {adoptedNotice.totalPersonalCount} 件）
                </strong>
                {adoptedNotice.restoredFromSandbox && (
                  <span>已自动退出示例体验，并恢复你的原衣橱与个人偏好。</span>
                )}
              </div>
              <div className="mw-adopted-banner-actions">
                <button
                  type="button"
                  className="mw-btn mw-btn-sm mw-btn-primary"
                  onClick={() => {
                    onDismissAdoptedNotice()
                    setChooserExpanded(true)
                    focusTitleInput()
                  }}
                >
                  再选一件想买的衣服
                </button>
                <button
                  type="button"
                  className="mw-btn mw-btn-sm"
                  onClick={onGoToWardrobeTab}
                >
                  查看我的衣橱
                </button>
              </div>
            </div>
          )}

          {/* Honest Wardrobe Identity Strip — never miscounts demo items as personal */}
          {!sampleSandbox.active && hasCustomPersonalItems && (
            <div className="mw-wardrobe-identity-strip">
              <span className="mw-identity-text">
                当前使用我的衣橱（{wardrobe.length} 件）
              </span>
              <button
                type="button"
                className="mw-identity-link-btn"
                onClick={onGoToWardrobeTab}
              >
                管理我的旧衣
              </button>
            </div>
          )}

          {/* Verbatim Core Purpose Headline */}
          <h2 className="mw-hero-headline">
            买前试一试，看看这件衣服能搭你哪几件旧衣，值不值得买。
          </h2>

          {/* Verbatim 1-Line Lightweight Step Status (NOT 3 buttons!) */}
          {renderStepIndicator(false)}

          {/* v0.8.0 Smart Primary CTA Stack Switching by Wardrobe Ownership */}
          <div className="mw-hero-cta-stack">
            {needsPersonalCloset ? (
              <>
                <button
                  type="button"
                  className="mw-btn mw-btn-primary mw-hero-primary-btn"
                  onClick={() => onOpenQuickBuilder('catalog')}
                >
                  <Plus size={16} />
                  <span>建立我的衣橱</span>
                </button>

                <div className="mw-hero-secondary-row">
                  <button
                    type="button"
                    className="mw-hero-secondary-btn"
                    aria-expanded={chooserExpanded}
                    onClick={() => {
                      const next = !chooserExpanded
                      setChooserExpanded(next)
                      setChooserError(null)
                      if (next) focusTitleInput()
                    }}
                  >
                    选一件想买的衣服
                  </button>
                  <button
                    type="button"
                    className="mw-hero-secondary-btn"
                    onClick={handleTrySampleOnce}
                  >
                    先用示例体验一次
                  </button>
                </div>

                <p className="mw-hero-reassure-note">
                  可勾选常见服装图鉴，或从相册批量导入本地照片确认入库；有一两件常穿旧衣就能开始实搭。
                </p>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="mw-btn mw-btn-primary mw-hero-primary-btn"
                  aria-expanded={chooserExpanded}
                  onClick={() => {
                    const next = !chooserExpanded
                    setChooserExpanded(next)
                    setChooserError(null)
                    if (next) focusTitleInput()
                  }}
                >
                  <Plus size={16} />
                  <span>选一件想买的衣服</span>
                  {chooserExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>

                <div className="mw-hero-secondary-row">
                  <button
                    type="button"
                    className="mw-hero-secondary-btn"
                    onClick={() => onOpenQuickBuilder('catalog')}
                  >
                    ＋ 补充旧衣
                  </button>
                  <button
                    type="button"
                    className="mw-hero-secondary-btn"
                    onClick={onGoToWardrobeTab}
                  >
                    查看旧衣互搭 ({wardrobe.length})
                  </button>
                </div>

                <p className="mw-hero-reassure-note">
                  已基于你的 {wardrobe.length} 件真实旧衣就绪，随时可补充图鉴或相册照片。
                </p>
              </>
            )}
          </div>

          {chooserExpanded && renderChooserPanel(false)}
        </section>
      </div>
    )
  }

  // =========================================================================
  // POST-SELECTION RESULT STATE (hasSelectedCandidate === true)
  // =========================================================================
  const verdictCopy = VERDICT_PLAIN[verdict.verdict]
  const activeCard = questionOutput?.selectedCardMeta ?? null
  const bestEvsi = questionOutput?.questionReply.best ?? null
  const isPivotPreview = Boolean(originalCandidateBackup)
  const candidateHex = resolveGarmentHex(candidate)
  const candidateColorLabel = getGarmentColorLabel(candidate)
  const isUnknownNeutralColor = candidateHex.toLowerCase() === NEUTRAL_UNKNOWN_HEX.toLowerCase()
  const { activeSwatch, customColor } = getCustomPickerSelection(candidate, candidateHex)
  const isNoBuyVerdict = verdict.verdict === 'NO_BUY'
  const candidateIsBottom = candidate.roles.includes('bottom')
  const candidateIsDress = isOnePieceDress(candidate)
  const needsTop = isDemoWardrobe ? candidateIsBottom :
    ledger.wardrobeCompleteness === 'missing_top' ||
    (ledger.wardrobeCompleteness !== 'missing_bottom' && candidateIsBottom)
  const complementaryHint: QuickCategoryId = candidateIsDress ? 'cardigan' : needsTop ? 'mid' :
    constraints.bottomPreference === 'skirts_only' ? 'skirt' : 'pants'
  // State A: demo wardrobe with 0 personal items & user has NOT opted into sample demo yet
  const isDemoPending = isDemoWardrobe && !demoEvaluationOptIn
  // State B: demo or sandbox active evaluation explicitly chosen by user
  const isDemoActiveResult = (isDemoWardrobe && demoEvaluationOptIn) || sampleSandbox.active
  const showComplementaryPrompt =
    isDemoPending ||
    (!candidateIsDress && !complementaryDismissed && !isDemoWardrobe && !sampleSandbox.active && wardrobe.length === 0)

  return (
    <div className="mw-result-shell">
      {/* Direct Migratory Multi-City Timeline & Body Capsule on Result Screen */}
      <MultiCityTimelineBar
        primaryCity={constraints.city}
        stays={constraints.stays ?? []}
        heatingOverride={constraints.heatingOverride ?? null}
        stagePreviewCity={stagePreviewCity}
        heightBand={constraints.heightBand ?? 'unset'}
        shapeFocus={constraints.shapeFocus ?? 'unset'}
        shapeFocuses={constraints.shapeFocuses}
        onUpdateStays={onUpdateStays}
        onSelectStagePreviewCity={onSelectStagePreviewCity}
        onUpdateBodyPrefs={onUpdateBodyPrefs}
      />

      {/* Lightweight Process Bar Highlighting Step 3 */}
      <div className="mw-result-step-bar">{renderStepIndicator(true)}</div>

      <div className="mw-studio-grid">
        {/* LEFT RAIL: Non-Destructive Switcher + Candidate Identity + Verdict + Collapsible Reasoning */}
        <div className="mw-studio-rail">
          {/* Non-Destructive Inline Switcher Panel (preserves current candidate & evaluation until replaced) */}
          {candidateSwitcherOpen && (
            <section
              id="mw-candidate-switcher-anchor"
              ref={switcherSectionRef}
              className="mw-panel mw-switcher-panel-card"
              role="region"
              aria-label="换一件新衣或重新拍照"
              onKeyDown={(e) => {
                if (e.key === 'Escape') handleCancelSwitcher()
              }}
            >
              <div className="mw-switcher-head">
                <div className="mw-switcher-title-group">
                  <strong>换一件新衣 / 重新拍照</strong>
                  <span>选好新单品前，会保留当前「{candidate.name}」的评估结果</span>
                </div>
                <button
                  type="button"
                  className="mw-btn mw-btn-sm mw-switcher-cancel-btn"
                  onClick={handleCancelSwitcher}
                >
                  取消
                </button>
              </div>
              {renderChooserPanel(true, true)}
            </section>
          )}

          {/* Candidate Identity & Inline Color Corrector */}
          <section className="mw-panel mw-candidate-card">
            <div className="mw-candidate-top-row">
              <div className="mw-candidate-art-box">
                <GarmentIllustration garment={candidate} size={64} />
              </div>
              <div className="mw-candidate-summary">
                <div className="mw-candidate-name-row">
                  <div className="mw-candidate-name">
                    <span>{candidate.name}</span>
                    {isPivotPreview && <em className="mw-new-pill">平替</em>}
                  </div>
                  <button
                    type="button"
                    className={`mw-candidate-repick-btn ${candidateSwitcherOpen ? 'is-active' : ''}`}
                    aria-expanded={candidateSwitcherOpen}
                    aria-label="换一件新衣服或重新拍照"
                    onClick={onOpenCandidateSwitcher}
                  >
                    <Camera size={12} aria-hidden="true" />
                    <span>换新衣 / 重拍</span>
                  </button>
                </div>

                {/* Honest Wardrobe Source Line */}
                <div className="mw-wardrobe-source-line">
                  {isDemoPending ? (
                    <span>当前尚未录入个人旧衣 · 加 1 件即可看实搭</span>
                  ) : sampleSandbox.active ? (
                    <span>演示：{demoWardrobeCity}示例衣橱（非个人衣橱）</span>
                  ) : isDemoWardrobe ? (
                    <>
                      <span>演示：{demoWardrobeCity}示例衣橱</span>
                      <button
                        type="button"
                        className="mw-inline-text-link"
                        onClick={() =>
                          onOpenQuickAddGarment({ defaultCategoryHint: complementaryHint })
                        }
                      >
                        添加我的旧衣
                      </button>
                    </>
                  ) : (
                    <span>匹配我的衣橱（{wardrobe.length} 件）</span>
                  )}
                </div>

                {/* True Color Pill + 1-Second Category Corrector + Quick Edit Toggles */}
                <div className="mw-candidate-pills-row">
                  <button
                    type="button"
                    className={`mw-color-pill-btn ${colorPickerOpen ? 'is-active' : ''}`}
                    onClick={() => {
                      setColorPickerOpen((v) => !v)
                      setCategoryPickerOpen(false)
                      setPatternPickerOpen(false)
                    }}
                    title="点击手动纠正衣服颜色"
                  >
                    <span
                      className="mw-swatch-dot"
                      style={{ backgroundColor: candidateHex }}
                    />
                    <span>{candidateColorLabel}</span>
                    <Palette size={11} />
                    <span className="mw-color-pill-edit">改色</span>
                  </button>

                  {(() => {
                    const activeCatId = resolveQuickCategoryId(candidate)
                    const activeCat =
                      QUICK_CATEGORY_PRESETS.find((p) => p.id === activeCatId) ??
                      QUICK_CATEGORY_PRESETS[1]
                    return (
                      <button
                        type="button"
                        className={`mw-color-pill-btn ${categoryPickerOpen ? 'is-active' : ''}`}
                        onClick={() => {
                          setCategoryPickerOpen((v) => !v)
                          setColorPickerOpen(false)
                          setPatternPickerOpen(false)
                        }}
                        aria-expanded={categoryPickerOpen}
                        title="识别品类不准？点一下立即切换"
                      >
                        <span>品类：{activeCat.shortLabel}</span>
                        <span className="mw-color-pill-edit">▾</span>
                      </button>
                    )
                  })()}

                  <button
                    type="button"
                    className={`mw-color-pill-btn ${patternPickerOpen ? 'is-active' : ''}`}
                    aria-expanded={patternPickerOpen}
                    onClick={() => {
                      setPatternPickerOpen((v) => !v)
                      setColorPickerOpen(false)
                      setCategoryPickerOpen(false)
                    }}
                    title="点一下切换纯色/条纹/格纹/印花"
                  >
                    <span>纹样：{PATTERN_LABELS[resolveGarmentPattern(candidate)]}</span>
                    <span className="mw-color-pill-edit">▾</span>
                  </button>

                  <button
                    type="button"
                    className={`mw-mini-toggle-btn ${showTuner ? 'is-active' : ''}`}
                    onClick={() => setShowTuner((v) => !v)}
                  >
                    <SlidersHorizontal size={11} />
                    <span>微调版型</span>
                  </button>
                </div>
              </div>
            </div>

            {isUnknownNeutralColor && (
              <p className="mw-unknown-color-note">
                未识别到具体颜色词，暂按中性灰米展示，点上方色票可一键改色。
              </p>
            )}

            {photoModeling && (
              <div className="mw-modeling-banner" style={{ marginTop: 10, marginBottom: 0 }}>
                <img src={photoModeling.thumbUrl} alt="实拍" className="mw-modeling-thumb" />
                <div className="mw-modeling-copy">
                  <strong>
                    <Sparkles size={12} /> 实拍彩铅预览
                  </strong>
                  <span>{photoModeling.summaryText}</span>
                </div>
                <span
                  className="mw-modeling-swatch"
                  style={{ backgroundColor: candidateHex }}
                />
              </div>
            )}

            {/* 4-Icon Pattern Quick Corrector */}
            {patternPickerOpen && (
              <div className="mw-color-corrector-box" role="region" aria-label="手动纠正衣服纹样">
                <PatternPills
                  value={resolveGarmentPattern(candidate)}
                  estimated={isGarmentPatternEstimated(candidate)}
                  onChange={(nextPat) => {
                    onPatchCandidate({
                      pattern: nextPat,
                      patternEstimated: false,
                      patternConfidence: 1,
                    })
                    setPatternPickerOpen(false)
                  }}
                />
              </div>
            )}

            {/* 1-Second Category Quick Switcher */}
            {categoryPickerOpen && (
              <div className="mw-color-corrector-box" role="region" aria-label="一键纠正衣服品类">
                <div className="mw-chip-row">
                  {QUICK_CATEGORY_PRESETS.map((preset) => {
                    const isActive = resolveQuickCategoryId(candidate) === preset.id
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`mw-chip ${isActive ? 'is-active' : ''}`}
                        onClick={() => {
                          const isAutoPhotoName = candidate.name.startsWith('实拍')
                          const nextPatch: Partial<ExtendedFiveDimGarment> = {
                            roles: [...preset.roles],
                            bottomSubType: preset.bottomSubType,
                            family: preset.family,
                            tags: preset.tags,
                            clo: undefined,
                            ...(isAutoPhotoName ? { name: preset.autoPhotoName } : {}),
                            ...(preset.defaultLength ? { length: preset.defaultLength } : {}),
                            ...(preset.id === 'inner' || preset.id === 'dress'
                              ? candidate.thickness === 'thick'
                                ? { thickness: 'thin' }
                                : {}
                              : preset.id === 'outer' && candidate.thickness === 'thin'
                                ? { thickness: 'medium' }
                                : {}),
                          }
                          onPatchCandidate(nextPatch)
                          setCategoryPickerOpen(false)
                        }}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* One-Click Color Corrector (13 Curated Swatches + Custom Color Picker) */}
            {colorPickerOpen && (
              <div className="mw-color-corrector-box" role="region" aria-label="手动纠正衣服颜色">
                <div className="mw-chip-row">
                  {QUICK_COLOR_SWATCHES.map((swatch, idx) => {
                    const isActive = idx === activeSwatch
                    return (
                      <button
                        key={swatch.label}
                        type="button"
                        aria-pressed={isActive}
                        className={`mw-chip ${isActive ? 'is-active' : ''}`}
                        onClick={() =>
                          onPatchCandidate({ color: swatch.family, colorHex: swatch.hex })
                        }
                      >
                        <span
                          className="mw-swatch-dot"
                          style={{ backgroundColor: swatch.hex }}
                        />
                        {swatch.label}
                      </button>
                    )
                  })}
                  <label className={`mw-chip mw-custom-color-chip ${customColor ? 'is-active' : ''}`} title="自定义取色">
                    <span
                      className="mw-swatch-dot"
                      style={{ backgroundColor: candidateHex }}
                    />
                    <span>自定义</span>
                    <input
                      type="color"
                      value={candidateHex}
                      onChange={(e) => {
                        const nextHex = e.target.value.toUpperCase()
                        onPatchCandidate({
                          color:
                            findBuiltInColorFamilyByHex(nextHex) ?? mapHexToColorFamily(nextHex),
                          colorHex: nextHex,
                        })
                      }}
                      style={{
                        width: 1,
                        height: 1,
                        opacity: 0,
                        position: 'absolute',
                        pointerEvents: 'none',
                      }}
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Optional 5D Fit/Role/Length/Thickness Tuner */}
            {showTuner && (
              <div className="mw-tuner-drawer">
                <div className="mw-tuner-group">
                  <div className="mw-chip-row">
                    {ALL_ROLES.map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={`mw-chip ${candidate.roles.includes(r) ? 'is-active' : ''}`}
                        onClick={() =>
                          onPatchCandidate({
                            roles: r === 'bottom' ? ['bottom'] : [r],
                            bottomSubType: r === 'bottom' ? 'pants' : undefined,
                          })
                        }
                      >
                        {ROLE_LABELS[r]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mw-tuner-group" style={{ marginBottom: 0 }}>
                  <div className="mw-chip-row" style={{ marginBottom: 6 }}>
                    {ALL_LENGTHS.map((l) => (
                      <button
                        key={l}
                        type="button"
                        className={`mw-chip ${candidate.length === l ? 'is-active' : ''}`}
                        onClick={() => onPatchCandidate({ length: l })}
                      >
                        {LENGTH_LABELS[l]}
                      </button>
                    ))}
                    {ALL_FITS.map((f) => (
                      <button
                        key={f}
                        type="button"
                        className={`mw-chip ${candidate.fit === f ? 'is-active' : ''}`}
                        onClick={() => onPatchCandidate({ fit: f })}
                      >
                        {FIT_LABELS[f]}
                      </button>
                    ))}
                  </div>
                  <div className="mw-chip-row">
                    {ALL_TEXTURES.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`mw-chip ${candidate.texture === t ? 'is-active' : ''}`}
                        onClick={() => onPatchCandidate({ texture: t })}
                      >
                        {TEXTURE_LABELS[t]}
                      </button>
                    ))}
                    {ALL_THICKNESSES.map((th) => (
                      <button
                        key={th}
                        type="button"
                        className={`mw-chip ${candidate.thickness === th ? 'is-active' : ''}`}
                        onClick={() => onPatchCandidate({ thickness: th })}
                      >
                        {THICKNESS_LABELS[th]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* v0.7.0 Non-Blocking Gentle Complementary Prompt (State A primary focus OR empty personal wardrobe) */}
          {showComplementaryPrompt && (
            <section className="mw-panel mw-complementary-prompt" aria-label="顺势录入一件常穿旧衣">
              <div className="mw-complementary-copy">
                <strong>
                  {candidateIsBottom
                    ? '你平时最常穿哪件上衣或外套？'
                    : '你平时最常穿哪条裤子或裙子？'}
                </strong>
                <span>加一件进来，马上用你的真衣服看看搭不搭。</span>
              </div>
              <div className="mw-complementary-actions">
                <label className="mw-btn mw-btn-sm mw-btn-primary" style={{ cursor: 'pointer' }}>
                  <Camera size={13} />
                  <span>{complementaryPhotoLoading ? '识别中…' : '拍照 / 选图'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handleComplementaryPhotoPick(e)}
                    style={{ display: 'none' }}
                  />
                </label>
                <button
                  type="button"
                  className="mw-btn mw-btn-sm"
                  onClick={() =>
                    onOpenQuickAddGarment({ defaultCategoryHint: complementaryHint })
                  }
                >
                  输入名称录入
                </button>
                {isDemoPending ? (
                  <button
                    type="button"
                    className="mw-link-subtle"
                    onClick={() => onSetDemoEvaluationOptIn(true)}
                  >
                    先用{demoWardrobeCity}示例衣橱体验 →
                  </button>
                ) : (
                  <button
                    type="button"
                    className="mw-link-subtle"
                    onClick={() => setComplementaryDismissed(true)}
                  >
                    暂不录入
                  </button>
                )}
              </div>
            </section>
          )}

          {/* PRIORITY DECISION CARD — strictly hidden in State A (unopted demo) so sample results are never mistaken for personal wardrobe! */}
          {isDemoPending ? null : isSmallPersonalWardrobe && smallWardrobePairCheck ? (
            <section
              className={`mw-panel mw-verdict-panel ${hardConflict ? 'is-consider' : 'is-buy'}`}
            >
              <div className="mw-panel-head" style={{ marginBottom: 6 }}>
                <div>
                  <span className="mw-step-kicker">单品实搭核验</span>
                  <h2 className="mw-verdict-headline" style={{ fontSize: 20 }}>
                    {hardConflict
                      ? `与你录入的「${smallWardrobePairCheck.partnerNames}」存在冲突`
                      : `与你录入的「${smallWardrobePairCheck.partnerNames}」可顺畅搭配`}
                  </h2>
                </div>
              </div>

              <div className="mw-small-wardrobe-checks">
                <span className="mw-stat-pill is-sage">{smallWardrobePairCheck.fitText}</span>
                <span className="mw-stat-pill">{smallWardrobePairCheck.colorText}</span>
                <span className="mw-stat-pill">{smallWardrobePairCheck.thermalText}</span>
              </div>

              <p className="mw-empty-guide-note" style={{ marginTop: 10 }}>
                当前基于已录入的 {wardrobe.length} 件个人旧衣完成实搭核验；补充更多常穿单品后，可测算全年重复购买与新增适穿天数。
              </p>

              <div className="mw-paired-list-block" style={{ marginTop: 10 }}>
                <div className="mw-paired-list-head">
                  已匹配你的 <strong>{qualifiedPartnerItems.length}</strong> 件旧衣（共{' '}
                  {ledger.qualifiedOutfitCount} 套）
                </div>
                <div className="mw-paired-chips">
                  {qualifiedPartnerItems.map((item) => (
                    <span key={item.id} className="mw-paired-chip">
                      <i
                        className="mw-swatch-dot"
                        style={{ backgroundColor: resolveGarmentHex(item) }}
                      />
                      {item.name}
                    </span>
                  ))}
                </div>
              </div>

              {hardConflict && (
                <div className="mw-hard-alert-line">
                  <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{hardConflict}</span>
                </div>
              )}

              <div className="mw-decision-cta-block">
                <button
                  type="button"
                  className="mw-btn mw-btn-primary mw-decision-primary-btn"
                  onClick={() => {
                    onBackToCandidateOutfit()
                    scrollStageIntoViewIfNeeded()
                  }}
                >
                  <Sparkles size={14} /> 上身看实搭效果
                </button>
                <div className="mw-decision-secondary-row">
                  <button
                    type="button"
                    className="mw-btn mw-btn-sm"
                    onClick={() => onOpenQuickAddGarment()}
                  >
                    <Plus size={13} /> 再录一件旧衣
                  </button>
                  <button
                    type="button"
                    className="mw-btn mw-btn-sm"
                    onClick={() => void onAdoptCandidateToWardrobe(candidate)}
                  >
                    <Plus size={13} /> {isPivotPreview ? '收入这件平替' : '收入衣橱'}
                  </button>
                </div>
              </div>
            </section>
          ) : ledger.wardrobeCompleteness !== 'ready' ? (
            <section className="mw-panel mw-verdict-panel is-incomplete">
              <div className="mw-panel-head" style={{ marginBottom: 8 }}>
                <div>
                  <span className="mw-step-kicker">购买建议</span>
                  <h2 className="mw-ledger-headline">
                    {wardrobe.length === 0 ? '我的衣橱还是空的（0 件）' :
                      ledger.qualifiedOutfitCount > 0
                        ? `可搭 ${ledger.qualifiedOutfitCount} 套，补全旧衣后再估算增量`
                        : '暂时没有合适的整套搭配'}
                  </h2>
                </div>
              </div>

              <p className="mw-ledger-opportunity">{ledger.opportunitySummaryZh}</p>

              <p className="mw-empty-guide-note" style={{ marginTop: 8 }}>
                {missingPreferredBottomNotice
                  ? missingPreferredBottomNotice
                  : needsTop
                    ? '请补充一件常穿的上衣。'
                    : '请补充一条常穿的裤子或半裙。'}
              </p>

              {confirmSampleLoad ? (
                <div className="mw-confirm-sample-bar" role="alert" style={{ marginTop: 10 }}>
                  <p>
                    当前衣橱已有 <strong>{wardrobe.length}</strong>{' '}
                    件衣物。进入示例体验前将自动备份你的原衣橱，体验后可随时一键退回恢复。
                  </p>
                  <div className="mw-confirm-sample-actions">
                    <button
                      type="button"
                      className="mw-btn mw-btn-sm mw-btn-primary"
                      onClick={async () => {
                        setConfirmSampleLoad(false)
                        await onLoadSampleWardrobe()
                      }}
                    >
                      备份并体验示例
                    </button>
                    <button
                      type="button"
                      className="mw-btn mw-btn-sm"
                      onClick={() => setConfirmSampleLoad(false)}
                    >
                      取消
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mw-verdict-actions" style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    className="mw-btn mw-btn-primary mw-btn-sm"
                    style={{ flex: '1 0 auto' }}
                    onClick={() =>
                      onOpenQuickAddGarment({ defaultCategoryHint: complementaryHint })
                    }
                  >
                    <Plus size={13} /> 添加我的旧衣
                  </button>
                  <button
                    type="button"
                    className="mw-btn mw-btn-sm"
                    onClick={() => void onAdoptCandidateToWardrobe(candidate)}
                  >
                    <Plus size={13} /> {isPivotPreview ? '收入这件平替' : '收入衣橱'}
                  </button>
                  <button
                    type="button"
                    className="mw-btn mw-btn-sm"
                    onClick={() => {
                      if (wardrobe.length > 0 && !sampleSandbox.active && !isDemoWardrobe) {
                        setConfirmSampleLoad(true)
                        return
                      }
                      void onLoadSampleWardrobe()
                    }}
                  >
                    <Sparkles size={13} /> 载入示例衣橱体验
                  </button>
                </div>
              )}
            </section>
          ) : (
            <section className={`mw-panel mw-verdict-panel ${verdictCopy.toneClass}`}>
              <div className="mw-panel-head" style={{ marginBottom: 6 }}>
                <div>
                  <span className="mw-step-kicker">
                    {isDemoActiveResult ? `${demoWardrobeCity}示例衣橱演示 · 非个人衣橱` : '购买建议'}
                  </span>
                  <h2 className="mw-verdict-headline">{verdictCopy.headline}</h2>
                </div>
                {isDemoActiveResult && (
                  <span className="mw-demo-verdict-badge">{demoWardrobeCity}示例衣橱</span>
                )}
              </div>

              <p className="mw-ledger-summary">{ledger.headlineSummaryZh}</p>

              {/* Honest Climate Coverage Wording (Verbatim Gate 0 Format) */}
              <div className="mw-climate-estimate-line">
                按当地气候估算，一年约多 <strong>{ledger.newlyCoveredDays}</strong> 天有合适的衣服穿
                {marginal.rescuedOrphans.length > 0 && (
                  <span className="mw-stat-pill is-sage" style={{ marginLeft: 8 }}>
                    🌿 盘活 <strong>{marginal.rescuedOrphans.length}</strong> 件闲置旧衣
                  </span>
                )}
              </div>

              {annualScopeSummaryText && (
                <p className="mw-annual-scope-note">{annualScopeSummaryText}</p>
              )}

              {/* Paired Existing Clothes — strictly distinguish demo vs personal inside the verdict card */}
              <div className="mw-paired-list-block">
                <div className="mw-paired-list-head">
                  {isDemoActiveResult ? (
                    <>
                      <strong>{demoWardrobeCity}示例衣橱</strong> ·{' '}
                      <strong>{ledger.qualifiedPartnerIds.length}</strong> 件可搭，共{' '}
                      {ledger.qualifiedOutfitCount} 套
                    </>
                  ) : (
                    <>
                      能搭你衣橱里的 <strong>{ledger.qualifiedPartnerIds.length}</strong> 件旧衣（共{' '}
                      {ledger.qualifiedOutfitCount} 套）
                    </>
                  )}
                </div>
                {isDemoActiveResult && (
                  <div style={{ marginTop: 6, marginBottom: 8 }}>
                    <button
                      type="button"
                      className="mw-btn mw-btn-sm mw-btn-primary"
                      onClick={() => onOpenQuickBuilder('catalog')}
                    >
                      <Plus size={12} /> 建立我的衣橱，看看我的结果
                    </button>
                  </div>
                )}
                {ledger.qualifiedOutfitCount > 0 && qualifiedPartnerItems.length > 0 ? (
                  <div className="mw-paired-chips">
                    {qualifiedPartnerItems.map((item) => (
                      <span key={item.id} className="mw-paired-chip">
                        <i
                          className="mw-swatch-dot"
                          style={{ backgroundColor: resolveGarmentHex(item) }}
                        />
                        {item.name}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mw-paired-empty-note">
                    当前气候或衣橱版型条件下暂无保暖且合身的达标成套搭配。
                  </p>
                )}
              </div>

              {/* Clear Substitute Listing When Available (strictly separated from qualified pairings) */}
              {substituteItems.length > 0 && (
                <div className="mw-sub-summary-block">
                  <div className="mw-sub-summary-label">
                    {sceneMatchedSubstitute.meetsCurrentSceneComfort
                      ? '现有旧衣可替代组合：'
                      : '当前气候最接近的旧衣组合（存在保暖或体感缺口）：'}
                  </div>
                  <div className="mw-paired-chips">
                    {substituteItems.map((item) => (
                      <span key={item.id} className="mw-paired-chip is-sub">
                        <i
                          className="mw-swatch-dot"
                          style={{ backgroundColor: resolveGarmentHex(item) }}
                        />
                        {item.name}
                      </span>
                    ))}
                  </div>
                  {sceneMatchedSubstitute.sceneSummaryZh && (
                    <p className="mw-scene-sub-note">{sceneMatchedSubstitute.sceneSummaryZh}</p>
                  )}
                </div>
              )}

              {missingPreferredBottomNotice && (
                <div className="mw-hard-alert-line">
                  <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{missingPreferredBottomNotice}</span>
                </div>
              )}

              {hardConflict && (
                <div className="mw-hard-alert-line">
                  <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{hardConflict}</span>
                </div>
              )}

              {/* Primary & Secondary Actions Strictly Inverted by Verdict */}
              <div className="mw-decision-cta-block">
                {isNoBuyVerdict ? (
                  <>
                    {stagePreviewMode === 'substitute' ? (
                      <button
                        type="button"
                        className="mw-btn mw-btn-primary mw-decision-primary-btn"
                        onClick={() => {
                          onBackToCandidateOutfit()
                          scrollStageIntoViewIfNeeded()
                        }}
                      >
                        <ArrowLeft size={14} /> 切回待购新衣
                      </button>
                    ) : sceneMatchedSubstitute.outfitIds.length > 0 ? (
                      <button
                        type="button"
                        className="mw-btn mw-btn-primary mw-decision-primary-btn"
                        onClick={() => {
                          candidateRerank.markManualSelection()
                          onTrySubstituteOutfit(sceneMatchedSubstitute.outfitIds)
                          scrollStageIntoViewIfNeeded()
                        }}
                      >
                        <span>试穿已有搭配</span>
                        <ArrowRight size={14} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="mw-btn mw-btn-primary mw-decision-primary-btn"
                        onClick={() => {
                          onBackToCandidateOutfit()
                          scrollStageIntoViewIfNeeded()
                        }}
                      >
                        <Sparkles size={14} /> 试穿这件
                      </button>
                    )}

                    <div className="mw-decision-secondary-row">
                      <button
                        type="button"
                        className="mw-btn mw-btn-sm"
                        onClick={() => void onAdoptCandidateToWardrobe(candidate)}
                      >
                        <Plus size={13} /> {isPivotPreview ? '收入这件平替' : '收入衣橱'}
                      </button>
                      {verdict.smartPivot && (
                        <button
                          type="button"
                          className="mw-btn mw-btn-sm mw-btn-sage-outline"
                          onClick={() => {
                            onPreviewPivot(verdict.smartPivot!.candidate)
                            scrollStageIntoViewIfNeeded()
                          }}
                        >
                          <ArrowRightLeft size={12} /> 上身对比平替
                        </button>
                      )}
                      {isPivotPreview && (
                        <button
                          type="button"
                          className="mw-btn mw-btn-sm"
                          onClick={onRestoreOriginal}
                        >
                          <RotateCcw size={12} /> 看原款
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="mw-btn mw-btn-primary mw-decision-primary-btn"
                      onClick={() => {
                        onBackToCandidateOutfit()
                        scrollStageIntoViewIfNeeded()
                      }}
                    >
                      <Sparkles size={14} /> 试穿这件
                    </button>

                    <div className="mw-decision-secondary-row">
                      <button
                        type="button"
                        className="mw-btn mw-btn-sm"
                        onClick={() => void onAdoptCandidateToWardrobe(candidate)}
                      >
                        <Plus size={13} /> {isPivotPreview ? '收入这件平替' : '收入衣橱'}
                      </button>
                      {sceneMatchedSubstitute.outfitIds.length > 0 &&
                        stagePreviewMode === 'candidate' && (
                          <button
                            type="button"
                            className="mw-btn mw-btn-sm"
                            onClick={() => {
                              candidateRerank.markManualSelection()
                              onTrySubstituteOutfit(sceneMatchedSubstitute.outfitIds)
                              scrollStageIntoViewIfNeeded()
                            }}
                          >
                            试穿已有搭配
                          </button>
                        )}
                      {verdict.smartPivot && (
                        <button
                          type="button"
                          className="mw-btn mw-btn-sm mw-btn-sage-outline"
                          onClick={() => {
                            onPreviewPivot(verdict.smartPivot!.candidate)
                            scrollStageIntoViewIfNeeded()
                          }}
                        >
                          <ArrowRightLeft size={12} /> 上身对比平替
                        </button>
                      )}
                      {isPivotPreview && (
                        <button
                          type="button"
                          className="mw-btn mw-btn-sm"
                          onClick={onRestoreOriginal}
                        >
                          <RotateCcw size={12} /> 看原款
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Single Diagnostic Question Card when EVSI is positive */}
              {activeCard && bestEvsi && (
                <div className="mw-question-box" style={{ marginTop: 12 }}>
                  <div className="mw-question-head">
                    <span className="mw-question-title">
                      <HelpCircle size={13} /> 确认 1 项细节
                    </span>
                    {questionOutput && (
                      <span className="mw-latency-tag">
                        <Zap size={10} /> {questionOutput.elapsedMs.toFixed(1)}ms
                      </span>
                    )}
                  </div>
                  <p className="mw-question-prompt">{activeCard.promptZh}</p>
                  <div className="mw-question-options">
                    {activeCard.optionsZh.map((opt, idx) => (
                      <button
                        key={opt}
                        type="button"
                        className="mw-question-opt"
                        onClick={() => handleAnswerQuestion(idx, opt)}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {answeredQuestions.length > 0 && (
                <div className="mw-answered-strip" style={{ marginTop: 10 }}>
                  <CheckCircle2 size={13} />
                  <span>已确认：{answeredQuestions.map((q) => q.answerLabel).join(' · ')}</span>
                </div>
              )}

              {/* Progressive Disclosure: Default-Collapsed "为什么这样建议" (Details + Scores + D3 Topology) */}
              <div className="mw-ledger-collapse" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="mw-accordion-trigger"
                  aria-expanded={showWhyDetails}
                  onClick={() => setShowWhyDetails((v) => !v)}
                >
                  <span>
                    为什么这样建议
                    {verdict.smartPivot ? '（含更优平替与关系图）' : '（含温区明细与关系图）'}
                  </span>
                  {showWhyDetails ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>

                {showWhyDetails && (
                  <div className="mw-ledger-details-body">
                    <div className="mw-ledger-detail-row">
                      <span>全年气候覆盖变化</span>
                      <strong className="mw-mono">
                        买前 {ledger.baselineCoveredDays} 天 → 买后 {ledger.afterCoveredDays} 天
                      </strong>
                    </div>
                    <div className="mw-ledger-detail-row">
                      <span>单品历史气候适穿估算</span>
                      <strong className="mw-mono">约 {ledger.suitableDaysPerYear} 天/年</strong>
                    </div>
                    <div className="mw-ledger-detail-row">
                      <span>与现有衣物功能重复度</span>
                      <strong>{OVERLAP_LABELS[ledger.functionalOverlap]}</strong>
                    </div>
                    <div className="mw-ledger-detail-row">
                      <span>旧衣盘活综合分</span>
                      <strong className="mw-mono">+{(marginal.delta * 100).toFixed(1)}</strong>
                    </div>

                    {(verdict.conflicts.length > 0 || verdict.redundancyHit) && (
                      <div className="mw-plain-reasons" style={{ marginTop: 6, marginBottom: 6 }}>
                        {verdict.conflicts.map((c, idx) => {
                          const isPartialFitLimit =
                            /松量不足|松量风险/.test(c) && ledger.qualifiedOutfitCount > 0 && !hardConflict
                          return (
                            <div key={idx} className="mw-reason-line">
                              <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                              <span>
                                {isPartialFitLimit
                                  ? `与衣橱内偏修身或厚重外套叠穿时受限：${c}（当前推荐搭配已避开）`
                                  : c}
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {verdict.smartPivot && (
                      <div className="mw-pivot-box" style={{ marginTop: 6, marginBottom: 6 }}>
                        <div className="mw-pivot-top">
                          <div className="mw-pivot-art">
                            <GarmentIllustration garment={verdict.smartPivot.candidate} size={54} />
                          </div>
                          <div className="mw-pivot-info">
                            <span className="mw-pivot-badge">更百搭平替</span>
                            <strong>{verdict.smartPivot.candidate.name}</strong>
                            <p>{verdict.smartPivot.reason}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="mw-btn mw-btn-sage mw-btn-sm"
                          style={{ width: '100%' }}
                          onClick={() => {
                            onPreviewPivot(verdict.smartPivot!.candidate)
                            scrollStageIntoViewIfNeeded()
                          }}
                        >
                          <ArrowRightLeft size={13} /> 上身对比平替
                        </button>
                      </div>
                    )}

                    <div className="mw-inline-topology-wrap">
                      <HubTopologyGraph
                        hubGarment={candidate}
                        wardrobe={wardrobe}
                        marginal={marginal}
                        cityProfile={evaluation.cityProfile}
                        constraints={constraints}
                        selectedNodeId={selectedNodeId}
                        onSelectNode={onSelectNode}
                        compact
                        title="旧衣搭配关系图"
                      />
                      <button
                        type="button"
                        className="mw-link-subtle"
                        style={{ alignSelf: 'flex-end', marginTop: 4 }}
                        onClick={onOpenExpertTopology}
                      >
                        展开全屏搭配关系图 →
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        {/* MAIN VISUAL STAGE: Two-Row Zero-Overlap Flow Header + 2.5D Mannequin + Collapsible Rack + Same-Source Outfit Gallery */}
        <div className="mw-studio-stage">
          <OutfitStageCanvas
            candidate={candidate}
            wardrobe={wardrobe}
            marginal={marginal}
            cityProfile={stageCityProfile}
            constraints={constraints}
            activeTrendPack={activeTrendPack}
            equippedIds={equippedIds}
            stagePreviewMode={stagePreviewMode}
            qualifiedOutfitCount={ledger.qualifiedOutfitCount}
            wardrobeCompleteness={ledger.wardrobeCompleteness}
            sceneMatchedSubstitute={sceneMatchedSubstitute}
            missingPreferredBottomNotice={missingPreferredBottomNotice}
            activeSeason={activeSeason}
            isIndoor={isIndoor}
            manualOuterOff={manualOuterOff}
            extremeScenario={extremeScenario}
            savedThermalBias={savedThermalBias}
            sessionThermalBias={sessionThermalBias}
            isPivotPreview={isPivotPreview}
            demoPendingMode={isDemoPending}
            stageCityPreviewNote={stagePreviewCity ? stageCityProfile.city : null}
            onSelectPresetOutfit={(ids, mode) => {
              candidateRerank.markManualSelection()
              onSelectPresetOutfit(ids, mode)
            }}
            onBackToCandidateOutfit={onBackToCandidateOutfit}
            onToggleGarment={(g) => {
              candidateRerank.markManualSelection()
              onToggleGarmentOnStage(g)
            }}
            onChangeSeason={onChangeSeason}
            onChangeIndoor={onChangeIndoor}
            onToggleManualOuterOff={(off) => {
              candidateRerank.markManualSelection()
              onToggleManualOuterOff(off)
            }}
            onChangeExtremeScenario={onChangeExtremeScenario}
            onThermalFeedback={onThermalFeedback}
            onCommitThermalBias={onCommitThermalBias}
            onUndoSessionThermalBias={onUndoSessionThermalBias}
          />

          {!isDemoPending && candidateRankedGallery && (
            <OutfitRecommendationGallery
              title={`「${candidate.name}」整套推荐搭配`}
              subtitle={autoPeel
                ? '暖气房体感按脱外套计算。点含外套的搭配会切回室外试穿全套。'
                : '按繁简、配色、比例与质感排序，点选搭配试穿全套。'}
              outfits={candidateRerank.outfits}
              activeEquippedIds={(autoPeel || manualOuterOff) && layersFor(equippedIds).outer ? [] : equippedIds}
              anchorId={candidate.id}
              anchorBadgeLabel={isPivotPreview ? '平替' : '新衣'}
              bodyPrefs={constraints}
              cloudRerankEnabled={cloudRerankEnabled}
              onToggleCloudRerank={onToggleCloudRerank}
              cloudRerankStatus={candidateRerank.status}
              cloudFallbackReason={candidateRerank.fallbackReason}
              cloudStylistNote={candidateRerank.stylistNote}
              onSelectOutfit={(ids) => {
                candidateRerank.markManualSelection()
                if (autoPeel && layersFor(ids).outer) onChangeIndoor(false)
                onSelectPresetOutfit(ids, 'candidate')
                scrollStageIntoViewIfNeeded()
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
