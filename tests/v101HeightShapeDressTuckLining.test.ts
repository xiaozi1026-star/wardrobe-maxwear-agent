import { afterEach, describe, expect, it, vi } from 'vitest'
import { oklch } from 'culori'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  describeActiveShapeFocuses,
  evaluateCandidate,
  HEIGHT_BAND_AUTHORITY_NOTE_ZH,
  HEIGHT_BAND_OPTIONS,
  isOnePieceDress,
  NEUTRAL_UNKNOWN_HEX,
  normalizeHeightBand,
  normalizeShapeFocuses,
  parseEcommerceTitle,
  PERSONA_PRESETS,
  rankAnchoredOutfits,
  resolveGarmentHex,
  resolveGarmentPattern,
  scoreChineseEverydayAesthetics,
  SHAPE_FOCUS_OPTIONS,
  toggleShapeFocusSelection,
  type CanonicalHeightBand,
  type PersonalConstraints,
  type ShapeFocusId,
} from '../src/engine/index.ts'
import { prepareOutfit } from '../src/engine/compatibility.ts'
import { fiveChinaScenarios } from '../eval/v09_fixtures.ts'
import {
  computeBackLiningPalette,
  OPEN_OUTERWEAR_SPRITES,
} from '../src/components/ColoredPencilGarmentArt.tsx'
import {
  canToggleWaistTuck,
  GarmentIllustration,
  OutfitRigLayers,
  resolveDefaultWaistTuck,
} from '../src/components/GarmentIllustration.tsx'
import { MultiCityTimelineBar } from '../src/components/MultiCityTimelineBar.tsx'
import { LayeredOutfitSvg } from '../src/components/OutfitRecommendationGallery.tsx'
import { applyStageItemClick, resolveStageLayers } from '../src/components/OutfitStageCanvas.tsx'
import { PreferencesModal } from '../src/components/PreferencesModal.tsx'
import { spriteFor } from '../src/components/pencilSpriteManifest.ts'
import { inferMinimalDraftFromTitle, resolveQuickCategoryId } from '../src/services/garmentQuickDraft.ts'
import {
  DEFAULT_PERSONAL_PREFS,
  loadStoredPersonalPrefs,
  PREFS_STORAGE_KEY,
} from '../src/services/preferences.ts'
import { pencilColor } from '../src/services/pencilTintEngine.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('v1.0.1 Goal A — GB/T 1335 label-free height tiers & backward storage migration', () => {
  it('exposes strictly pure numeric GB/T 1335 5cm boundaries with zero stigmatizing words anywhere in UI', () => {
    expect(HEIGHT_BAND_OPTIONS.map((o) => [o.id, o.labelZh])).toEqual([
      ['unset', '未设置'],
      ['lte_157', '≤ 157 cm'],
      ['158_167', '158–167 cm'],
      ['168_177', '168–177 cm'],
      ['gte_178', '≥ 178 cm'],
    ])

    const forbidden = /小个子|矮个|矮|大个子|高个子|高个/
    for (const opt of HEIGHT_BAND_OPTIONS) {
      expect(opt.labelZh).not.toMatch(forbidden)
      expect(opt.shortLabelZh).not.toMatch(forbidden)
    }
    for (const opt of SHAPE_FOCUS_OPTIONS) {
      expect(opt.labelZh).not.toMatch(forbidden)
      expect(opt.hintZh).not.toMatch(forbidden)
    }
    expect(HEIGHT_BAND_AUTHORITY_NOTE_ZH).toContain('GB/T 1335')
    expect(HEIGHT_BAND_AUTHORITY_NOTE_ZH).not.toMatch(forbidden)

    const modalHtml = renderToStaticMarkup(
      createElement(PreferencesModal, {
        prefs: DEFAULT_PERSONAL_PREFS,
        activePersonaId: PERSONA_PRESETS[0].id,
        wardrobeCount: 11,
        sampleSandbox: { active: false, backupCount: 0, createdAt: null },
        onClose: () => {},
        onUpdatePrefs: () => {},
        onResetDefaults: () => {},
        onSwitchPersona: async () => {},
        onClearWardrobe: async () => {},
        onRestoreSampleWardrobe: async () => {},
        onExitSampleSandbox: async () => {},
      }),
    )
    expect(modalHtml).toContain('≤ 157 cm')
    expect(modalHtml).toContain('158–167 cm')
    expect(modalHtml).toContain('168–177 cm')
    expect(modalHtml).toContain('≥ 178 cm')
    expect(modalHtml).toContain('GB/T 1335')
    expect(modalHtml).not.toMatch(forbidden)

    const timelineHtml = renderToStaticMarkup(
      createElement(MultiCityTimelineBar, {
        primaryCity: '上海',
        stays: [],
        heatingOverride: null,
        stagePreviewCity: null,
        heightBand: 'lte_157',
        shapeFocuses: ['narrow_shoulder', 'leg_lengthen'],
        onUpdateStays: () => {},
        onSelectStagePreviewCity: () => {},
        onUpdateBodyPrefs: () => {},
      }),
    )
    expect(timelineHtml).not.toMatch(forbidden)
  })

  it('smoothly migrates legacy localStorage heightBand and single-string shapeFocus values', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    })

    const legacyHeightCases: ReadonlyArray<readonly [string, CanonicalHeightBand]> = [
      ['petite', 'lte_157'],
      ['lt160', 'lte_157'],
      ['under_160', 'lte_157'],
      ['160_167', '158_167'],
      ['168_175', '168_177'],
      ['gte176', 'gte_178'],
      ['176_plus', 'gte_178'],
    ]
    for (const [legacy, expected] of legacyHeightCases) {
      expect(normalizeHeightBand(legacy)).toBe(expected)
      store.set(
        PREFS_STORAGE_KEY,
        JSON.stringify({ city: '杭州', heightBand: legacy, shapeFocus: 'shoulder_back' }),
      )
      const loaded = loadStoredPersonalPrefs()
      expect(loaded.heightBand).toBe(expected)
      expect(loaded.shapeFocuses).toEqual(['broad_shoulder'])
      expect(loaded.shapeFocus).toBe('broad_shoulder')
    }

    store.set(
      PREFS_STORAGE_KEY,
      JSON.stringify({ city: '北京', heightBand: '168_177', shapeFocus: 'waist_belly' }),
    )
    expect(loadStoredPersonalPrefs().shapeFocuses).toEqual(['waist_abdomen'])
  })
})

