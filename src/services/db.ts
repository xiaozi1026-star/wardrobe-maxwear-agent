import Dexie, { type Table } from 'dexie'
import { z } from 'zod'
import type {
  FiveDimGarment,
  LocalTrendPack,
  UserConstraints,
} from '../engine/types.ts'
import {
  DEFAULT_TREND_PACKS,
  getDefaultTrendPack,
  PERSONA_PRESETS,
} from '../engine/index.ts'
import {
  loadStoredPersonalPrefs,
  saveStoredPersonalPrefs,
  type StoredPersonalPrefs,
} from './preferences.ts'

function clonePersonalPrefs(prefs: StoredPersonalPrefs): StoredPersonalPrefs {
  return {
    ...prefs,
    stays: prefs.stays.map((s) => ({ ...s })),
  }
}

export interface AppSettingsRecord {
  id: 'active'
  activePersonaId: string
  constraints: UserConstraints
  activeTrendPackId: string
  updatedAt: string
}

export interface WardrobeSandboxBackupRecord {
  id: 'user_original'
  garments: FiveDimGarment[]
  wasEmpty: boolean
  personalPrefsSnapshot?: StoredPersonalPrefs
  activePersonaId?: string
  settingsSnapshot?: AppSettingsRecord | null
  createdAt: string
}

export interface SampleSandboxStatus {
  active: boolean
  backupCount: number
  createdAt: string | null
}

export type WardrobeOwnership = 'demo_default' | 'personal'

export interface UpsertPersonalGarmentResult {
  savedId: string
  totalCount: number
  restoredPrefs: StoredPersonalPrefs | null
  exitedSandbox: boolean
  clearedDemo: boolean
}

export interface BulkUpsertPersonalGarmentsResult {
  savedIds: string[]
  addedCount: number
  totalCount: number
  restoredPrefs: StoredPersonalPrefs | null
  exitedSandbox: boolean
  clearedDemo: boolean
}

class MaxWearDatabase extends Dexie {
  garments!: Table<FiveDimGarment, string>
  settings!: Table<AppSettingsRecord, string>
  trendPacks!: Table<LocalTrendPack, string>
  sandboxBackups!: Table<WardrobeSandboxBackupRecord, string>

  constructor() {
    super('maxwear_capsule_hub_v1')
    this.version(1).stores({
      garments: 'id, family, name, color, source',
      settings: 'id',
      trendPacks: 'id, region, season',
    })
    this.version(2).stores({
      garments: 'id, family, name, color, source',
      settings: 'id',
      trendPacks: 'id, region, season',
      sandboxBackups: 'id',
    })
  }
}

export const db = new MaxWearDatabase()

export const DEPRECATED_LEGACY_TREND_REGIONS: ReadonlySet<string> = new Set([
  '京津东北',
  '沪杭江南',
  '广深华南',
  '川渝云贵',
  '西北',
])

const DEFAULT_TREND_ID_SET: ReadonlySet<string> = new Set(DEFAULT_TREND_PACKS.map((p) => p.id))
const BUILT_IN_PRESET_ID_SET: ReadonlySet<string> = new Set(
  PERSONA_PRESETS.flatMap((p) => p.wardrobe.map((g) => g.id)),
)
const V03_CALIBRATION_FLAG = 'mw_seed_v03_calibrated'
const V05_COLOR_CALIBRATION_FLAG = 'mw_seed_v05_color_calibrated'
export const INTENTIONALLY_EMPTY_WARDROBE_FLAG = 'mw_wardrobe_intentionally_empty'
export const SAMPLE_SANDBOX_ACTIVE_KEY = 'mw_sample_sandbox_active_v04'
export const WARDROBE_OWNERSHIP_KEY = 'mw_wardrobe_ownership'

function readRawWardrobeOwnership(): WardrobeOwnership | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(WARDROBE_OWNERSHIP_KEY)
    if (raw === 'demo_default' || raw === 'personal') return raw
    return null
  } catch {
    return null
  }
}

export function writeWardrobeOwnership(ownership: WardrobeOwnership): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(WARDROBE_OWNERSHIP_KEY, ownership)
  } catch {
    // Ignore storage restriction
  }
}

