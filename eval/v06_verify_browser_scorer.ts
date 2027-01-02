/**
 * MaxWear v0.6.0 Stage B3/B4 · 真实前端 TypeScript 端侧模型独立盲测、分组配对 Bootstrap 与 5 城中国真实衣橱零违规审计
 *
 * 1. 直接调用真实前端产物 src/engine/learnedCompatibility.ts + src/engine/learnedWeights.ts
 *    与旧版 src/engine/evaluator.ts (scoreFeatureRankInput) 在锁定 Apparel-Core Strict Disjoint 测试集 (n=3845) 重测；
 * 2. 强制断言 TypeScript 端侧打分与 PyTorch 导出打分数值一致 (maxAbsDiff < 1e-3)；
 * 3. 执行 1,000 次按套装/共享正例商品连通簇分组的配对 Bootstrap，输出全部 6 级模型 95% CI 与 Gate 1 放行判定；
 * 4. 实测端侧单套评分 P50/P95 延迟 (< 2ms) 与权重体积 (< 200KB)；
 * 5. 在完全未参训的 5 城中国真实衣橱（上海/北京/广州/成都/哈尔滨）盲比旧版 vs 新端侧模型首推，
 *    校验禁穿/黑名单/GB/T 1335硬阻断/全年适穿天数零漂移/重复单品暂缓裁决 0 违规。
 */
import assert from 'node:assert/strict'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import {
  evaluateCandidate,
  generateWardrobeLooks,
  getCityProfile,
  PERSONA_PRESETS,
  scoreFeatureRankInput,
  scoreOutfitCompatibility,
  type FiveDimGarment,
  type RankInput,
} from '../src/engine/index.ts'
import {
  embedBrowserFeatureInput,
  LEARNED_WEIGHTS_META,
  scoreBrowserCandidateLogit,
  scoreLearnedOutfitCompatibility,
} from '../src/engine/learnedCompatibility.ts'
import { namedGarmentHex } from '../src/engine/garmentColors.ts'
import { fit, hit1, ordinalToClearance } from '../src/engine/types.ts'
import type { PersonalConstraints } from '../src/engine/chinaCitiesCatalog.ts'
import type { BrowserFeatureInput } from '../src/engine/learnedFeatures.ts'

const round4 = (n: number) => Number(n.toFixed(4))

function lcg(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

interface ExportedQuestion {
  set_id: string
  gold: number
  target_sem: string
  ctx_ids: string[]
  cand_ids: string[]
  ctx_garments: BrowserFeatureInput[]
  cand_garments: BrowserFeatureInput[]
  ctx_12d: number[][]
  cand_12d: number[][]
  py_browser_logits: number[]
  py_research_logits: number[]
  py_research_phys_logits: number[]
  py_cooc_logits: number[]
}

const FITS = ['slim', 'regular', 'relaxed'] as const
const THICKNESS = ['thin', 'medium', 'thick'] as const

function inspectViolation12d(ctx: readonly (readonly number[])[], x: readonly number[]): boolean {
  const seasonConflict = ctx.some(
    (a) => Math.abs(a[11] - x[11]) === 1 && Math.max(x[9], a[9]) >= 0.5 && Math.min(x[9], a[9]) <= 0.2,
  )
  if (seasonConflict) return true
  const layers = [...ctx, x].filter((a) => a[0] !== 3)
  for (const shell of layers) {
    const inside = layers.filter((a) => a[0] < shell[0])
    if (!inside.length || (shell !== x && !inside.includes(x))) continue
    const checks = (['chest', 'armhole', 'sleeve'] as const).map((zone) =>
      ordinalToClearance(
        FITS[shell[6]],
        THICKNESS[shell[8]],
        inside
          .filter((a) => zone !== 'sleeve' || a[10])
          .map((a) => ({ fit: FITS[a[6]], thickness: THICKNESS[a[8]] })),
        zone,
        true,
        'confirmed',
      ),
    )
    const f = fit(checks, !!shell[10], 1)
    if (f.kind === 'block') return true
  }
  return false
}

function computeClusters(questions: readonly ExportedQuestion[]): number[][] {
  const n = questions.length
  const parent = Array.from({ length: n }, (_, i) => i)
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[ra] = rb
  }
  const itemOwner = new Map<string, number>()
  const setOwner = new Map<string, number>()
  for (let i = 0; i < n; i++) {
    const q = questions[i]
    const prevSet = setOwner.get(q.set_id)
    if (prevSet !== undefined) union(i, prevSet)
    else setOwner.set(q.set_id, i)
    for (const iid of [...q.ctx_ids, q.cand_ids[q.gold]]) {
      const prev = itemOwner.get(iid)
      if (prev !== undefined) union(i, prev)
      else itemOwner.set(iid, i)
    }
  }
  const groups = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    const r = find(i)
    let arr = groups.get(r)
    if (!arr) {
      arr = []
      groups.set(r, arr)
    }
    arr.push(i)
  }
  return [...groups.values()]
}

