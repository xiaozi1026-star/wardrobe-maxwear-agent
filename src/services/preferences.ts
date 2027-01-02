import type {
  BottomPreference,
  CanonicalHeightBand,
  SeasonalCityStay,
  ShapeFocus,
  ShapeFocusId,
  StyleCapsuleId,
} from '../engine/index.ts'
import {
  normalizeHeightBand,
  normalizeShapeFocuses,
  STYLE_CAPSULES,
} from '../engine/index.ts'

export interface StoredPersonalPrefs {
  city: string
  stays: SeasonalCityStay[]
  heatingOverride: boolean | null
  thermalBias: -1 | 0 | 1
  styleId: StyleCapsuleId
  bottomPreference: BottomPreference
  heightBand: CanonicalHeightBand
  shapeFocus: ShapeFocus
  shapeFocuses: ShapeFocusId[]
  petiteRedline: boolean
  pearBodyRedline: boolean
  broadShoulderRedline: boolean
}

export const PREFS_STORAGE_KEY = 'maxwear_personal_prefs_v04'

export const DEFAULT_PERSONAL_PREFS: StoredPersonalPrefs = {
  city: '上海',
  stays: [],
  heatingOverride: null,
  thermalBias: 0,
  styleId: 'neutral_all',
  bottomPreference: 'all',
  heightBand: 'unset',
  shapeFocus: 'unset',
  shapeFocuses: [],
  petiteRedline: false,
  pearBodyRedline: false,
  broadShoulderRedline: false,
}

const VALID_STYLE_IDS = new Set<string>(STYLE_CAPSULES.map((s) => s.id))

function sanitizeStays(raw: unknown): SeasonalCityStay[] {
  if (!Array.isArray(raw)) return []
  const result: SeasonalCityStay[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Partial<SeasonalCityStay>
    if (
      typeof obj.city === 'string' &&
      obj.city.trim().length > 0 &&
      (obj.season === 'winter' || obj.season === 'transition' || obj.season === 'summer') &&
      typeof obj.days === 'number' &&
      Number.isFinite(obj.days) &&
      obj.days >= 1
    ) {
      result.push({
        city: obj.city.trim(),
        season: obj.season,
        days: Math.min(183, Math.max(1, Math.round(obj.days))),
      })
    }
    if (result.length >= 3) break
  }
  return result
}

export function normalizeStoredPersonalPrefsPatch(
  base: StoredPersonalPrefs,
  patch: Partial<StoredPersonalPrefs>,
): StoredPersonalPrefs {
  const heightBand =
    patch.heightBand !== undefined ? normalizeHeightBand(patch.heightBand) : base.heightBand

  let shapeFocuses = base.shapeFocuses
  if (patch.shapeFocuses !== undefined) {
    shapeFocuses = normalizeShapeFocuses(patch.shapeFocuses)
  } else if (patch.shapeFocus !== undefined) {
    shapeFocuses =
      patch.shapeFocus === 'unset' ? [] : normalizeShapeFocuses(undefined, patch.shapeFocus)
  }

  return {
    ...base,
    ...patch,
    heightBand,
    shapeFocuses,
    shapeFocus: shapeFocuses[0] ?? 'unset',
  }
}

export function loadStoredPersonalPrefs(): StoredPersonalPrefs {
  try {
    if (typeof localStorage === 'undefined') {
      return { ...DEFAULT_PERSONAL_PREFS, stays: [], shapeFocuses: [] }
    }
    const raw = localStorage.getItem(PREFS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_PERSONAL_PREFS, stays: [], shapeFocuses: [] }
    const parsed = JSON.parse(raw) as Partial<StoredPersonalPrefs> & {
      heightBand?: unknown
      shapeFocus?: unknown
      shapeFocuses?: unknown
    }
    const thermalBias: -1 | 0 | 1 =
      parsed.thermalBias === -1 || parsed.thermalBias === 1 ? parsed.thermalBias : 0
    const styleId: StyleCapsuleId =
      typeof parsed.styleId === 'string' && VALID_STYLE_IDS.has(parsed.styleId)
        ? (parsed.styleId as StyleCapsuleId)
        : 'neutral_all'
    const bottomPreference: BottomPreference =
      parsed.bottomPreference === 'pants_only' || parsed.bottomPreference === 'skirts_only'
        ? parsed.bottomPreference
        : 'all'
    const heatingOverride: boolean | null =
      typeof parsed.heatingOverride === 'boolean' ? parsed.heatingOverride : null
    const heightBand = normalizeHeightBand(parsed.heightBand)
    const shapeFocuses = normalizeShapeFocuses(parsed.shapeFocuses, parsed.shapeFocus)
    const shapeFocus: ShapeFocus = shapeFocuses[0] ?? 'unset'

    return {
      city: typeof parsed.city === 'string' && parsed.city.trim() ? parsed.city.trim() : '上海',
      stays: sanitizeStays(parsed.stays),
      heatingOverride,
      thermalBias,
      styleId,
      bottomPreference,
      heightBand,
      shapeFocus,
      shapeFocuses,
      petiteRedline: Boolean(parsed.petiteRedline),
      pearBodyRedline: Boolean(parsed.pearBodyRedline),
      broadShoulderRedline: Boolean(parsed.broadShoulderRedline),
    }
  } catch {
    return { ...DEFAULT_PERSONAL_PREFS, stays: [], shapeFocuses: [] }
  }
}

export function saveStoredPersonalPrefs(prefs: StoredPersonalPrefs): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Ignore storage quota/private mode errors
  }
}

export function resetStoredPersonalPrefs(): StoredPersonalPrefs {
  const fresh: StoredPersonalPrefs = { ...DEFAULT_PERSONAL_PREFS, stays: [], shapeFocuses: [] }
  saveStoredPersonalPrefs(fresh)
  return fresh
}
