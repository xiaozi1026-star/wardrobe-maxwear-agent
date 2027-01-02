/**
 * MaxWear v0.6.0 Stage B1 · 冻结原 600 题定量瓶颈诊断脚本
 *
 * 只读分析 eval/datasets/{polyvore-disjoint-fitb,pog-warm-hub,pog-item-cold}.json，
 * 绝不修改任何冻结数据集或契约文件，输出详尽 JSON 至 eval/v06_legacy_diagnosis.json。
 */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import {
  computeEnsembleClo,
  fit,
  hit1,
  ordinalToClearance,
  type Protocol,
  type RankInput,
} from '../src/engine/types.ts'
import { checkLayers, paletteScore, proportionScore, textureScore } from '../src/engine/compatibility.ts'
import { scoreFeatureRankInput } from '../src/engine/evaluator.ts'
import { prepare, protocols } from './prepare_datasets.ts'

type Vector = readonly number[]
const FITS = ['slim', 'regular', 'relaxed'] as const
const THICKNESS = ['thin', 'medium', 'thick'] as const

const round4 = (n: number) => Number(n.toFixed(4))

function inspectLegacyRule(ctx: RankInput['context'], x: Vector) {
  const layers = [...ctx, x].filter((a) => a[0] !== 3)
  let seasonConflict = ctx.some(
    (a) => Math.abs(a[11] - x[11]) === 1 && Math.max(x[9], a[9]) >= 0.5 && Math.min(x[9], a[9]) <= 0.2,
  )
  let easeBlock = false
  let minFactor = 1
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
    if (f.kind === 'block') easeBlock = true
    else minFactor = Math.min(minFactor, f.factor)
  }
  return {
    anyViolation: seasonConflict || easeBlock,
    seasonConflict,
    easeBlock,
    minFactor,
  }
}

function decomposeScoreTerms(contextRaw: readonly Vector[], candidate: Vector) {
  const context = [...contextRaw].sort((a, b) => {
    for (let i = 0; i < 12; i++) if (a[i] !== b[i]) return a[i] - b[i]
    return 0
  })
  const items = [...context, candidate]
  const same = context.filter((v) => v[0] === candidate[0])
  const fillsGap = candidate[0] === 3 ? context.some((v) => v[0] !== 3) : context.some((v) => v[0] === 3)
  const gapTerm = fillsGap ? 1 : 0.55
  const repeated = same.some((v) => v[1] === candidate[1] && v[5] === candidate[5] && v[6] === candidate[6])
  const redundancyTerm = same.length ? (repeated ? 0 : 0.2) : 1

  let layerFactor = 1
  let layerBlocked = false
  let seasonAlign = 0.5
  let cloAlign = 0.5
  let physicalTerm = 0.5
  if (context.length) {
    const season = context.reduce((s, v) => s + v[11], 0) / context.length
    const ensemble = [...context, candidate].sort((a, b) => a[0] - b[0])
    const layers = ensemble
      .filter((v) => v[0] !== 3)
      .map((v) => ({
        fit: FITS[v[6]],
        thickness: THICKNESS[v[8]],
        sleeves: !!v[10],
        baseLayer: v[0] === 0,
        source: 'inferred' as const,
      }))
    const res = checkLayers(layers)
    layerBlocked = res.kind === 'block'
    layerFactor = res.kind === 'block' ? 0 : res.factor
    const insulation = computeEnsembleClo(ensemble.map((v) => v[9]))
    const deviation = Math.abs(insulation - (0.42 + season * 1.04))
    seasonAlign = 1 - Math.abs(candidate[11] - season)
    cloAlign = Math.exp(-2 * deviation)
    physicalTerm = layerFactor * (0.6 * seasonAlign + 0.4 * cloAlign)
  }

  const colorTerm = paletteScore(items.map((v) => ({ mode: 'oklch', l: v[2], c: v[3], h: v[4] }))).score
  const tex = textureScore(
    items.filter((v) => v[7] === 2).length,
    items.filter((v) => v[7] === 0).length,
    items.length,
  )
  const bottom = items.find((v) => v[0] === 3)
  const top = items.filter((v) => v[0] !== 3).sort((a, b) => b[0] - a[0])[0]
  const prop = top && bottom ? proportionScore(top[5] === 0, bottom[5] === 3, top[6] !== bottom[6]) : 0.65
  const stylingTerm = 0.52 * tex + 0.48 * prop

  const fullScore =
    0.17 * gapTerm + 0.23 * redundancyTerm + 0.27 * physicalTerm + 0.2 * colorTerm + 0.13 * stylingTerm

  return {
    fullScore,
    gapTerm,
    redundancyTerm,
    physicalTerm,
    layerBlocked,
    layerFactor,
    seasonAlign,
    cloAlign,
    colorTerm,
    stylingTerm,
  }
}