export function readWardrobeOwnership(): WardrobeOwnership {
  const raw = readRawWardrobeOwnership()
  if (raw) return raw
  if (isWardrobeIntentionallyEmpty()) return 'personal'
  return 'demo_default'
}

export function resolveEffectiveWardrobeOwnership(
  garments: readonly FiveDimGarment[],
  inSandbox: boolean,
): WardrobeOwnership {
  if (inSandbox) return 'personal'
  const raw = readRawWardrobeOwnership()
  if (raw) return raw
  if (isWardrobeIntentionallyEmpty() || garments.length === 0) return 'personal'
  if (garments.some((g) => !BUILT_IN_PRESET_ID_SET.has(g.id))) return 'personal'
  return 'demo_default'
}

export function readSampleSandboxStatus(): SampleSandboxStatus {
  try {
    if (typeof localStorage === 'undefined') {
      return { active: false, backupCount: 0, createdAt: null }
    }
    const raw = localStorage.getItem(SAMPLE_SANDBOX_ACTIVE_KEY)
    if (!raw) return { active: false, backupCount: 0, createdAt: null }
    const parsed = JSON.parse(raw) as Partial<SampleSandboxStatus>
    if (parsed && parsed.active === true && typeof parsed.backupCount === 'number') {
      return {
        active: true,
        backupCount: Math.max(0, Math.floor(parsed.backupCount)),
        createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : null,
      }
    }
    return { active: false, backupCount: 0, createdAt: null }
  } catch {
    return { active: false, backupCount: 0, createdAt: null }
  }
}

function writeSampleSandboxStatus(status: SampleSandboxStatus | null): void {
  try {
    if (typeof localStorage === 'undefined') return
    if (!status || !status.active) {
      localStorage.removeItem(SAMPLE_SANDBOX_ACTIVE_KEY)
    } else {
      localStorage.setItem(SAMPLE_SANDBOX_ACTIVE_KEY, JSON.stringify(status))
    }
  } catch {
    // Ignore storage restriction
  }
}

export function isWardrobeIntentionallyEmpty(): boolean {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(INTENTIONALLY_EMPTY_WARDROBE_FLAG) === '1'
    )
  } catch {
    return false
  }
}

function setWardrobeIntentionallyEmpty(empty: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return
    if (empty) {
      localStorage.setItem(INTENTIONALLY_EMPTY_WARDROBE_FLAG, '1')
    } else {
      localStorage.removeItem(INTENTIONALLY_EMPTY_WARDROBE_FLAG)
    }
  } catch {
    // Ignore storage restriction
  }
}

export function isDeprecatedLegacyTrendPack(pack: Pick<LocalTrendPack, 'id' | 'region'>): boolean {
  if (DEFAULT_TREND_ID_SET.has(pack.id)) return false
  if (DEPRECATED_LEGACY_TREND_REGIONS.has(pack.region)) return true
  // Preserve user-compiled custom packs (`trend_custom_*` / `local-*`), prune unknown old built-ins
  return !pack.id.startsWith('trend_custom_') && !pack.id.startsWith('local-')
}

let seedPromise: Promise<void> | null = null

