import { useId } from 'react'
import {
  isOnePieceDress,
  normalizeHeightBand,
  normalizeShapeFocuses,
  type HeightBand,
  type ShapeFocus,
  type ShapeFocusId,
} from '../engine/garmentExtensions.ts'
import type { FiveDimGarment } from '../engine/types.ts'
import { inferGarmentArchetype, type GarmentArchetype } from '../services/garmentModeling.ts'
import { ColoredPencilGarmentArt } from './ColoredPencilGarmentArt.tsx'
import { spriteFor, type SpriteId } from './pencilSpriteManifest.ts'

export interface GarmentIllustrationProps {
  garment: FiveDimGarment
  /** When rendered inside the shared mannequin coordinate system, omit outer <svg> wrapper. */
  asLayerGroup?: boolean
  /** Route framed photos above the sleeve clips. */
  frameOnly?: boolean
  /** Open front lapels/placket to reveal inner layers on the fitting mannequin. */
  openFront?: boolean
  /** Clamp hem Y coordinate when layered neatly underneath a mid/outer garment. */
  maxHemY?: number
  /** Suppress outer arm sleeves & narrow torso strictly inside an enveloping outer garment. */
  containedUnderOuter?: boolean
  /** Split open-front outerwear into z=0 back lining and z=4 front shell on the rig. */
  renderLayer?: 'both' | 'lining' | 'front'
  className?: string
  size?: number
  archetypeOverride?: GarmentArchetype
}

export interface BodyTuckPreferenceContext {
  readonly heightBand?: HeightBand
  readonly shapeFocus?: ShapeFocus
  readonly shapeFocuses?: readonly ShapeFocusId[]
}

export interface OutfitRigLayersProps {
  bottom: FiveDimGarment | null
  inner: FiveDimGarment | null
  mid: FiveDimGarment | null
  outer: FiveDimGarment | null
  /** Explicit waist-tuck override (`true` =塞衣角高腰, `false` =自然放摆盖裤头). */
  tucked?: boolean
  /** User height/shape preferences informing `resolveDefaultWaistTuck` when `tucked` is omitted. */
  bodyPrefs?: BodyTuckPreferenceContext
}

/** Shared anatomical waist coordinate (200x300 rig, neckline ~28, ankle ~284 -> 40:60 ratio). */
export const RIG_WAIST_Y = 134

const TOP_HEMS: Readonly<Record<string, readonly [number, number, number, number]>> = {
  tee: [141, 150, 168, 184],
  polo: [141, 150, 166, 182],
  camisole: [139, 146, 160, 174],
  tank: [139, 146, 160, 174],
  long_sleeve: [141, 150, 168, 184],
  turtleneck: [141, 150, 168, 184],
  shirt: [142, 154, 174, 192],
  dress: [224, 248, 260, 272],
  knit_crew: [142, 154, 172, 188],
  hoodie: [144, 156, 174, 190],
  cardigan: [144, 158, 178, 198],
  vest: [140, 150, 168, 184],
  jacket: [146, 158, 178, 198],
  blazer: [148, 166, 182, 202],
  trench: [156, 182, 208, 236],
  puffer: [148, 166, 194, 224],
}

const LENGTH_IDX = { cropped: 0, regular: 1, mid_long: 2, long: 3 } as const

export function computeTopHemY(
  garment: Pick<FiveDimGarment, 'length'>,
  archetype: GarmentArchetype,
): number {
  const table = TOP_HEMS[archetype]
  if (!table) return 150
  return table[LENGTH_IDX[garment.length]]
}

/**
 * Whether the current stage layers represent a two-piece split outfit (top + bottom)
 * where waist tucking (`塞衣角` vs `自然放摆`) is meaningful.
 * Never shown for solo/layered one-piece dresses!
 */
export function canToggleWaistTuck(
  layers: Pick<OutfitRigLayersProps, 'bottom' | 'inner' | 'mid'>,
): boolean {
  if (!layers.bottom) return false
  if (layers.inner && isOnePieceDress(layers.inner)) return false
  return Boolean(layers.inner || layers.mid)
}