function clusterPairedBootstrap(
  a: readonly number[],
  b: readonly number[],
  clusters: readonly (readonly number[])[],
  nBoot = 1000,
  seed = 7719,
) {
  const rand = lcg(seed)
  const m = clusters.length
  const cSumA = new Float64Array(m)
  const cSumB = new Float64Array(m)
  const cLen = new Float64Array(m)
  let sumA = 0
  let sumB = 0
  for (let c = 0; c < m; c++) {
    const idxs = clusters[c]
    let sa = 0
    let sb = 0
    for (const idx of idxs) {
      sa += a[idx]
      sb += b[idx]
    }
    cSumA[c] = sa
    cSumB[c] = sb
    cLen[c] = idxs.length
    sumA += sa
    sumB += sb
  }
  const n = a.length
  const pointA = sumA / n
  const pointB = sumB / n
  const pointDiff = pointA - pointB

  const bootA: number[] = []
  const bootDiff: number[] = []
  for (let k = 0; k < nBoot; k++) {
    let sa = 0
    let sb = 0
    let den = 0
    for (let j = 0; j < m; j++) {
      const pick = Math.floor(rand() * m)
      sa += cSumA[pick]
      sb += cSumB[pick]
      den += cLen[pick]
    }
    const ma = sa / den
    const mb = sb / den
    bootA.push(ma)
    bootDiff.push(ma - mb)
  }
  bootA.sort((x, y) => x - y)
  bootDiff.sort((x, y) => x - y)
  const loA = bootA[Math.floor(0.025 * nBoot)]
  const hiA = bootA[Math.floor(0.975 * nBoot) - 1]
  const loD = bootDiff[Math.floor(0.025 * nBoot)]
  const hiD = bootDiff[Math.floor(0.975 * nBoot) - 1]
  return {
    pointA: round4(pointA),
    ci95A: [round4(loA), round4(hiA)] as const,
    pointB: round4(pointB),
    pointDiff: round4(pointDiff),
    ci95Diff: [round4(loD), round4(hiD)] as const,
    strictlyPositive: loD > 0,
    nClusters: m,
    nBoot,
  }
}

function scoreMetrics(scores: readonly number[], gold: number, rand: () => number) {
  const g = scores[gold]
  const eps = 1e-12
  const ahead = scores.filter((s) => s > g + eps).length
  const ties = scores.filter((s) => Math.abs(s - g) <= eps).length
  const hAvg = hit1(scores, gold)
  const maxS = Math.max(...scores)
  const topIdxs = scores.map((s, i) => (Math.abs(s - maxS) <= eps ? i : -1)).filter((i) => i >= 0)
  const chosen = topIdxs.length === 1 ? topIdxs[0] : topIdxs[Math.floor(rand() * topIdxs.length)]
  const hSeed = chosen === gold ? 1 : 0
  let mrr = 0
  let ndcg = 0
  for (let k = 0; k < ties; k++) {
    const r = ahead + k + 1
    mrr += 1 / r
    ndcg += 1 / Math.log2(r + 1)
  }
  mrr /= ties
  ndcg /= ties
  const sorted = [...scores].sort((x, y) => y - x)
  const exactTie = sorted[0] - sorted[1] < 1e-9 ? 1 : 0
  const nearTie1e3 = sorted[0] - sorted[1] < 1e-3 ? 1 : 0
  return { hAvg, hSeed, mrr, ndcg, exactTie, nearTie1e3, chosen }
}

