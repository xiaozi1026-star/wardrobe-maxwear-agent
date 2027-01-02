/**
 * MaxWear (衣橱枢纽) — Frozen Architecture Contract & Patched Reference Kernel
 *
 * Standards & References:
 * - ISO 9920 / ASHRAE 55 linear garment ensemble thermal resistance (Clo)
 * - GB/T 1335 conservative garment ease interval mapping (no manual tape measure)
 * - CVPR 2018 (Hsiao & Grauman) capsule wardrobe submodular utility formulation
 * - Howard (1966) Expected Value of Sample Information (EVSI - question cost)
 * - ECCV 2018 Polyvore Outfits FITB & SIGIR 2019 Alibaba iFashion POG anti-leakage protocol
 *
 * IMPORTANT (Node 24 compatibility): Keep all TypeScript syntax strictly erasable
 * (no enum / namespace / constructor parameter properties) so `node --test` runs natively.
 *
 * Merge by export name. Keep evaluator, provider credentials and training data out of browser bundles.
 */

// ---------------------------------------------------------------------------
// 1. Domain Contracts (5D Physical Attributes × Multi-Role × China Regional)
// ---------------------------------------------------------------------------

export type ItemId = string // physical instance, not family, OCR event or role
export type Interval = readonly [lo: number, hi: number]
export type ObservationSource = 'measured' | 'confirmed' | 'ocr' | 'inferred'
export type Observation = { range: Interval; source: ObservationSource }

export type LayerRole = 'inner' | 'mid' | 'outer' | 'bottom'
export type BottomSubType = 'pants' | 'shorts' | 'skirt'
export type ColorFamily =
  | 'black'
  | 'white'
  | 'gray'
  | 'beige_oat'
  | 'camel_brown'
  | 'navy'
  | 'denim_blue'
  | 'olive_khaki'
  | 'burgundy_red'
  | 'pastel_soft'
  | 'bright_accent'

export type LengthTier = 'cropped' | 'regular' | 'mid_long' | 'long'
export type FitTier = 'slim' | 'regular' | 'relaxed'
export type TextureTier = 'fuzzy' | 'smooth' | 'balanced'
export type ThicknessTier = 'thin' | 'medium' | 'thick'

export interface FiveDimGarment {
  id: ItemId
  family: string
  name: string
  roles: readonly LayerRole[]
  bottomSubType?: BottomSubType
  color: ColorFamily
  colorHex?: string
  length: LengthTier
  fit: FitTier
  texture: TextureTier
  thickness: ThicknessTier
  /** Optional garment intrinsic thermal insulation in Clo (ISO 9920). */
  clo?: number
  confidence: Readonly<Partial<Record<'color' | 'length' | 'fit' | 'texture' | 'thickness', number>>>
  source: ObservationSource
  imageThumb?: string
  priceCny?: number
}

export type Garment<D extends readonly [string, string, string, string, string]> = {
  instance: ItemId
  family: string
  roles: readonly string[]
  physical: Readonly<Record<D[number], Observation | null>>
}

export type ChinaClimateZone =
  | 'north_heating'
  | 'jiangnan_humid_cold'
  | 'south_warm'
  | 'southwest_mild'
  | 'northwest_dry'

export interface Cell {
  id: string // city x weather x occasion; local trends affect quality only
  mass: number
  k: number // fixed demand for distinct outfits
}

export interface ChinaCityProfile {
  city: string
  zone: ChinaClimateZone
  /** Typical indoor heating temperature in winter (°C); null if unheated. */
  indoorHeatingC: number | null
  /** Relative humidity chill multiplier (1.0 neutral, >1.0 humid-cold bite). */
  humidityFactor: number
  cells: readonly Cell[]
}

export interface LocalTrendPack {
  id: string
  region: string
  season: string
  updatedAt: string
  summary: string
  colorBoosts: Readonly<Partial<Record<ColorFamily, number>>>
  textureBoosts: Readonly<Partial<Record<TextureTier, number>>>
  fitBoosts: Readonly<Partial<Record<FitTier, number>>>
  lengthBoosts: Readonly<Partial<Record<LengthTier, number>>>
  styleTags: readonly string[]
}

export interface UserConstraints {
  city: string
  petiteRedline: boolean
  pearBodyRedline: boolean
  broadShoulderRedline: boolean
  thermalBias: -1 | 0 | 1
  blacklistColors: readonly ColorFamily[]
  blacklistTextures: readonly TextureTier[]
}

export interface DualTrackRecommendation {
  anchor: FiveDimGarment
  anchorStats: MarginalResult
  trend: FiveDimGarment | null
  trendStats: MarginalResult | null
  activeTrendPack: LocalTrendPack
  rationale: string
}