describe('v1.0.1 Goal B — 8D orthogonal multi-select body modifiers, shoulder mutex & 0-drift conservation', () => {
  it('supports multi-select across body zones, enforces shoulder mutual exclusion, and formats warm hints', () => {
    const ids = SHAPE_FOCUS_OPTIONS.map((o) => o.id)
    expect(ids).toEqual([
      'unset',
      'leg_lengthen',
      'broad_shoulder',
      'narrow_shoulder',
      'neck_elongate',
      'arm_line',
      'waist_abdomen',
      'hip_thigh',
      'calf_line',
    ])

    let sel: ShapeFocusId[] = []
    sel = toggleShapeFocusSelection(sel, 'narrow_shoulder')
    sel = toggleShapeFocusSelection(sel, 'leg_lengthen')
    expect(sel).toEqual(['narrow_shoulder', 'leg_lengthen'])
    expect(describeActiveShapeFocuses(sel)).toBe(
      '已按「撑起溜肩窄肩 + 拉长腿部比例」微调排序：优先正肩挺括上装与高腰上短下长组合',
    )

    // Clicking broad_shoulder automatically replaces narrow_shoulder while keeping leg_lengthen
    sel = toggleShapeFocusSelection(sel, 'broad_shoulder')
    expect(sel).toEqual(['leg_lengthen', 'broad_shoulder'])

    // Clicking calf_line stacks freely as a 3rd orthogonal modifier
    sel = toggleShapeFocusSelection(sel, 'calf_line')
    expect(sel).toEqual(['leg_lengthen', 'broad_shoulder', 'calf_line'])

    // Clicking unset clears all selections
    expect(toggleShapeFocusSelection(sel, 'unset')).toEqual([])
    expect(normalizeShapeFocuses(['broad_shoulder', 'narrow_shoulder', 'hip_thigh'])).toEqual([
      'narrow_shoulder',
      'hip_thigh',
    ])
  })

  it('nudges soft aesthetic scores in the authentic visual-illusion direction across all 8 modifiers', () => {
    const g = (title: string) => parseEcommerceTitle(title).garment
    const blackWidePants = g('黑色高腰垂感阔腿长裤')
    const whiteSkinnyPants = g('浅白紧身小脚铅笔裤')
    const shorts = g('米白五分短裤')
    const blazer = g('黑色正肩羊毛西装')
    const camisole = g('酒红色细肩带修身吊带')
    const shirt = g('浅蓝挺括牛津纺长袖衬衫')
    const turtleneck = g('炭黑加厚高领针织打底衫')
    const cardigan = g('燕麦色V领针织开衫')
    const bulkyKnit = g('焦糖色粗棒针宽松马海毛厚毛衣')
    const croppedTee = g('纯白短款合身T恤')
    const longLooseTee = g('灰色长款宽松落肩T恤')

    // 1. 拉长腿部比例
    expect(
      scoreChineseEverydayAesthetics([croppedTee, blackWidePants], { shapeFocuses: ['leg_lengthen'] })
        .bodyProportion,
    ).toBeGreaterThan(
      scoreChineseEverydayAesthetics([longLooseTee, blackWidePants], { shapeFocuses: ['leg_lengthen'] })
        .bodyProportion,
    )

    // 2. 修饰肩背薄度
    expect(
      scoreChineseEverydayAesthetics([cardigan, blackWidePants], { shapeFocuses: ['broad_shoulder'] })
        .bodyProportion,
    ).toBeGreaterThan(
      scoreChineseEverydayAesthetics([bulkyKnit, blackWidePants], { shapeFocuses: ['broad_shoulder'] })
        .bodyProportion,
    )

    // 3. 撑起溜肩窄肩
    expect(
      scoreChineseEverydayAesthetics([croppedTee, blazer, blackWidePants], {
        shapeFocuses: ['narrow_shoulder'],
      }).bodyProportion,
    ).toBeGreaterThan(
      scoreChineseEverydayAesthetics([camisole, blackWidePants], { shapeFocuses: ['narrow_shoulder'] })
        .bodyProportion,
    )

    // 4. 延伸颈部线条
    expect(
      scoreChineseEverydayAesthetics([shirt, blackWidePants], { shapeFocuses: ['neck_elongate'] })
        .bodyProportion,
    ).toBeGreaterThan(
      scoreChineseEverydayAesthetics([turtleneck, blackWidePants], { shapeFocuses: ['neck_elongate'] })
        .bodyProportion,
    )

    // 5. 修饰手臂线条
    expect(
      scoreChineseEverydayAesthetics([shirt, blackWidePants], { shapeFocuses: ['arm_line'] })
        .bodyProportion,
    ).toBeGreaterThan(
      scoreChineseEverydayAesthetics([camisole, blackWidePants], { shapeFocuses: ['arm_line'] })
        .bodyProportion,
    )

    // 6. 柔和腰腹轮廓
    expect(
      scoreChineseEverydayAesthetics([croppedTee, blazer, blackWidePants], {
        shapeFocuses: ['waist_abdomen'],
      }).bodyProportion,
    ).toBeGreaterThan(
      scoreChineseEverydayAesthetics([camisole, blackWidePants], { shapeFocuses: ['waist_abdomen'] })
        .bodyProportion,
    )

    // 7. 优化臀胯大腿
    expect(
      scoreChineseEverydayAesthetics([shirt, blackWidePants], { shapeFocuses: ['hip_thigh'] })
        .bodyProportion,
    ).toBeGreaterThan(
      scoreChineseEverydayAesthetics([croppedTee, whiteSkinnyPants], { shapeFocuses: ['hip_thigh'] })
        .bodyProportion,
    )

    // 8. 修饰小腿线条
    expect(
      scoreChineseEverydayAesthetics([shirt, blackWidePants], { shapeFocuses: ['calf_line'] })
        .bodyProportion,
    ).toBeGreaterThan(
      scoreChineseEverydayAesthetics([shirt, shorts], { shapeFocuses: ['calf_line'] }).bodyProportion,
    )
  })

  it('preserves 0.0000 drift in qualified outfit count and newlyCoveredDays across all 5 Chinese cities', () => {
    expect(fiveChinaScenarios).toHaveLength(5)
    const testCombos: ReadonlyArray<{
      heightBand: CanonicalHeightBand
      shapeFocuses: readonly ShapeFocusId[]
    }> = [
      { heightBand: 'lte_157', shapeFocuses: ['narrow_shoulder', 'leg_lengthen'] },
      { heightBand: '158_167', shapeFocuses: ['broad_shoulder', 'neck_elongate', 'hip_thigh'] },
      { heightBand: '168_177', shapeFocuses: ['arm_line', 'waist_abdomen'] },
      { heightBand: 'gte_178', shapeFocuses: ['calf_line', 'narrow_shoulder', 'hip_thigh'] },
    ]

    for (const fixture of fiveChinaScenarios) {
      const baseC: PersonalConstraints = { ...fixture.constraints }
      const baseEval = evaluateCandidate(fixture.wardrobe, fixture.candidate, baseC)
      const baseRank = rankAnchoredOutfits(fixture.candidate, fixture.wardrobe, {
        constraints: baseC,
      })

      for (const combo of testCombos) {
        const nextC: PersonalConstraints = {
          ...baseC,
          heightBand: combo.heightBand,
          shapeFocus: combo.shapeFocuses[0] ?? 'unset',
          shapeFocuses: combo.shapeFocuses,
        }
        const ev = evaluateCandidate(fixture.wardrobe, fixture.candidate, nextC)
        const rk = rankAnchoredOutfits(fixture.candidate, fixture.wardrobe, { constraints: nextC })

        expect(ev.incrementLedger.newlyCoveredDays, fixture.city).toBe(
          baseEval.incrementLedger.newlyCoveredDays,
        )
        expect(ev.incrementLedger.qualifiedOutfitCount, fixture.city).toBe(
          baseEval.incrementLedger.qualifiedOutfitCount,
        )
        expect(rk.totalQualifiedCount, fixture.city).toBe(baseRank.totalQualifiedCount)
        expect(rk.outfits.map((o) => o.key).sort(), fixture.city).toEqual(
          baseRank.outfits.map((o) => o.key).sort(),
        )
      }
    }
  })
})