// 1. Load locked Apparel-Core Strict Zero-Overlap test bundle
const pyReport = JSON.parse(readFileSync('eval/v06_python_train_results.json', 'utf8'))
const bundle = JSON.parse(readFileSync('eval/.cache/polyvore_disjoint/v06_apparel_test_bundle.json', 'utf8')) as {
  nQuestions: number
  questions: ExportedQuestion[]
}
const questions = bundle.questions
const N = questions.length
const clusters = computeClusters(questions)
console.log(`Loaded locked Apparel-Core Strict Zero-Overlap test bundle: n=${N}, clusters=${clusters.length}`)

// 2. Score all 6 tiers directly in TypeScript and verify exact Python <-> TypeScript parity
const scoresByTier: Record<string, number[][]> = {
  '1_Random Baseline': [],
  '2_Category Co-occurrence Baseline': [],
  '3_Legacy MaxWear v0.5 Heuristic': [],
  '4_Research Type-Aware Model (ResNet-34 + Text/Cat)': [],
  '5_Research Learned + Physics Guardrail': [],
  '6_Browser Deployable Model (End-Side TypeScript)': [],
}

let maxPyTsDiff = 0
const tsLatenciesMs: number[] = []

for (let i = 0; i < N; i++) {
  const q = questions[i]
  // Tier 1: Random (exact tie expectation)
  scoresByTier['1_Random Baseline'].push([0, 0, 0, 0])
  // Tier 2: Category Co-occurrence (train-only)
  scoresByTier['2_Category Co-occurrence Baseline'].push(q.py_cooc_logits)
  // Tier 3: Exact Legacy MaxWear v0.5 Heuristic (real TS scoreFeatureRankInput)
  const rankIn: RankInput = { context: q.ctx_12d, candidates: q.cand_12d }
  const legacyScores = scoreFeatureRankInput(rankIn, 'full')
  scoresByTier['3_Legacy MaxWear v0.5 Heuristic'].push(legacyScores)
  // Tier 4 & 5: Research Models (RTX 4060 real ResNet-34 + text/cat)
  scoresByTier['4_Research Type-Aware Model (ResNet-34 + Text/Cat)'].push(q.py_research_logits)
  scoresByTier['5_Research Learned + Physics Guardrail'].push(q.py_research_phys_logits)
  // Tier 6: REAL Frontend TypeScript Browser Deployable Model!
  const tStart = performance.now()
  const ctxEmb = q.ctx_garments.map(embedBrowserFeatureInput)
  const tsLogits = q.cand_garments.map((cg) => scoreBrowserCandidateLogit(ctxEmb, embedBrowserFeatureInput(cg)))
  const tEnd = performance.now()
  if (i < 1000) tsLatenciesMs.push(tEnd - tStart)
  scoresByTier['6_Browser Deployable Model (End-Side TypeScript)'].push(tsLogits)

  for (let k = 0; k < 4; k++) {
    maxPyTsDiff = Math.max(maxPyTsDiff, Math.abs(tsLogits[k] - q.py_browser_logits[k]))
  }
}

console.log(`Python <-> TypeScript Browser Scorer maxAbsDiff across ${N * 4} logits: ${maxPyTsDiff.toExponential(3)}`)
assert.ok(maxPyTsDiff < 1e-4, `Python/TS parity drift too large: ${maxPyTsDiff}`)

// Compute 6-tier summary table + Cluster-Grouped Paired Bootstrap
const tierHit1Raw: Record<string, number[]> = {}
const tierSummaries: Record<string, unknown> = {}
const tieRand = lcg(20260699)

