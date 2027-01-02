import type { BottomSubType, FiveDimGarment, LayerRole } from './types.ts'

export interface OutfitFormula {
  id: string
  name: string
  season: 'spring_autumn' | 'summer' | 'winter' | 'all_season'
  occasions: readonly string[]
  requiredRoles: readonly LayerRole[]
  optionalRoles?: readonly LayerRole[]
  proportionRule: string
  description: string
}

// A removable shell cannot serve as the only top. The six other nonempty
// subsets of upper slots are crossed with actual bottom cuts and styling rules.
const layers = [
  ['夏日单衫', 'summer', ['inner'], '用透气单衫界定腰线'],
  ['针织单穿', 'all_season', ['mid'], '下摆平铺，保留针织垂感'],
  ['轻夹层', 'spring_autumn', ['inner', 'mid'], '领口露出一线内搭'],
  ['风衣双层', 'spring_autumn', ['inner', 'outer'], '敞开外套，露出内搭腰线'],
  ['厚薄双层', 'winter', ['mid', 'outer'], '中层单穿，进门脱去外套'],
  ['暖气四件套', 'winter', ['inner', 'mid', 'outer'], '内搭贴身，中层留量，室内脱去外层'],
] as const
const cuts = {
  pants: ['裤装', '裤线顺直，裤脚落在鞋面附近', '通勤', '差旅'],
  skirt: ['半裙', '裙腰与上衣下摆错开', '约会', '周末看展'],
  shorts: ['短裤', '短裤口与大腿之间留出活动量', '轻户外', '周末看展'],
} as const
const rules = [
  ['提腰', '上短下长，突出高腰分界'],
  ['收放', '外松内紧，上下装松紧对比'],
  ['顺色', '同色系深浅递进，纵向延伸'],
  ['异材', '软硬肌理碰撞，用材质区分上下比例'],
] as const

const lookup = new Map<string, OutfitFormula>()
for (const [name, season, tops, styling] of layers) {
  for (const cut of Object.keys(cuts) as BottomSubType[]) {
    const [bottom, detail, a, b] = cuts[cut]
    // No winter shorts in the capsule without an insulating leg layer.
    if (season === 'winter' && cut === 'shorts') continue
    for (const [i, [label, proportionRule]] of rules.entries()) {
      const id = tops.join('-') + '-' + cut + '-' + i
      lookup.set(id, {
        id,
        name: name + ' · ' + bottom + label,
        season,
        occasions: [a, b],
        requiredRoles: [...tops, 'bottom'],
        proportionRule,
        description: styling + '，' + detail + '。' + proportionRule + '。',
      })
    }
  }
}

const dressFormulas = new Map<string, OutfitFormula>([
  [
    'inner',
    {
      id: 'dress-solo',
      name: '连衣裙单穿 · 一体收腰',
      season: 'summer',
      occasions: ['约会', '周末看展'],
      requiredRoles: ['inner'],
      proportionRule: '一体收腰 A 字裙摆，免搭下装自然拉长比例',
      description: '连衣裙独立覆盖上下身，轻盈透气且腰线清晰。',
    },
  ],
  [
    'inner-mid',
    {
      id: 'dress-mid',
      name: '开衫叠裙 · 温柔层次',
      season: 'spring_autumn',
      occasions: ['通勤', '周末看展'],
      requiredRoles: ['inner', 'mid'],
      proportionRule: '外搭开衫或马甲界定高腰，裙摆自然垂落',
      description: '敞怀针织或马甲叠穿连衣裙，兼顾早晚温差与层次感。',
    },
  ],
  [
    'inner-outer',
    {
      id: 'dress-outer',
      name: '外套叠裙 · 刚柔平衡',
      season: 'spring_autumn',
      occasions: ['通勤', '约会'],
      requiredRoles: ['inner', 'outer'],
      proportionRule: '挺括敞怀外套与柔和裙摆形成材质与松紧对比',
      description: '外套敞穿露出连衣裙内幅与裙摆，利落显瘦。',
    },
  ],
  [
    'inner-mid-outer',
    {
      id: 'dress-mid-outer',
      name: '三层叠裙 · 进室可脱',
      season: 'winter',
      occasions: ['通勤', '差旅'],
      requiredRoles: ['inner', 'mid', 'outer'],
      proportionRule: '外层防风保暖，进暖气房脱外套仍保持开衫叠裙完整造型',
      description: '连衣裙配中层开衫与防风大衣，兼顾保暖与室内体面。',
    },
  ],
])

export const OUTFIT_FORMULAS: readonly OutfitFormula[] = [...lookup.values()]
export const ONE_PIECE_DRESS_FORMULAS: readonly OutfitFormula[] = [...dressFormulas.values()]

export function matchFormula(tops: readonly FiveDimGarment[], bottom: FiveDimGarment) {
  const top = tops[tops.length - 1]
  const cut = bottom.bottomSubType ?? 'pants'
  const rule =
    top.length === 'cropped' && bottom.length === 'long'
      ? 0
      : top.fit !== bottom.fit || top.fit !== tops[0].fit
        ? 1
        : top.color === bottom.color || top.texture === bottom.texture
          ? 2
          : 3
  return lookup.get(tops.map((t) => t.roles[0]).join('-') + '-' + cut + '-' + rule)
}

export function matchDressFormula(layers: readonly FiveDimGarment[]) {
  return dressFormulas.get(layers.map((t) => t.roles[0]).join('-'))
}