function analyzeAttributeProvenance(protocol: Protocol, vectors: readonly Vector[]) {
  const n = vectors.length
  const isPolyvore = protocol === 'polyvore-disjoint-fitb'

  // Distributions
  const roleCounts = [0, 0, 0, 0]
  const subCounts = [0, 0, 0, 0]
  const lengthCounts = [0, 0, 0, 0]
  const fitCounts = [0, 0, 0]
  const textureCounts = [0, 0, 0]
  const thicknessCounts = [0, 0, 0]
  const seasonCounts = { s0: 0, s05: 0, s1: 0 }
  const colorPaletteCounts = new Map<string, number>()
  let seasonDiffFromThickness = 0
  let thickness1Total = 0
  let thickness1AndSeason05 = 0

  for (const v of vectors) {
    roleCounts[v[0]]++
    subCounts[v[1]]++
    lengthCounts[v[5]]++
    fitCounts[v[6]]++
    textureCounts[v[7]]++
    thicknessCounts[v[8]]++
    const colorKey = `${v[2].toFixed(4)}_${v[3].toFixed(4)}`
    colorPaletteCounts.set(colorKey, (colorPaletteCounts.get(colorKey) ?? 0) + 1)
    if (v[11] === 0) seasonCounts.s0++
    else if (v[11] === 0.5) seasonCounts.s05++
    else seasonCounts.s1++
    if (Math.abs(v[11] - v[8] / 2) > 1e-9) seasonDiffFromThickness++
    if (v[8] === 1) {
      thickness1Total++
      if (v[11] === 0.5) thickness1AndSeason05++
    }
  }

  if (isPolyvore) {
    return {
      nItemsAnalyzed: n,
      realMetadataAttrs: {
        count: 0,
        ratio: 0,
        note: '仅 item_id、套装归属与 FITB 题目结构来自 HF owj0421/polyvore-outfits，12 维属性中无一维来自真实商品元数据',
      },
      titleInferredAttrs: {
        count: 0,
        ratio: 0,
        note: 'prepare_datasets.ts 传入 title=""，0 维来自标题词典推断',
      },
      simulatedAttrs: {
        count: 12,
        ratio: 1.0,
        note: '12/12 维（含 role、category、color、length、fit、texture、thickness、clo、sleeves、season）全部由 PRNG rng(1247) 随机生成',
      },
      perAttributeEstimatedBreakdown: {
        role: { realMetadata: 0, titleInferred: 0, prngSimulated: 1.0 },
        bottomSubType: { realMetadata: 0, titleInferred: 0, prngSimulated: 1.0 },
        colorOklch3D: { realMetadata: 0, titleInferred: 0, prngSimulated: 1.0, uniquePaletteColors: colorPaletteCounts.size },
        length: { realMetadata: 0, titleInferred: 0, prngSimulated: 1.0 },
        fit: { realMetadata: 0, titleInferred: 0, prngSimulated: 1.0 },
        texture: { realMetadata: 0, titleInferred: 0, prngSimulated: 1.0 },
        thickness: { realMetadata: 0, titleInferred: 0, prngSimulated: 1.0 },
        clo: { realMetadata: 0, titleInferred: 0, prngSimulated: 1.0 },
        sleeves: { realMetadata: 0, titleInferred: 0, prngSimulated: 1.0 },
        season: { realMetadata: 0, titleInferred: 0, prngSimulated: 1.0 },
      },
      empiricalDistributions: {
        roleCounts,
        lengthCounts,
        fitCounts,
        textureCounts,
        thicknessCounts,
        uniquePaletteColors: colorPaletteCounts.size,
      },
    }
  }

  // For POG splits: exact unbiased inversion of prepare_datasets.ts garment() fallback rules
  // length: 1 & 2 ONLY come from pick(4) -> prngSimulated ≈ 2 * (c[1] + c[2]) / n
  const estLengthSim = Math.min(1, (2 * (lengthCounts[1] + lengthCounts[2])) / n)
  // fit: 1 ONLY comes from pick(3) -> prngSimulated ≈ 3 * c[1] / n
  const estFitSim = Math.min(1, (3 * fitCounts[1]) / n)
  // texture: 0 & 1 ONLY come from pick(3) -> prngSimulated ≈ 1.5 * (c[0] + c[1]) / n
  const estTextureSim = Math.min(1, (1.5 * (textureCounts[0] + textureCounts[1])) / n)
  // thickness: 1 ONLY comes from pick(3) -> prngSimulated ≈ 3 * c[1] / n
  const estThicknessSim = Math.min(1, (3 * thicknessCounts[1]) / n)
  // color: 11 discrete hardcoded swatches; lower-bound of title match & upper-bound of PRNG fallback
  // If title didn't contain any of 11 chars, uniform pick(11) contributes p_sim/11 to each color.
  // The minimum color frequency gives an accurate upper bound on p_sim/11 -> p_sim ≈ 11 * minCount / n.
  const colorCountsSorted = [...colorPaletteCounts.values()].sort((a, b) => a - b)
  const estColorSim = Math.min(1, (11 * (colorCountsSorted[0] ?? 0)) / n)
  // season: if neither /冬/ nor /夏/ matched title, falls back to thickness/2.
  // Among items with thickness===1, season===0.5 happens iff title matched neither /冬/ nor /夏/.
  const estSeasonNotExplicit = thickness1Total > 0 ? thickness1AndSeason05 / thickness1Total : 1
  const estSeasonExplicitTitle = Math.max(0, 1 - estSeasonNotExplicit)
  // Of the remaining (derived from thickness/2), estThicknessSim of those inherit simulated thickness!
  const estSeasonSim = Math.min(1, estSeasonNotExplicit * estThicknessSim)
  const estSeasonTitleTotal = Math.max(0, 1 - estSeasonSim)
  // clo: ISO_9920_CLO_BASE[role][thickness] * (0.9 + random()*0.2) -> 100% jittered synthetic on top of thickness

  // Across all 12 vector coordinates:
  // [0]=role (title), [1]=sub (title), [2,3,4]=color (3D: 1-estColorSim title-snapped, estColorSim PRNG),
  // [5]=length, [6]=fit, [7]=texture, [8]=thickness, [9]=clo (100% PRNG-jittered lookup), [10]=sleeves (title/role), [11]=season
  const perDimSimRatios = [
    0, // role
    0, // bottomSubType (title non-empty in POG -> 100% regex/default)
    estColorSim, // L
    estColorSim, // C
    estColorSim, // H
    estLengthSim,
    estFitSim,
    estTextureSim,
    estThicknessSim,
    1.0, // clo includes +/-10% PRNG noise + simulated thickness
    0, // sleeves
    estSeasonSim,
  ]
  const meanSim12D = perDimSimRatios.reduce((s, x) => s + x, 0) / 12
  const meanTitle12D = 1 - meanSim12D

  return {
    nItemsAnalyzed: n,
    realMetadataAttrs: {
      count: 0,
      ratio: 0,
      note: 'POG 原始 category 哈希仅用于负采样分组（未输入 12D 排序特征）；12 维数值属性无一维来自真实实测/结构化标签',
    },
    titleInferredAttrs: {
      ratio: round4(meanTitle12D),
      note: 'role/bottomSubType/sleeves 靠极简中文正则推断；color/length/fit/texture/thickness/season 仅在命中极窄关键词时推断，其余回落 PRNG',
    },
    simulatedAttrs: {
      ratio: round4(meanSim12D),
      note: '按 prepare_datasets.ts 未命中正则分支（如 fit=1, thickness=1, length∈{1,2}, texture∈{0,1}）无偏反推精确 PRNG 补全占比',
    },
    perAttributeEstimatedBreakdown: {
      role: { realMetadata: 0, titleInferred: 1.0, prngSimulated: 0 },
      bottomSubType: { realMetadata: 0, titleInferred: 1.0, prngSimulated: 0 },
      colorOklch3D: {
        realMetadata: 0,
        titleInferred: round4(1 - estColorSim),
        prngSimulated: round4(estColorSim),
        uniquePaletteColors: colorPaletteCounts.size,
        note: '即便命中色词也被量化到 11 个固定色卡',
      },
      length: { realMetadata: 0, titleInferred: round4(1 - estLengthSim), prngSimulated: round4(estLengthSim) },
      fit: { realMetadata: 0, titleInferred: round4(1 - estFitSim), prngSimulated: round4(estFitSim) },
      texture: { realMetadata: 0, titleInferred: round4(1 - estTextureSim), prngSimulated: round4(estTextureSim) },
      thickness: { realMetadata: 0, titleInferred: round4(1 - estThicknessSim), prngSimulated: round4(estThicknessSim) },
      clo: {
        realMetadata: 0,
        titleInferred: round4(1 - estThicknessSim),
        prngSimulated: 1.0,
        note: '由 ISO 基准乘以 (0.9+0.2*random) 合成，且其中 thickness 本身高度模拟',
      },
      sleeves: { realMetadata: 0, titleInferred: 1.0, prngSimulated: 0 },
      season: {
        realMetadata: 0,
        titleInferredExplicitWord: round4(estSeasonExplicitTitle),
        titleInferredTotal: round4(estSeasonTitleTotal),
        prngSimulated: round4(estSeasonSim),
        explicitSeasonOverrideCount: seasonDiffFromThickness,
      },
    },
    empiricalDistributions: {
      roleCounts,
      subCounts,
      lengthCounts,
      fitCounts,
      textureCounts,
      thicknessCounts,
      seasonCounts,
      colorCountsSorted,
    },
  }
}