console.log('\n=== Locked Apparel-Core Strict Zero-Overlap Test (n=' + N + ', 0 train-item overlap) ===')
for (const [tier, allScores] of Object.entries(scoresByTier)) {
  const hAvgArr: number[] = []
  let hSeedSum = 0
  let mrrSum = 0
  let ndcgSum = 0
  let exactTieSum = 0
  let nearTieSum = 0
  let physViolSum = 0
  for (let i = 0; i < N; i++) {
    const q = questions[i]
    const sc = allScores[i]
    const m = scoreMetrics(sc, q.gold, tieRand)
    hAvgArr.push(m.hAvg)
    hSeedSum += m.hSeed
    mrrSum += m.mrr
    ndcgSum += m.ndcg
    exactTieSum += m.exactTie
    nearTieSum += m.nearTie1e3
    // Violation of top-1 (tie-averaged if tied)
    const maxS = Math.max(...sc)
    const winners = sc.map((s, idx) => (Math.abs(s - maxS) <= 1e-12 ? idx : -1)).filter((idx) => idx >= 0)
    const v =
      winners.reduce((acc, idx) => acc + Number(inspectViolation12d(q.ctx_12d, q.cand_12d[idx])), 0) /
      winners.length
    physViolSum += v
  }
  tierHit1Raw[tier] = hAvgArr
  const randRef = Array.from({ length: N }, () => 0.25)
  const boot = clusterPairedBootstrap(hAvgArr, randRef, clusters)
  const summary = {
    model: tier.slice(2),
    hit1: boot.pointA,
    ci95Hit1: boot.ci95A,
    hit1Seeded: round4(hSeedSum / N),
    mrr: round4(mrrSum / N),
    ndcg5: round4(ndcgSum / N),
    exactTieRate: round4(exactTieSum / N),
    nearTie1e3Rate: round4(nearTieSum / N),
    physicalViolationRate: round4(physViolSum / N),
  }
  tierSummaries[tier] = summary
  console.log(
    `  ${summary.model.padEnd(48)} Hit@1=${summary.hit1.toFixed(4)} CI=[${summary.ci95Hit1[0].toFixed(4)}, ${summary.ci95Hit1[1].toFixed(4)}] MRR=${summary.mrr.toFixed(4)} PhysViol=${(summary.physicalViolationRate * 100).toFixed(1)}%`,
  )
}

const pairedTests = {
  browserTS_vs_random: clusterPairedBootstrap(
    tierHit1Raw['6_Browser Deployable Model (End-Side TypeScript)'],
    tierHit1Raw['1_Random Baseline'],
    clusters,
  ),
  browserTS_vs_legacyV05: clusterPairedBootstrap(
    tierHit1Raw['6_Browser Deployable Model (End-Side TypeScript)'],
    tierHit1Raw['3_Legacy MaxWear v0.5 Heuristic'],
    clusters,
  ),
  browserTS_vs_cooccurrence: clusterPairedBootstrap(
    tierHit1Raw['6_Browser Deployable Model (End-Side TypeScript)'],
    tierHit1Raw['2_Category Co-occurrence Baseline'],
    clusters,
  ),
  research_vs_legacyV05: clusterPairedBootstrap(
    tierHit1Raw['4_Research Type-Aware Model (ResNet-34 + Text/Cat)'],
    tierHit1Raw['3_Legacy MaxWear v0.5 Heuristic'],
    clusters,
  ),
  researchPlusPhys_vs_legacyV05: clusterPairedBootstrap(
    tierHit1Raw['5_Research Learned + Physics Guardrail'],
    tierHit1Raw['3_Legacy MaxWear v0.5 Heuristic'],
    clusters,
  ),
  legacyV05_vs_random: clusterPairedBootstrap(
    tierHit1Raw['3_Legacy MaxWear v0.5 Heuristic'],
    tierHit1Raw['1_Random Baseline'],
    clusters,
  ),
}

console.log('\n=== Cluster-Grouped Paired Bootstrap 95% CI (1,000 resamples) ===')
for (const [k, v] of Object.entries(pairedTests)) {
  console.log(
    `  ${k.padEnd(32)} diff=${(v.pointDiff >= 0 ? '+' : '') + v.pointDiff.toFixed(4)} 95%CI=[${v.ci95Diff[0].toFixed(4)}, ${v.ci95Diff[1].toFixed(4)}] strictlyPositive=${v.strictlyPositive}`,
  )
}

