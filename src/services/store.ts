import { create } from 'zustand'
import type { FiveDimGarment, LocalTrendPack } from '../engine/types.ts'
import {
  PERSONA_PRESETS,
  type ExtendedFiveDimGarment,
  type ExtremeScenario,
  type QuestionPlanOutput,
  type SeasonKey,
} from '../engine/index.ts'
import type { GatewayHealthSnapshot } from './aiClient.ts'
import {
  DEFAULT_PERSONAL_PREFS,
  loadStoredPersonalPrefs,
  normalizeStoredPersonalPrefsPatch,
  resetStoredPersonalPrefs,
  saveStoredPersonalPrefs,
  type StoredPersonalPrefs,
} from './preferences.ts'

export type MainNavTab = 'fitting' | 'wardrobe' | 'gaps'
export type ExpertDrawerTab = 'topology' | 'trend' | 'benchmark'
export type TopologyTargetMode = 'candidate' | 'anchor' | 'trend'
export type ViewportPreviewMode = 'desktop' | 'mobile'
export type StagePreviewMode = 'candidate' | 'substitute' | 'emergency'

export interface AnsweredQuestionRecord {
  id: string
  promptZh: string
  answerLabel: string
}

export interface PhotoModelingSummary {
  thumbUrl: string
  primaryHex: string
  aspectRatio: number
  summaryText: string
}

export interface ToastNotice {
  id: number
  tone: 'info' | 'success' | 'warn'
  text: string
}

export interface AdoptedGarmentNotice {
  garmentName: string
  totalPersonalCount: number
  restoredFromSandbox: boolean
}

export const CLOUD_RERANK_STORAGE_KEY = 'maxwear_cloud_rerank_opt_in_v090'

