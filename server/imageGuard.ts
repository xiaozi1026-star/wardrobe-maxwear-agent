import { limits, RouteError } from '../src/engine/types.ts'

export interface DecodedImageMeta {
  mime: string
  width: number
  height: number
  pixels: number
  byteLength: number
}

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif|bmp));base64,([A-Za-z0-9+/=\s]+)$/i

function parsePngDimensions(buf: Uint8Array): { width: number; height: number } | null {
  if (buf.length < 24) return null
  if (
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47 ||
    buf[4] !== 0x0d ||
    buf[5] !== 0x0a ||
    buf[6] !== 0x1a ||
    buf[7] !== 0x0a
  ) {
    return null
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)
  return width > 0 && height > 0 ? { width, height } : null
}

function parseGifDimensions(buf: Uint8Array): { width: number; height: number } | null {
  if (buf.length < 10) return null
  const sig = String.fromCharCode(buf[0], buf[1], buf[2], buf[3], buf[4], buf[5])
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return null
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const width = view.getUint16(6, true)
  const height = view.getUint16(8, true)
  return width > 0 && height > 0 ? { width, height } : null
}

function parseBmpDimensions(buf: Uint8Array): { width: number; height: number } | null {
  if (buf.length < 26 || buf[0] !== 0x42 || buf[1] !== 0x4d) return null
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const width = Math.abs(view.getInt32(18, true))
  const height = Math.abs(view.getInt32(22, true))
  return width > 0 && height > 0 ? { width, height } : null
}

function parseJpegDimensions(buf: Uint8Array): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let offset = 2
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) {
      offset++
      continue
    }
    while (offset < buf.length && buf[offset] === 0xff) offset++
    if (offset >= buf.length) break
    const marker = buf[offset++]
    if (marker === 0xd9 || marker === 0xda) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > buf.length) break
    const segLen = view.getUint16(offset, false)
    if (segLen < 2 || offset + segLen > buf.length) break
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    if (isSof && segLen >= 7) {
      const height = view.getUint16(offset + 3, false)
      const width = view.getUint16(offset + 5, false)
      return width > 0 && height > 0 ? { width, height } : null
    }
    offset += segLen
  }
  return null
}

function parseWebpDimensions(buf: Uint8Array): { width: number; height: number } | null {
  if (buf.length < 30) return null
  const riff = String.fromCharCode(buf[0], buf[1], buf[2], buf[3])
  const webp = String.fromCharCode(buf[8], buf[9], buf[10], buf[11])
  if (riff !== 'RIFF' || webp !== 'WEBP') return null
  const chunk = String.fromCharCode(buf[12], buf[13], buf[14], buf[15])
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)

  if (chunk === 'VP8X' && buf.length >= 30) {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    const width = view.getUint16(26, true) & 0x3fff
    const height = view.getUint16(28, true) & 0x3fff
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
    const bits = view.getUint32(21, true)
    const width = (bits & 0x3fff) + 1
    const height = ((bits >> 14) & 0x3fff) + 1
    return width > 0 && height > 0 ? { width, height } : null
  }
  return null
}

/**
 * Validates base64 image DataURL payload against `limits.inputBytes` and `limits.maxPixels` (4MP)
 * by parsing image binary headers directly without external native bindings.
 */
export function inspectImageDataUrl(dataUrl: string): DecodedImageMeta {
  const match = dataUrl.match(DATA_URL_RE)
  if (!match) {
    throw new RouteError('invalid')
  }
  const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase()
  const b64 = match[2].replace(/\s+/g, '')
  const estimatedBytes = Math.floor((b64.length * 3) / 4)
  if (estimatedBytes > limits.inputBytes) {
    throw new RouteError('oversize')
  }
  const buffer = Buffer.from(b64, 'base64')
  if (buffer.byteLength === 0) {
    throw new RouteError('invalid')
  }
  if (buffer.byteLength > limits.inputBytes) {
    throw new RouteError('oversize')
  }

  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  let dims: { width: number; height: number } | null = null
  if (mime === 'image/png') dims = parsePngDimensions(bytes)
  else if (mime === 'image/jpeg') dims = parseJpegDimensions(bytes)
  else if (mime === 'image/webp') dims = parseWebpDimensions(bytes)
  else if (mime === 'image/gif') dims = parseGifDimensions(bytes)
  else if (mime === 'image/bmp') dims = parseBmpDimensions(bytes)

  if (!dims) {
    throw new RouteError('invalid')
  }
  const pixels = dims.width * dims.height
  if (!Number.isFinite(pixels) || pixels <= 0) {
    throw new RouteError('invalid')
  }
  if (pixels > limits.maxPixels) {
    throw new RouteError('oversize')
  }
  return {
    mime,
    width: dims.width,
    height: dims.height,
    pixels,
    byteLength: buffer.byteLength,
  }
}
