import { oklch, rgb } from 'culori'
import { LRUCache } from 'lru-cache'
import type { GarmentPattern } from '../engine/garmentExtensions.ts'
import type { SpriteId } from '../components/pencilSpriteManifest.ts'

export type PencilImage = { url: string; width: number; height: number; framed?: boolean }

export async function readPixels(src: string, maxEdge = Infinity) {
  const img = new Image()
  img.src = src
  await img.decode()
  return decodedPixels(img, maxEdge)
}

export function decodedPixels(img: HTMLImageElement, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

// PNG encoding runs outside the render path. A data URL survives cache eviction
// while still mounted on a card, without an object URL reference counter.
export function encodePixels(pixels: ImageData, x = 0, y = 0, width = pixels.width, height = pixels.height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.putImageData(pixels, -x, -y)
  return new Promise<string>((resolve, reject) => canvas.toBlob(blob => {
    if (!blob) return reject(new Error('PNG encoding failed'))
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  }))
}

// The drawings are calibrated in encoded sRGB gray, from ink to pearl cloth.
// Converting the hatching to linear luminance would put it in the ink range.
const INK = .12
const CLOTH = .86
const shadow = (gray: number) => Math.max(0, Math.min(1, (gray - INK) / (CLOTH - INK)))
const highlight = (gray: number) => Math.max(0, (gray - CLOTH) / (1 - CLOTH))

export function pencilLightness(t: number, gray: number) {
  const base = t + .16 * Math.max(.36 - t, 0) - .04 * Math.max(t - .93, 0)
  if (gray <= CLOTH) {
    const ink = Math.min(base * .34, Math.max(.045, .05 + .18 * base))
    return ink + (base - ink) * shadow(gray) ** (base < .42 ? .78 : 1.02)
  }
  // A custom pure white can itself be brighter than the paper ceiling.
  const room = Math.min(.07, Math.max(0, .992 - base) * .32)
  return base + room * (1 - Math.exp(-1.6 * highlight(gray)))
}

// Reduce chroma alone to stay in sRGB at a constant hue and lightness.
export function pencilColor(target: NonNullable<ReturnType<typeof oklch>>, gray: number) {
  const l = pencilLightness(target.l, gray)
  const u = shadow(gray)
  const saturation = gray <= CLOTH ? .30 + .70 * u ** .65 : 1 - .18 * highlight(gray)
  let chroma = target.c * saturation
  let h = target.h ?? 58
  if (target.c < .025 && target.l > .8 && u < .55) {
    // Fade neutral whites into warm charcoal along the shortest hue arc.
    const mix = 1 - u / .55
    chroma += (.014 * (1 - u) - chroma) * mix
    h += ((58 - h + 540) % 360 - 180) * mix
  }
  const sample = (c: number) => rgb({ mode: 'oklch', l, c, h })
  const fits = ({r,g,b}: ReturnType<typeof sample>) => Math.min(r,g,b) >= 0 && Math.max(r,g,b) <= 1
  const full = sample(chroma)
  if (fits(full)) return full
  let low = 0, high = chroma
  for (let i = 0; i < 12; i++) {
    const c = (low + high) / 2
    if (fits(sample(c))) low = c
    else high = c
  }
  return sample(low)
}

const tables = new LRUCache<string, Uint8ClampedArray>({ max: 160 })
function tintTable(hex: string) {
  const cached = tables.get(hex)
  if (cached) return cached
  const target = oklch(hex)!
  const table = new Uint8ClampedArray(256 * 3)
  let previous = 0
  for (let i = 0; i < 256; i++) {
    const {r,g,b} = pencilColor(target, i / 255)
    const offset = 3 * i
    table.set([255*r, 255*g, 255*b], offset)
    // Roundoff in a single channel can reverse adjacent highlight steps.
    const quantized = oklch({ mode: 'rgb', r: table[offset]/255,
      g: table[offset+1]/255, b: table[offset+2]/255 }).l
    if (quantized < previous) table.copyWithin(offset, offset - 3, offset)
    else previous = quantized
  }
  tables.set(hex, table)
  return table
}

function patternOpacity(pattern: GarmentPattern, x: number, y: number, vertical: boolean) {
  if (pattern === 'stripe') return (vertical ? x : y) % 26 < 5 ? .55 : 0
  if (pattern === 'check') {
    const band = (z: number) => z < 9 ? .23 : z === 13 || z === 30 ? .36 : 0
    return band(x % 42) + band(y % 42)
  }
  // Stagger four-petal florets.
  const dx = Math.abs((x + (Math.floor(y / 33) % 2) * 18) % 36 - 18)
  const dy = Math.abs(y % 33 - 16)
  return (dx - 3) ** 2 + (dy - 3) ** 2 < 10 ? .52 : 0
}

export function tintPixels(source: Uint8ClampedArray, width: number, hex: string,
  pattern: GarmentPattern, vertical = false) {
  const table = tintTable(hex)
  const dark = oklch(hex)!.l < .55
  const result = new Uint8ClampedArray(source.length)
  for (let i = 0; i < source.length; i += 4) {
    if (!source[i+3]) continue
    const gray = Math.round(.299 * source[i] + .587 * source[i+1] + .114 * source[i+2])
    const p = i >> 2
    const a = pattern === 'solid' ? 0 : patternOpacity(pattern, p % width, (p / width) | 0, vertical)
    const dye = (dark ? 204 : 47) * Math.min(1, gray / (255 * CLOTH))
    for (let c = 0; c < 3; c++) {
      const v = table[3*gray+c]
      result[i+c] = v + (dye - v) * a
    }
    result[i+3] = source[i+3]
  }
  return result
}

const plates = new LRUCache<SpriteId, Promise<ImageData>>({ max: 20 })
export async function tintSprite(id: SpriteId, hex: string, pattern: GarmentPattern): Promise<PencilImage> {
  let plate = plates.get(id)
  if (!plate) {
    plate = readPixels('/pencils/' + id + '.webp')
    plates.set(id, plate)
    plate.catch(() => plates.delete(id))
  }
  const { data, width, height } = await plate
  const pixels = tintPixels(data, width, hex, pattern, /pants|shirt|blazer/.test(id))
  return { url: await encodePixels(new ImageData(pixels, width, height)), width, height }
}