function loadCloudRerankOptIn(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false
    return localStorage.getItem(CLOUD_RERANK_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function saveCloudRerankOptIn(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(CLOUD_RERANK_STORAGE_KEY, enabled ? '1' : '0')
  } catch {
    // Ignore storage restriction
  }
}

interface MaxWearUiState {
  activeTab: MainNavTab
  viewportMode: ViewportPreviewMode
  preferencesOpen: boolean
  expertDrawerOpen: boolean
  expertTab: ExpertDrawerTab
  topologyTarget: TopologyTargetMode

  personalPrefs: StoredPersonalPrefs
  cloudRerankEnabled: boolean
  sessionThermalBias: -1 | 0 | 1 | null
  customTrendPack: LocalTrendPack | null

  hasSelectedCandidate: boolean
  adoptedNotice: AdoptedGarmentNotice | null
  candidate: FiveDimGarment
  originalCandidateBackup: FiveDimGarment | null
  candidateInputText: string
  parseNotice: string
  photoModeling: PhotoModelingSummary | null

  equippedIds: string[]
  stagePreviewMode: StagePreviewMode
  stagePreviewCity: string | null
  activeSeason: SeasonKey
  isIndoor: boolean
  manualOuterOff: boolean
  extremeScenario: ExtremeScenario

  selectedNodeId: string | null
  questionOutput: QuestionPlanOutput | null
  questionLoading: boolean
  answeredQuestions: AnsweredQuestionRecord[]
  wardrobeRev: number
  posteriorRev: number
  contextRev: number
  gatewayHealth: GatewayHealthSnapshot | null
  toast: ToastNotice | null

  setActiveTab: (tab: MainNavTab) => void
  setViewportMode: (mode: ViewportPreviewMode) => void
  setPreferencesOpen: (open: boolean) => void
  setExpertDrawerOpen: (open: boolean, tab?: ExpertDrawerTab) => void
  setExpertTab: (tab: ExpertDrawerTab) => void
  setTopologyTarget: (target: TopologyTargetMode) => void

  updatePersonalPrefs: (patch: Partial<StoredPersonalPrefs>) => void
  setCloudRerankEnabled: (enabled: boolean) => void
  restorePersonalPrefsSnapshot: (snapshot: StoredPersonalPrefs) => void
  resetAllPrefsToDefault: () => void
  setSessionThermalBias: (bias: -1 | 0 | 1 | null) => void
  commitSessionThermalBias: () => void
  setCustomTrendPack: (pack: LocalTrendPack | null) => void

  setHasSelectedCandidate: (selected: boolean) => void
  setAdoptedNotice: (notice: AdoptedGarmentNotice | null) => void
  setCandidate: (candidate: FiveDimGarment, resetQuestions?: boolean, clearPivotBackup?: boolean) => void
  patchCandidate: (patch: Partial<ExtendedFiveDimGarment>, bumpPosterior?: boolean) => void
  previewPivotCandidate: (pivotGarment: FiveDimGarment) => void
  restoreOriginalCandidate: () => void
  setCandidateInputText: (text: string) => void
  setParseNotice: (notice: string) => void
  setPhotoModeling: (summary: PhotoModelingSummary | null) => void

  setEquippedIds: (ids: readonly string[], mode?: StagePreviewMode) => void
  setStagePreviewMode: (mode: StagePreviewMode) => void
  setStagePreviewCity: (city: string | null) => void
  setActiveSeason: (season: SeasonKey) => void
  setIsIndoor: (indoor: boolean) => void
  setManualOuterOff: (off: boolean) => void
  setExtremeScenario: (scenario: ExtremeScenario) => void

  setSelectedNodeId: (id: string | null) => void
  setQuestionOutput: (output: QuestionPlanOutput | null, loading?: boolean) => void
  setQuestionLoading: (loading: boolean) => void
  recordAnsweredQuestion: (record: AnsweredQuestionRecord) => void
  bumpWardrobeRev: () => void
  bumpContextRev: () => void
  setGatewayHealth: (health: GatewayHealthSnapshot) => void
  pushToast: (tone: ToastNotice['tone'], text: string) => void
  clearToast: () => void
}

const initialCandidate: FiveDimGarment = PERSONA_PRESETS[0]?.sampleCandidate ?? {
  id: 'cand_init_1',
  family: 'corduroy_jacket',
  name: '焦糖灯芯绒短夹克',
  roles: ['outer'],
  color: 'camel_brown',
  colorHex: '#A6754B',
  length: 'cropped',
  fit: 'regular',
  texture: 'balanced',
  thickness: 'medium',
  confidence: { color: 0.9, length: 0.72, fit: 0.62, texture: 0.75, thickness: 0.64 },
  source: 'ocr',
  priceCny: 369,
}

export const useMaxWearStore = create<MaxWearUiState>((set) => ({
  activeTab: 'fitting',
  viewportMode: 'desktop',
  preferencesOpen: false,
  expertDrawerOpen: false,
  expertTab: 'topology',
  topologyTarget: 'candidate',

  personalPrefs: loadStoredPersonalPrefs(),
  cloudRerankEnabled: loadCloudRerankOptIn(),
  sessionThermalBias: null,
  customTrendPack: null,

  hasSelectedCandidate: false,
  adoptedNotice: null,
  candidate: initialCandidate,
  originalCandidateBackup: null,
  candidateInputText: '',
  parseNotice: '',
  photoModeling: null,

  equippedIds: [],
  stagePreviewMode: 'candidate',
  stagePreviewCity: null,
  activeSeason: 'winter',
  isIndoor: false,
  manualOuterOff: false,
  extremeScenario: 'none',

  selectedNodeId: null,
  questionOutput: null,
  questionLoading: false,
  answeredQuestions: [],
  wardrobeRev: 1,
  posteriorRev: 1,
  contextRev: 1,
  gatewayHealth: null,
  toast: null,

  setActiveTab: (activeTab) => set({ activeTab }),
  setViewportMode: (viewportMode) => set({ viewportMode }),
  setPreferencesOpen: (preferencesOpen) => set({ preferencesOpen }),
  setExpertDrawerOpen: (expertDrawerOpen, tab) =>
    set((s) => ({
      expertDrawerOpen,
      expertTab: tab ?? s.expertTab,
    })),
  setExpertTab: (expertTab) => set({ expertTab }),
  setTopologyTarget: (topologyTarget) => set({ topologyTarget, selectedNodeId: null }),

  updatePersonalPrefs: (patch) =>
    set((s) => {
      const next: StoredPersonalPrefs = normalizeStoredPersonalPrefsPatch(s.personalPrefs, patch)
      saveStoredPersonalPrefs(next)
      // When user explicitly selects a built-in style, clear any custom override pack
      const nextCustomPack = patch.styleId !== undefined ? null : s.customTrendPack
      // If user explicitly saves long-term thermalBias, clear session temporary override
      const nextSessionBias = patch.thermalBias !== undefined ? null : s.sessionThermalBias
      // Clear stagePreviewCity if primary city changed or previewed stay was removed
      const validCities = new Set([next.city, ...next.stays.map((st) => st.city)])
      const nextPreviewCity =
        s.stagePreviewCity && validCities.has(s.stagePreviewCity) ? s.stagePreviewCity : null
      return {
        personalPrefs: next,
        customTrendPack: nextCustomPack,
        sessionThermalBias: nextSessionBias,
        stagePreviewCity: nextPreviewCity,
        contextRev: s.contextRev + 1,
      }
    }),

  setCloudRerankEnabled: (cloudRerankEnabled) => {
    saveCloudRerankOptIn(cloudRerankEnabled)
    set({ cloudRerankEnabled })
  },

  restorePersonalPrefsSnapshot: (snapshot) =>
    set((s) => {
      const next: StoredPersonalPrefs = normalizeStoredPersonalPrefsPatch(DEFAULT_PERSONAL_PREFS, {
        ...snapshot,
        stays: snapshot.stays.map((st) => ({ ...st })),
      })
      saveStoredPersonalPrefs(next)
      return {
        personalPrefs: next,
        sessionThermalBias: null,
        customTrendPack: null,
        extremeScenario: 'none',
        contextRev: s.contextRev + 1,
      }
    }),

  resetAllPrefsToDefault: () =>
    set((s) => {
      const fresh = resetStoredPersonalPrefs()
      return {
        personalPrefs: fresh,
        sessionThermalBias: null,
        customTrendPack: null,
        extremeScenario: 'none',
        contextRev: s.contextRev + 1,
      }
    }),

  setSessionThermalBias: (sessionThermalBias) =>
    set({
      sessionThermalBias,
    }),

  commitSessionThermalBias: () =>
    set((s) => {
      if (s.sessionThermalBias === null) return s
      const next: StoredPersonalPrefs = {
        ...s.personalPrefs,
        thermalBias: s.sessionThermalBias,
      }
      saveStoredPersonalPrefs(next)
      return {
        personalPrefs: next,
        sessionThermalBias: null,
        contextRev: s.contextRev + 1,
      }
    }),

  setCustomTrendPack: (customTrendPack) =>
    set((s) => ({
      customTrendPack,
      contextRev: s.contextRev + 1,
    })),

  setHasSelectedCandidate: (hasSelectedCandidate) => set({ hasSelectedCandidate }),
  setAdoptedNotice: (adoptedNotice) => set({ adoptedNotice }),

  setCandidate: (candidate, resetQuestions = true, clearPivotBackup = true) =>
    set((s) => ({
      hasSelectedCandidate: true,
      adoptedNotice: null,
      candidate,
      originalCandidateBackup: clearPivotBackup ? null : s.originalCandidateBackup,
      selectedNodeId: null,
      stagePreviewMode: 'candidate',
      manualOuterOff: false,
      posteriorRev: s.posteriorRev + 1,
      answeredQuestions: resetQuestions ? [] : s.answeredQuestions,
    })),

  patchCandidate: (patch, bumpPosterior = true) =>
    set((s) => ({
      candidate: { ...s.candidate, ...patch },
      posteriorRev: bumpPosterior ? s.posteriorRev + 1 : s.posteriorRev,
    })),

  previewPivotCandidate: (pivotGarment) =>
    set((s) => ({
      hasSelectedCandidate: true,
      adoptedNotice: null,
      originalCandidateBackup: s.originalCandidateBackup ?? s.candidate,
      candidate: { ...pivotGarment, id: `pivot_${Date.now()}` },
      candidateInputText: pivotGarment.name,
      selectedNodeId: null,
      stagePreviewMode: 'candidate',
      manualOuterOff: false,
      posteriorRev: s.posteriorRev + 1,
      answeredQuestions: [],
    })),

  restoreOriginalCandidate: () =>
    set((s) => {
      if (!s.originalCandidateBackup) return s
      return {
        candidate: s.originalCandidateBackup,
        originalCandidateBackup: null,
        candidateInputText: s.originalCandidateBackup.name,
        selectedNodeId: null,
        stagePreviewMode: 'candidate',
        manualOuterOff: false,
        posteriorRev: s.posteriorRev + 1,
        answeredQuestions: [],
      }
    }),

  setCandidateInputText: (candidateInputText) => set({ candidateInputText }),
  setParseNotice: (parseNotice) => set({ parseNotice }),
  setPhotoModeling: (photoModeling) => set({ photoModeling }),

  setEquippedIds: (ids, mode) =>
    set((s) => ({
      equippedIds: [...ids],
      stagePreviewMode: mode ?? s.stagePreviewMode,
    })),
  setStagePreviewMode: (stagePreviewMode) => set({ stagePreviewMode }),
  setStagePreviewCity: (stagePreviewCity) => set({ stagePreviewCity }),
  setActiveSeason: (activeSeason) =>
    set({ activeSeason, manualOuterOff: false, extremeScenario: 'none' }),
  setIsIndoor: (isIndoor) => set({ isIndoor, manualOuterOff: false }),
  setManualOuterOff: (manualOuterOff) => set({ manualOuterOff }),
  setExtremeScenario: (extremeScenario) => set({ extremeScenario }),

  setSelectedNodeId: (selectedNodeId) => set({ selectedNodeId }),
  setQuestionOutput: (questionOutput, loading = false) =>
    set({ questionOutput, questionLoading: loading }),
  setQuestionLoading: (questionLoading) => set({ questionLoading }),
  recordAnsweredQuestion: (record) =>
    set((s) => ({
      answeredQuestions: [...s.answeredQuestions.filter((q) => q.id !== record.id), record],
    })),
  bumpWardrobeRev: () => set((s) => ({ wardrobeRev: s.wardrobeRev + 1 })),
  bumpContextRev: () => set((s) => ({ contextRev: s.contextRev + 1 })),
  setGatewayHealth: (gatewayHealth) => set({ gatewayHealth }),
  pushToast: (tone, text) => set({ toast: { id: Date.now(), tone, text } }),
  clearToast: () => set({ toast: null }),
}))
