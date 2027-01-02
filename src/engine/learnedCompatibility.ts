/**
 * MaxWear v0.6.1 · 轻量细粒度 Int8 量化跨语言端侧兼容打分头
 * (62D Cross-Lingual Physics/OKLab + Top-1,280 Fashion Token Bag Int8 + Type-Aware Pairwise MLP)
 *
 * 严格产品边界：
 * - 只负责在物理可穿候选组合之间对“搭配协调优先级”打分与排序；
 * - 绝不绕过用户禁穿偏好、颜色/材质黑名单、GB/T 1335 硬阻断或 ISO 9920 极寒/暖气房约束；
 * - 绝不改写全年按日去重覆盖天数 newlyCoveredDays 或重复购买暂缓裁决；
 * - 100% 离线纯浏览器计算（对称 Int8 量化总包 < 160 KB，< 0.2 ms 单套推理，零大图模型，零隐私上传）。
 */
import type { FiveDimGarment } from './types.ts'
import {
  BROWSER_FEAT_DIM,
  computePairFeaturesInto,
  encodeBrowserFeatureInput,
  encodeFiveDimGarmentForLearned,
  NUM_ARCHETYPES,
  PAIR_FEAT_DIM,
  type BrowserFeatureInput,
  type EncodedBrowserGarment,
} from './learnedFeatures.ts'
import {
  F32_SLICES,
  FASHION_VOCAB_PACKED,
  INT8_SLICES,
  LEARNED_WEIGHTS_META,
  WEIGHTS_F32_BASE64,
  WEIGHTS_I8_BASE64,
} from './learnedWeights.ts'

export { LEARNED_WEIGHTS_META }

const EMB_DIM = 48
const STRUCT_HIDDEN = 64
const PAIR_HIDDEN = 48
const MAX_TOKENS_PER_ITEM = 36

interface UnpackedWeights {
  vocabMap: Map<string, number> // token -> 0..V-1
  tokIdf: Float32Array // (V)
  tokEmbQ: Int8Array // (V, 48)
  tokEmbS: Float32Array // (48) per-column scale
  tokLnW: Float32Array // (48)
  tokLnB: Float32Array // (48)
  struct1WQ: Int8Array // (64, 62)
  struct1WS: Float32Array // (64) per-row scale
  struct1B: Float32Array // (64)
  structLnW: Float32Array // (64)
  structLnB: Float32Array // (64)
  fuseWQ: Int8Array // (48, 112)
  fuseWS: Float32Array // (48) per-row scale
  fuseB: Float32Array // (48)
  fuseLnW: Float32Array // (48)
  fuseLnB: Float32Array // (48)
  roleMasks: Float32Array // (10, 48) already softplus-positive
  archBias: Float32Array // (24, 24) symmetric
  pair1WQ: Int8Array // (48, 112)
  pair1WS: Float32Array // (48) per-row scale
  pair1B: Float32Array // (48)
  pair2W: Float32Array // (48)
  pair2B: number
}

let cachedWeights: UnpackedWeights | null = null

function decodeBase64ToBytes(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return bytes
  }
  const buf = Buffer.from(b64, 'base64')
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

function decodeBase64ToInt8(b64: string): Int8Array {
  const bytes = decodeBase64ToBytes(b64)
  return new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function decodeBase64ToFloat32(b64: string): Float32Array {
  const bytes = decodeBase64ToBytes(b64)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const len = bytes.byteLength / 4
  const out = new Float32Array(len)
  for (let i = 0; i < len; i++) out[i] = view.getFloat32(i * 4, true)
  return out
}

function getWeights(): UnpackedWeights {
  if (cachedWeights) return cachedWeights
  const flatI8 = decodeBase64ToInt8(WEIGHTS_I8_BASE64)
  const flatF32 = decodeBase64ToFloat32(WEIGHTS_F32_BASE64)
  const sliceI8 = (k: keyof typeof INT8_SLICES) => {
    const [start, count] = INT8_SLICES[k]
    return flatI8.subarray(start, start + count)
  }
  const sliceF32 = (k: keyof typeof F32_SLICES) => {
    const [start, count] = F32_SLICES[k]
    return flatF32.subarray(start, start + count)
  }
  const vocabList = FASHION_VOCAB_PACKED ? FASHION_VOCAB_PACKED.split('|') : []
  const vocabMap = new Map<string, number>()
  for (let i = 0; i < vocabList.length; i++) vocabMap.set(vocabList[i], i)

  cachedWeights = {
    vocabMap,
    tokIdf: sliceF32('tokIdf'),
    tokEmbQ: sliceI8('tokEmbQ'),
    tokEmbS: sliceF32('tokEmbS'),
    tokLnW: sliceF32('tokLnW'),
    tokLnB: sliceF32('tokLnB'),
    struct1WQ: sliceI8('struct1WQ'),
    struct1WS: sliceF32('struct1WS'),
    struct1B: sliceF32('struct1B'),
    structLnW: sliceF32('structLnW'),
    structLnB: sliceF32('structLnB'),
    fuseWQ: sliceI8('fuseWQ'),
    fuseWS: sliceF32('fuseWS'),
    fuseB: sliceF32('fuseB'),
    fuseLnW: sliceF32('fuseLnW'),
    fuseLnB: sliceF32('fuseLnB'),
    roleMasks: sliceF32('roleMasks'),
    archBias: sliceF32('archBias'),
    pair1WQ: sliceI8('pair1WQ'),
    pair1WS: sliceF32('pair1WS'),
    pair1B: sliceF32('pair1B'),
    pair2W: sliceF32('pair2W'),
    pair2B: sliceF32('pair2B')[0],
  }
  return cachedWeights
}

// Fast exact GELU matching PyTorch nn.functional.gelu
function erfApprox(x: number): number {
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const t = 1 / (1 + 0.3275911 * ax)
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-ax * ax)
  return sign * y
}