export interface AntiImpulseVerdict {
  verdict: 'BUY' | 'CONSIDER' | 'NO_BUY'
  netUtility: number
  delta: number
  conflictCount: number
  conflicts: readonly string[]
  redundancyHit: boolean
  smartPivot: {
    candidate: FiveDimGarment
    delta: number
    liftVsOriginal: number
    reason: string
  } | null
}

export interface EvalMetricSummary {
  model: string
  hit1: number
  mrr: number
  ndcg5: number
  macroHubHit1: number
  physicalViolationRate: number
  redundancyErrorRate: number
  avgWearDaysGain: number
  ci95Hit1?: readonly [number, number]
}

export interface EvalBenchmarkReport {
  generatedAt: string
  datasetVersions: Record<string, string>
  protocols: Record<Protocol, EvalMetricSummary[]>
  notes: readonly string[]
}

// ---------------------------------------------------------------------------
// 2. Standards-Based Helpers (ISO 9920 Clo & GB/T 1335 Ease Intervals)
// ---------------------------------------------------------------------------

/** Baseline single-garment Clo values adapted from ISO 9920 tables. */
export const ISO_9920_CLO_BASE: Readonly<Record<LayerRole, Readonly<Record<ThicknessTier, number>>>> = {
  inner: { thin: 0.14, medium: 0.25, thick: 0.36 },
  mid: { thin: 0.22, medium: 0.38, thick: 0.56 },
  outer: { thin: 0.28, medium: 0.52, thick: 0.85 },
  bottom: { thin: 0.15, medium: 0.25, thick: 0.38 },
}

/** ISO 9920 linear ensemble thermal resistance: I_cl = 0.835 * sum(I_cl_i) + 0.161. */
export function computeEnsembleClo(itemClos: readonly number[]): number {
  if (itemClos.length === 0) return 0
  let sum = 0
  for (const clo of itemClos) {
    requireOk(Number.isFinite(clo) && clo >= 0, 'bad clo')
    sum += clo
  }
  return 0.835 * sum + 0.161
}

export type Zone = 'chest' | 'armhole' | 'sleeve' | 'waist' | 'hip'

/**
 * Conservative GB/T 1335-inspired ease intervals (mm over reference body datum)
 * so discrete 5D tags map cleanly into `Clearance` without requiring manual tape measurements.
 */
const GBT_1335_CAPACITY_MM: Readonly<Record<Zone, Readonly<Record<FitTier, Interval>>>> = {
  chest: { slim: [905, 940], regular: [965, 1025], relaxed: [1045, 1145] },
  armhole: { slim: [385, 412], regular: [425, 465], relaxed: [472, 525] },
  sleeve: { slim: [275, 302], regular: [315, 355], relaxed: [362, 415] },
  waist: { slim: [680, 718], regular: [730, 782], relaxed: [792, 865] },
  hip: { slim: [920, 958], regular: [970, 1022], relaxed: [1032, 1115] },
}

const GBT_1335_BASE_BODY_DEMAND_MM: Readonly<Record<Zone, Interval>> = {
  chest: [870, 900],
  armhole: [360, 385],
  sleeve: [255, 275],
  waist: [660, 695],
  hip: [900, 935],
}

const LAYER_BULK_MM: Readonly<Record<Zone, Readonly<Record<ThicknessTier, number>>>> = {
  chest: { thin: 18, medium: 44, thick: 85 },
  armhole: { thin: 10, medium: 24, thick: 46 },
  sleeve: { thin: 10, medium: 26, thick: 48 },
  waist: { thin: 10, medium: 20, thick: 38 },
  hip: { thin: 10, medium: 20, thick: 38 },
}

const FIT_EXTRA_BULK_MM: Readonly<Record<FitTier, number>> = {
  slim: 0,
  regular: 14,
  relaxed: 36,
}

export interface LayerSpec {
  fit: FitTier
  thickness: ThicknessTier
}

export function ordinalToClearance(
  outerFit: FitTier,
  outerThickness: ThicknessTier,
  innerLayers: readonly LayerSpec[],
  zone: Zone,
  verified: boolean,
  source: ObservationSource,
): Clearance {
  const [capLo, capHi] = GBT_1335_CAPACITY_MM[zone][outerFit]
  // Thick outer shells slightly reduce internal safe lining ease.
  const shellDeduct = outerThickness === 'thick' ? 12 : outerThickness === 'medium' ? 4 : 0
  const capacity: Observation = {
    range: [Math.max(0, capLo - shellDeduct), Math.max(0, capHi - shellDeduct)],
    source,
  }

  const [baseLo, baseHi] = GBT_1335_BASE_BODY_DEMAND_MM[zone]
  let addLo = 0
  let addHi = 0
  for (const layer of innerLayers) {
    const bulk = LAYER_BULK_MM[zone][layer.thickness] + FIT_EXTRA_BULK_MM[layer.fit]
    // Compressed envelope minimum demand vs relaxed envelope upper demand
    addLo += Math.round(bulk * 0.78)
    addHi += Math.round(bulk * 1.1)
  }
  const demand: Observation = {
    range: [baseLo + addLo, baseHi + addHi],
    source,
  }

  return {
    zone,
    capacity,
    demand,
    verifiedBounds: verified,
    risk: null,
  }
}

