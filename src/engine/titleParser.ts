import type { BottomSubType, FiveDimGarment, LayerRole } from './types.ts'
import { compactWool, fits, lengths, loftyPile, textures } from './chinaClimateAndTrends.ts'
import { COLOR_HEX_MAP, COLOR_WORDS, matchColorWords, NEUTRAL_UNKNOWN_HEX } from './garmentColors.ts'
import {
  detectPatternFromTitle,
  matchesOnePieceDressTitle,
  type ExtendedFiveDimGarment,
} from './garmentExtensions.ts'

export type Dimension = keyof FiveDimGarment['confidence']
export interface ParsedTitleResult {
  garment: FiveDimGarment
  uncertainDims: readonly Dimension[]
  matchedKeywords: readonly string[]
}

const kinds: readonly [RegExp, readonly LayerRole[], BottomSubType?][] = [
  [/短裤|热裤|五分裤|百慕大裤/, ['bottom'], 'shorts'],
  [/半身裙|半裙|短裙|百褶裙|包臀裙|一步裙|铅笔裙|鱼尾裙|直筒裙|直身裙|伞裙|A字裙|长裙/i, ['bottom'], 'skirt'],
  [
    /烟管裤|鲨鱼裤|打底裤|小脚裤|铅笔裤|伞兵裤|多袋工装裤|工装裤|香蕉裤|弯刀裤|拖地裤|阔腿裤|西装裤|西裤|牛仔裤|休闲裤|卫裤|运动裤|慢跑裤|瑜伽裤|九分裤|直筒裤|长裤|裤子|裤/,
    ['bottom'],
    'pants',
  ],
  // Two-way cardigans & knit jackets explicitly support mid + outer layering
  [/外套式开衫|拉链开衫|针织开衫|毛衣开衫|羊绒开衫|开衫|毛衣外套|针织外套/, ['mid', 'outer']],
  // Thin base knits belong to inner layer even when they include "针织"
  [/(?:薄款?|轻薄|修身|贴身|高领|半高领)?(?:针织|羊绒|羊毛|罗纹)打底衫|薄打底针织|打底针织衫/, ['inner']],
  // Knit vests / gilets belong to mid layer (distinct from inner camisole / tank top)
  [
    /(?:针织|毛衣|羊毛|羊绒|毛线|粗针|绞花)背心|毛背心|马甲|坎肩/,
    ['mid'],
  ],
  // Core knitwear / sweater / hoodie nouns ALWAYS lock to mid even with modifiers like "外穿 / 加厚 / 秋冬"
  [
    /打底毛衣|麻花毛衣|绞花毛衣|圆领毛衣|高领毛衣|套头毛衣|毛衣|羊绒衫|羊毛衫|针织衫|套头针织|针织套头|套头衫|连帽卫衣|卫衣|抓绒衫|摇粒绒衫/,
    ['mid'],
  ],
  // Explicit outerwear nouns
  [
    /羽绒服|羽绒衣|鹅绒服|鸭绒服|泡芙服|冲锋衣|风衣|羊绒大衣|毛呢大衣|毛呢外套|呢大衣|大衣|飞行员夹克|棒球服|牛仔外套|工装外套|皮夹克|皮衣|夹克|西装|西服|棉服|棉袄|防晒衣|皮肤衣|面包服|双面呢|麦尔登呢|外套/,
    ['outer'],
  ],
  [
    /小吊带|细肩带|吊带|抹胸|工字背心|无袖\s*T\s*恤?|无袖衫|老头衫|背心|翻领短袖|翻领\s*T\s*恤?|POLO\s*衫?|衬衫|衬衣|长袖T恤|长袖衫|长袖|T恤|短袖|打底衫|内搭|上衣/i,
    ['inner'],
  ],
]

const thicknesses = {
  thick:
    /重磅|加绒|加厚|厚款|厚实|双层|厚绒|超厚|厚(?=毛衣|大衣|卫衣|外套|羽绒服|羊毛衫|羊绒衫|针织)/,
  thin: /薄款|轻薄|超薄|薄型|薄料|透气速干|薄版|防晒衣|皮肤衣|冰丝|雪纺/,
  medium: /中等厚度|适中|常规厚|中厚/,
}