/**
 * Fashion styling binary default rule for waist tucking (`塞衣角` vs `自然放摆`):
 * - `false` (Untucked / 自然放摆盖裤头, z_top > z_bottom):
 *   1) Outermost non-outer top is `mid` (knit sweater, hoodie, cardigan, vest);
 *   2) Solo `inner` (T-shirt, Polo, relaxed/long shirt) + `pants/shorts` without short jacket
 *      (unless user enabled `拉长腿部比例` or `≤ 157 cm` and inner is not relaxed).
 * - `true` (Tucked / 利落塞衣角高腰, z_bottom > z_inner + waist contour clipPath):
 *   1) Short open outerwear (`short_jacket` or `outer.length === 'cropped'`) + `inner`;
 *   2) `inner` paired with a high-waist `skirt`;
 *   3) `camisole` / `tank_top` / `slim inner` paired with wide-leg/relaxed pants or open coat;
 *   4) User enabled `拉长腿部比例` or `≤ 157 cm` with non-relaxed `inner`.
 */
export function resolveDefaultWaistTuck(
  layers: Pick<OutfitRigLayersProps, 'bottom' | 'inner' | 'mid' | 'outer'>,
  prefs?: BodyTuckPreferenceContext,
): boolean {
  const { bottom, inner, mid, outer } = layers
  if (!canToggleWaistTuck({ bottom, inner, mid }) || !bottom) return false

  if (mid) return false
  if (!inner) return false

  const innerSprite = spriteFor(inner)
  const outerSprite = outer ? spriteFor(outer) : null
  const normHeight = normalizeHeightBand(prefs?.heightBand)
  const focuses = normalizeShapeFocuses(prefs?.shapeFocuses, prefs?.shapeFocus)
  const wantsHighWaist = focuses.includes('leg_lengthen') || normHeight === 'lte_157'

  if (outer && (outerSprite === 'short_jacket' || outer.length === 'cropped')) {
    return true
  }
  if (bottom.bottomSubType === 'skirt' || /裙/.test(bottom.name)) {
    return true
  }
  if (
    (innerSprite === 'camisole' || innerSprite === 'tank_top' || inner.fit === 'slim') &&
    (bottom.fit === 'relaxed' || spriteFor(bottom) === 'wide_pants' || Boolean(outer))
  ) {
    return true
  }
  if (wantsHighWaist && inner.fit !== 'relaxed') {
    return true
  }
  return false
}

const BOTTOM_WAIST_HALF_WIDTH: Readonly<Record<string, number>> = {
  classic_skirt: 22.2,
  pleated_skirt: 24.4,
  wide_pants: 25.8,
  straight_skirt: 26.2,
  slim_pants: 26.4,
  cargo_pants: 27.0,
  straight_pants: 28.2,
  shorts: 28.8,
}

const LONG_SLEEVE_SPRITES = new Set<SpriteId>([
  'tee_long',
  'shirt',
  'turtleneck',
  'knit_crew',
  'hoodie',
  'cardigan_v',
])

/**
 * Builds an SVG `<clipPath>` path string that tucks a top's lower torso cleanly inside
 * the active bottom's opaque high waistband (`RIG_WAIST_Y + 5 = 139`) with ZERO protruding
 * hip corners, while preserving uncontained long sleeves & wrist cuffs on solo shirts/knits.
 */
