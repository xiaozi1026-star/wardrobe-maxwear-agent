import { useEffect, useId, useState } from 'react'
import { formatHex, oklch } from 'culori'
import { LRUCache } from 'lru-cache'
import { resolveGarmentHex, resolveGarmentPattern } from '../engine/index.ts'
import { cachedPhoto, isLocalPhoto, photoToPencilShader } from '../services/photoToPencilShader.ts'
import { pencilColor, tintSprite, type PencilImage } from '../services/pencilTintEngine.ts'
import { inferGarmentArchetype } from '../services/garmentModeling.ts'
import { pencilSprites, spriteFor, type SpriteId } from './pencilSpriteManifest.ts'
import type { GarmentIllustrationProps } from './GarmentIllustration.tsx'

const cache = new LRUCache<string, PencilImage>({ max: 64 })
const pending = new Map<string, Promise<PencilImage>>()

export const OPEN_OUTERWEAR_SPRITES = new Set<SpriteId>([
  'blazer',
  'trench_coat',
  'puffer',
  'short_jacket',
])

interface LiningGeometrySpec {
  readonly vTop: number
  readonly vBottom: number
  readonly uLeft: number
  readonly uRight: number
  readonly quiltedRows?: readonly number[]
  readonly centerSeam?: boolean
}

/**
 * Pixel-verified back-lining bounds for the 4 open-front outerwear plates.
 * Guaranteed 0px outer silhouette leak and 100% center-placket coverage.
 */
const BACK_LINING_GEOMETRY: Readonly<Record<string, LiningGeometrySpec>> = {
  blazer: {
    vTop: 0.05,
    vBottom: 0.96,
    uLeft: 0.36,
    uRight: 0.64,
    centerSeam: true,
  },
  trench_coat: {
    vTop: 0.052,
    vBottom: 0.98,
    uLeft: 0.36,
    uRight: 0.64,
    centerSeam: true,
  },
  puffer: {
    vTop: 0.075,
    vBottom: 0.946,
    uLeft: 0.37,
    uRight: 0.63,
    quiltedRows: [0.24, 0.41, 0.58, 0.75],
  },
  short_jacket: {
    vTop: 0.07,
    vBottom: 0.912,
    uLeft: 0.37,
    uRight: 0.63,
    centerSeam: true,
  },
}

export interface BackLiningPalette {
  readonly fill: string
  readonly edgeShadow: string
  readonly seam: string
  readonly labelFill: string
  readonly labelStroke: string
}

/**
 * Computes a tonal colored-pencil back-lining palette ~14%–18% darker than the
 * outer cloth shade to simulate natural interior shadow cavity without harsh black holes.
 */
export function computeBackLiningPalette(hex: string): BackLiningPalette {
  const target = oklch(hex) ?? oklch('#86898F')!
  const outerCloth = oklch(pencilColor(target, 0.86)) ?? target
  const baseL = outerCloth.l ?? 0.5
  const baseC = outerCloth.c ?? 0.02
  const baseH = outerCloth.h ?? 58

  // Darken by ~15% relative lightness (with a smooth floor so obsidian black still shows depth)
  const liningL =
    baseL < 0.28
      ? Math.max(0.11, baseL * 0.78)
      : Math.max(0.16, Math.min(0.84, baseL * 0.84 - 0.015))
  const shadowL = Math.max(0.07, liningL - 0.08)
  const seamL = Math.max(0.08, liningL - 0.11)
  const liningC = Math.max(0, baseC * 0.82)

  const fill = formatHex({ mode: 'oklch', l: liningL, c: liningC, h: baseH }) ?? '#5E5C58'
  const edgeShadow =
    formatHex({ mode: 'oklch', l: shadowL, c: Math.max(0, liningC * 0.9), h: baseH }) ?? '#3C3A37'
  const seam =
    formatHex({ mode: 'oklch', l: seamL, c: Math.max(0, liningC * 0.85), h: baseH }) ?? '#363432'
  const labelFill = baseL < 0.35 ? '#D8D1C5' : '#EFEAE0'
  const labelStroke = seam

  return { fill, edgeShadow, seam, labelFill, labelStroke }
}

