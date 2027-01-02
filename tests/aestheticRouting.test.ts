import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fiveChinaScenarios } from '../eval/v09_fixtures.ts'
import * as routing from '../src/engine/aestheticRanker.ts'
import { scoreChineseOutfitCompatibility } from '../src/engine/chineseAesthetic.ts'
import { scoreLearnedOutfitCompatibility } from '../src/engine/learnedCompatibility.ts'
import { evaluateCandidate, rankAnchoredOutfits } from '../src/engine/index.ts'
import { isExcluded, prepareOutfit } from '../src/engine/compatibility.ts'
import { warningFactor } from '../src/engine/layerFit.ts'
import { climateRows } from '../src/engine/chinaClimateAndTrends.ts'

afterEach(() => vi.restoreAllMocks())

// Before activation (ebf5ca0), including every owned anchor and the cart anchor.
const baseline = [
  [28, 0, 'c45b53e541eb4a2eb3b1fdd32b20381eb24aea8b29dc887fd1f70eb14a064e50'],
  [0, 0, 'ca65b1f647df832bbf1df20c4d6cf1dd525b7079be3b55595bebe216ab35dfb4'],
  [12, 0, '2aef112cdf9630001aaee3510507534527ea75e87600a4c3753c497745bb11da'],
  [12, 0, '5a739f815c506eb9be2bbd73c3762c0c2e1b5d0f32a792e63122aa96d054874a'],
  [6, 19, '57eead64fd39312e086311874fa65ab3ce931f82aaa9a1c9d29363c7cefd48bb'],
] as const

describe('script-aware qualified look ranking', () => {
  it('uses POG for any Han title, and the exact old score for non-Han titles', () => {
    const w = fiveChinaScenarios[0].wardrobe
    const en = [{...w[0], name:'Oxford shirt', family:'shirt'}, {...w[7], name:'White jeans', family:'jeans'}]
    expect(routing.scoreOutfitAesthetic(en)).toBe(0.005322144594497261)
    expect(routing.scoreOutfitAesthetic(en)).toBe(scoreLearnedOutfitCompatibility(en))
    for (const name of ['白色牛仔裤', 'denim 裤', '𠀀']) {
      const mixed = [en[0], {...en[1], name}]
      expect(routing.scoreOutfitAesthetic(mixed)).toBe(scoreChineseOutfitCompatibility(mixed))
      expect(routing.scoreOutfitAesthetic(mixed)).not.toBe(scoreLearnedOutfitCompatibility(mixed))
    }
  })

  it('leaves every English presentation score and tie breaker unchanged', () => {
    const { wardrobe, candidate, constraints } = fiveChinaScenarios[0]
    const anchor = { ...candidate, name: 'shirt' }
    const partners = wardrobe.map(g => ({ ...g, name: g.roles[0] + ' garment' }))
    const current = rankAnchoredOutfits(anchor, partners, { constraints })
    expect(current.outfits.length).toBeGreaterThan(1)
    vi.spyOn(routing, 'scoreOutfitAesthetic').mockImplementation(scoreLearnedOutfitCompatibility)
    expect(rankAnchoredOutfits(anchor, partners, { constraints }).outfits).toEqual(current.outfits)
  })

  it('changes the default presentation order while preserving all physical keys and the entire ledger', () => {
    const { wardrobe, candidate, constraints } = fiveChinaScenarios[0]
    const current = rankAnchoredOutfits(candidate, wardrobe, { constraints })
    const ledger = evaluateCandidate(wardrobe, candidate, constraints).incrementLedger
    const spy = vi.spyOn(routing, 'scoreOutfitAesthetic').mockImplementation(scoreLearnedOutfitCompatibility)
    const legacy = rankAnchoredOutfits(candidate, wardrobe, { constraints })
    expect(spy).toHaveBeenCalled()
    const before = legacy.outfits.map(o => o.key)
    const after = current.outfits.map(o => o.key)
    expect(after).not.toEqual(before)
    expect(after.sort()).toEqual(before.sort())
    expect(current.qualifiedPartnerIds).toEqual(legacy.qualifiedPartnerIds)
    expect(evaluateCandidate(wardrobe, candidate, constraints).incrementLedger).toEqual(ledger)
  })

  fiveChinaScenarios.forEach(({ city, wardrobe, candidate, constraints }, i) => {
    it(city + ' retains every eligible key, partner and new day, with zero hard violations', () => {
      const { incrementLedger: ledger, cityProfile, activeTrendPack } = evaluateCandidate(wardrobe, candidate, constraints)
      const thermal = climateRows(cityProfile, constraints.thermalBias)
      const [count, days, hash] = baseline[i]
      expect(ledger.qualifiedOutfitCount).toBe(count)
      expect(ledger.newlyCoveredDays).toBe(days)
      const snapshots = [candidate, ...wardrobe].map(anchor => {
        const rank = rankAnchoredOutfits(anchor, wardrobe, { constraints })
        if (anchor === candidate) {
          expect(rank.totalQualifiedCount).toBe(count)
          expect(rank.qualifiedPartnerIds).toEqual([...ledger.qualifiedPartnerIds].sort())
        }
        for (const { items } of rank.outfits) {
          const p = prepareOutfit(items, constraints, activeTrendPack)
          expect(items.some(g => isExcluded(g, constraints))).toBe(false)
          expect(p.fit.kind).not.toBe('block')
          expect(p.fit.factor).toBeGreaterThan(warningFactor)
          expect(thermal(items).some(t => t.peelable && t.comfortable)).toBe(true)
        }
        return [rank.totalQualifiedCount, rank.qualifiedPartnerIds, rank.outfits.map(o => o.key).sort()]
      })
      expect(createHash('sha256').update(JSON.stringify(snapshots)).digest('hex')).toBe(hash)
    })
  })
})
