/** Pure post-qualification reranking. Reconstruct day unions from actual returned cells. */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { calendarDays, evaluateCandidate, generateWardrobeLooks, type FiveDimGarment as G } from '../src/engine/index.ts'
import { climateRows, evaluateClimateScore } from '../src/engine/chinaClimateAndTrends.ts'
import { prepareOutfit, isExcluded } from '../src/engine/compatibility.ts'
import { warningFactor } from '../src/engine/layerFit.ts'
import { scoreChineseOutfitCompatibility } from '../src/engine/chineseAesthetic.ts'
import { fiveChinaScenarios } from './v09_fixtures.ts'
import { arms, encode, score, type Arm } from './v09_arms.ts'

const modes = ['full', 'sparse', 'title'] as const
const flows = ['fresh', 'owned'] as const
const sigmoid = (v: number) => 1 / (1 + Math.exp(-v))
const lines = ['# 5 城同衣橱 Top-3 推荐套装 A vs B vs C 实名对比表', '',
  '仓内固定样例，全字段。★ 为待购单品。A 为 v0.7，B 增加软规则，C 在 B 上换为 POG 模型。每格从上到下按名次排列。',
  '仅列满足气候、松量与用户限制的场景。空缺不补位。同城同任务先列可用天数最多的场景，其余场景可展开。', '']
const stats = () => ({ scenes: 0, looks: 0, fullSlates: 0, distinctOldSum: 0, patternPairs: 0,
  proportionPairs: 0, identicalFirst: 0, retained: 0, changedFirstVsB: 0, violations: 0 })
const totals = new Map<string, ReturnType<typeof stats>>()
const fullRanks = new Map<string, string[]>()
const cities = []
const bench: G[][] = []
const label: Record<string, string> = { winter: '冬季', transition: '春秋', summer: '夏季',
  mild: '温和', commute: '通勤', cold_snap: '寒潮', weekend: '周末', cool: '偏凉', summerlike: '偏热',
  strong_wind_rain: '风雨', outdoor: '户外', ac: '空调房', heatwave: '热浪' }