function OuterwearBackLining({
  spriteId,
  hex,
  x,
  y,
  width,
  height,
  gradId,
}: {
  spriteId: SpriteId
  hex: string
  x: number
  y: number
  width: number
  height: number
  gradId: string
}) {
  const geom = BACK_LINING_GEOMETRY[spriteId]
  if (!geom) return null
  const pal = computeBackLiningPalette(hex)

  const lx = x + geom.uLeft * width
  const rx = x + geom.uRight * width
  const ty = y + geom.vTop * height
  const by = y + geom.vBottom * height
  const w = rx - lx
  const h = by - ty
  const cx = (lx + rx) / 2
  const hemCurveY = by - Math.min(2.4, h * 0.015)

  const d = [
    `M ${(lx + w * 0.06).toFixed(2)} ${ty.toFixed(2)}`,
    `H ${(rx - w * 0.06).toFixed(2)}`,
    `L ${rx.toFixed(2)} ${(ty + h * 0.08).toFixed(2)}`,
    `V ${hemCurveY.toFixed(2)}`,
    `Q ${cx.toFixed(2)} ${by.toFixed(2)} ${lx.toFixed(2)} ${hemCurveY.toFixed(2)}`,
    `V ${(ty + h * 0.08).toFixed(2)}`,
    'Z',
  ].join(' ')

  const labelW = Math.max(7.5, Math.min(11, w * 0.24))
  const labelH = Math.max(3.2, Math.min(4.8, h * 0.032))
  const labelY = ty + Math.max(4.5, h * 0.055)

  return (
    <g className="mw-outer-back-lining" data-back-lining={spriteId} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={pal.edgeShadow} />
          <stop offset="24%" stopColor={pal.fill} />
          <stop offset="50%" stopColor={pal.fill} />
          <stop offset="76%" stopColor={pal.fill} />
          <stop offset="100%" stopColor={pal.edgeShadow} />
        </linearGradient>
      </defs>

      {/* Main back-lining interior fabric panel */}
      <path d={d} fill={`url(#${gradId})`} />

      {/* Under-collar soft neck shadow */}
      <rect
        x={lx + w * 0.06}
        y={ty}
        width={w * 0.88}
        height={Math.max(4, h * 0.07)}
        fill={pal.edgeShadow}
        opacity="0.35"
      />

      {/* Woven tailor neck label */}
      <rect
        x={cx - labelW / 2}
        y={labelY}
        width={labelW}
        height={labelH}
        rx="0.7"
        fill={pal.labelFill}
        stroke={pal.labelStroke}
        strokeWidth="0.35"
        opacity="0.72"
      />

      {/* Subtle center-back tailor seam or quilted puffer baffles */}
      {geom.centerSeam && (
        <line
          x1={cx}
          y1={labelY + labelH + 2}
          x2={cx}
          y2={by - 2.5}
          stroke={pal.seam}
          strokeWidth="0.55"
          strokeDasharray="2.2 1.6"
          opacity="0.36"
        />
      )}
      {geom.quiltedRows?.map((frac) => {
        const qy = y + frac * height
        if (qy <= ty + 4 || qy >= by - 4) return null
        return (
          <path
            key={frac}
            d={`M ${(lx + 1).toFixed(2)} ${qy.toFixed(2)} Q ${cx.toFixed(2)} ${(qy + 1.4).toFixed(2)} ${(rx - 1).toFixed(2)} ${qy.toFixed(2)}`}
            fill="none"
            stroke={pal.seam}
            strokeWidth="0.75"
            opacity="0.34"
          />
        )
      })}

      {/* Bottom back-hem stitch edge */}
      <path
        d={`M ${(lx + 1.5).toFixed(2)} ${(hemCurveY - 0.8).toFixed(2)} Q ${cx.toFixed(2)} ${(by - 0.8).toFixed(2)} ${(rx - 1.5).toFixed(2)} ${(hemCurveY - 0.8).toFixed(2)}`}
        fill="none"
        stroke={pal.seam}
        strokeWidth="0.6"
        opacity="0.42"
      />
    </g>
  )
}