// ---------------------------------------------------------------------------
// 3. Physical Clearance & Submodular Marginal Utility Kernel (P0-1 & P0-3 Patched)
// ---------------------------------------------------------------------------

export interface Clearance {
  zone: Zone
  // In mm. Capacity includes maximum safe stretch for this closure state.
  // Demand is the compressed envelope of body + ALL inner layers, with minimum ease.
  capacity: Observation | null
  demand: Observation | null
  // Conservative bounds, same cross section, closure, pose and measurement convention.
  verifiedBounds: boolean
  // Calibrated conditional probability of failure; null means uncalibrated.
  risk: number | null
}

function requireOk(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg)
}

function unit(x: number) {
  requireOk(Number.isFinite(x) && x >= 0 && x <= 1, 'probability/quality')
  return x
}

function trusted(v: Observation) {
  return v.source === 'measured' || v.source === 'confirmed'
}

export type Fit =
  | { kind: 'block'; zone: Zone }
  | { kind: 'score'; factor: number; unknown: Zone[] }

export function fit(
  checks: readonly Clearance[],
  outerHasSleeves: boolean,
  softLambda: number,
): Fit {
  requireOk(Number.isFinite(softLambda) && softLambda >= 0, 'lambda')
  const unknown = new Set<Zone>()
  let worst = 0
  // Caller emits a null check even for missing evidence at each applicable zone.
  requireOk(checks.some((c) => c.zone !== 'sleeve' || outerHasSleeves), 'empty geometry')
  for (const c of checks) {
    if (c.zone === 'sleeve' && !outerHasSleeves) continue
    const a = c.capacity
    const b = c.demand
    for (const v of [a, b]) {
      if (v) {
        const [lo, hi] = v.range
        requireOk(lo >= 0 && lo <= hi && Number.isFinite(hi), 'bad bounds')
      }
    }
    const sure = a && b && c.verifiedBounds && trusted(a) && trusted(b)
    if (sure && a.range[1] < b.range[0]) return { kind: 'block', zone: c.zone }
    if (sure && a.range[0] >= b.range[1]) continue

    if (c.risk !== null) {
      worst = Math.max(worst, unit(c.risk)) // soft cost, not a joint probability
      continue
    }

    // P0-1 FIX: Unverified/overlapping/missing checks with null risk MUST NOT receive a free 1.0 score.
    unknown.add(c.zone)
    let inferredRisk = 0.2
    if (a && b) {
      if (a.range[1] < b.range[0]) {
        // Likely hard collision even though source is OCR/inferred
        inferredRisk = 0.85
      } else if (a.range[0] >= b.range[1]) {
        // Likely safe clearance, small epistemic uncertainty floor
        inferredRisk = 0.1
      } else {
        // Overlapping intervals: monotonic tightening probability estimate
        const span = a.range[1] - a.range[0] + (b.range[1] - b.range[0])
        const violationWidth = b.range[1] - a.range[0]
        const raw = span > 0 ? violationWidth / span : 0.5
        inferredRisk = Math.max(0.15, Math.min(0.8, raw))
      }
    }
    worst = Math.max(worst, inferredRisk)
  }
  return { kind: 'score', factor: Math.exp(-softLambda * worst), unknown: [...unknown] }
}

export interface Look {
  ids: readonly ItemId[]
  cell: string
  recipe: string // direction, formula, closure; only used as witness
  quality: number // after climate/style, before fit
  fit: Fit
}

export function lookKey(ids: readonly ItemId[]) {
  requireOk(
    ids.length && ids.every((id) => typeof id === 'string' && id.length > 0) && new Set(ids).size === ids.length,
    'duplicate/empty instance',
  )
  return JSON.stringify([...ids].sort())
}

type Best = { q: number; recipe: string; uncertain: boolean; ids: readonly ItemId[] }
type Bucket = Map<string, Best>

function put(b: Bucket, key: string, value: Best) {
  const old = b.get(key)
  if (
    !old ||
    value.q > old.q ||
    (value.q === old.q &&
      (old.uncertain !== value.uncertain ? old.uncertain : value.recipe < old.recipe))
  ) {
    b.set(key, value)
  }
}

function top(b: Bucket, k: number) {
  return [...b].sort(([a, x], [z, y]) => y.q - x.q || (a < z ? -1 : a > z ? 1 : 0)).slice(0, k)
}

export interface MarginalResult {
  baseline: number
  delta: number
  /** Outfit-key -> incremental contribution (exact sum equals delta). */
  lit: Map<string, number>
  /** Existing wardrobe item -> conserved share of marginal utility (exact sum equals multi-item delta). */
  itemGains: Map<ItemId, number>
  /** Existing wardrobe items absent from baseline Top-K across all cells but activated by x. */
  rescuedOrphans: ItemId[]
  witnesses: { cell: string; key: string; recipe: string; gain: number; uncertain: boolean }[]
}

