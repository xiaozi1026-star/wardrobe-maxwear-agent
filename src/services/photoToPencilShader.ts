import { LRUCache } from 'lru-cache'
import { decodedPixels, readPixels, type PencilImage } from './pencilTintEngine.ts'

export function isLocalPhoto(url?: string): url is string {
  return !!url && /^(?:data:image\/(?:png|jpe?g|webp|gif|avif);base64,|blob:)/i.test(url)
}

// The complete perimeter includes both endpoints of each side. A busy border,
// an ambiguous mask or a nearly empty silhouette keeps the entire photograph.
function background(src: Uint8ClampedArray, w: number, h: number) {
  const n = w * h
  if (Math.min(w, h) < 4) return null
  const edge: number[] = []
  for (let x = 0; x < w; x++) edge.push(x, n-w+x)
  for (let y = 1; y < h-1; y++) edge.push(y*w, y*w+w-1)
  const clear = edge.filter(p => src[4*p+3] < 10).length
  if (clear > edge.length * .8) return new Uint8Array(n)
  const mean = [0, 1, 2].map(c => edge.reduce((s,p) => s + src[4*p+c], 0) / edge.length)
  const dist = (p: number) => Math.max(Math.abs(src[p*4]-mean[0]),
    Math.abs(src[p*4+1]-mean[1]), Math.abs(src[p*4+2]-mean[2]))
  const sigma = Math.sqrt(edge.reduce((s,p) => s + dist(p) ** 2, 0) / edge.length)
  if (sigma > 12 || edge.filter(p => dist(p) > 24).length > edge.length * .03) return null
  const limit = Math.min(32, 9 + sigma * 2.5)
  const queue = new Uint32Array(n)
  const bg = new Uint8Array(n)
  let count = 0
  function add(p: number) {
    if (!bg[p] && dist(p) <= limit) {
      bg[p] = 255
      queue[count++] = p
    }
  }
  edge.forEach(add)
  for (let k = 0; k < count; k++) {
    const p = queue[k]
    if (p % w) add(p-1)
    if (p % w < w-1) add(p+1)
    if (p >= w) add(p-w)
    if (p < n-w) add(p+w)
  }
  if (count < .06*n || count > .96*n) return null
  for (let p = w+1; p < n-w-1; p++) {
    if (!bg[p] && (bg[p-w] === 255 || bg[p+w] === 255 || bg[p-1] === 255 || bg[p+1] === 255)) {
      bg[p] = Math.max(38, 225 - (dist(p) - limit) * 6)
    }
  }
  return bg
}

export function sketchPhotoPixels(src: Uint8ClampedArray, w: number, h: number) {
  const bg = background(src, w, h)
  const data = new Uint8ClampedArray(src)
  const gray = new Uint8Array(w * h)
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let p = 0; p < gray.length; p++) {
    const i = p * 4
    gray[p] = (77 * src[i] + 150 * src[i+1] + 29 * src[i+2]) >> 8
  }
  let seed = 12345
  const ink = [45, 38, 33]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y*w+x, i = p*4
    if (bg) data[i+3] *= 1 - bg[p]/255
    if (!data[i+3]) continue
    x0 = Math.min(x0, x)
    y0 = Math.min(y0, y)
    x1 = Math.max(x1, x)
    y1 = Math.max(y1, y)
    if (!x || !y || x === w-1 || y === h-1) continue
    const t = p-w, b = p+w
    const gx = gray[t+1]-gray[t-1]+2*(gray[p+1]-gray[p-1])+gray[b+1]-gray[b-1]
    const gy = gray[b-1]-gray[t-1]+2*(gray[b]-gray[t])+gray[b+1]-gray[t+1]
    const line = Math.min(.74, (Math.abs(gx) + Math.abs(gy)) / 640)
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const tooth = (seed >>> 28) - 7 + ((x+y) % 5 === 0 ? -12 : 2) * (1-gray[p]/300)
    for (let c = 0; c < 3; c++) {
      const j = i+c
      const smooth = (src[j]*4 + src[j-4] + src[j+4] + src[j-4*w] + src[j+4*w]) / 8
      const wash = (.9*smooth + 24 - c*.6) + tooth
      data[j] = wash + (ink[c] - wash) * line
    }
  }
  const framed = !bg || x1 < x0
  const bounds = framed ? [0,0,w,h] as const : [x0,y0,x1-x0+1,y1-y0+1] as const
  return { data, framed, bounds }
}

const photos = new LRUCache<string, PencilImage>({ max: 32 })

export function cachedPhoto(src: string) {
  return photos.get(src)
}

// Reuse the image already decoded by the import pipeline. Encoding the small
// cutout directly avoids queueing a blob callback behind a full wardrobe render.
export async function photoToPencilShader(src: string, decoded?: HTMLImageElement): Promise<PencilImage> {
  if (!isLocalPhoto(src)) throw new Error('Local photos only')
  const cached = cachedPhoto(src)
  if (cached) return cached
  const start = performance.now()
  const pixels = decoded ? decodedPixels(decoded, 320) : await readPixels(src, 320)
  const { data, framed, bounds } = sketchPhotoPixels(pixels.data, pixels.width, pixels.height)
  pixels.data.set(data)
  const canvas = document.createElement('canvas')
  canvas.width = bounds[2]
  canvas.height = bounds[3]
  canvas.getContext('2d')!.putImageData(pixels, -bounds[0], -bounds[1])
  const art = { url: canvas.toDataURL(), framed, width: canvas.width, height: canvas.height }
  photos.set(src, art)
  performance.measure?.('mw-photo-pencil', { start, detail: { framed } })
  return art
}
