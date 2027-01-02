import type { ColorFamily } from './types.ts'

/** Neutral warm gray-beige fallback for unknown colors or unspecified pastel_soft items (never pink). */
export const NEUTRAL_UNKNOWN_HEX = '#C8C3B9'

// Families are used for style preferences. A garment's actual hue comes from
// the more specific colour word, even when several hues share a family.
export const COLOR_WORDS: Readonly<Record<ColorFamily, Readonly<Record<string, string>>>> = {
  black: {
    曜石黑: '#1B1C20',
    墨黑: '#17181B',
    炭黑: '#222428',
    纯黑: '#18191C',
    深黑: '#17181B',
    暗黑: '#191A1E',
    亮黑: '#24262B',
    黑: '#1B1B20',
    墨色: '#282A2D',
  },
  white: {
    纯白: '#FCFCFA',
    本白: '#F7F6EF',
    象牙白: '#F8F3E4',
    米白: '#ECE4D2',
    乳白: '#F5F0E3',
    奶白: '#F5F0E3',
    雪白: '#F9FAFB',
    蜡纸白: '#F6F2E7',
    浅白: '#F7F6F2',
    亮白: '#FCFDFC',
    白: '#FAFAF7',
  },
  gray: {
    石墨灰: '#53565D',
    炭灰: '#414449',
    深灰: '#50535A',
    暗灰: '#4A4D54',
    烟灰: '#92969B',
    浅灰: '#C6C8CC',
    淡灰: '#D0D2D6',
    奶灰: '#D4D2CC',
    亮灰: '#BFC3C9',
    麻灰: '#A4A7AC',
    花灰: '#A4A7AC',
    中灰: '#86898F',
    雾灰: '#B5B8BC',
    高级灰: '#8A8D91',
    银灰: '#C2C6CC',
    粉笔灰: '#D5D6D2',
    暖灰: '#9A968F',
    冷灰: '#8C9199',
    黑灰: '#36383D',
    灰白: '#DCDDD9',
    灰: '#86898F',
    水泥色: '#A6A5A0',
    银色: '#C2C6CC',
  },
  beige_oat: {
    燕麦色: '#DED1BA',
    燕麦: '#DED1BA',
    米色: '#E6D7BC',
    奶油色: '#F6EBCD',
    奶油: '#F6EBCD',
    浅杏: '#F5DFC6',
    淡杏: '#F5E3CE',
    奶杏: '#F4E3CE',
    深杏: '#D6B48E',
    杏色: '#EBCBAA',
    杏: '#EBCBAA',
    象牙: '#F8F3E4',
    浅米: '#EAE0CC',
    淡米: '#EDE4D3',
    暖米: '#E4D4B7',
    沙色: '#D6C4A5',
    亚麻色: '#D8C9B0',
    香槟色: '#E8D6B9',
    香槟: '#E8D6B9',
    米: '#E6D7BC',
  },
  camel_brown: {
    美拉德: '#A2724D',
    深棕: '#643E2B',
    暗棕: '#583726',
    暖棕: '#8D5B3E',
    亮棕: '#A86A3D',
    浅棕: '#AD8666',
    淡棕: '#B89476',
    奶棕: '#C4A488',
    泥土棕: '#7D5C43',
    棕褐: '#6E4A35',
    棕色: '#835339',
    棕: '#835339',
    深咖: '#5F3D2B',
    暗咖: '#523425',
    亮咖: '#9C6644',
    浅咖: '#9C7458',
    淡咖: '#B89880',
    奶咖: '#C7AC94',
    咖啡色: '#6F4934',
    咖啡: '#6F4934',
    咖色: '#754D36',
    咖: '#754D36',
    浅驼: '#CBA67C',
    深驼: '#9C744F',
    驼色: '#BA9065',
    驼: '#BA9065',
    大地色: '#9E795B',
    焦糖色: '#B66B32',
    焦糖: '#B66B32',
    摩卡: '#896858',
    巧克力: '#563529',
    栗色: '#7B3F2D',
    可可: '#6D4B3B',
    褐色: '#724D38',
    脏橘: '#C96A38',
    南瓜色: '#D97A3E',
    南瓜: '#D97A3E',
    深橘: '#B85A28',
    暗橘: '#AD5426',
    深橙: '#B85A28',
    暗橙: '#AD5426',
    芥末黄: '#C9982B',
    姜黄色: '#C9982B',
    暗黄: '#B88C28',
    深黄: '#C49526',
  },
  navy: {
    藏青色: '#202E48',
    藏青: '#202E48',
    藏蓝: '#1E3256',
    海军蓝: '#203859',
    深蓝: '#1B3865',
    暗蓝: '#1D3358',
    午夜蓝: '#18223D',
    墨蓝: '#1D2C44',
    靛青: '#253D63',
    深紫: '#5E4B7A',
    暗紫: '#52406B',
    紫色: '#685288',
    紫: '#5E4B7A',
  },
  denim_blue: {
    牛仔蓝: '#4C7298',
    水洗蓝: '#6E94BC',
    原色牛仔: '#2E466C',
    复古蓝: '#446A94',
    靛蓝: '#31477E',
    雾霾蓝: '#7C96B0',
    雾蓝: '#89A4BE',
    灰蓝: '#7E91A3',
    蓝灰: '#8495A5',
    天蓝: '#87BFE8',
    湖蓝: '#4A9BB8',
    海蓝: '#2B68A0',
    蓝色: '#3A73B5',
    蓝: '#3A73B5',
  },
  olive_khaki: {
    卡其色: '#C2AA7E',
    卡其: '#C2AA7E',
    橄榄绿: '#737D4A',
    橄榄: '#737D4A',
    军绿: '#526742',
    墨绿: '#254636',
    深绿: '#2B543A',
    暗绿: '#294B38',
    亮绿: '#3BA65C',
    翠绿: '#2A945A',
    草绿: '#629C49',
    苔绿: '#67834C',
    鼠尾草绿: '#8AA184',
    抹茶绿: '#7D9B63',
    牛油果绿: '#7A9E52',
    海王星冷调绿: '#308977',
    海王星绿: '#308977',
    蓝绿色: '#27988E',
    蓝绿: '#27988E',
    青绿: '#368F7A',
    深青: '#285E61',
    暗青: '#264E52',
    亮青: '#28A49E',
    青色: '#36888A',
    青: '#36888A',
    草甸绿: '#5D9B55',
    孔雀绿: '#1D7E6E',
    绿色: '#398754',
    绿: '#398754',
  },
  burgundy_red: {
    酒红色: '#83283D',
    酒红: '#83283D',
    安可拉红: '#771D2B',
    勃艮第: '#732138',
    枣红: '#842C2D',
    暗红: '#7E242E',
    砖红: '#A64438',
    铁锈红: '#983F2E',
    深红: '#8A1F2D',
    梅子红: '#872B47',
    复古红: '#9B2632',
    莓果: '#A13658',
    车厘子: '#701D35',
    深粉: '#BF6981',
    暗粉: '#AD6478',
  },
  pastel_soft: {
    淡黄: '#F4E39E',
    浅黄: '#F4E39E',
    奶黄: '#F4E39E',
    鹅黄: '#F4E39E',
    奶油黄: '#F5E7AC',
    浅粉: '#F2CFD6',
    柔粉: '#E9C8D0',
    淡粉: '#F2CFD6',
    奶粉: '#F5D6DE',
    裸粉: '#F2CFD6',
    粉红: '#F0B6C8',
    粉色: '#ECAEC3',
    樱花粉: '#F5CAD6',
    藕粉: '#D9B6BC',
    蜜桃粉: '#F4C6BA',
    皮粉: '#D9A6AD',
    淡红: '#EAB4BC',
    浅红: '#E8A8B2',
    奶红: '#EFC0C6',
    粉: '#ECAEC3',
    浅蓝: '#ACD2F1',
    淡蓝: '#C6DCF2',
    奶蓝: '#C6DCF2',
    冰蓝: '#C6DCF2',
    婴儿蓝: '#B2D5F2',
    水蓝: '#A6D2EC',
    淡紫: '#D6C7E8',
    浅紫: '#D6C7E8',
    奶紫: '#DDD0EC',
    香芋紫: '#D6C7E8',
    丁香紫: '#D6C7E8',
    灰紫: '#A396B2',
    粉紫: '#E4C2DC',
    薄荷绿: '#C5DEC9',
    薄荷: '#A6E3C9',
    淡绿: '#C5DEC9',
    浅绿: '#C5DEC9',
    奶绿: '#C5DEC9',
    豆绿: '#B6D6B0',
    嫩绿: '#BCE0A8',
    淡青: '#B8DDD8',
    浅青: '#B2DBD7',
    奶青: '#C2E2DE',
    淡橙: '#F5CCA8',
    浅橙: '#F4C49C',
    奶橙: '#F6D2B2',
    淡橘: '#F5CCA8',
    浅橘: '#F4C49C',
    奶橘: '#F6D2B2',
    马卡龙: NEUTRAL_UNKNOWN_HEX,
    低饱和: '#C1B9B8',
    莫兰迪: '#A5B3BA',
  },
  bright_accent: {
    亮色: '#FF481F',
    正红: '#DF202B',
    大红: '#D91E28',
    亮红: '#E62832',
    鲜红: '#E0242D',
    红色: '#D62D36',
    红: '#D62D36',
    玫红: '#D92B6B',
    亮粉: '#EA5B8C',
    橘红: '#E84A27',
    高饱和: '#FF481F',
    荧光绿: '#8BF032',
    荧光: '#B7F728',
    电光蓝: '#335CFF',
    电光: '#335CFF',
    亮蓝: '#2668EB',
    亮紫: '#8B5CF6',
    明黄: '#FFDA29',
    亮黄: '#E8C547',
    柠檬黄: '#E8C547',
    姜黄: '#D9A126',
    黄色: '#EBC228',
    黄: '#E8C547',
    克莱因蓝: '#002FA7',
    宝蓝: '#1E4EB8',
    亮橙: '#FF781D',
    亮橘: '#F57622',
    能量橙: '#F96118',
    橙色: '#D97A3E',
    橘色: '#D97A3E',
    橙: '#D97A3E',
    橘: '#D97A3E',
    耀光蓝: '#2176F3',
  },
}