// One posterior world, frozen wardrobe W. Inputs partitioned by ownership.
// Non-additive SVG contributions use a deterministic insertion order.
export function marginal(
  cells: readonly Cell[],
  W: ReadonlySet<ItemId>,
  x: ItemId,
  base: Iterable<Look>,
  fresh: Iterable<Look>,
): MarginalResult {
  requireOk(!W.has(x) && !!x, 'x already owned')
  const buckets = new Map<string, { old: Bucket; add: Bucket }>()
  let mass = 0
  for (const c of cells) {
    requireOk(!buckets.has(c.id) && Number.isSafeInteger(c.k) && c.k > 0, 'cell')
    buckets.set(c.id, { old: new Map(), add: new Map() })
    mass += unit(c.mass)
  }
  requireOk(Math.abs(mass - 1) < 1e-8, 'cell mass')

  function collect(rows: Iterable<Look>, add: boolean) {
    for (const r of rows) {
      const key = lookKey(r.ids)
      const b = buckets.get(r.cell)
      requireOk(
        b && r.ids.includes(x) === add && r.ids.every((i) => i === x || W.has(i)),
        'ownership/cell',
      )
      if (r.fit.kind === 'block') continue
      const q = unit(r.quality) * unit(r.fit.factor)
      if (q > 0) {
        put(add ? b.add : b.old, key, {
          q,
          recipe: r.recipe,
          uncertain: r.fit.unknown.length > 0,
          ids: [...r.ids],
        })
      }
    }
  }
  collect(base, false)
  collect(fresh, true)

  const lit = new Map<string, number>()
  const itemGains = new Map<ItemId, number>()
  const baselineTopKItems = new Set<ItemId>()
  const witnesses: { cell: string; key: string; recipe: string; gain: number; uncertain: boolean }[] = []
  let delta = 0
  let baseline = 0

  for (const c of cells) {
    const b = buckets.get(c.id)!
    const oldTop = top(b.old, c.k)
    for (const [, v] of oldTop) {
      for (const id of v.ids) baselineTopKItems.add(id)
    }
    const current = oldTop.map(([, v]) => v.q) // descending
    const weight = c.mass / c.k
    baseline += weight * current.reduce((s, q) => s + q, 0)
    for (const [key, v] of top(b.add, c.k)) {
      const next = v.q
      const lost = current.length < c.k ? 0 : current[current.length - 1]
      if (next <= lost) break
      const gain = weight * (next - lost)
      if (current.length === c.k) current.pop()
      current.push(next)
      current.sort((a, z) => z - a)
      if (gain > 0) {
        delta += gain
        lit.set(key, (lit.get(key) ?? 0) + gain)
        // P0-3 FIX: Conserved per-node attribution across existing wardrobe members in the outfit.
        const members = v.ids.filter((id) => id !== x)
        if (members.length > 0) {
          const share = gain / members.length
          for (const member of members) {
            itemGains.set(member, (itemGains.get(member) ?? 0) + share)
          }
        }
        witnesses.push({ cell: c.id, key, recipe: v.recipe, gain, uncertain: v.uncertain })
      }
    }
  }

  const rescuedOrphans = [...W]
    .filter((id) => !baselineTopKItems.has(id) && (itemGains.get(id) ?? 0) > 0)
    .sort()

  return { baseline, delta, lit, itemGains, rescuedOrphans, witnesses }
}

// ---------------------------------------------------------------------------
// 4. Worker EVSI Questioning & Incremental World Builder (P1-1 Patched)
// ---------------------------------------------------------------------------

export type Decision = 'NO_BUY' | 'BUY' | `PIVOT:${string}`
export type Revision = {
  requestId: number
  wardrobeRev: number
  posteriorRev: number
  contextRev: number
  rulesRev: number
  actionsRev: number
}
export type Card = {
  id: string
  answers: number // includes skip
  likelihood: Float64Array // [world,answer], row stochastic
  cost: number // in utility units, never bits
}
export type Worlds = {
  actions: readonly Decision[]
  p: Float64Array
  reward: Float64Array // [world,action]
}

export type WorldSliceReply = Revision & {
  state: 'partial' | 'complete'
  completedCells: number
  totalCells: number
  worlds: Worlds | null
}

/**
 * P1-1 FIX: Time-sliced incremental builder for the Worlds reward matrix so the
 * Dedicated Worker stays strictly within its 30ms end-to-end budget even before EVSI runs.
 */