export function ensureDatabaseSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = (async () => {
      const [existingGarments, settingsRow, existingTrends] = await Promise.all([
        db.garments.toArray(),
        db.settings.get('active'),
        db.trendPacks.toArray(),
      ])

      const defaultPersona = PERSONA_PRESETS[0]

      // 1. Prune legacy v0.1/v0.2 built-in trend packs and upsert all 8 v0.3 authoritative packs
      const deprecatedIds = existingTrends
        .filter((p) => isDeprecatedLegacyTrendPack(p))
        .map((p) => p.id)

      if (deprecatedIds.length > 0) {
        await db.trendPacks.bulkDelete(deprecatedIds)
      }
      if (DEFAULT_TREND_PACKS.length > 0) {
        await db.trendPacks.bulkPut([...DEFAULT_TREND_PACKS])
      }

      // 2. Seed initial wardrobe (ONLY if user has NOT intentionally cleared wardrobe)
      if (existingGarments.length === 0 && defaultPersona) {
        if (!isWardrobeIntentionallyEmpty()) {
          await db.garments.bulkPut([...defaultPersona.wardrobe])
          writeWardrobeOwnership('demo_default')
        } else {
          writeWardrobeOwnership('personal')
        }
      } else {
        const builtInPresetMap = new Map<string, FiveDimGarment>()
        for (const preset of PERSONA_PRESETS) {
          for (const item of preset.wardrobe) {
            builtInPresetMap.set(item.id, item)
          }
        }

        let currentGarments = existingGarments
        if (readRawWardrobeOwnership() === null) {
          const hasAnyPersonal = currentGarments.some((g) => !builtInPresetMap.has(g.id))
          writeWardrobeOwnership(hasAnyPersonal ? 'personal' : 'demo_default')
        }
        let alreadyCalibratedV03 = false
        try {
          alreadyCalibratedV03 =
            typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(V03_CALIBRATION_FLAG))
        } catch {
          alreadyCalibratedV03 = false
        }

        if (!alreadyCalibratedV03) {
          const refreshedBuiltIns: FiveDimGarment[] = []
          for (const owned of currentGarments) {
            const calibrated = builtInPresetMap.get(owned.id)
            if (calibrated) {
              refreshedBuiltIns.push({
                ...calibrated,
                imageThumb: owned.imageThumb ?? calibrated.imageThumb,
              })
            }
          }
          if (refreshedBuiltIns.length > 0) {
            await db.garments.bulkPut(refreshedBuiltIns)
            currentGarments = await db.garments.toArray()
          }
          try {
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem(V03_CALIBRATION_FLAG, '1')
            }
          } catch {
            // Ignore private mode storage restriction
          }
        }

        // v0.5.0 self-heal: refresh color & colorHex for built-in preset garments without custom user photos
        let alreadyCalibratedV05 = false
        try {
          alreadyCalibratedV05 =
            typeof localStorage !== 'undefined' &&
            Boolean(localStorage.getItem(V05_COLOR_CALIBRATION_FLAG))
        } catch {
          alreadyCalibratedV05 = false
        }

        if (!alreadyCalibratedV05) {
          const colorRefreshed: FiveDimGarment[] = []
          for (const owned of currentGarments) {
            if (owned.imageThumb) continue
            const calibrated = builtInPresetMap.get(owned.id)
            if (
              calibrated &&
              (owned.color !== calibrated.color || owned.colorHex !== calibrated.colorHex)
            ) {
              colorRefreshed.push({
                ...owned,
                color: calibrated.color,
                colorHex: calibrated.colorHex,
              })
            }
          }
          if (colorRefreshed.length > 0) {
            await db.garments.bulkPut(colorRefreshed)
          }
          try {
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem(V05_COLOR_CALIBRATION_FLAG, '1')
            }
          } catch {
            // Ignore private mode storage restriction
          }
        }
      }

      // 3. Seed or auto-heal active settings if activeTrendPackId pointed to a pruned legacy pack
      const validTrendIds = new Set([
        ...DEFAULT_TREND_ID_SET,
        ...existingTrends.filter((p) => !isDeprecatedLegacyTrendPack(p)).map((p) => p.id),
      ])

      if (!settingsRow && defaultPersona) {
        const defaultPack = getDefaultTrendPack(defaultPersona.city)
        await db.settings.put({
          id: 'active',
          activePersonaId: defaultPersona.id,
          constraints: { ...defaultPersona.constraints },
          activeTrendPackId: defaultPack.id,
          updatedAt: new Date().toISOString(),
        })
      } else if (settingsRow && !validTrendIds.has(settingsRow.activeTrendPackId)) {
        const healedPack = getDefaultTrendPack(settingsRow.constraints.city)
        await db.settings.put({
          ...settingsRow,
          activeTrendPackId: healedPack.id,
          updatedAt: new Date().toISOString(),
        })
      }

      // 4. Synchronize sample-sandbox indicator from IndexedDB source-of-truth backup
      const existingBackup = await db.sandboxBackups.get('user_original')
      if (existingBackup) {
        writeWardrobeOwnership('personal')
        writeSampleSandboxStatus({
          active: true,
          backupCount: existingBackup.garments.length,
          createdAt: existingBackup.createdAt,
        })
      } else {
        writeSampleSandboxStatus(null)
      }
    })()
  }
  return seedPromise
}