// 3. Measure exact TypeScript single-outfit latency (P50 / P95) & weight artifact sizes
const outfitBenchLatencies: number[] = []
const shWardrobe = PERSONA_PRESETS[0].wardrobe
const benchOutfits: FiveDimGarment[][] = [
  [shWardrobe[0], shWardrobe[5], shWardrobe[7]],
  [shWardrobe[2], shWardrobe[6], shWardrobe[10]],
  [shWardrobe[0], shWardrobe[3], shWardrobe[8]],
  [shWardrobe[0], shWardrobe[1], shWardrobe[9]],
]
// Warm up JIT
for (let i = 0; i < 200; i++) scoreLearnedOutfitCompatibility(benchOutfits[i % benchOutfits.length])
for (let i = 0; i < 2000; i++) {
  const o = benchOutfits[i % benchOutfits.length]
  const t0 = performance.now()
  scoreLearnedOutfitCompatibility(o)
  outfitBenchLatencies.push(performance.now() - t0)
}
outfitBenchLatencies.sort((a, b) => a - b)
tsLatenciesMs.sort((a, b) => a - b)
const latencyStats = {
  singleOutfitP50Ms: Number(outfitBenchLatencies[Math.floor(outfitBenchLatencies.length * 0.5)].toFixed(4)),
  singleOutfitP95Ms: Number(outfitBenchLatencies[Math.floor(outfitBenchLatencies.length * 0.95)].toFixed(4)),
  fitb4WayP50Ms: Number(tsLatenciesMs[Math.floor(tsLatenciesMs.length * 0.5)].toFixed(4)),
  fitb4WayP95Ms: Number(tsLatenciesMs[Math.floor(tsLatenciesMs.length * 0.95)].toFixed(4)),
  weightsTsBytes: statSync('src/engine/learnedWeights.ts').size,
  weightsRawInt8Bytes: LEARNED_WEIGHTS_META.rawInt8Bytes,
  weightsRawFloat32Bytes: LEARNED_WEIGHTS_META.rawFloat32Bytes,
  weightsRawTotalBytes: LEARNED_WEIGHTS_META.rawTotalBytes,
  vocabSize: LEARNED_WEIGHTS_META.vocabSize,
  quantization: LEARNED_WEIGHTS_META.quantization,
  learnedCompatTsBytes: statSync('src/engine/learnedCompatibility.ts').size,
  learnedFeaturesTsBytes: statSync('src/engine/learnedFeatures.ts').size,
}
console.log('\n=== End-Side Latency & Artifact Size ===', latencyStats)
assert.ok(latencyStats.weightsTsBytes < 200 * 1024, 'Weights file exceeds 200 KB!')
assert.ok(latencyStats.singleOutfitP95Ms < 2.0, 'Single-outfit P95 latency exceeds 2 ms!')

// 4. Stage B4: Untrained Real Chinese 5-City Wardrobe Blind Comparison + Hard Redline Zero-Violation Audit
function mkPiece(
  id: string,
  name: string,
  role: FiveDimGarment['roles'][number],
  color: FiveDimGarment['color'],
  length: FiveDimGarment['length'],
  fitT: FiveDimGarment['fit'],
  texture: FiveDimGarment['texture'],
  thickness: FiveDimGarment['thickness'],
  bottomSubType?: FiveDimGarment['bottomSubType'],
): FiveDimGarment {
  return {
    id,
    family: name,
    name,
    roles: [role],
    color,
    colorHex: namedGarmentHex(name, color),
    length,
    fit: fitT,
    texture,
    thickness,
    bottomSubType,
    confidence: { color: 1, length: 1, fit: 1, texture: 1, thickness: 1 },
    source: 'confirmed',
  }
}