describe('v1.0.1 Goal C — Open-front outerwear back-lining panels (solo & layered z-order)', () => {
  it('renders a darker tonal back-lining panel covering the centerline placket on all 4 open outerwear sprites', () => {
    expect([...OPEN_OUTERWEAR_SPRITES].sort()).toEqual(
      ['blazer', 'puffer', 'short_jacket', 'trench_coat'].sort(),
    )
    const samples = [
      { title: '烟灰宽松防风羽绒服', expectedSprite: 'puffer' },
      { title: '驼色中长羊毛大衣', expectedSprite: 'trench_coat' },
      { title: '黑色正肩羊毛西装', expectedSprite: 'blazer' },
      { title: '橄榄绿利落短夹克', expectedSprite: 'short_jacket' },
    ] as const

    for (const { title, expectedSprite } of samples) {
      const garment = parseEcommerceTitle(title).garment
      expect(spriteFor(garment)).toBe(expectedSprite)

      const hex = resolveGarmentHex(garment)
      const outerClothL = oklch(pencilColor(oklch(hex)!, 0.86))!.l
      const liningPal = computeBackLiningPalette(hex)
      const liningL = oklch(liningPal.fill)!.l
      expect(liningL).toBeLessThan(outerClothL)

      const soloSvg = renderToStaticMarkup(createElement(GarmentIllustration, { garment, size: 136 }))
      expect(soloSvg).toContain(`data-back-lining="${expectedSprite}"`)
      expect(soloSvg).toContain(`${expectedSprite}.webp`)
      // Back lining <g> MUST precede front <image> so front lapels cover lining side edges
      expect(soloSvg.indexOf(`data-back-lining="${expectedSprite}"`)).toBeLessThan(
        soloSvg.indexOf(`${expectedSprite}.webp`),
      )
    }

    // On a layered outfit stage, back lining is at z=0 (before inner/bottom) and front coat is at z=4 (after inner/bottom)
    const coat = parseEcommerceTitle('驼色中长羊毛大衣').garment
    const sweater = parseEcommerceTitle('纯白圆领毛衣').garment
    const trousers = parseEcommerceTitle('藏青高腰直筒西裤').garment
    const layeredHtml = renderToStaticMarkup(
      createElement(LayeredOutfitSvg, {
        items: [coat, sweater, trousers],
        ariaLabel: 'layered-lining-check',
      }),
    )
    const idxLining = layeredHtml.indexOf('data-back-lining="trench_coat"')
    const idxSweater = layeredHtml.indexOf('knit_crew.webp')
    const idxPants = layeredHtml.indexOf('straight_pants.webp')
    const idxCoatFront = layeredHtml.indexOf('trench_coat.webp')
    expect(idxLining).toBeGreaterThan(-1)
    expect(idxLining).toBeLessThan(idxPants)
    expect(idxLining).toBeLessThan(idxSweater)
    expect(idxCoatFront).toBeGreaterThan(idxPants)
    expect(idxCoatFront).toBeGreaterThan(idxSweater)
  })
})