const words = COLOR_WORDS
export const COLOR_HEX_MAP: Readonly<Record<ColorFamily, string>> = {
  black: words.black.黑,
  white: words.white.白,
  gray: words.gray.灰,
  beige_oat: words.beige_oat.燕麦,
  camel_brown: words.camel_brown.美拉德,
  navy: words.navy.藏青,
  denim_blue: words.denim_blue.牛仔蓝,
  olive_khaki: words.olive_khaki.橄榄,
  burgundy_red: words.burgundy_red.酒红,
  pastel_soft: NEUTRAL_UNKNOWN_HEX,
  bright_accent: words.bright_accent.亮色,
}

const families = Object.keys(words) as ColorFamily[]
export const colors = Object.fromEntries(
  families.map((family) => [
    family,
    new RegExp(
      Object.keys(words[family])
        .sort((a, b) => b.length - a.length)
        .join('|'),
    ),
  ]),
) as Record<ColorFamily, RegExp>

const familyByWord = new Map(
  families.flatMap((family) => Object.keys(words[family]).map((word) => [word, family] as const)),
)
const pattern = new RegExp(
  [...familyByWord.keys()].sort((a, b) => b.length - a.length).join('|'),
  'g',
)
const descriptors = new Set([
  '美拉德',
  '马卡龙',
  '低饱和',
  '莫兰迪',
  '亮色',
  '高饱和',
  '荧光',
  '电光',
])