const chengduScenario = {
  id: 'chengdu-humid-winter',
  city: '成都',
  label: '成都 · 湿冷冬日（含禁裙装/颜色黑名单约束检验）',
  constraints: {
    city: '成都',
    petiteRedline: false,
    pearBodyRedline: false,
    broadShoulderRedline: false,
    thermalBias: 1,
    blacklistColors: ['bright_accent'],
    blacklistTextures: [],
    bottomPreference: 'pants_only',
  } as PersonalConstraints,
  wardrobe: [
    mkPiece('cd01', '本白加厚打底衫', 'inner', 'white', 'regular', 'slim', 'balanced', 'medium'),
    mkPiece('cd02', '燕麦色羊绒毛衣', 'mid', 'beige_oat', 'regular', 'regular', 'fuzzy', 'thick'),
    mkPiece('cd03', '藏青连帽卫衣', 'mid', 'navy', 'regular', 'relaxed', 'fuzzy', 'thick'),
    mkPiece('cd04', '炭灰双面呢大衣', 'outer', 'gray', 'long', 'relaxed', 'balanced', 'thick'),
    mkPiece('cd05', '橄榄绿防风冲锋衣', 'outer', 'olive_khaki', 'mid_long', 'relaxed', 'smooth', 'thick'),
    mkPiece('cd06', '黑色加绒直筒裤', 'bottom', 'black', 'long', 'regular', 'balanced', 'thick', 'pants'),
    mkPiece('cd07', '复古蓝直筒牛仔裤', 'bottom', 'denim_blue', 'long', 'regular', 'balanced', 'medium', 'pants'),
    mkPiece('cd08', '酒红百褶半身裙', 'bottom', 'burgundy_red', 'mid_long', 'relaxed', 'smooth', 'medium', 'skirt'),
  ],
  candidate: mkPiece('cd-cand', '焦糖色高领美利奴针织衫', 'mid', 'camel_brown', 'regular', 'regular', 'balanced', 'medium'),
}

const harbinScenario = {
  id: 'harbin-extreme-cold',
  city: '哈尔滨',
  label: '哈尔滨 · -18°C 极寒 + 暖气房（含修身外壳塞重磅卫衣实测硬阻断检验）',
  constraints: {
    city: '哈尔滨',
    petiteRedline: false,
    pearBodyRedline: false,
    broadShoulderRedline: false,
    thermalBias: 0,
    blacklistColors: [],
    blacklistTextures: [],
    bottomPreference: 'all',
  } as PersonalConstraints,
  wardrobe: [
    mkPiece('hb01', '白色精梳保暖打底衫', 'inner', 'white', 'regular', 'slim', 'balanced', 'medium'),
    mkPiece('hb02', '燕麦色粗针羊绒毛衣', 'mid', 'beige_oat', 'regular', 'regular', 'fuzzy', 'thick'),
    mkPiece('hb03', '藏青重磅加绒卫衣', 'mid', 'navy', 'regular', 'relaxed', 'fuzzy', 'thick'),
    mkPiece('hb04', '黑色修身正肩西装', 'outer', 'black', 'mid_long', 'slim', 'balanced', 'medium'),
    mkPiece('hb05', '炭黑加厚长款鹅绒服', 'outer', 'black', 'long', 'relaxed', 'smooth', 'thick'),
    mkPiece('hb06', '黑色加绒阔腿裤', 'bottom', 'black', 'long', 'relaxed', 'balanced', 'thick', 'pants'),
    mkPiece('hb07', '原色加厚直筒牛仔裤', 'bottom', 'denim_blue', 'long', 'regular', 'balanced', 'thick', 'pants'),
  ],
  candidate: mkPiece('hb-cand', '深灰半拉链美利奴针织衫', 'mid', 'gray', 'regular', 'regular', 'balanced', 'medium'),
}

const fiveChinaScenarios = [
  {
    id: PERSONA_PRESETS[0].id,
    city: PERSONA_PRESETS[0].city,
    label: '上海 · 通勤梨形（静安林悦）',
    constraints: PERSONA_PRESETS[0].constraints as PersonalConstraints,
    wardrobe: PERSONA_PRESETS[0].wardrobe,
    candidate: PERSONA_PRESETS[0].sampleCandidate,
  },
  {
    id: PERSONA_PRESETS[1].id,
    city: PERSONA_PRESETS[1].city,
    label: '北京 · 24°C 暖气房（海淀周扬）',
    constraints: PERSONA_PRESETS[1].constraints as PersonalConstraints,
    wardrobe: PERSONA_PRESETS[1].wardrobe,
    candidate: PERSONA_PRESETS[1].sampleCandidate,
  },
  {
    id: PERSONA_PRESETS[2].id,
    city: PERSONA_PRESETS[2].city,
    label: '广州 · 158cm 小个子（广州阿禾）',
    constraints: PERSONA_PRESETS[2].constraints as PersonalConstraints,
    wardrobe: PERSONA_PRESETS[2].wardrobe,
    candidate: PERSONA_PRESETS[2].sampleCandidate,
  },
  chengduScenario,
  harbinScenario,
]

