import { scoreChineseOutfitCompatibility as scoreChineseOutfitAesthetic } from './chineseAesthetic.ts'
import { scoreLearnedOutfitCompatibility } from './learnedCompatibility.ts'
import type { FiveDimGarment } from './types.ts'

export { scoreChineseOutfitAesthetic }

/**
 * Optional build/runtime exclusion gate for research-distilled Alibaba POG weights.
 * Set `VITE_EXCLUDE_POG_WEIGHTS=true` to route all outfits strictly through Polyvore + rule scoring.
 */
export function isPogWeightsExcluded(): boolean {
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
  if (metaEnv?.VITE_EXCLUDE_POG_WEIGHTS === 'true') return true
  if (typeof process !== 'undefined' && process.env?.VITE_EXCLUDE_POG_WEIGHTS === 'true') {
    return true
  }
  return false
}

/** Route the entire outfit together, including mixed-language wardrobes. */
export function hasChineseTitle(items: readonly { name: string }[]) {
  return items.some(item => /\p{Script=Han}/u.test(item.name))
}

/** Only for qualified looks. Reuse the exact eligibility logit mapping for non-Han outfits. */
export function scoreOutfitAesthetic(items: readonly FiveDimGarment[], legacyScore?: number) {
  return !isPogWeightsExcluded() && hasChineseTitle(items)
    ? scoreChineseOutfitAesthetic(items)
    : legacyScore ?? scoreLearnedOutfitCompatibility(items)
}