function buildTuckedWaistClipD(
  top: FiveDimGarment,
  bottom: FiveDimGarment,
  sleeveContained: boolean,
): string {
  const bottomSprite = spriteFor(bottom)
  const bottomFit = { slim: 0.95, regular: 1, relaxed: 1.05 }[bottom.fit]
  const topSprite = spriteFor(top)
  const topFit = { slim: 0.95, regular: 1, relaxed: 1.05 }[top.fit]
  const hw = (BOTTOM_WAIST_HALF_WIDTH[bottomSprite] ?? 26.5) * bottomFit
  const lx = (100 - hw).toFixed(1)
  const rx = (100 + hw).toFixed(1)
  const hemY = RIG_WAIST_Y + 5 // 139: strictly behind opaque waistband [136..145]

  if (sleeveContained) {
    return `M86 18 H114 L134 57 V112 C134 124 ${rx} 131 ${rx} 136.5 V${hemY} H${lx} V136.5 C${lx} 131 66 124 66 112 V57 Z`
  }

  const hasWristSleeves = LONG_SLEEVE_SPRITES.has(topSprite)
  if (!hasWristSleeves) {
    const ribHalf = Math.max(hw + 4, 41 * topFit)
    const rL = (100 - ribHalf).toFixed(1)
    const rR = (100 + ribHalf).toFixed(1)
    return `M6 12 H194 V110 H${rR} C${rR} 123 ${rx} 131 ${rx} 136.5 V${hemY} H${lx} V136.5 C${lx} 131 ${rL} 123 ${rL} 110 H6 Z`
  }

  // Long-sleeve shirt / tee / turtleneck / sweater without outer jacket:
  // Keep left & right wrist corridors [6..sleeveSplitL] and [sleeveSplitR..194] down to y=210,
  // while tapering ONLY the center torso [sleeveSplitL..sleeveSplitR] into [lx..rx] at y=136.5..139!
  const splitHalf = 41.2 * topFit
  const sL = (100 - splitHalf).toFixed(1)
  const sR = (100 + splitHalf).toFixed(1)
  return [
    `M6 12 H194 V210 H${sR} V113`,
    `C${sR} 124 ${rx} 131 ${rx} 136.5 V${hemY} H${lx} V136.5`,
    `C${lx} 131 ${sL} 124 ${sL} 113 V210 H6 Z`,
  ].join(' ')
}

export const GarmentIllustration = ColoredPencilGarmentArt