describe('v1.0.1 Goal D — 24 sprites, color prefix/base coverage, print lexicon & one-piece dress invariants', () => {
  it('resolves "酒红色吊带" and "淡黄彩花连衣裙" accurately without unknown-color fallback or pants pairing', () => {
    const cami = parseEcommerceTitle('酒红色吊带').garment
    expect(spriteFor(cami)).toBe('camisole')
    expect(cami.roles).toEqual(['inner'])
    expect(cami.thickness).toBe('thin')
    expect(cami.color).toBe('burgundy_red')
    expect(resolveGarmentHex(cami).toUpperCase()).toBe('#83283D')

    const dressDraft = inferMinimalDraftFromTitle('淡黄彩花连衣裙')!
    expect(dressDraft.hasColorSignal).toBe(true)
    expect(dressDraft.colorHex?.toUpperCase()).toBe('#F4E39E')
    expect(dressDraft.pattern).toBe('print')
    expect(dressDraft.patternEstimated).toBe(false)
    expect(dressDraft.categoryId).toBe('dress')

    const dress = parseEcommerceTitle('淡黄彩花连衣裙').garment
    expect(isOnePieceDress(dress)).toBe(true)
    expect(resolveQuickCategoryId(dress)).toBe('dress')
    expect(spriteFor(dress)).toBe('dress_a_line')
    expect(resolveGarmentHex(dress).toUpperCase()).toBe('#F4E39E')
    expect(resolveGarmentPattern(dress)).toBe('print')

    // Evaluate against Shanghai preset wardrobe: NEVER pairs with pants or skirts!
    const sh = PERSONA_PRESETS[0]
    const ranked = rankAnchoredOutfits(dress, sh.wardrobe, { constraints: sh.constraints })
    expect(ranked.totalQualifiedCount).toBeGreaterThan(0)
    // Includes solo dress wear in warm season + layered cardigan/blazer/coat looks
    expect(ranked.outfits.some((o) => o.items.length === 1 && o.items[0].id === dress.id)).toBe(true)
    expect(ranked.outfits.some((o) => o.items.length >= 2)).toBe(true)
    for (const outfit of ranked.outfits) {
      expect(outfit.items.some((g) => g.roles.includes('bottom'))).toBe(false)
    }

    // Hard guard: prepareOutfit and stage slot matcher reject [dress, pants]
    const shPants = sh.wardrobe.find((g) => g.id === 'sh08')!
    const illegal = prepareOutfit([dress, shPants], sh.constraints)
    expect(illegal.formula).toBeUndefined()
    expect(illegal.conflicts.join(' ')).toContain('连衣裙')

    const stageResolved = resolveStageLayers([dress, shPants])
    expect(stageResolved.inner?.id).toBe(dress.id)
    expect(stageResolved.bottom).toBeNull()

    const lookup = new Map([
      [dress.id, dress],
      [shPants.id, shPants],
    ])
    expect(applyStageItemClick([shPants.id], dress.id, lookup, 'wear')).toEqual([dress.id])
    expect(applyStageItemClick([dress.id], shPants.id, lookup, 'wear')).toEqual([shPants.id])
  })

  it('covers compound modifier shades, single-char base hues, expanded prints, and 24 garment archetypes', () => {
    const colorSamples = [
      '淡黄开衫',
      '浅黄衬衫',
      '奶黄毛衣',
      '鹅黄连衣裙',
      '明黄T恤',
      '柠檬黄吊带',
      '姜黄开衫',
      '芥末黄毛衣',
      '黄卫衣',
      '淡紫开衫',
      '浅紫衬衫',
      '香芋紫毛衣',
      '丁香紫吊带',
      '深紫西装',
      '紫卫衣',
      '淡绿衬衫',
      '浅绿开衫',
      '薄荷绿T恤',
      '奶绿连衣裙',
      '绿夹克',
      '淡蓝衬衫',
      '奶蓝开衫',
      '冰蓝吊带',
      '蓝西裤',
      '淡粉连衣裙',
      '浅粉毛衣',
      '裸粉衬衫',
      '粉吊带',
      '橙卫衣',
      '橘毛衣',
      '橘色夹克',
      '橙色防晒衣',
      '脏橘毛衣',
      '南瓜色开衫',
      '青衬衫',
      '红吊带',
      '杏开衫',
      '米风衣',
    ]
    for (const title of colorSamples) {
      const g = parseEcommerceTitle(title).garment
      expect(resolveGarmentHex(g).toUpperCase(), title).not.toBe(NEUTRAL_UNKNOWN_HEX)
      expect(g.confidence.color, title).toBeGreaterThanOrEqual(0.9)
    }

    for (const printTitle of [
      '淡黄彩花连衣裙',
      '复古小花雪纺衫',
      '法式花朵茶歇裙',
      '黑白波点半身裙',
      '腰果花衬衫',
      '提花针织开衫',
      '街头迷彩工装裤',
    ]) {
      expect(resolveGarmentPattern(parseEcommerceTitle(printTitle).garment), printTitle).toBe('print')
    }

    const styleCases: ReadonlyArray<readonly [string, string]> = [
      ['酒红色小吊带', 'camisole'],
      ['纯白工字背心', 'tank_top'],
      ['灰色针织背心马甲', 'vest'],
      ['藏青翻领短袖Polo衫', 'polo_top'],
      ['法式碎花茶歇连衣裙', 'dress_a_line'],
      ['冰蓝轻薄防晒衣', 'short_jacket'],
      ['黑色飞行员棒球服', 'short_jacket'],
      ['燕麦色面包服棉袄', 'puffer'],
      ['驼色双面呢羊绒大衣', 'trench_coat'],
      ['黑色九分烟管裤', 'slim_pants'],
      ['灰色鲨鱼打底裤', 'slim_pants'],
      ['军绿多袋伞兵工装裤', 'cargo_pants'],
      ['水洗蓝弯刀香蕉阔腿裤', 'wide_pants'],
      ['黑色包臀一步裙', 'straight_skirt'],
      ['香槟色鱼尾伞裙', 'classic_skirt'],
    ]
    for (const [title, expectedSprite] of styleCases) {
      expect(spriteFor(parseEcommerceTitle(title).garment), title).toBe(expectedSprite)
    }
  })
})