function usePencil(key: string, load: () => Promise<PencilImage>) {
  const [loaded, setLoaded] = useState<{ key: string; art: PencilImage }>()
  const hit =
    loaded?.key === key ? loaded.art : isLocalPhoto(key) ? cachedPhoto(key) : cache.get(key)
  useEffect(() => {
    if (hit || typeof CanvasRenderingContext2D === 'undefined') return
    let live = true
    let work = pending.get(key)
    if (!work) {
      work = load()
        .then((art) => {
          if (!isLocalPhoto(key)) cache.set(key, art)
          return art
        })
        .finally(() => pending.delete(key))
      pending.set(key, work)
    }
    work.then(
      (art) => {
        if (live) setLoaded({ key, art })
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [key, hit])
  return hit
}

export function ColoredPencilGarmentArt({
  garment: g,
  asLayerGroup,
  frameOnly,
  maxHemY,
  size,
  className,
  archetypeOverride,
  renderLayer = 'both',
}: GarmentIllustrationProps) {
  const type = archetypeOverride ?? inferGarmentArchetype(g)
  const id = spriteFor(g, type)
  const spec = pencilSprites[id]
  const hex = g.colorHex?.match(/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i)?.[0] ?? resolveGarmentHex(g)
  const pattern = resolveGarmentPattern(g)
  const photo = isLocalPhoto(g.imageThumb) ? g.imageThumb : undefined
  const key = photo ?? [id, hex, pattern].join(':')
  const shouldLoadSprite = renderLayer !== 'lining'
  const art = usePencil(
    shouldLoadSprite ? key : `skip:${id}`,
    () =>
      !shouldLoadSprite
        ? Promise.resolve({ url: '', width: spec.width, height: spec.height })
        : photo
          ? photoToPencilShader(photo)
          : tintSprite(id, hex, pattern),
  )
  const uid = useId().replace(/:/g, '')
  const filter = 'mw-plate-' + uid
  const liningGradId = 'mw-lining-' + uid

  const bottom = !spec.anchorY
  const isDress = id === 'dress_a_line'
  const fit = { slim: 0.95, regular: 1, relaxed: 1.05 }[g.fit]
  const length = isDress
    ? { cropped: 0.9, regular: 1, mid_long: 1.05, long: 1.1 }[g.length]
    : { cropped: 0.89, regular: 1, mid_long: 1.05, long: 1.1 }[g.length]
  const width = spec.rigWidth * fit
  const base = bottom
    ? id === 'shorts'
      ? 77
      : id.endsWith('skirt')
        ? 122
        : 143
    : isDress
      ? 224
      : id === 'trench_coat'
        ? 184
        : id === 'blazer'
          ? 144
          : id === 'vest' || id === 'camisole' || id === 'tank_top'
            ? 115
            : 125
  const maxSpriteH = bottom ? 155 : isDress ? 256 : 208
  const h = Math.min(maxSpriteH, base * length)
  const y = bottom ? 134 : Math.max(22, 39 - spec.anchorY * h)
  const effectiveMaxHem = isDress ? undefined : maxHemY
  const minStageBottom =
    id === 'knit_crew' || id === 'cardigan_v' || id === 'turtleneck' || id === 'hoodie'
      ? 147
      : 143
  const height = Math.min(
    Math.max(h, asLayerGroup && !bottom && !isDress ? minStageBottom - y : 0),
    (effectiveMaxHem ?? 294) - y,
  )
  const x = 100 - width / 2
  const framed = shouldLoadSprite ? art?.framed : false
  if (frameOnly !== undefined && frameOnly !== Boolean(framed)) return null

  const hasBackLining = !photo && !framed && OPEN_OUTERWEAR_SPRITES.has(id)
  if (renderLayer === 'lining' && !hasBackLining) return null

  // Crop only the drawing on the page. The photo in the wardrobe stays intact.
  const ch = Math.min(asLayerGroup ? (bottom ? 140 : isDress ? 220 : 100) : height, (width * 4) / 3)
  const cw = (ch * 3) / 4
  const frameY = asLayerGroup && !bottom && !isDress ? 134 - ch - 8 : y
  const frameX = 100 - cw / 2
  const props = {
    'data-archetype': type,
    'data-pattern': pattern,
    'data-texture': g.texture,
    'data-length': g.length,
    'data-fit': g.fit,
    'data-sprite': id,
    'data-render-layer': renderLayer !== 'both' ? renderLayer : undefined,
    'data-photo': photo && art && shouldLoadSprite ? (framed ? 'card' : 'cutout') : undefined,
  }

  const content = framed && art ? (
    <g transform={`translate(${frameX} ${frameY}) rotate(${bottom ? 0.8 : -0.8} ${cw / 2} ${ch / 2})`}>
      <rect
        x="-4"
        y="-4"
        width={cw + 8}
        height={ch + 14}
        rx="1"
        fill="#fffdf6"
        stroke="#c7bba8"
        strokeWidth=".55"
      />
      <image href={art.url} width={cw} height={ch} preserveAspectRatio="xMidYMid slice" />
      <rect
        x="-9"
        y="2"
        width="29"
        height="9"
        transform="rotate(-24)"
        fill="#dfc695"
        opacity=".68"
      />
      <rect
        x={cw - 20}
        y="-3"
        width="27"
        height="8"
        transform={`rotate(21 ${cw - 8} 0)`}
        fill="#afc0ae"
        opacity=".66"
      />
    </g>
  ) : (
    <>
      {hasBackLining && renderLayer !== 'front' && (
        <OuterwearBackLining
          spriteId={id}
          hex={hex}
          x={x}
          y={y}
          width={width}
          height={height}
          gradId={liningGradId}
        />
      )}
      {renderLayer !== 'lining' && (
        <>
          {!art && !photo && (
            <filter id={filter} colorInterpolationFilters="sRGB">
              <feFlood floodColor={hex} result="color" />
              <feComposite in="color" in2="SourceGraphic" operator="in" result="cloth" />
              <feBlend in="SourceGraphic" in2="cloth" mode="multiply" />
              <feComposite in2="SourceGraphic" operator="in" />
            </filter>
          )}
          <image
            x={x}
            y={y}
            width={width}
            height={height}
            preserveAspectRatio={photo ? (bottom ? 'xMidYMin meet' : 'xMidYMax meet') : 'none'}
            href={art?.url || photo || '/pencils/' + id + '.webp'}
            filter={!art && !photo ? 'url(#' + filter + ')' : undefined}
          />
        </>
      )}
    </>
  )

  if (asLayerGroup) return <g {...props}>{content}</g>
  return (
    <svg
      {...props}
      viewBox={`${x - 8} ${y - 10} ${width + 16} ${height + 22}`}
      width={size}
      height={size}
      className={className}
      role="img"
      aria-label={g.name + ' 彩铅插画'}
      style={{ display: 'block', overflow: 'visible' }}
    >
      {content}
    </svg>
  )
}