export function compileWorldsSlice(
  rev: Revision,
  worldCount: number,
  actions: readonly Decision[],
  probs: Float64Array,
  computeReward: (worldIdx: number, actionIdx: number) => number,
) {
  const m = actions.length
  requireOk(
    Number.isSafeInteger(worldCount) &&
      worldCount > 0 &&
      m >= 2 &&
      new Set(actions).size === m &&
      actions[0] === 'NO_BUY' &&
      actions.includes('BUY') &&
      probs.length === worldCount,
    'world slice shape',
  )
  let totalProb = 0
  for (let i = 0; i < worldCount; i++) totalProb += unit(probs[i])
  requireOk(Math.abs(totalProb - 1) < 1e-8, 'world slice posterior')

  const reward = new Float64Array(worldCount * m)
  const totalCells = worldCount * m
  let cursor = 0

  return function stepUntil(localDeadline: number): WorldSliceReply {
    while (cursor < totalCells && performance.now() < localDeadline) {
      const worldIdx = Math.floor(cursor / m)
      const actionIdx = cursor % m
      const value = actionIdx === 0 ? 0 : computeReward(worldIdx, actionIdx)
      requireOk(Number.isFinite(value) && Math.abs(value) <= 1, 'reward')
      reward[cursor] = value
      cursor++
    }
    const complete = cursor === totalCells
    return {
      ...rev,
      state: complete ? 'complete' : 'partial',
      completedCells: cursor,
      totalCells,
      worlds: complete ? { actions, p: probs, reward } : null,
    }
  }
}

export function compileQuestions(w: Worlds, cards: readonly Card[]) {
  const n = w.p.length
  const m = w.actions.length
  requireOk(
    n > 0 &&
      m >= 2 &&
      new Set(w.actions).size === m &&
      w.actions[0] === 'NO_BUY' &&
      w.actions.includes('BUY') &&
      w.reward.length === n * m,
    'world shape',
  )
  requireOk(new Set(cards.map((c) => c.id)).size === cards.length, 'duplicate question')
  const best = new Uint32Array(n)
  const prior = new Float64Array(m)
  const freq = new Float64Array(m)
  let total = 0
  let maxAnswers = 0
  for (let i = 0; i < n; i++) {
    const p = unit(w.p[i])
    total += p
    for (let j = 0; j < m; j++) {
      const value = w.reward[i * m + j]
      requireOk(Number.isFinite(value) && Math.abs(value) <= 1 && (j !== 0 || value === 0), 'reward')
      prior[j] += p * value
      if (value > w.reward[i * m + best[i]]) best[i] = j
    }
    freq[best[i]] += p
  }
  requireOk(Math.abs(total - 1) < 1e-8, 'posterior')
  for (const c of cards) {
    requireOk(
      Number.isSafeInteger(c.answers) &&
        c.answers >= 2 &&
        c.likelihood.length === n * c.answers &&
        Number.isFinite(c.cost) &&
        c.cost >= 0,
      'card',
    )
    maxAnswers = Math.max(maxAnswers, c.answers)
    for (let i = 0; i < n; i++) {
      let p = 0
      for (let j = 0; j < c.answers; j++) p += unit(c.likelihood[i * c.answers + j])
      requireOk(Math.abs(p - 1) < 1e-8, 'likelihood')
    }
  }
  const joint = new Float64Array(maxAnswers * m)
  const sums = new Float64Array(maxAnswers * m)
  const py = new Float64Array(maxAnswers)
  let before = 0
  for (const v of prior) before = Math.max(before, v)
  // Invoke serially in the owning worker. Input buffers are immutable after compilation.
  return function evaluate(index: number) {
    const c = cards[index]
    const b = c.answers
    joint.fill(0)
    sums.fill(0)
    py.fill(0)
    for (let i = 0; i < n; i++) {
      for (let y = 0; y < b; y++) {
        const p = w.p[i] * c.likelihood[i * b + y]
        if (!p) continue
        py[y] += p
        joint[y * m + best[i]] += p
        for (let j = 0; j < m; j++) sums[y * m + j] += p * w.reward[i * m + j]
      }
    }
    let bits = 0
    let after = 0
    for (let y = 0; y < b; y++) {
      let value = 0
      for (let j = 0; j < m; j++) {
        const z = joint[y * m + j]
        if (z > 0) bits += z * (Math.log2(z) - Math.log2(py[y]) - Math.log2(freq[j]))
        value = Math.max(value, sums[y * m + j])
      }
      after += value
    }
    const evsi = Math.max(0, after - before)
    return { id: c.id, bits: Math.max(0, bits), evsi, net: evsi - c.cost }
  }
}

export type QuestionResult = ReturnType<ReturnType<typeof compileQuestions>>
export type QuestionReply = Revision & {
  state: 'partial' | 'complete'
  evaluated: number
  total: number
  best: QuestionResult | null
}

