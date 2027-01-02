import { resolveGarmentHex, resolveGarmentPattern } from '../engine/index.ts'
import type { FiveDimGarment } from '../engine/types.ts'

const keys = { anim: 'mw_sketch_anim_v1', sound: 'mw_sketch_sound_v1' }
export type SketchOption = keyof typeof keys

export function sketchEnabled(key: SketchOption) {
  try {
    const value = localStorage.getItem(keys[key])
    if (value !== null) return value === '1' || value === 'true'
  } catch { /* Private storage */ }
  return key === 'sound' || typeof matchMedia === 'undefined' || !matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function saveSketchOption(key: SketchOption, value: boolean) {
  try { localStorage.setItem(keys[key], String(value)) } catch { /* Keep the in-memory setting. */ }
}

export function outfitSignature(items: readonly FiveDimGarment[]) {
  return items.map(g => JSON.stringify([g.id.replace(/_\d{13}_\d+$/, ''), g.name, g.family, g.roles, g.bottomSubType,
    g.colorHex ?? resolveGarmentHex(g), resolveGarmentPattern(g), g.fit, g.length,
    g.imageThumb?.length])).sort().join('|')
}

const seenOutfitSignatures = new Set<string>()
export function firstSketch(signature: string, enabled: boolean) {
  if (!signature || seenOutfitSignatures.has(signature)) return false
  seenOutfitSignatures.add(signature)
  return enabled
}