const INV_SQRT2 = Math.SQRT1_2
function gelu(x: number): number {
  return 0.5 * x * (1 + erfApprox(x * INV_SQRT2))
}

function layerNormInPlace(vec: Float32Array, w: Float32Array, b: Float32Array): void {
  const n = vec.length
  let mean = 0
  for (let i = 0; i < n; i++) mean += vec[i]
  mean /= n
  let varSum = 0
  for (let i = 0; i < n; i++) {
    const d = vec[i] - mean
    varSum += d * d
  }
  const invStd = 1 / Math.sqrt(varSum / n + 1e-5)
  for (let i = 0; i < n; i++) {
    vec[i] = (vec[i] - mean) * invStd * w[i] + b[i]
  }
}

function rolePairIdx(r1: number, r2: number): number {
  const lo = r1 < r2 ? r1 : r2
  const hi = r1 < r2 ? r2 : r1
  return lo * 4 - ((lo * (lo - 1)) >> 1) + (hi - lo)
}

export interface EmbeddedGarment {
  encoded: EncodedBrowserGarment
  emb: Float32Array // L2-normalized 48d
}

const structBuf = new Float32Array(STRUCT_HIDDEN)
const tokBuf = new Float32Array(EMB_DIM)
const fuseInBuf = new Float32Array(STRUCT_HIDDEN + EMB_DIM)
const pairFeatBuf = new Float32Array(PAIR_FEAT_DIM)
const pairInBuf = new Float32Array(EMB_DIM * 2 + PAIR_FEAT_DIM)

function embedEncoded(encoded: EncodedBrowserGarment): EmbeddedGarment {
  const w = getWeights()
  const x = encoded.vec

  // 1. Structured 62D branch: Int8 Linear 62 -> 64 + LayerNorm + GELU
  for (let o = 0; o < STRUCT_HIDDEN; o++) {
    let acc = 0
    const rowOff = o * BROWSER_FEAT_DIM
    for (let i = 0; i < BROWSER_FEAT_DIM; i++) {
      const xi = x[i]
      if (xi !== 0) acc += w.struct1WQ[rowOff + i] * xi
    }
    structBuf[o] = acc * w.struct1WS[o] + w.struct1B[o]
  }
  layerNormInPlace(structBuf, w.structLnW, w.structLnB)
  for (let o = 0; o < STRUCT_HIDDEN; o++) structBuf[o] = gelu(structBuf[o])

  // 2. Fine-grained fashion token bag branch: IDF-weighted pooling over Top-1,280 Int8 embeddings
  tokBuf.fill(0)
  const hitSet = new Set<number>()
  for (let i = 0; i < encoded.fashionTokens.length; i++) {
    const idx = w.vocabMap.get(encoded.fashionTokens[i])
    if (idx !== undefined) hitSet.add(idx)
  }
  if (hitSet.size > 0) {
    let hits = [...hitSet]
    if (hits.length > MAX_TOKENS_PER_ITEM) {
      hits.sort((a, b) => w.tokIdf[b] - w.tokIdf[a] || a - b)
      hits = hits.slice(0, MAX_TOKENS_PER_ITEM)
    }
    let wSum = 0
    for (let i = 0; i < hits.length; i++) wSum += w.tokIdf[hits[i]]
    const invW = 1 / Math.max(1e-8, wSum)
    for (let i = 0; i < hits.length; i++) {
      const tid = hits[i]
      const wt = w.tokIdf[tid] * invW
      const rowOff = tid * EMB_DIM
      for (let d = 0; d < EMB_DIM; d++) {
        tokBuf[d] += wt * (w.tokEmbQ[rowOff + d] * w.tokEmbS[d])
      }
    }
  }
  layerNormInPlace(tokBuf, w.tokLnW, w.tokLnB)

  // 3. Fuse [structBuf (64), tokBuf (48)] = 112 -> 48 + LayerNorm + L2 normalize
  fuseInBuf.set(structBuf, 0)
  fuseInBuf.set(tokBuf, STRUCT_HIDDEN)
  const emb = new Float32Array(EMB_DIM)
  const fuseCols = STRUCT_HIDDEN + EMB_DIM
  for (let o = 0; o < EMB_DIM; o++) {
    let acc = 0
    const rowOff = o * fuseCols
    for (let i = 0; i < fuseCols; i++) acc += w.fuseWQ[rowOff + i] * fuseInBuf[i]
    emb[o] = acc * w.fuseWS[o] + w.fuseB[o]
  }
  layerNormInPlace(emb, w.fuseLnW, w.fuseLnB)
  let normSq = 0
  for (let o = 0; o < EMB_DIM; o++) normSq += emb[o] * emb[o]
  const invNorm = 1 / Math.max(1e-12, Math.sqrt(normSq))
  for (let o = 0; o < EMB_DIM; o++) emb[o] *= invNorm

  return { encoded, emb }
}