// Check budget between cards only. Limit each card's n*b*m before scheduling.
// Worker caller should yield a task (e.g. setTimeout) between slices and drop stale revisions.
export function questionSlices(rev: Revision, w: Worlds, cards: readonly Card[]) {
  const evaluate = compileQuestions(w, cards)
  let next = 0
  let best: QuestionResult | null = null
  return function runUntil(localDeadline: number): QuestionReply {
    while (next < cards.length && performance.now() < localDeadline) {
      const r = evaluate(next++)
      if (r.net > 1e-10 && (!best || r.net > best.net || (r.net === best.net && r.bits > best.bits))) {
        best = r
      }
    }
    return {
      ...rev,
      state: next === cards.length ? 'complete' : 'partial',
      evaluated: next,
      total: cards.length,
      best,
    }
  }
}

// ---------------------------------------------------------------------------
// 5. Zero-Cost ModelScope 7860 Gateway Kernel (P0-2 Patched)
// ---------------------------------------------------------------------------

export const limits = {
  port: 7860,
  host: '0.0.0.0',
  ingress: 8,
  upstream: 4,
  pending: 8,
  waitersPerKey: 4,
  totalMs: 18000,
  queueMs: 500,
  primaryMs: 9500,
  backupMs: 6500,
  reserveMs: 500,
  minAttemptMs: 1500,
  inputBytes: 2 * 1024 ** 2,
  maxPixels: 4_000_000,
  outputBytes: 64 * 1024,
  cacheBytes: 16 * 1024 ** 2,
  cacheEntries: 2048,
  cacheTtlMs: 300_000,
  ipKeys: 10_000,
  ipBurst: 3,
  ipPerMinute: 6,
} as const

export type Provider = 'zhipu' | 'siliconflow-cn'
export type Route = {
  provider: Provider
  model: string
  vision: boolean
  zeroSpendEnforced: boolean
  verifiedUntilEpochMs: number
}
export type Failure =
  | 'cancel'
  | 'deadline'
  | 'attempt_timeout'
  | 'busy'
  | 'network'
  | 'server'
  | 'rate'
  | 'invalid'
  | 'policy'
  | 'auth'
  | 'billing'
  | 'oversize'
  | 'schema'
  | 'unavailable'

export class RouteError extends Error {
  code: Failure
  constructor(code: Failure) {
    super(code)
    this.code = code
  }
}

export interface Flight {
  signal: AbortSignal // owned by flight, canceled by last subscriber or shutdown
  deadline: number // monotonic, set at ingress, includes queue + request body
  needImage: boolean
  allowed: ReadonlySet<Provider>
}

export type Validated<T> = { provider: Provider; model: string; data: T }

// P0-2 FIX: Distinguish client/flight-scoped terminal failures from provider-scoped failures.
// Provider-scoped auth/billing/schema faults fail over cleanly to the healthy backup provider.
const CLIENT_TERMINAL: ReadonlySet<Failure> = new Set([
  'invalid',
  'policy',
  'oversize',
  'cancel',
  'deadline',
])

const PROVIDER_FAILOVER: ReadonlySet<Failure> = new Set([
  'attempt_timeout',
  'network',
  'server',
  'rate',
  'busy',
  'auth',
  'billing',
  'schema',
])

// Adapter MUST honor signal for fetch and all reads, normalize provider business codes,
// validate the final JSON and never write to HTTP/cache. No speculative parallel attempts.
export async function route<T>(
  f: Flight,
  primary: Route,
  backup: Route,
  invoke: (r: Route, signal: AbortSignal) => Promise<T>,
): Promise<Validated<T>> {
  const end = f.deadline - limits.reserveMs
  const check = () => {
    if (f.signal.aborted) throw new RouteError('cancel')
    if (!(performance.now() < end) || !Number.isFinite(end)) throw new RouteError('deadline')
  }
  check()
  let last = new RouteError('unavailable')
  for (const [r, cap] of [
    [primary, limits.primaryMs],
    [backup, limits.backupMs],
  ] as const) {
    check()
    if (
      !r.zeroSpendEnforced ||
      !(Date.now() < r.verifiedUntilEpochMs) ||
      (f.needImage && !r.vision) ||
      !f.allowed.has(r.provider)
    ) {
      continue
    }
    const now = performance.now()
    const until = Math.min(end, now + cap)
    if (until - now < limits.minAttemptMs) throw new RouteError('deadline')
    const ac = new AbortController()
    const cancel = () => ac.abort(new RouteError('cancel'))
    f.signal.addEventListener('abort', cancel, { once: true })
    const timer = setTimeout(() => ac.abort(new RouteError('attempt_timeout')), until - now)
    try {
      const data = await invoke(r, ac.signal)
      check()
      if (ac.signal.aborted || performance.now() >= until) throw new RouteError('attempt_timeout')
      return { provider: r.provider, model: r.model, data }
    } catch (e) {
      check()
      if (e instanceof RouteError && CLIENT_TERMINAL.has(e.code)) throw e
      if (e instanceof RouteError && !PROVIDER_FAILOVER.has(e.code)) throw e
      if (ac.signal.aborted) last = new RouteError('attempt_timeout')
      else if (e instanceof RouteError) last = e
      else throw e
    } finally {
      clearTimeout(timer)
      f.signal.removeEventListener('abort', cancel)
      ac.abort()
    }
  }
  throw last
}