/**
 * Safely enter sample wardrobe experience mode.
 * If NOT already in sandbox mode, snapshots the user's real wardrobe, full personalPrefs,
 * and active settings into IndexedDB (`sandboxBackups.user_original`) before loading the sample preset.
 * If ALREADY in sandbox mode, switches sample presets WITHOUT overwriting the stored user backup!
 */
export async function enterSampleWardrobeSandbox(
  personaId?: string,
  currentPersonalPrefs?: StoredPersonalPrefs,
): Promise<{
  sampleCandidate: FiveDimGarment
  backupCount: number
  alreadyInSandbox: boolean
  switchedDemoOnly: boolean
} | null> {
  const currentSettings = await db.settings.get('active')
  const targetId = personaId ?? currentSettings?.activePersonaId ?? PERSONA_PRESETS[0]?.id
  const preset = PERSONA_PRESETS.find((p) => p.id === targetId) ?? PERSONA_PRESETS[0]
  if (!preset) return null
  const pack = getDefaultTrendPack(preset.city)

  let backupCount = 0
  let alreadyInSandbox = false
  let switchedDemoOnly = false
  let createdAt = new Date().toISOString()

  await db.transaction(
    'rw',
    db.garments,
    db.settings,
    db.trendPacks,
    db.sandboxBackups,
    async () => {
      const existingBackup = await db.sandboxBackups.get('user_original')
      if (existingBackup) {
        alreadyInSandbox = true
        backupCount = existingBackup.garments.length
        createdAt = existingBackup.createdAt
      } else {
        const currentGarments = await db.garments.toArray()
        const effectiveOwnership = resolveEffectiveWardrobeOwnership(currentGarments, false)
        if (effectiveOwnership === 'demo_default') {
          // User has no personal wardrobe yet — switch demo preset cleanly without
          // creating a bogus backup of fictional demo garments.
          switchedDemoOnly = true
        } else {
          const prefsToBackup = clonePersonalPrefs(
            currentPersonalPrefs ?? loadStoredPersonalPrefs(),
          )
          const settingsSnapshot: AppSettingsRecord | null = currentSettings
            ? {
                ...currentSettings,
                constraints: {
                  ...currentSettings.constraints,
                  blacklistColors: [...currentSettings.constraints.blacklistColors],
                  blacklistTextures: [...currentSettings.constraints.blacklistTextures],
                },
              }
            : null
          backupCount = currentGarments.length
          await db.sandboxBackups.put({
            id: 'user_original',
            garments: currentGarments,
            wasEmpty: currentGarments.length === 0,
            personalPrefsSnapshot: prefsToBackup,
            activePersonaId: currentSettings?.activePersonaId ?? PERSONA_PRESETS[0]?.id ?? 'default',
            settingsSnapshot,
            createdAt,
          })
        }
      }

      await db.garments.clear()
      await db.garments.bulkPut([...preset.wardrobe])

      const existingPack = await db.trendPacks.get(pack.id)
      if (!existingPack) {
        await db.trendPacks.put(pack)
      }
      await db.settings.put({
        id: 'active',
        activePersonaId: preset.id,
        constraints: { ...preset.constraints },
        activeTrendPackId: pack.id,
        updatedAt: new Date().toISOString(),
      })
    },
  )

  setWardrobeIntentionallyEmpty(false)
  if (switchedDemoOnly) {
    writeWardrobeOwnership('demo_default')
    writeSampleSandboxStatus(null)
  } else {
    writeWardrobeOwnership('personal')
    writeSampleSandboxStatus({ active: true, backupCount, createdAt })
  }

  return {
    sampleCandidate: preset.sampleCandidate,
    backupCount,
    alreadyInSandbox,
    switchedDemoOnly,
  }
}

/**
 * Exit sample wardrobe experience mode and restore the user's original backed-up wardrobe,
 * full personal preferences (city, stays, heating, thermalBias, styleId, bottomPreference, redlines),
 * and activePersonaId 100% verbatim.
 */
