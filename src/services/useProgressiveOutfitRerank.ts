import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react'
import type { AnchoredOutfitRankingResult, RankedOutfitOption } from '../engine/index.ts'
import { requestOutfitAestheticRerank } from './aiClient.ts'
import type { RerankFallbackReason } from './rerankContract.ts'
import {
  buildDesensitizedRerankPayload,
  buildRerankRequestKey,
  mergeTopSixRerank,
  resolveRerankOverlayTransition,
  resolveSlotRankingToOutfitKeys,
  scheduleRerankRequest,
  shouldSyncMannequinToRerankedTop1,
  type RerankStatus,
  type RerankContext,
} from './outfitRerankHelper.ts'

export interface UseProgressiveOutfitRerankParams {
  readonly enabled: boolean
  readonly localResult: AnchoredOutfitRankingResult | null
  readonly context: RerankContext
  readonly currentEquippedIds: readonly string[]
  readonly stagePreviewMode?: 'candidate' | 'substitute' | 'emergency'
  readonly manualOuterOff?: boolean
  readonly onAutoSyncTop1: (topOutfit: RankedOutfitOption) => void
}

export interface ProgressiveOutfitRerankView {
  readonly outfits: readonly RankedOutfitOption[]
  readonly status: RerankStatus
  readonly fallbackReason?: RerankFallbackReason
  readonly stylistNote: string
  readonly markManualSelection: () => void
}

export function useProgressiveOutfitRerank({
  enabled,
  localResult,
  context,
  currentEquippedIds,
  stagePreviewMode,
  manualOuterOff,
  onAutoSyncTop1,
}: UseProgressiveOutfitRerankParams): ProgressiveOutfitRerankView {
  const [overlay, dispatch] = useReducer(resolveRerankOverlayTransition, null)
  const userManuallySelectedRef = useRef(false)
  const generationRef = useRef(0)

  const requestKey = useMemo(() => {
    if (!enabled || !localResult || localResult.outfits.length < 2) return ''
    return buildRerankRequestKey(localResult, context)
  }, [enabled, localResult, context])

  const latestLocalRef = useRef(localResult)
  const latestContextRef = useRef(context)
  const latestEquippedIdsRef = useRef(currentEquippedIds)
  const latestStagePreviewModeRef = useRef(stagePreviewMode)
  const latestManualOuterOffRef = useRef(manualOuterOff)
  const latestOnAutoSyncTop1Ref = useRef(onAutoSyncTop1)

  latestLocalRef.current = localResult
  latestContextRef.current = context
  latestEquippedIdsRef.current = currentEquippedIds
  latestStagePreviewModeRef.current = stagePreviewMode
  latestManualOuterOffRef.current = manualOuterOff
  latestOnAutoSyncTop1Ref.current = onAutoSyncTop1

  const markManualSelection = useCallback(() => {
    userManuallySelectedRef.current = true
  }, [])

  useEffect(() => {
    const gen = ++generationRef.current
    userManuallySelectedRef.current = false
    // Always purge any prior cloud overlay immediately on disable or context switch
    // so stale results from an earlier season/state can never resurrect.
    const localSnapshot = latestLocalRef.current
    if (!requestKey || !localSnapshot) {
      dispatch({ type: 'disabled' })
      return
    }
    const request = { sourceKey: requestKey, generation: gen }
    dispatch({ type: 'request_start', ...request })

    const contextSnapshot = latestContextRef.current
    return scheduleRerankRequest(async (signal) => {
      const { payload, slotToOutfitKey } = buildDesensitizedRerankPayload(localSnapshot.outfits, contextSnapshot)
      const result = await requestOutfitAestheticRerank(payload, signal)
      if (signal.aborted || generationRef.current !== gen) return
      if (!result.available) {
        dispatch({ type: 'unavailable', ...request, fallbackReason: result.reason })
        return
      }
      const resolvedKeys = resolveSlotRankingToOutfitKeys(result.rankedKeys, slotToOutfitKey)
      const merged = resolvedKeys && mergeTopSixRerank(localSnapshot.outfits, resolvedKeys)
      if (!merged?.applied) {
        dispatch({ type: 'unavailable', ...request, fallbackReason: 'UPSTREAM_FALLBACK' })
        return
      }

      dispatch({ type: 'success', ...request, outfits: merged.outfits, stylistNote: result.stylistNote })

      const top1 = merged.outfits[0]
      if (
        shouldSyncMannequinToRerankedTop1({
          userManuallySelected: userManuallySelectedRef.current,
          stagePreviewMode: latestStagePreviewModeRef.current,
          manualOuterOff: latestManualOuterOffRef.current,
          currentEquippedIds: latestEquippedIdsRef.current,
          rerankedTopOutfit: top1,
        })
      ) {
        latestOnAutoSyncTop1Ref.current(top1!)
      }
    })
  }, [requestKey])

  // Hide a previous result during the render before the new effect starts.
  const current = requestKey && overlay?.sourceKey === requestKey ? overlay : null
  return {
    outfits: current?.status === 'applied' ? current.outfits : (localResult?.outfits ?? []),
    status: current?.status ?? (requestKey ? 'loading' : 'idle'),
    fallbackReason: current?.status === 'unavailable' ? current.fallbackReason : undefined,
    stylistNote: current?.status === 'applied' ? current.stylistNote : '',
    markManualSelection,
  }
}