const garmentCache = new WeakMap<FiveDimGarment, EmbeddedGarment>()

export function embedFiveDimGarment(g: FiveDimGarment): EmbeddedGarment {
  let hit = garmentCache.get(g)
  if (!hit) {
    hit = embedEncoded(encodeFiveDimGarmentForLearned(g))
    garmentCache.set(g, hit)
  }
  return hit
}

export function embedBrowserFeatureInput(g: BrowserFeatureInput): EmbeddedGarment {
  return embedEncoded(encodeBrowserFeatureInput(g))
}

const INV_SQRT_EMB = 1 / Math.sqrt(EMB_DIM)

/** Raw pairwise compatibility logit between two embedded garments. */
export function scoreEmbeddedPairLogit(a: EmbeddedGarment, b: EmbeddedGarment): number {
  const w = getWeights()
  const ea = a.emb
  const eb = b.emb

  // 1. Type-aware role-pair masked dot product
  const rp = rolePairIdx(a.encoded.roleIdx, b.encoded.roleIdx)
  const maskOff = rp * EMB_DIM
  let typeSim = 0
  for (let d = 0; d < EMB_DIM; d++) {
    const m = w.roleMasks[maskOff + d]
    typeSim += ea[d] * m * (eb[d] * m)
  }
  typeSim *= INV_SQRT_EMB

  // 2. Symmetric 24x24 archetype pair compatibility bias
  const abias = w.archBias[a.encoded.archIdx * NUM_ARCHETYPES + b.encoded.archIdx]

  // 3. Pairwise residual MLP: [ea*eb (48), |ea-eb| (48), pairFeat (16)] = 112 -> 48 -> 1
  computePairFeaturesInto(a.encoded.vec, b.encoded.vec, pairFeatBuf)
  for (let d = 0; d < EMB_DIM; d++) {
    pairInBuf[d] = ea[d] * eb[d]
    pairInBuf[EMB_DIM + d] = Math.abs(ea[d] - eb[d])
  }
  for (let k = 0; k < PAIR_FEAT_DIM; k++) pairInBuf[EMB_DIM * 2 + k] = pairFeatBuf[k]

  const pairCols = EMB_DIM * 2 + PAIR_FEAT_DIM
  let mlpOut = w.pair2B
  for (let o = 0; o < PAIR_HIDDEN; o++) {
    let acc = 0
    const rowOff = o * pairCols
    for (let i = 0; i < pairCols; i++) acc += w.pair1WQ[rowOff + i] * pairInBuf[i]
    const h = acc * w.pair1WS[o] + w.pair1B[o]
    mlpOut += w.pair2W[o] * gelu(h)
  }

  return typeSim + abias + mlpOut
}

/** Score a FITB candidate against a context set (returns raw logit, identical to PyTorch Int8 eval). */
export function scoreBrowserCandidateLogit(
  context: readonly EmbeddedGarment[],
  candidate: EmbeddedGarment,
): number {
  if (!context.length) return 0
  let sum = 0
  for (let i = 0; i < context.length; i++) {
    sum += scoreEmbeddedPairLogit(candidate, context[i])
  }
  return sum / context.length
}

/**
 * Score a complete outfit of FiveDimGarments in [0, 1] using the learned cross-lingual
 * Int8 compatibility model (average over all unordered garment pairs, mapped via sigmoid).
 */
export function scoreLearnedOutfitCompatibility(items: readonly FiveDimGarment[]): number {
  if (items.length < 2) return 0.5
  const embedded = items.map(embedFiveDimGarment)
  let sum = 0
  let pairs = 0
  for (let i = 0; i < embedded.length; i++) {
    for (let j = i + 1; j < embedded.length; j++) {
      sum += scoreEmbeddedPairLogit(embedded[i], embedded[j])
      pairs++
    }
  }
  const meanLogit = sum / Math.max(1, pairs)
  return 1 / (1 + Math.exp(-meanLogit))
}