// Hard redline audit checks
const redlineAudit = {
  pantsOnlySkirtViolations: 0,
  skirtsOnlyPantsViolations: 0,
  blacklistViolations: 0,
  confirmedGbtEaseBlockViolations: 0,
  duplicateNoBuyDriftCount: 0,
}

// Check 1: Chengdu pants_only excludes skirt cd08
const cdEval = evaluateCandidate(chengduScenario.wardrobe, chengduScenario.candidate, chengduScenario.constraints)
const cdLooks = generateWardrobeLooks(
  chengduScenario.wardrobe,
  cdEval.cityProfile,
  chengduScenario.constraints,
  undefined,
  chengduScenario.candidate,
).freshLooks
for (const l of cdLooks) {
  if (l.ids.includes('cd08')) redlineAudit.pantsOnlySkirtViolations++
}
// Check 2: Skirts-only check on Shanghai excludes all pants
const shSkirtsOnly = evaluateCandidate(
  PERSONA_PRESETS[0].wardrobe,
  PERSONA_PRESETS[0].sampleCandidate,
  { ...PERSONA_PRESETS[0].constraints, bottomPreference: 'skirts_only' },
)
const shSkirtsLooks = generateWardrobeLooks(
  PERSONA_PRESETS[0].wardrobe,
  shSkirtsOnly.cityProfile,
  { ...PERSONA_PRESETS[0].constraints, bottomPreference: 'skirts_only' } as PersonalConstraints,
  undefined,
  PERSONA_PRESETS[0].sampleCandidate,
).freshLooks
for (const l of shSkirtsLooks) {
  if (l.ids.some((id) => ['sh08', 'sh10', 'sh11'].includes(id))) redlineAudit.skirtsOnlyPantsViolations++
}
// Check 3: Blacklist color/texture excludes candidate immediately
const blCand = mkPiece('bl-test', '正红亮色厚毛衣', 'mid', 'bright_accent', 'regular', 'regular', 'fuzzy', 'thick')
const blEval = evaluateCandidate(chengduScenario.wardrobe, blCand, chengduScenario.constraints)
if (blEval.marginal.witnesses.length > 0 || blEval.incrementLedger.newlyCoveredDays > 0) {
  redlineAudit.blacklistViolations++
}
// Check 4: Confirmed GB/T 1335 slim blazer (hb04) over heavy relaxed hoodie (hb03) MUST hard block
const hbCity = getCityProfile('哈尔滨')
const blockCheck = scoreOutfitCompatibility(
  [harbinScenario.wardrobe[2], harbinScenario.wardrobe[3], harbinScenario.wardrobe[5]],
  hbCity,
  hbCity.cells[0].id,
  harbinScenario.constraints,
)
if (blockCheck.fit.kind !== 'block') redlineAudit.confirmedGbtEaseBlockViolations++
// Check 5: Exact duplicate garment in Shanghai must remain NO_BUY with 0 newlyCoveredDays
const dupCand = { ...PERSONA_PRESETS[0].wardrobe[5], id: 'dup-blazer-test' }
const dupEval = evaluateCandidate(PERSONA_PRESETS[0].wardrobe, dupCand, PERSONA_PRESETS[0].constraints)
if (dupEval.verdict.verdict !== 'NO_BUY' || dupEval.incrementLedger.newlyCoveredDays !== 0) {
  redlineAudit.duplicateNoBuyDriftCount++
}