export function OutfitRigLayers({
  bottom,
  inner,
  mid,
  outer,
  tucked,
  bodyPrefs,
}: OutfitRigLayersProps) {
  const clipUid = useId().replace(/:/g, '')
  const outerArchetype = outer ? inferGarmentArchetype(outer) : null
  const midArchetype = mid ? inferGarmentArchetype(mid) : null
  const innerIsDress = Boolean(inner && isOnePieceDress(inner))
  const effectiveBottom = innerIsDress ? null : bottom
  const outerHasSleeves = Boolean(outer && outerArchetype !== 'vest')
  const midHasSleeves = Boolean(mid && midArchetype !== 'vest')

  const effectiveTucked =
    effectiveBottom !== null && canToggleWaistTuck({ bottom: effectiveBottom, inner, mid })
      ? (tucked ?? resolveDefaultWaistTuck({ bottom: effectiveBottom, inner, mid, outer }, bodyPrefs))
      : false

  // When both `inner` and `mid` are worn with `bottom`, always tuck `inner` neatly inside `bottom`
  // so an undershirt/camisole hem never peeks awkwardly below a pullover sweater's rib hem.
  const tuckInner = Boolean(
    effectiveBottom && inner && !innerIsDress && (effectiveTucked || Boolean(mid)),
  )
  const tuckMid = Boolean(effectiveBottom && mid && !inner && effectiveTucked)

  const outerHem = outer && outerArchetype ? computeTopHemY(outer, outerArchetype) : null
  const midHem = mid && midArchetype ? computeTopHemY(mid, midArchetype) : null

  // Do not squash tucked tops vertically (their lower hem is cleanly clipped by waist contour!);
  // only clamp untucked under-layers so they never dangle below a shorter outer shell.
  const midMaxHemY =
    !tuckMid && outerHem !== null ? Math.min(outerHem - 2, RIG_WAIST_Y + 24) : undefined
  const innerMaxHemY =
    innerIsDress || tuckInner
      ? undefined
      : outerHem !== null
        ? Math.min(outerHem - 2, RIG_WAIST_Y + 22)
        : midHem !== null
          ? midHasSleeves
            ? Math.min(midHem - 3, RIG_WAIST_Y + 18)
            : Math.min(midHem + 2, RIG_WAIST_Y + 20)
          : undefined

  const innerContained = outerHasSleeves || midHasSleeves
  const midContained = outerHasSleeves
  const photoLayers = [inner, mid, outer, effectiveBottom].filter(
    (item): item is FiveDimGarment => !!item?.imageThumb,
  )

  const innerClipId = `mw-rig-in-${clipUid}`
  const midClipId = `mw-rig-mid-${clipUid}`
  const needInnerClip = Boolean(inner && (innerContained || tuckInner))
  const needMidClip = Boolean(mid && (midContained || tuckMid))

  const innerClipD =
    inner && needInnerClip
      ? innerIsDress
        ? // Contain only upper dress sleeves inside outer coat/cardigan; let A-line skirt flare freely!
          'M86 18 H114 L133 57 V104 L174 148 V292 H26 V148 L67 104 V57 Z'
        : tuckInner && effectiveBottom
          ? buildTuckedWaistClipD(inner, effectiveBottom, innerContained)
          : `M86 21 H114 L134 57 V${innerMaxHemY ?? 158} H66 V57 Z`
      : null

  const midClipD =
    mid && needMidClip
      ? tuckMid && effectiveBottom
        ? buildTuckedWaistClipD(mid, effectiveBottom, midContained)
        : `M86 21 H114 L136 57 V${midMaxHemY ?? 162} H64 V57 Z`
      : null

  const innerNode = inner ? (
    <g
      clipPath={needInnerClip ? `url(#${innerClipId})` : undefined}
      data-waist-tuck={effectiveBottom && !innerIsDress ? (tuckInner ? 'tucked' : 'untucked') : undefined}
    >
      <GarmentIllustration
        garment={inner}
        asLayerGroup
        frameOnly={false}
        maxHemY={innerMaxHemY}
        containedUnderOuter={innerContained}
      />
    </g>
  ) : null

  const midNode = mid ? (
    <g
      clipPath={needMidClip ? `url(#${midClipId})` : undefined}
      data-waist-tuck={effectiveBottom && !inner ? (tuckMid ? 'tucked' : 'untucked') : undefined}
    >
      <GarmentIllustration
        garment={mid}
        asLayerGroup
        frameOnly={false}
        openFront={Boolean(inner) && midArchetype === 'cardigan'}
        maxHemY={midMaxHemY}
        containedUnderOuter={midContained}
      />
    </g>
  ) : null

  const bottomNode = effectiveBottom ? (
    <GarmentIllustration garment={effectiveBottom} asLayerGroup frameOnly={false} />
  ) : null

  return (
    <g data-rig-tucked={effectiveBottom ? String(effectiveTucked) : undefined}>
      {(innerClipD || midClipD) && (
        <defs>
          {innerClipD && (
            <clipPath id={innerClipId}>
              <path d={innerClipD} />
            </clipPath>
          )}
          {midClipD && (
            <clipPath id={midClipId}>
              <path d={midClipD} />
            </clipPath>
          )}
        </defs>
      )}

      {/* z = 0: Open-front outerwear back lining panel (sits strictly BEHIND inner/mid/bottom/dress!) */}
      {outer && (
        <GarmentIllustration
          garment={outer}
          asLayerGroup
          frameOnly={false}
          renderLayer="lining"
        />
      )}

      {/* z = 1..3: Waist-tuck aware layering between inner, mid, and bottom */}
      {tuckInner ? (
        <>
          {innerNode}
          {bottomNode}
          {midNode}
        </>
      ) : tuckMid ? (
        <>
          {midNode}
          {bottomNode}
        </>
      ) : (
        <>
          {bottomNode}
          {innerNode}
          {midNode}
        </>
      )}

      {/* z = 4: Open-front outerwear front shell (sits IN FRONT OF inner/mid/bottom/dress!) */}
      {outer && (
        <GarmentIllustration
          garment={outer}
          asLayerGroup
          frameOnly={false}
          openFront={Boolean(inner || mid)}
          renderLayer="front"
        />
      )}

      {/* Keep scrapbook cards outside the sleeve clips and separate concurrent photos. */}
      {photoLayers.map((item, i) => {
        const cx = 100 + (i % 2 ? 46 : -46)
        const cy = i >= 2 || item === effectiveBottom ? 218 : 82
        const anchor = item === effectiveBottom ? 210 : 92
        const transform =
          photoLayers.length > 1
            ? `translate(${cx} ${cy}) scale(.49) translate(-100 ${-anchor})`
            : undefined
        return (
          <g key={item.id} transform={transform}>
            <GarmentIllustration garment={item} asLayerGroup frameOnly />
          </g>
        )
      })}
    </g>
  )
}