// For successful responses only. Use fetch(..., { signal, redirect: 'error' }).
// On non-2xx also consume bounded error bytes or explicitly cancel the response.
export async function readBounded(res: Response, signal: AbortSignal): Promise<string> {
  if (!res.body) throw new RouteError('schema')
  const reader = res.body.getReader()
  const bytes = new Uint8Array(limits.outputBytes)
  let offset = 0
  let done = false
  try {
    while (true) {
      signal.throwIfAborted()
      const part = await reader.read()
      signal.throwIfAborted()
      if (part.done) {
        done = true
        break
      }
      if (part.value.length > bytes.length - offset) throw new RouteError('oversize')
      bytes.set(part.value, offset)
      offset += part.value.length
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset))
  } finally {
    if (!done) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown }
type Shared<T> = { controller: AbortController; notify: Set<(r: Outcome<T>) => void> }

export function singleFlight<T>(commit: (key: string, value: T) => void) {
  const active = new Map<string, Shared<T>>()
  function join(key: string, caller: AbortSignal, start: (signal: AbortSignal) => Promise<T>) {
    if (caller.aborted) return Promise.reject<T>(new RouteError('cancel'))
    const old = active.get(key)
    if (old ? old.notify.size >= limits.waitersPerKey : active.size >= limits.upstream + limits.pending) {
      return Promise.reject<T>(new RouteError('busy'))
    }
    const job: Shared<T> = old ?? { controller: new AbortController(), notify: new Set() }
    if (!old) active.set(key, job)
    const promise = new Promise<T>((resolve, reject) => {
      const notify = (r: Outcome<T>) => {
        caller.removeEventListener('abort', cancel)
        job.notify.delete(notify)
        if (r.ok) resolve(r.value)
        else reject(r.error)
      }
      const cancel = () => {
        notify({ ok: false, error: new RouteError('cancel') })
        if (!job.notify.size && active.get(key) === job) {
          active.delete(key)
          job.controller.abort()
        }
      }
      job.notify.add(notify)
      caller.addEventListener('abort', cancel, { once: true })
    })
    if (!old) {
      void (async () => {
        let result: Outcome<T>
        try {
          const value = await start(job.controller.signal)
          if (job.controller.signal.aborted || active.get(key) !== job) return
          commit(key, value)
          result = { ok: true, value }
        } catch (error) {
          result = { ok: false, error }
        } finally {
          if (active.get(key) === job) active.delete(key)
        }
        for (const notify of job.notify) notify(result)
      })()
    }
    return promise
  }
  return { join, size: () => active.size }
}

// ---------------------------------------------------------------------------
// 6. Offline Academic Evaluator Kernel (Polyvore Disjoint FITB & POG Anti-Leakage)
// ---------------------------------------------------------------------------

export type Protocol = 'polyvore-disjoint-fitb' | 'pog-warm-hub' | 'pog-item-cold'
export type TrainStats = { degree: number; partners: number }

export function trainGraph(rows: Iterable<readonly string[]>) {
  const seen = new Set<string>()
  const neighbors = new Map<string, Set<string>>()
  const degree = new Map<string, number>()
  for (const ids of rows) {
    const key = lookKey(ids)
    requireOk(ids.length >= 2, 'singleton')
    if (seen.has(key)) continue
    seen.add(key)
    for (const id of ids) {
      degree.set(id, (degree.get(id) ?? 0) + 1)
      let adj = neighbors.get(id)
      if (!adj) neighbors.set(id, (adj = new Set()))
      for (const j of ids) if (j !== id) adj.add(j)
    }
  }
  const stats = new Map<string, TrainStats>()
  for (const [id, deg] of degree) stats.set(id, { degree: deg, partners: neighbors.get(id)!.size })
  return { stats, seen }
}

export type Meta = {
  id: string
  family: string
  category: string
  // Not raw ID, source position, URL or outfit-derived feature.
  attributes: readonly number[]
}

export interface RankInput {
  context: readonly (readonly number[])[]
  candidates: readonly (readonly number[])[]
}

export type Sealed = { input: RankInput; gold: number; ids: string[] }
type Random = () => number // seeded independently of gold, persisted per query