// Prevent e-commerce buzzwords / non-color units from triggering single-character color roots.
const NON_COLOR_NOISE_RE =
  /小红书|网红|红人|开门红|厘米|纳米|毫米|千米|白搭|青年|青春|青睐|黄金比例|黄金分割/g

const familiesByHex = new Map<string, Set<ColorFamily>>()
function registerBuiltInHex(hex: string, family: ColorFamily) {
  const key = hex.toLowerCase()
  let set = familiesByHex.get(key)
  if (!set) {
    set = new Set()
    familiesByHex.set(key, set)
  }
  set.add(family)
}
for (const family of families) {
  registerBuiltInHex(COLOR_HEX_MAP[family], family)
  for (const hex of Object.values(words[family])) {
    registerBuiltInHex(hex, family)
  }
}
registerBuiltInHex(NEUTRAL_UNKNOWN_HEX, 'gray')
registerBuiltInHex(NEUTRAL_UNKNOWN_HEX, 'pastel_soft')

export function builtInFamiliesForHex(hex: string): ReadonlySet<ColorFamily> | undefined {
  return familiesByHex.get(hex.toLowerCase())
}

export function matchColorWords(text: string) {
  // Match compound names before their parts (蓝灰, 象牙白, 橄榄绿, 淡黄). Explicit hues
  // take priority over style descriptors such as 低饱和 or 美拉德.
  const cleaned = text.replace(NON_COLOR_NOISE_RE, ' ')
  return (cleaned.match(pattern) ?? [])
    .map((word) => ({
      word,
      family: familyByWord.get(word)!,
      descriptor: descriptors.has(word),
    }))
    .sort((a, b) => Number(a.descriptor) - Number(b.descriptor) || b.word.length - a.word.length)
}

export function namedGarmentHex(name: string, family: ColorFamily): string {
  const hit = matchColorWords(name).find((h) => h.family === family)
  return hit ? words[family][hit.word] : COLOR_HEX_MAP[family]
}