export async function exitSampleWardrobeSandbox(): Promise<{
  restoredCount: number
  hadBackup: boolean
  restoredPrefs: StoredPersonalPrefs | null
  restoredPersonaId: string | null
}> {
  let restoredCount = 0
  let hadBackup = false
  let restoredPrefs: StoredPersonalPrefs | null = null
  let restoredPersonaId: string | null = null

  await db.transaction('rw', db.garments, db.settings, db.sandboxBackups, async () => {
    const backup = await db.sandboxBackups.get('user_original')
    if (!backup) return
    hadBackup = true
    restoredCount = backup.garments.length
    restoredPrefs = backup.personalPrefsSnapshot
      ? clonePersonalPrefs(backup.personalPrefsSnapshot)
      : null
    restoredPersonaId = backup.activePersonaId ?? backup.settingsSnapshot?.activePersonaId ?? null

    await db.garments.clear()
    if (backup.garments.length > 0) {
      await db.garments.bulkPut(backup.garments)
    }

    if (backup.settingsSnapshot) {
      await db.settings.put({
        ...backup.settingsSnapshot,
        updatedAt: new Date().toISOString(),
      })
    } else if (restoredPersonaId) {
      const current = await db.settings.get('active')
      if (current) {
        await db.settings.put({
          ...current,
          activePersonaId: restoredPersonaId,
          updatedAt: new Date().toISOString(),
        })
      }
    }

    await db.sandboxBackups.delete('user_original')
  })

  if (hadBackup) {
    setWardrobeIntentionallyEmpty(restoredCount === 0)
    writeWardrobeOwnership('personal')
    if (restoredPrefs) {
      saveStoredPersonalPrefs(restoredPrefs)
    }
  }
  writeSampleSandboxStatus(null)
  return { restoredCount, hadBackup, restoredPrefs, restoredPersonaId }
}

export async function switchPersonaPreset(personaId: string): Promise<FiveDimGarment | null> {
  const res = await enterSampleWardrobeSandbox(personaId)
  return res?.sampleCandidate ?? null
}