const chinaCaseComparisons = fiveChinaScenarios.map((sc) => {
  const res = evaluateCandidate(sc.wardrobe, sc.candidate, sc.constraints)
  const itemMap = new Map<string, FiveDimGarment>([...sc.wardrobe, sc.candidate].map((g) => [g.id, g]))
  const looks = generateWardrobeLooks(sc.wardrobe, res.cityProfile, sc.constraints, undefined, sc.candidate).freshLooks
  // Deduplicate feasible outfits by sorted ids keeping max quality
  const byKey = new Map<string, { ids: string[]; names: string[]; legacyQ: number; learnedScore: number }>()
  for (const l of looks) {
    const key = [...l.ids].sort().join('|')
    const garments = l.ids.map((id) => itemMap.get(id)!).filter(Boolean)
    if (garments.length < 2) continue
    const prev = byKey.get(key)
    const q = round4(l.quality * (l.fit.kind === 'score' ? l.fit.factor : 0))
    if (!prev || q > prev.legacyQ) {
      byKey.set(key, {
        ids: [...l.ids],
        names: garments.map((g) => g.name),
        legacyQ: q,
        learnedScore: round4(scoreLearnedOutfitCompatibility(garments)),
      })
    }
  }
  const uniqueOutfits = [...byKey.values()]
  const topLegacy = [...uniqueOutfits].sort((a, b) => b.legacyQ - a.legacyQ)[0] ?? null
  const topLearned = [...uniqueOutfits].sort((a, b) => b.learnedScore - a.learnedScore)[0] ?? null
  return {
    id: sc.id,
    city: sc.city,
    label: sc.label,
    candidate: sc.candidate.name,
    verdict: res.verdict.verdict,
    newlyCoveredDays: res.incrementLedger.newlyCoveredDays,
    suitableDaysPerYear: res.incrementLedger.suitableDaysPerYear,
    feasibleOutfitCount: uniqueOutfits.length,
    topLegacyOutfit: topLegacy,
    topLearnedOutfit: topLearned,
  }
})

console.log('\n=== 5-City Untrained Chinese Wardrobe Blind Comparison & Hard Redline Audit ===')
console.log('Redline audit (all MUST be 0):', redlineAudit)
for (const c of chinaCaseComparisons) {
  console.log(
    `  [${c.city}] ${c.candidate} -> verdict=${c.verdict}, newDays=${c.newlyCoveredDays}, feasible=${c.feasibleOutfitCount}`,
  )
  if (c.topLegacyOutfit) console.log(`     Legacy Top-1:  ${c.topLegacyOutfit.names.join(' + ')} (q=${c.topLegacyOutfit.legacyQ}, learned=${c.topLegacyOutfit.learnedScore})`)
  if (c.topLearnedOutfit) console.log(`     Learned Top-1: ${c.topLearnedOutfit.names.join(' + ')} (learned=${c.topLearnedOutfit.learnedScore}, q=${c.topLearnedOutfit.legacyQ})`)
}

assert.equal(Object.values(redlineAudit).reduce((s, x) => s + x, 0), 0, 'Hard redline violation detected!')

const gate1Passed =
  pairedTests.browserTS_vs_random.strictlyPositive &&
  pairedTests.browserTS_vs_legacyV05.strictlyPositive &&
  Object.values(redlineAudit).every((v) => v === 0) &&
  latencyStats.weightsTsBytes < 200 * 1024 &&
  latencyStats.singleOutfitP95Ms < 2.0

console.log('\n======================================================')
console.log(`GATE 1 DECISION: ${gate1Passed ? 'PASS -> APPROVE END-SIDE INTEGRATION (v0.6.0)' : 'HOLD -> KEEP LEGACY RANKING'}`)
console.log('======================================================')

const finalAudit = {
  generatedAt: new Date().toISOString(),
  gate1Decision: gate1Passed ? 'PASS' : 'HOLD',
  pythonTsParityMaxAbsDiff: Number(maxPyTsDiff.toExponential(4)),
  hardware: pyReport.hardware,
  datasetAudit: pyReport.datasetAudit,
  hyperparamsTunedStrictlyOnValid: pyReport.hyperparamsTunedStrictlyOnValid,
  fullOfficialDisjointTest: pyReport.fullOfficialDisjointTest,
  apparelCoreStrictDisjointTest: {
    nQuestions: N,
    nClusters: clusters.length,
    maxClusterSize: Math.max(...clusters.map((c) => c.length)),
    sixModelTiers: Object.values(tierSummaries),
    clusterGroupedPairedBootstrap95CI: pairedTests,
  },
  endSidePerformanceAndSize: latencyStats,
  untrainedChina5CityAudit: {
    hardRedlineZeroViolations: redlineAudit,
    scenarios: chinaCaseComparisons,
  },
}

writeFileSync('eval/v06_experiment_results.json', JSON.stringify(finalAudit, null, 2) + '\n')
console.log('Saved eval/v06_experiment_results.json')
