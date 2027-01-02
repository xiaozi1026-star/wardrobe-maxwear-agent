import { describe, expect, it } from 'vitest'
import { statSync } from 'node:fs'
import { embedChineseTitle, scoreChinesePairLogit, scoreChineseOutfitCompatibility } from '../src/engine/chineseAesthetic.ts'
import { evaluateCandidate, generateWardrobeLooks, getCityProfile } from '../src/engine/index.ts'
import { prepareOutfit } from '../src/engine/compatibility.ts'
import { fiveChinaScenarios } from '../eval/v09_fixtures.ts'
import { comparePair, encode } from '../eval/v09_arms.ts'
import { parseEcommerceTitle } from '../src/engine/titleParser.ts'

describe('v0.9 opt-in local scorer', () => {
  it('respects size, order invariance and neutral singleton score', () => {
    expect(statSync('src/engine/chineseAestheticWeights.ts').size).toBeLessThanOrEqual(160000)
    const items = fiveChinaScenarios[0].wardrobe.slice(0, 4)
    expect(scoreChineseOutfitCompatibility([])).toBe(.5)
    expect(scoreChineseOutfitCompatibility(items.slice(0, 1))).toBe(.5)
    expect(scoreChineseOutfitCompatibility(items)).toBeCloseTo(scoreChineseOutfitCompatibility([...items].reverse()), 10)
  })
  it('shares bilingual surface attributes and scores all six examples', () => {
    const pairs = [
      ['羊绒高领毛衣', 'cashmere turtleneck sweater', 'mid'],
      ['牛津纺条纹衬衫', 'striped oxford shirt', 'inner'],
      ['双面呢大衣', 'fuzzy wool coat', 'outer'],
      ['垂感高腰阔腿西裤', 'smooth high waist draped wide leg slacks', 'bottom'],
      ['九分直筒牛仔裤', 'ankle cropped straight denim jeans', 'bottom'],
      ['A字百褶半身裙', 'pleated A-line skirt', 'bottom'],
    ] as const
    for (const [zh, en, role] of pairs) {
      const a = embedChineseTitle(zh, role), b = embedChineseTitle(en, role)
      expect(a.fields).toEqual(b.fields)
      expect(Number.isFinite(scoreChinesePairLogit(a, b))).toBe(true)
      expect(scoreChinesePairLogit(a, b)).toBeCloseTo(scoreChinesePairLogit(b, a), 10)
    }
    // The locked lexicon recognises "draped" as a root, but only 垂感 implies smooth.
    expect(embedChineseTitle('draped wide leg slacks', 'bottom').fields[2]).toBe(0)
  })
  it('flags explicit pattern conflicts and leaves unknowns unmarked', () => {
    const piece = (text: string) => encode(parseEcommerceTitle(text).garment, true)
    expect(comparePair(piece('条纹衬衫'), piece('格纹半身裙')).pattern).toBe(1)
    expect(comparePair(piece('纯色衬衫'), piece('印花短裤')).pattern).toBe(0)
    expect(embedChineseTitle('', 'outer').fields).toEqual([2,0,0,0,0])
  })
})

describe('v0.9 fixed wardrobe controls', () => {
  const [sh,,,cd,hb] = fiveChinaScenarios
  it('excludes both forbidden bottom subtypes', () => {
    for (const [sc, preference, blocked] of [[cd,'pants_only',['cd08']], [sh,'skirts_only',['sh08','sh10','sh11']]] as const) {
      const constraints = { ...sc.constraints, bottomPreference: preference }
      const looks = generateWardrobeLooks(sc.wardrobe, getCityProfile(sc.city), constraints, undefined, sc.candidate)
      expect(looks.freshLooks.length).toBeGreaterThan(0)
      for (const l of [...looks.baseLooks, ...looks.freshLooks]) expect(l.ids.some(id => blocked.some(b => b === id))).toBe(false)
    }
  })
  it('preserves candidate blacklists and clearance blocks', () => {
    const c = { ...cd.constraints, blacklistTextures: [cd.candidate.texture] }
    for (const [candidate, constraints] of [[cd.candidate, c], [{ ...cd.candidate, color:'bright_accent' }, cd.constraints]] as const) {
      const r = evaluateCandidate(cd.wardrobe, candidate, constraints)
      expect(r.incrementLedger.newlyCoveredDays).toBe(0)
      expect(r.incrementLedger.qualifiedOutfitCount).toBe(0)
    }
    expect(prepareOutfit([hb.wardrobe[2], hb.wardrobe[3], hb.wardrobe[5]], hb.constraints).fit.kind).toBe('block')
  })
  it('keeps duplicate purchases at zero added days', () => {
    const r = evaluateCandidate(sh.wardrobe, { ...sh.wardrobe[5], id:'dup' }, sh.constraints)
    expect(r.verdict.verdict).toBe('NO_BUY')
    expect(r.incrementLedger.newlyCoveredDays).toBe(0)
  })
})