describe('v1.0.1 Goal E — Waist tuck vs untucked drape rules & zero-corner waist contour clipPath', () => {
  it('defaults solo T-shirt + navy trousers to untucked (z_top > z_bottom) and clips tucked tops cleanly inside waistband', () => {
    const tee = parseEcommerceTitle('纯白圆领短袖T恤').garment
    const shirt = parseEcommerceTitle('浅蓝牛津纺长袖衬衫').garment
    const sweater = parseEcommerceTitle('燕麦色圆领毛衣').garment
    const shortJacket = parseEcommerceTitle('橄榄绿短款夹克').garment
    const camisole = parseEcommerceTitle('酒红色修身吊带').garment
    const navyPants = parseEcommerceTitle('藏青高腰直筒西裤').garment
    const widePants = parseEcommerceTitle('黑色高腰垂感阔腿裤').garment
    const skirt = parseEcommerceTitle('燕麦色高腰A字半身裙').garment
    const dress = parseEcommerceTitle('淡黄彩花连衣裙').garment

    // 1. Solo T-shirt + navy straight trousers -> untucked by default!
    expect(
      resolveDefaultWaistTuck({ bottom: navyPants, inner: tee, mid: null, outer: null }),
    ).toBe(false)

    // 2. Pullover sweater + trousers -> untucked by default!
    expect(
      resolveDefaultWaistTuck({ bottom: navyPants, inner: null, mid: sweater, outer: null }),
    ).toBe(false)

    // 3. Short jacket + T-shirt + trousers -> tucked by default!
    expect(
      resolveDefaultWaistTuck({ bottom: navyPants, inner: tee, mid: null, outer: shortJacket }),
    ).toBe(true)

    // 4. T-shirt / shirt + high-waist skirt -> tucked by default!
    expect(
      resolveDefaultWaistTuck({ bottom: skirt, inner: tee, mid: null, outer: null }),
    ).toBe(true)

    // 5. Camisole + wide-leg pants -> tucked by default!
    expect(
      resolveDefaultWaistTuck({ bottom: widePants, inner: camisole, mid: null, outer: null }),
    ).toBe(true)

    // 6. User enabled `拉长腿部比例` or `≤ 157 cm` with non-relaxed tee -> tucked by default!
    expect(
      resolveDefaultWaistTuck(
        { bottom: navyPants, inner: tee, mid: null, outer: null },
        { shapeFocuses: ['leg_lengthen'] },
      ),
    ).toBe(true)
    expect(
      resolveDefaultWaistTuck(
        { bottom: navyPants, inner: tee, mid: null, outer: null },
        { heightBand: 'lte_157' },
      ),
    ).toBe(true)

    // 7. One-piece dress hides waist-tuck toggle
    expect(canToggleWaistTuck({ bottom: null, inner: dress, mid: null })).toBe(false)
    expect(canToggleWaistTuck({ bottom: navyPants, inner: tee, mid: null })).toBe(true)

    // 8. Verify SVG Z-order & waist-contour <clipPath> in untucked vs tucked renders
    const untuckedSvg = renderToStaticMarkup(
      createElement(
        'svg',
        null,
        createElement(OutfitRigLayers, {
          bottom: navyPants,
          inner: tee,
          mid: null,
          outer: null,
          tucked: false,
        }),
      ),
    )
    expect(untuckedSvg).toContain('data-rig-tucked="false"')
    // Untucked: bottom (`straight_pants.webp`) renders BEFORE inner (`tee_short.webp`) so tee covers waistband!
    expect(untuckedSvg.indexOf('straight_pants.webp')).toBeLessThan(
      untuckedSvg.indexOf('tee_short.webp'),
    )
    expect(untuckedSvg).not.toContain('<clipPath')

    const tuckedSvg = renderToStaticMarkup(
      createElement(
        'svg',
        null,
        createElement(OutfitRigLayers, {
          bottom: navyPants,
          inner: tee,
          mid: null,
          outer: null,
          tucked: true,
        }),
      ),
    )
    expect(tuckedSvg).toContain('data-rig-tucked="true"')
    expect(tuckedSvg).toContain('<clipPath')
    // Tucked: inner (`tee_short.webp`) renders BEFORE bottom (`straight_pants.webp`) AND is clipped at y<=139 within waist contour!
    expect(tuckedSvg.indexOf('tee_short.webp')).toBeLessThan(
      tuckedSvg.indexOf('straight_pants.webp'),
    )
    expect(tuckedSvg).toContain('V139 H71.8')

    // Long-sleeve shirt tucked solo preserves wrist corridors down to V210 while clipping center torso at V139
    const tuckedShirtSvg = renderToStaticMarkup(
      createElement(
        'svg',
        null,
        createElement(OutfitRigLayers, {
          bottom: navyPants,
          inner: shirt,
          mid: null,
          outer: null,
          tucked: true,
        }),
      ),
    )
    expect(tuckedShirtSvg).toContain('V210')
    expect(tuckedShirtSvg).toContain('V139 H71.8')
  })
})
