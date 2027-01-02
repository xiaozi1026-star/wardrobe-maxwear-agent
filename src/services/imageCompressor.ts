import imageCompression from 'browser-image-compression'
import type { ColorFamily } from '../engine/types.ts'
import { COLOR_SWATCH_FALLBACK } from './labels.ts'

export interface CompressedGarmentImage {
  dataUrl: string
  originalBytes: number
  compressedBytes: number
  width: number
  height: number
  dominantHex: string
  dominantColor: ColorFamily
}

function fileToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('Failed to encode compressed image as DataURL'))
    }
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'))
    reader.readAsDataURL(blob)
  })
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  const n = Number.parseInt(clean, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)))
  return `#${[clamp(r), clamp(g), clamp(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

function nearestColorFamily(r: number, g: number, b: number): ColorFamily {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const sat = max === 0 ? 0 : (max - min) / max
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255

  if (sat < 0.12) {
    if (lum < 0.23) return 'black'
    if (lum > 0.84) return 'white'
    return 'gray'
  }

  let best: ColorFamily = 'beige_oat'
  let bestDist = Number.POSITIVE_INFINITY
  for (const [family, hex] of Object.entries(COLOR_SWATCH_FALLBACK) as [ColorFamily, string][]) {
    const [cr, cg, cb] = hexToRgb(hex)
    const dr = r - cr
    const dg = g - cg
    const db = b - cb
    // Redmean perceptual RGB distance approximation
    const rMean = (r + cr) / 2
    const dist = (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db
    if (dist < bestDist) {
      bestDist = dist
      best = family
    }
  }
  return best
}

function extractImageStats(
  dataUrl: string,
): Promise<{ width: number; height: number; dominantHex: string; dominantColor: ColorFamily }> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const width = img.naturalWidth || 400
      const height = img.naturalHeight || 400
      try {
        const canvas = document.createElement('canvas')
        canvas.width = 36
        canvas.height = 36
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve({ width, height, dominantHex: '#A6754B', dominantColor: 'camel_brown' })
          return
        }
        // Sample center 60% of the garment photo to ignore plain background margins
        const sx = Math.floor(width * 0.2)
        const sy = Math.floor(height * 0.2)
        const sw = Math.max(1, Math.floor(width * 0.6))
        const sh = Math.max(1, Math.floor(height * 0.6))
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, 36, 36)
        const pixels = ctx.getImageData(0, 0, 36, 36).data
        let rSum = 0
        let gSum = 0
        let bSum = 0
        let count = 0
        for (let i = 0; i < pixels.length; i += 4) {
          const alpha = pixels[i + 3]
          if (alpha < 120) continue
          rSum += pixels[i]
          gSum += pixels[i + 1]
          bSum += pixels[i + 2]
          count++
        }
        if (count === 0) {
          resolve({ width, height, dominantHex: '#DDD2BE', dominantColor: 'beige_oat' })
          return
        }
        const r = rSum / count
        const g = gSum / count
        const b = bSum / count
        resolve({
          width,
          height,
          dominantHex: rgbToHex(r, g, b),
          dominantColor: nearestColorFamily(r, g, b),
        })
      } catch {
        resolve({ width, height, dominantHex: '#DDD2BE', dominantColor: 'beige_oat' })
      }
    }
    img.onerror = () => {
      resolve({ width: 400, height: 400, dominantHex: '#DDD2BE', dominantColor: 'beige_oat' })
    }
    img.src = dataUrl
  })
}

/**
 * Compresses user garment photos on-device to <=800px WebP DataURL using
 * `browser-image-compression`, reducing upload bandwidth and IndexedDB footprint.
 */
export async function compressGarmentPhoto(file: File): Promise<CompressedGarmentImage> {
  const compressedFile = await imageCompression(file, {
    maxSizeMB: 0.35,
    maxWidthOrHeight: 800,
    fileType: 'image/webp',
    useWebWorker: false,
    initialQuality: 0.82,
  })

  const dataUrl = await fileToDataUrl(compressedFile)
  const stats = await extractImageStats(dataUrl)

  return {
    dataUrl,
    originalBytes: file.size,
    compressedBytes: compressedFile.size,
    width: stats.width,
    height: stats.height,
    dominantHex: stats.dominantHex,
    dominantColor: stats.dominantColor,
  }
}