function permute<T>(a: T[], rng: Random) {
  for (let i = a.length - 1; i > 0; i--) {
    const u = rng()
    requireOk(u >= 0 && u < 1, 'rng')
    const j = Math.floor(u * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function seal(ctx: Meta[], pool: Meta[], answer: string, rng: Random): Sealed {
  requireOk(ctx.length && pool.length >= 2, 'query')
  const all = [...ctx, ...pool]
  lookKey(all.map((v) => v.id))
  lookKey(all.map((v) => v.family))
  const width = all[0].attributes.length
  requireOk(
    width > 0 && all.every((v) => v.attributes.length === width && v.attributes.every(Number.isFinite)),
    'features',
  )
  const ids = permute([...pool], rng).map((v) => v.id)
  const gold = ids.indexOf(answer)
  requireOk(gold >= 0, 'missing answer')
  const features = new Map(all.map((v) => [v.id, [...v.attributes]]))
  // Do not hand the enclosing Sealed object to the ranker, even by type assertion.
  return {
    input: {
      context: permute([...ctx], rng).map((v) => features.get(v.id)!),
      candidates: ids.map((id) => features.get(id)!),
    },
    gold,
    ids,
  }
}

export type FitbRow = { items: string[]; candidates: string[]; label: number | string }

export function officialFITB(row: FitbRow, mapping: ReadonlyMap<string, Meta>, rng: Random) {
  const resolve = (ref: string) => {
    const v = mapping.get(ref)
    requireOk(v, 'unresolved outfit_index')
    return v
  }
  const label = Number(row.label)
  requireOk(
    Number.isSafeInteger(label) &&
      label >= 0 &&
      label < row.candidates.length &&
      String(label) === String(row.label),
    'label must be zero based',
  )
  const pool = row.candidates.map(resolve)
  return seal(row.items.map(resolve), pool, pool[label].id, rng)
}

// Pre-index pools by category, train degree bin and train hub flag.
// Catalog must be canonical (one representative per family); negatives are unlabeled.
// Hard selection uses a frozen context-only retrieval score, NEVER similarity to gold.
export function warmHub(
  ctx: Meta[],
  gold: Meta,
  pool: readonly Meta[],
  train: ReturnType<typeof trainGraph>,
  threshold: number,
  count: number,
  rng: Random,
  hardScore?: (context: RankInput['context'], candidate: readonly number[]) => number,
) {
  requireOk(Number.isSafeInteger(count) && count >= 2 && threshold >= 1, 'sampling config')
  const g = train.stats.get(gold.id)
  requireOk(g && g.partners >= threshold, 'not a training hub')
  const ids = ctx.map((v) => v.id)
  const families = new Set(ctx.map((v) => v.family))
  requireOk(!train.seen.has(lookKey([...ids, gold.id])), 'train positive in query')
  families.add(gold.family)
  const eligible: Meta[] = []
  for (const v of pool) {
    const t = train.stats.get(v.id)
    if (
      !t ||
      v.id === gold.id ||
      v.category !== gold.category ||
      t.partners < threshold ||
      Math.floor(Math.log2(t.degree)) !== Math.floor(Math.log2(g.degree)) ||
      families.has(v.family) ||
      train.seen.has(lookKey([...ids, v.id]))
    ) {
      continue
    }
    families.add(v.family)
    eligible.push(v)
  }
  if (eligible.length < count - 1) return null // log insufficient_stratum, never silently widen
  permute(eligible, rng)
  let negatives = eligible.slice(0, count - 1)
  if (hardScore) {
    const context = ctx.map((i) => [...i.attributes])
    const ranked = eligible.map((v) => ({ v, s: hardScore(context, v.attributes) }))
    requireOk(
      ranked.every((x) => Number.isFinite(x.s)),
      'retrieval',
    )
    negatives = ranked
      .sort((a, b) => b.s - a.s)
      .slice(0, count - 1)
      .map((x) => x.v)
  }
  return seal(ctx, [gold, ...negatives], gold.id, rng)
}

// Fractional credit under uniform random tie breaking. All equal => exact 1/K.
export function hit1(scores: readonly number[], gold: number) {
  requireOk(
    Number.isInteger(gold) && gold >= 0 && gold < scores.length && scores.every(Number.isFinite),
    'scores',
  )
  const s = scores[gold]
  return scores.some((x) => x > s) ? 0 : 1 / scores.filter((x) => x === s).length
}

// Audit canonical families before masking or graph construction. Feed positives only.
// nearGroup is an optional group frozen by the deduplication pipeline before splitting.
export function splitAudit(cold: boolean) {
  const groups = new Map<string, string>()
  const families = new Map<string, string>()
  function claim(map: Map<string, string>, key: string, split: string) {
    const prior = map.get(key)
    requireOk(!prior || prior === split, 'cross-split overlap')
    map.set(key, split)
  }
  return (split: 'train' | 'valid' | 'test', rows: Iterable<{ items: Meta[]; nearGroup?: string }>) => {
    for (const row of rows) {
      const ids = row.items.map((v) => v.family)
      claim(groups, 'set:' + lookKey(ids), split)
      if (row.nearGroup) claim(groups, 'near:' + row.nearGroup, split)
      if (cold) for (const id of ids) claim(families, id, split)
    }
  }
}