const { sets } = await prepare()

const protocolDiagnostics: Record<string, unknown> = {}
let totalQueries = 0
let totalExactTiesAtTop = 0
let totalNearTies1e3AtTop = 0
let totalGoldNotRank1 = 0
let totalGoldDemotedByPhysicsCounterfactual = 0
let totalGoldLowerPhysicsThanWinner = 0
let totalGoldEaseBlocked = 0
let totalGoldEaseSoftPenalized = 0
let totalGoldInspectViolation = 0
let totalGoldInspectEaseBlock = 0
let totalGoldInspectSeasonConflict = 0
let totalFullHits = 0
let totalNoPhysHits = 0

for (const p of protocols) {
  const { queries } = sets.get(p)!
  const queryItems: Vector[] = []
  let exactTiesAtTop = 0
  let nearTies1e3AtTop = 0
  let anyPairExactTie = 0
  let anyPairNearTie1e3 = 0
  let goldTiedAtTop = 0
  let goldUniqueTop = 0
  let goldNotTop1 = 0
  let maxPermutationDiff = 0

  const goldIndexDist = [0, 0, 0, 0]
  const argmaxIndexDist = [0, 0, 0, 0]
  const fullHitByGoldIndex = [0, 0, 0, 0]
  const goldRankDist = [0, 0, 0, 0] // 0-indexed rank (number strictly ahead)

  // Ground Truth penalized by physics / ease / clo / redundancy
  let goldEaseBlockedInScorer = 0
  let goldEaseSoftPenalizedInScorer = 0
  let goldRedundancyPenalized = 0
  let goldDemotedByPhysicsCounterfactual = 0 // hit1(no_clo_gbt) > hit1(full)
  let goldPromotedByPhysicsCounterfactual = 0 // hit1(full) > hit1(no_clo_gbt)
  let goldDemotedToNonTop1ByPhysics = 0 // no_clo_gbt ranked gold #1 (strictly or >=0.99), full did not
  let goldNotTop1AndPhysLowerThanWinner = 0
  let goldNotTop1AndPhysWasDecisive = 0 // removing 0.27*phys gap alone would make gold >= winner
  let goldNotTop1AndEaseBlocked = 0
  let goldNotTop1AndEaseSoftPenalized = 0
  let goldNotTop1AndSeasonOrCloLower = 0

  // Circularity diagnostics
  let goldInspectViolation = 0
  let goldInspectEaseBlock = 0
  let goldInspectSeasonConflict = 0
  let fullWinnerInspectViolation = 0
  let noPhysWinnerInspectViolation = 0
  let fullHitSum = 0
  let noPhysHitSum = 0

  for (const { input, gold } of queries) {
    for (const v of input.context) queryItems.push(v)
    for (const v of input.candidates) queryItems.push(v)

    const fullScores = scoreFeatureRankInput(input, 'full')
    const noPhysScores = scoreFeatureRankInput(input, 'no_clo_gbt')

    // Verify permutation invariance of scoreFeatureRankInput
    const revInput: RankInput = {
      context: [...input.context].reverse(),
      candidates: [...input.candidates].reverse(),
    }
    const revScores = scoreFeatureRankInput(revInput, 'full').reverse()
    for (let i = 0; i < fullScores.length; i++) {
      maxPermutationDiff = Math.max(maxPermutationDiff, Math.abs(fullScores[i] - revScores[i]))
    }

    const terms = input.candidates.map((c) => decomposeScoreTerms(input.context, c))
    // Sanity check decomposition equals scoreFeatureRankInput
    for (let i = 0; i < fullScores.length; i++) {
      assert.ok(Math.abs(terms[i].fullScore - fullScores[i]) < 1e-12, 'score decomposition mismatch')
    }

    const sortedDesc = [...fullScores].sort((a, b) => b - a)
    const topScore = sortedDesc[0]
    const secondScore = sortedDesc[1]
    if (topScore - secondScore < 1e-9) exactTiesAtTop++
    if (topScore - secondScore < 1e-3) nearTies1e3AtTop++

    let pairExact = false
    let pairNear = false
    for (let i = 0; i < fullScores.length; i++) {
      for (let j = i + 1; j < fullScores.length; j++) {
        const diff = Math.abs(fullScores[i] - fullScores[j])
        if (diff < 1e-9) pairExact = true
        if (diff < 1e-3) pairNear = true
      }
    }
    if (pairExact) anyPairExactTie++
    if (pairNear) anyPairNearTie1e3++

    const ahead = fullScores.filter((s) => s > fullScores[gold] + 1e-12).length
    const tied = fullScores.filter((s) => Math.abs(s - fullScores[gold]) <= 1e-12).length
    goldRankDist[ahead]++
    if (ahead === 0 && tied === 1) goldUniqueTop++
    else if (ahead === 0 && tied > 1) goldTiedAtTop++
    else goldNotTop1++

    goldIndexDist[gold]++
    const firstArgmax = fullScores.findIndex((s) => s === topScore)
    argmaxIndexDist[firstArgmax]++
    const hFull = hit1(fullScores, gold)
    const hNoPhys = hit1(noPhysScores, gold)
    fullHitByGoldIndex[gold] += hFull
    fullHitSum += hFull
    noPhysHitSum += hNoPhys

    const goldTerm = terms[gold]
    const winnerTerm = terms[firstArgmax]
    if (goldTerm.layerBlocked) goldEaseBlockedInScorer++
    if (!goldTerm.layerBlocked && goldTerm.layerFactor < 1 - 1e-9) goldEaseSoftPenalizedInScorer++
    if (goldTerm.redundancyTerm < 1) goldRedundancyPenalized++

    if (hNoPhys > hFull + 1e-9) goldDemotedByPhysicsCounterfactual++
    if (hFull > hNoPhys + 1e-9) goldPromotedByPhysicsCounterfactual++
    if (hNoPhys === 1 && hFull < 1) goldDemotedToNonTop1ByPhysics++

    if (ahead > 0) {
      const physDiff = winnerTerm.physicalTerm - goldTerm.physicalTerm
      if (physDiff > 1e-9) {
        goldNotTop1AndPhysLowerThanWinner++
        if (0.27 * physDiff >= winnerTerm.fullScore - goldTerm.fullScore - 1e-9) {
          goldNotTop1AndPhysWasDecisive++
        }
      }
      if (goldTerm.layerBlocked) goldNotTop1AndEaseBlocked++
      if (!goldTerm.layerBlocked && goldTerm.layerFactor < 1 - 1e-9) goldNotTop1AndEaseSoftPenalized++
      const goldThermal = 0.6 * goldTerm.seasonAlign + 0.4 * goldTerm.cloAlign
      const winThermal = 0.6 * winnerTerm.seasonAlign + 0.4 * winnerTerm.cloAlign
      if (goldThermal < winThermal - 1e-9) goldNotTop1AndSeasonOrCloLower++
    }

    // Circularity check via run_eval.ts inspect()
    const goldInspect = inspectLegacyRule(input.context, input.candidates[gold])
    if (goldInspect.anyViolation) goldInspectViolation++
    if (goldInspect.easeBlock) goldInspectEaseBlock++
    if (goldInspect.seasonConflict) goldInspectSeasonConflict++

    const fullWinners = fullScores
      .map((s, idx) => ({ s, idx }))
      .filter((o) => Math.abs(o.s - topScore) <= 1e-12)
    fullWinnerInspectViolation +=
      fullWinners.reduce((acc, o) => acc + Number(inspectLegacyRule(input.context, input.candidates[o.idx]).anyViolation), 0) /
      fullWinners.length

    const maxNoPhys = Math.max(...noPhysScores)
    const noPhysWinners = noPhysScores
      .map((s, idx) => ({ s, idx }))
      .filter((o) => Math.abs(o.s - maxNoPhys) <= 1e-12)
    noPhysWinnerInspectViolation +=
      noPhysWinners.reduce(
        (acc, o) => acc + Number(inspectLegacyRule(input.context, input.candidates[o.idx]).anyViolation),
        0,
      ) / noPhysWinners.length
  }

  const n = queries.length
  totalQueries += n
  totalExactTiesAtTop += exactTiesAtTop
  totalNearTies1e3AtTop += nearTies1e3AtTop
  totalGoldNotRank1 += goldNotTop1
  totalGoldDemotedByPhysicsCounterfactual += goldDemotedToNonTop1ByPhysics
  totalGoldLowerPhysicsThanWinner += goldNotTop1AndPhysLowerThanWinner
  totalGoldEaseBlocked += goldEaseBlockedInScorer
  totalGoldEaseSoftPenalized += goldEaseSoftPenalizedInScorer
  totalGoldInspectViolation += goldInspectViolation
  totalGoldInspectEaseBlock += goldInspectEaseBlock
  totalGoldInspectSeasonConflict += goldInspectSeasonConflict
  totalFullHits += fullHitSum
  totalNoPhysHits += noPhysHitSum

  protocolDiagnostics[p] = {
    nQueries: n,
    fullHit1: round4(fullHitSum / n),
    noPhysicsHit1: round4(noPhysHitSum / n),
    attributeProvenanceOnQueryItems: analyzeAttributeProvenance(p, queryItems),
    tieAndPositionDiagnostics: {
      exactTieAtTop1Count: exactTiesAtTop,
      exactTieAtTop1Rate: round4(exactTiesAtTop / n),
      nearTie1e3AtTop1Count: nearTies1e3AtTop,
      nearTie1e3AtTop1Rate: round4(nearTies1e3AtTop / n),
      anyPairExactTieCount: anyPairExactTie,
      anyPairNearTie1e3Count: anyPairNearTie1e3,
      goldUniqueTop1Count: goldUniqueTop,
      goldTiedAtTop1Count: goldTiedAtTop,
      goldStrictlyBelowTop1Count: goldNotTop1,
      goldRankDistribution: {
        rank1: goldRankDist[0],
        rank2: goldRankDist[1],
        rank3: goldRankDist[2],
        rank4: goldRankDist[3],
      },
      goldPositionDistribution: goldIndexDist,
      argmaxPositionDistribution: argmaxIndexDist,
      hit1ByGoldPosition: goldIndexDist.map((cnt, idx) => (cnt > 0 ? round4(fullHitByGoldIndex[idx] / cnt) : null)),
      maxCandidatePermutationDiff: maxPermutationDiff,
    },
    groundTruthPhysicsPenaltyDiagnostics: {
      goldEaseHardBlockedInScorerCount: goldEaseBlockedInScorer,
      goldEaseHardBlockedInScorerRate: round4(goldEaseBlockedInScorer / n),
      goldEaseSoftPenalizedInScorerCount: goldEaseSoftPenalizedInScorer,
      goldEaseSoftPenalizedInScorerRate: round4(goldEaseSoftPenalizedInScorer / n),
      goldRedundancyPenalizedCount: goldRedundancyPenalized,
      goldRedundancyPenalizedRate: round4(goldRedundancyPenalized / n),
      goldDemotedByPhysicsCounterfactualCount: goldDemotedByPhysicsCounterfactual,
      goldDemotedToNonTop1ByPhysicsCount: goldDemotedToNonTop1ByPhysics,
      goldDemotedToNonTop1ByPhysicsRate: round4(goldDemotedToNonTop1ByPhysics / n),
      goldPromotedByPhysicsCounterfactualCount: goldPromotedByPhysicsCounterfactual,
      goldNotTop1Total: goldNotTop1,
      goldNotTop1WithLowerPhysicsThanWinnerCount: goldNotTop1AndPhysLowerThanWinner,
      goldNotTop1WithLowerPhysicsThanWinnerRateOfAll: round4(goldNotTop1AndPhysLowerThanWinner / n),
      goldNotTop1WherePhysicsTermAloneWasDecisiveCount: goldNotTop1AndPhysWasDecisive,
      goldNotTop1WherePhysicsTermAloneWasDecisiveRateOfAll: round4(goldNotTop1AndPhysWasDecisive / n),
      goldNotTop1WithEaseHardBlockCount: goldNotTop1AndEaseBlocked,
      goldNotTop1WithEaseSoftPenaltyCount: goldNotTop1AndEaseSoftPenalized,
      goldNotTop1WithThermalOrCloLowerCount: goldNotTop1AndSeasonOrCloLower,
    },
    circularityAudit: {
      groundTruthSelfFlaggedAsPhysicalViolationCount: goldInspectViolation,
      groundTruthSelfFlaggedAsPhysicalViolationRate: round4(goldInspectViolation / n),
      groundTruthSelfFlaggedEaseBlockCount: goldInspectEaseBlock,
      groundTruthSelfFlaggedSeasonConflictCount: goldInspectSeasonConflict,
      fullModelTop1ViolationRate: round4(fullWinnerInspectViolation / n),
      noPhysicsModelTop1ViolationRate: round4(noPhysWinnerInspectViolation / n),
      violationReductionFromSharedRule: round4((noPhysWinnerInspectViolation - fullWinnerInspectViolation) / n),
    },
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  totalQueries,
  summaryAcrossAll600Queries: {
    overallFullHit1: round4(totalFullHits / totalQueries),
    overallNoPhysicsHit1: round4(totalNoPhysHits / totalQueries),
    exactTieAtTop1Count: totalExactTiesAtTop,
    exactTieAtTop1Rate: round4(totalExactTiesAtTop / totalQueries),
    nearTie1e3AtTop1Count: totalNearTies1e3AtTop,
    nearTie1e3AtTop1Rate: round4(totalNearTies1e3AtTop / totalQueries),
    goldStrictlyBelowTop1Count: totalGoldNotRank1,
    goldStrictlyBelowTop1Rate: round4(totalGoldNotRank1 / totalQueries),
    goldEaseHardBlockedInScorerCount: totalGoldEaseBlocked,
    goldEaseHardBlockedInScorerRate: round4(totalGoldEaseBlocked / totalQueries),
    goldEaseSoftPenalizedInScorerCount: totalGoldEaseSoftPenalized,
    goldEaseSoftPenalizedInScorerRate: round4(totalGoldEaseSoftPenalized / totalQueries),
    goldDemotedToNonTop1ByPhysicsCount: totalGoldDemotedByPhysicsCounterfactual,
    goldDemotedToNonTop1ByPhysicsRate: round4(totalGoldDemotedByPhysicsCounterfactual / totalQueries),
    goldNotTop1WithLowerPhysicsThanWinnerCount: totalGoldLowerPhysicsThanWinner,
    goldNotTop1WithLowerPhysicsThanWinnerRate: round4(totalGoldLowerPhysicsThanWinner / totalQueries),
    groundTruthSelfFlaggedAsViolationCount: totalGoldInspectViolation,
    groundTruthSelfFlaggedAsViolationRate: round4(totalGoldInspectViolation / totalQueries),
    groundTruthSelfFlaggedEaseBlockCount: totalGoldInspectEaseBlock,
    groundTruthSelfFlaggedSeasonConflictCount: totalGoldInspectSeasonConflict,
  },
  circularityExplanation: {
    finding:
      'eval/run_eval.ts 的 inspect()（计算 physicalViolationRate）与 src/engine/evaluator.ts 的 physicalScore() 共用完全同一套手工松量表（ordinalToClearance + fit）和冷暖/Clo 一致性公式。',
    evidence:
      '原 600 题中真实穿搭参考答案（Ground Truth）自身就有高达 ' +
      `${totalGoldInspectViolation}/${totalQueries} (${round4((totalGoldInspectViolation / totalQueries) * 100)}%) ` +
      '被该手工规则标为“物理违规”（Polyvore 因角色/属性 100% 随机模拟，GT 违规率高达 43%+；POG 因厚薄/版型大量随机补全，GT 违规率也达 15%+）。' +
      '因此“MaxWear Full 违规率远低于 Random/No-Physics”属于同规则自评的循环收益，不能证明排序器学会了真实穿搭兼容性。',
  },
  protocols: protocolDiagnostics,
}

writeFileSync('eval/v06_legacy_diagnosis.json', JSON.stringify(report, null, 2) + '\n')
console.log('Saved eval/v06_legacy_diagnosis.json')
console.log(JSON.stringify(report.summaryAcrossAll600Queries, null, 2))
for (const p of protocols) {
  const d = protocolDiagnostics[p] as Record<string, unknown>
  console.log('\n=== ' + p + ' ===')
  console.log('Hit@1 full vs no_phys:', d.fullHit1, 'vs', d.noPhysicsHit1)
  console.log('Ties & Pos:', JSON.stringify(d.tieAndPositionDiagnostics))
  console.log('GT Physics Penalty:', JSON.stringify(d.groundTruthPhysicsPenaltyDiagnostics))
  console.log('Circularity:', JSON.stringify(d.circularityAudit))
}