export function createUniquePersonalGarmentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `personal_${crypto.randomUUID()}`
  }
  return `personal_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Atomically write a user-owned garment to the personal wardrobe while enforcing
 * strict physical isolation from fictional demo garments:
 * 1) If in sample sandbox (`sandboxBackups.user_original` exists): atomically restore
 *    the user's backed-up wardrobe & settings, delete the backup, and write ONLY this garment.
 * 2) If in initial demo-default state (`demo_default`): atomically clear all fictional demo
 *    garments first, write ONLY this garment, and switch ownership to `personal`.
 * 3) If already in `personal` state: write this garment alongside existing personal garments.
 *
 * When `options.forceNewId` is true (used by "+ 收入衣橱"), always mints a brand-new unique
 * personal record ID and guarantees zero primary-key collision with any existing garment.
 */
async function preparePersonalWriteScopeInTx(): Promise<{
  restoredPrefs: StoredPersonalPrefs | null
  exitedSandbox: boolean
  clearedDemo: boolean
}> {
  const backup = await db.sandboxBackups.get('user_original')
  if (backup) {
    const restoredPrefs = backup.personalPrefsSnapshot
      ? clonePersonalPrefs(backup.personalPrefsSnapshot)
      : null
    const restoredPersonaId =
      backup.activePersonaId ?? backup.settingsSnapshot?.activePersonaId ?? null
    await db.garments.clear()
    if (backup.garments.length > 0) await db.garments.bulkPut(backup.garments)
    if (backup.settingsSnapshot) {
      await db.settings.put({ ...backup.settingsSnapshot, updatedAt: new Date().toISOString() })
    } else if (restoredPersonaId) {
      const current = await db.settings.get('active')
      if (current) {
        await db.settings.put({ ...current, activePersonaId: restoredPersonaId, updatedAt: new Date().toISOString() })
      }
    }
    await db.sandboxBackups.delete('user_original')
    return { restoredPrefs, exitedSandbox: true, clearedDemo: false }
  }
  const existingGarments = await db.garments.toArray()
  if (resolveEffectiveWardrobeOwnership(existingGarments, false) === 'demo_default') {
    await db.garments.clear()
    return { restoredPrefs: null, exitedSandbox: false, clearedDemo: true }
  }
  return { restoredPrefs: null, exitedSandbox: false, clearedDemo: false }
}

function finalizePersonalOwnership(exitedSandbox: boolean, restoredPrefs: StoredPersonalPrefs | null) {
  setWardrobeIntentionallyEmpty(false)
  writeWardrobeOwnership('personal')
  if (exitedSandbox) {
    writeSampleSandboxStatus(null)
    if (restoredPrefs) saveStoredPersonalPrefs(restoredPrefs)
  }
}

export async function upsertGarment(
  garment: FiveDimGarment,
  options?: { forceNewId?: boolean },
): Promise<UpsertPersonalGarmentResult> {
  let savedId = garment.id
  let totalCount = 0
  let scope = { restoredPrefs: null as StoredPersonalPrefs | null, exitedSandbox: false, clearedDemo: false }

  await db.transaction('rw', db.garments, db.settings, db.sandboxBackups, async () => {
    scope = await preparePersonalWriteScopeInTx()
    let targetId = options?.forceNewId ? createUniquePersonalGarmentId() : garment.id
    if (options?.forceNewId) {
      while (await db.garments.get(targetId)) targetId = createUniquePersonalGarmentId()
    }
    savedId = targetId
    await db.garments.put({
      ...garment,
      id: targetId,
      roles: [...garment.roles],
      confidence: { ...garment.confidence },
    })
    totalCount = await db.garments.count()
  })

  finalizePersonalOwnership(scope.exitedSandbox, scope.restoredPrefs)
  return { savedId, totalCount, ...scope }
}

export async function bulkUpsertPersonalGarments(
  garments: readonly FiveDimGarment[],
): Promise<BulkUpsertPersonalGarmentsResult> {
  if (garments.length === 0) {
    return { savedIds: [], addedCount: 0, totalCount: await db.garments.count(), restoredPrefs: null, exitedSandbox: false, clearedDemo: false }
  }
  const savedIds: string[] = []
  let totalCount = 0
  let scope = { restoredPrefs: null as StoredPersonalPrefs | null, exitedSandbox: false, clearedDemo: false }

  await db.transaction('rw', db.garments, db.settings, db.sandboxBackups, async () => {
    scope = await preparePersonalWriteScopeInTx()
    const existingIds = new Set(await db.garments.toCollection().primaryKeys())
    const records: FiveDimGarment[] = []
    for (const g of garments) {
      let targetId = createUniquePersonalGarmentId()
      while (existingIds.has(targetId)) targetId = createUniquePersonalGarmentId()
      existingIds.add(targetId)
      savedIds.push(targetId)
      records.push({ ...g, id: targetId, roles: [...g.roles], confidence: { ...g.confidence } })
    }
    await db.garments.bulkPut(records)
    totalCount = await db.garments.count()
  })

  finalizePersonalOwnership(scope.exitedSandbox, scope.restoredPrefs)
  return { savedIds, addedCount: savedIds.length, totalCount, ...scope }
}

export async function removeGarment(id: string): Promise<void> {
  await db.garments.delete(id)
  const remaining = await db.garments.count()
  if (remaining === 0) {
    setWardrobeIntentionallyEmpty(true)
    writeWardrobeOwnership('personal')
  }
}

export async function clearWardrobeForEmptyTest(): Promise<void> {
  await db.transaction('rw', db.garments, db.sandboxBackups, async () => {
    await db.garments.clear()
    await db.sandboxBackups.delete('user_original')
  })
  setWardrobeIntentionallyEmpty(true)
  writeWardrobeOwnership('personal')
  writeSampleSandboxStatus(null)
}

export async function restoreSampleWardrobe(personaId?: string): Promise<FiveDimGarment | null> {
  const res = await enterSampleWardrobeSandbox(personaId)
  return res?.sampleCandidate ?? null
}

export async function updateUserConstraints(patch: Partial<UserConstraints>): Promise<void> {
  const current = await db.settings.get('active')
  const fallback = PERSONA_PRESETS[0]
  const baseConstraints: UserConstraints = current?.constraints ?? { ...fallback.constraints }
  const nextConstraints: UserConstraints = { ...baseConstraints, ...patch }

  await db.settings.put({
    id: 'active',
    activePersonaId: current?.activePersonaId ?? fallback.id,
    constraints: nextConstraints,
    activeTrendPackId: current?.activeTrendPackId ?? getDefaultTrendPack(nextConstraints.city).id,
    updatedAt: new Date().toISOString(),
  })
}

export async function selectActiveTrendPack(packId: string): Promise<void> {
  const current = await db.settings.get('active')
  if (!current) return
  await db.settings.put({
    ...current,
    activeTrendPackId: packId,
    updatedAt: new Date().toISOString(),
  })
}

export async function saveCustomTrendPack(pack: LocalTrendPack): Promise<void> {
  await db.transaction('rw', db.trendPacks, db.settings, async () => {
    await db.trendPacks.put(pack)
    const current = await db.settings.get('active')
    if (current) {
      await db.settings.put({
        ...current,
        activeTrendPackId: pack.id,
        updatedAt: new Date().toISOString(),
      })
    }
  })
}

export async function exportWardrobeBackupJson(): Promise<string> {
  const [garments, settings, trendPacks] = await Promise.all([
    db.garments.toArray(),
    db.settings.get('active'),
    db.trendPacks.toArray(),
  ])
  return JSON.stringify(
    {
      schema: 'maxwear-backup-v1',
      exportedAt: new Date().toISOString(),
      settings: settings ?? null,
      garments,
      trendPacks,
    },
    null,
    2,
  )
}

const BackupGarmentSchema = z.object({
  id: z.string().min(1),
  family: z.string().min(1),
  name: z.string().min(1),
  roles: z.array(z.enum(['inner', 'mid', 'outer', 'bottom'])).min(1),
  bottomSubType: z.enum(['pants', 'shorts', 'skirt']).optional(),
  color: z.enum([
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
  ]),
  colorHex: z.string().optional(),
  length: z.enum(['cropped', 'regular', 'mid_long', 'long']),
  fit: z.enum(['slim', 'regular', 'relaxed']),
  texture: z.enum(['fuzzy', 'smooth', 'balanced']),
  thickness: z.enum(['thin', 'medium', 'thick']),
  clo: z.number().optional(),
  confidence: z.record(z.number()).default({}),
  source: z.enum(['measured', 'confirmed', 'ocr', 'inferred']).default('confirmed'),
  imageThumb: z.string().optional(),
  priceCny: z.number().optional(),
  pattern: z.enum(['solid', 'stripe', 'check', 'print']).optional(),
  patternEstimated: z.boolean().optional(),
  patternConfidence: z.number().optional(),
})

const BackupSchema = z.object({
  schema: z.literal('maxwear-backup-v1'),
  garments: z.array(BackupGarmentSchema).min(1),
  settings: z
    .object({
      id: z.literal('active'),
      activePersonaId: z.string(),
      activeTrendPackId: z.string(),
      updatedAt: z.string(),
      constraints: z.object({
        city: z.string(),
        petiteRedline: z.boolean(),
        pearBodyRedline: z.boolean(),
        broadShoulderRedline: z.boolean(),
        thermalBias: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
        blacklistColors: z.array(z.string()),
        blacklistTextures: z.array(z.string()),
      }),
    })
    .nullable()
    .optional(),
  trendPacks: z.array(z.any()).optional(),
})

export async function importWardrobeBackupJson(
  rawJson: string,
): Promise<{ garmentsCount: number; trendPacksCount: number }> {
  const parsed = BackupSchema.parse(JSON.parse(rawJson) as unknown)
  const garments = parsed.garments as FiveDimGarment[]
  const packs = Array.isArray(parsed.trendPacks)
    ? (parsed.trendPacks as LocalTrendPack[]).filter((p) => p && typeof p.id === 'string')
    : []

  setWardrobeIntentionallyEmpty(false)
  writeWardrobeOwnership('personal')
  writeSampleSandboxStatus(null)

  await db.transaction('rw', db.garments, db.settings, db.trendPacks, db.sandboxBackups, async () => {
    await db.garments.clear()
    await db.garments.bulkPut(garments)
    await db.sandboxBackups.delete('user_original')
    if (packs.length > 0) {
      await db.trendPacks.bulkPut(packs)
    }
    if (parsed.settings) {
      await db.settings.put(parsed.settings as AppSettingsRecord)
    }
  })

  return { garmentsCount: garments.length, trendPacksCount: packs.length }
}