for (const { wardrobe, candidate, constraints, city } of fiveChinaScenarios) {
  const result = evaluateCandidate(wardrobe, candidate, constraints)
  const { cityProfile: profile, activeTrendPack: pack, incrementLedger: ledger } = result
  assert.equal(pack.id, 'neutral_all')
  const { baseLooks, freshLooks } = generateWardrobeLooks(wardrobe, profile, constraints, pack, candidate)
  const all = [...wardrobe, candidate]
  const lookup = new Map(all.map(g => [g.id, g]))
  const days = calendarDays(profile)
  const thermal = climateRows(profile, constraints.thermalBias)
  const coverage = new Map<string, Set<number>>()
  const scenes = { fresh: 0, owned: 0 }
  const rows = { fresh: [] as [number, string][], owned: [] as [number, string][] }
  for (const mode of modes) {
    // Remove auxiliary fields from the ranking heads only. Physical evidence remains fixed.
    const features = new Map(all.map((g, index) => [g.id, encode(g, mode === 'title' || mode === 'sparse' && index % 3 !== 0)]))
    for (const flow of flows) {
      const source = flow === 'fresh' ? freshLooks : baseLooks
      for (const [index, cell] of profile.cells.entries()) {
        const pool = source.filter(l => l.cell === cell.id).flatMap(look => {
          const items = look.ids.map(id => lookup.get(id)!)
          const p = prepareOutfit(items, constraints, pack)
          if (p.fit.kind === 'block' || !thermal(items)[index].comfortable ||
            p.fit.factor <= warningFactor || p.style <= .18) return []
          const s = score(look.ids.map(id => features.get(id)!))
          const original = look.quality * p.fit.factor
          const base = .72 * (.46*p.color + .23*p.texture + .31*p.proportion) + .28*.25
          const rank = (arm: Arm) => original * (base + .21 * sigmoid(s[arm])) / (base + .21 * p.learned)
          if (mode === 'full') {
            assert(Math.abs(rank('A') - original) < 1e-9)
            if (items.length === 4) bench.push(items)
          }
          return [{ key: [...look.ids].sort().join('/'), items, rank, s }]
        })
        if (!pool.length) continue
        if (mode === 'full') scenes[flow]++
        const top = (arm: Arm) => [...pool].sort((a,b) => b.rank(arm) - a.rank(arm) || a.key.localeCompare(b.key)).slice(0,3)
        const columns = []
        for (const arm of arms) {
          const key = [mode, flow, arm].join('/')
          if (!coverage.has(key)) coverage.set(key, new Set())
          const slate = top(arm)
          const stat = totals.get(key) ?? stats()
          totals.set(key, stat)
          stat.scenes++
          stat.looks += slate.length
          stat.fullSlates += Number(slate.length === 3)
          stat.distinctOldSum += new Set(slate.flatMap(l => l.items.map(g => g.id)).filter(id => id !== candidate.id)).size
          stat.changedFirstVsB += Number(slate[0].key !== top('B')[0].key)
          const reference = [city, flow, cell.id, arm].join('/')
          if (mode === 'full') fullRanks.set(reference, slate.map(l => l.key))
          const full = fullRanks.get(reference)!
          stat.identicalFirst += Number(slate[0].key === full[0])
          stat.retained += slate.filter(l => full.includes(l.key)).length
          for (const { items, s } of slate) {
            const check = prepareOutfit(items, constraints, pack)
            const climate = evaluateClimateScore(items, profile, cell.id, constraints.thermalBias)
            if (!check.formula || check.fit.kind === 'block' || check.fit.factor <= warningFactor ||
              items.some(g => isExcluded(g, constraints)) || !climate.peelable || !thermal(items)[index].comfortable ||
              (flow === 'fresh') !== items.includes(candidate)) stat.violations++
            // Measure visible clashes against frozen facts even when the scorer loses attributes.
            const observed = mode === 'full' ? s : score(items.map(g => encode(g)))
            stat.patternPairs += observed.pattern
            stat.proportionPairs += observed.proportion
          }
          coverage.get(key)!.add(index)
          columns.push(slate.map((l, i) => (i+1) + '. ' +
            l.items.map(g => (g === candidate ? '★' : '') + g.name).join(' + ')).join('<br>'))
        }
        if (mode === 'full') {
          const [,season,...suffix] = cell.id.split('-')
          const scene = label[season] + label[suffix.join('-')] + ' · ' + days[index] + ' 天'
          rows[flow].push([days[index], '| ' + scene + ' | ' + columns.join(' | ') + ' |'])
        }
      }
    }
  }
  let drift = 0
  for (const mode of modes) for (const arm of arms) {
    const old = coverage.get([mode, 'owned', arm].join('/')) ?? new Set()
    const fresh = coverage.get([mode, 'fresh', arm].join('/')) ?? new Set()
    const delta = [...fresh].filter(i => !old.has(i)).reduce((s, i) => s + days[i], 0)
    drift = Math.max(drift, Math.abs(delta - ledger.newlyCoveredDays))
    assert.equal([...old].reduce((s, i) => s + days[i], 0), ledger.baselineCoveredDays)
  }
  assert.equal(drift, 0)
  cities.push({city, totalCells: profile.cells.length, scenes, photos: all.filter(g => g.imageThumb).length,
    candidate: candidate.name, newlyCoveredDays: ledger.newlyCoveredDays, maxAbsDrift: drift})
  lines.push('## ' + city + ' · 待购 ' + candidate.name, '')
  for (const flow of flows) {
    lines.push('### ' + (flow === 'fresh' ? '待购新衣配旧衣' : '存量旧衣互搭'), '')
    const header = ['| 场景 | A | B | C |', '|---|---|---|---|']
    const sorted = rows[flow].sort((a, b) => b[0] - a[0]).map(x => x[1])
    if (sorted.length) lines.push(...header, sorted[0], '')
    else lines.push('没有符合条件的套装。', '')
    if (sorted.length > 1) lines.push('<details><summary>其余 ' + (sorted.length-1) + ' 个场景</summary>', '',
      ...header, ...sorted.slice(1), '', '</details>', '')
  }
}
for (const stat of totals.values()) assert.equal(stat.violations, 0)
assert(bench.length)
function benchmark(cold: boolean) {
  const times = []
  let checksum = 0
  for (let i = 0; i < 32000; i++) {
    const original = bench[i % bench.length]
    const items = cold ? original.map(g => ({...g})) : original
    const start = performance.now()
    checksum += scoreChineseOutfitCompatibility(items)
    const elapsed = performance.now() - start
    if (i >= 2000) times.push(elapsed)
  }
  assert(Number.isFinite(checksum))
  times.sort((a,b) => a-b)
  return { n: times.length, p50ms: times[15000], p95ms: times[28500] }
}
const report = { cities, metrics: Object.fromEntries(totals), node: process.version,
  fourItems: { warm: benchmark(false), uncached: benchmark(true) } }
console.log(JSON.stringify(report))
writeFileSync(join(process.env.V09_CACHE!, 'cities.json'), JSON.stringify(report))
writeFileSync('docs/agent-logs/v09_city_top3.md', lines.join('\n'))