let sequence = 0
export function parseEcommerceTitle(rawText: string, idPrefix = 'listing'): ParsedTitleResult {
  const name = rawText.normalize('NFKC').replace(/\s+/g, ' ').trim()
  const text = name
    .replace(/\s/g, '')
    .replace(/不加绒|无绒|非加绒|不加厚|不宽松|非宽松|可外穿|外穿/g, '')
  const matched = new Set<string>()
  const confidence: Partial<Record<Dimension, number>> = {}

  const isDress = matchesOnePieceDressTitle(text)
  const kind = isDress ? undefined : kinds.find(([regex]) => regex.test(text))
  const roles: readonly LayerRole[] = isDress ? ['inner'] : kind ? kind[1] : ['inner']
  const role = roles[0]
  const bottomSubType = isDress ? undefined : kind?.[2]

  if (isDress) {
    const dressWord =
      text.match(
        /连衣裙|连身裙|茶歇裙|衬衫裙|吊带裙|背心裙|卫衣裙|毛衣裙|针织裙|礼服裙|沙滩裙|旗袍|长裙/i,
      )?.[0] ?? '连衣裙'
    matched.add(dressWord)
  } else if (kind) {
    matched.add(text.match(kind[0])![0])
  }

  function find<K extends string>(patterns: Record<K, RegExp>, dim: Dimension, fallback: K): K {
    const hits: [K, string][] = []
    for (const key of Object.keys(patterns) as K[]) {
      const word = text.match(patterns[key])?.[0]
      if (word) hits.push([key, word])
    }
    hits.sort((a, b) => b[1].length - a[1].length)
    for (const [, word] of hits) matched.add(word)
    confidence[dim] = !hits.length
      ? 0.48
      : hits.some(([, word]) => !hits[0][1].includes(word))
        ? 0.59
        : 0.94
    return hits[0]?.[0] ?? fallback
  }

  const shades = matchColorWords(text)
  for (const { word } of shades) matched.add(word)
  const shade = shades[0]
  const color = shade?.family ?? (/牛仔/.test(text) ? 'denim_blue' : 'gray')
  confidence.color = !shade
    ? 0.48
    : shades.some((s) => !s.descriptor && s.family !== color)
      ? 0.59
      : 0.94

  const defaultFit =
    bottomSubType === 'pants' && /烟管裤|鲨鱼裤|打底裤|小脚裤|铅笔裤|瑜伽裤/.test(text)
      ? 'slim'
      : bottomSubType === 'pants' && /香蕉裤|弯刀裤|拖地裤|阔腿裤|伞兵裤/.test(text)
        ? 'relaxed'
        : 'regular'
  const fit = find(fits, 'fit', defaultFit)
  const length = find(
    lengths,
    'length',
    isDress
      ? 'mid_long'
      : bottomSubType === 'shorts'
        ? 'cropped'
        : bottomSubType === 'pants'
          ? 'long'
          : 'regular',
  )
  const pile = text.match(loftyPile)?.[0]
  const coating = text.match(compactWool)?.[0]
  const texture = pile ? 'fuzzy' : coating ? 'balanced' : find(textures, 'texture', 'balanced')
  if (pile || coating) {
    matched.add((pile ?? coating)!)
    confidence.texture = 0.94
  }
  let thickness = find(
    thicknesses,
    'thickness',
    pile || /冬|羽绒|鹅绒|鸭绒|棉服|棉袄|双面呢|麦尔登呢|毛呢大衣|羊绒大衣/.test(text)
      ? 'thick'
      : /夏|短袖|半袖|五分袖|无袖|吊带|抹胸|工字背心|老头衫|防晒衣|皮肤衣|T恤|tee|polo/i.test(text) ||
          (isDress && !/毛衣|针织|卫衣|毛呢|灯芯绒/.test(text))
        ? 'thin'
        : 'medium',
  )
  const grams = text.match(/(?<!\d)([1-9]\d{2})\s*(?:g|克)/i)
  if (grams) {
    matched.add(grams[0])
    if (confidence.thickness === 0.48) {
      thickness = +grams[1] >= 380 ? 'thick' : +grams[1] <= 180 ? 'thin' : 'medium'
      // Product mass may include the lining or hardware.
      confidence.thickness = 0.6
    }
  }
  const price = name.match(/(?:¥|￥|到手价|售价)\s*(\d+(?:\.\d+)?)/)?.[1]
  const colorHex = shade
    ? COLOR_WORDS[color][shade.word]
    : color === 'denim_blue'
      ? COLOR_HEX_MAP.denim_blue
      : NEUTRAL_UNKNOWN_HEX
  const patternHit = detectPatternFromTitle(name)
  if (patternHit.matchedKeyword) matched.add(patternHit.matchedKeyword)
  const garment: ExtendedFiveDimGarment = {
    id: idPrefix + '-' + (++sequence).toString(36),
    family: isDress ? '连衣裙' : kind ? text.match(kind[0])?.[0] ?? role : role,
    name: name || '待确认单品',
    roles,
    bottomSubType,
    color,
    colorHex,
    length,
    fit,
    texture,
    thickness,
    pattern: patternHit.pattern,
    patternEstimated: patternHit.patternEstimated,
    patternConfidence: patternHit.confidence,
    ...(isDress ? { tags: ['one_piece_dress'] } : {}),
    confidence,
    source: 'ocr',
    ...(price ? { priceCny: Number(price) } : {}),
  }
  const uncertainDims = (Object.keys(confidence) as Dimension[]).filter(
    (dim) => confidence[dim]! < 0.75,
  )
  return { garment, matchedKeywords: [...matched], uncertainDims }
}
