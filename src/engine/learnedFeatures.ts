/**
 * MaxWear v0.6.0 · 跨语言浏览器端侧可提取特征编码器（与 eval/v06_features.py 严格等价）
 *
 * 100% 离线运行于手机/桌面浏览器，零图像深度向量、零英文词袋、零模拟属性：
 * - 4 层角色 × 4 下装子类 × 24 通用跨语言款式原型 (GarmentArchetype)
 * - OKLab/OKLCH 连续感知色彩几何（Ottosson 2020 精确转换，直接复用用户色词或照片提取 Hex）
 * - 5 维物理廓形与 ISO 9920 Clo 热阻
 * - 6 类面料家族 + 4 维风格正式度 + 2 维花色（中英双语共享语义正则）
 */
import type { BottomSubType, FiveDimGarment, LayerRole } from './types.ts'
import { garmentClo } from './chinaClimateAndTrends.ts'
import { builtInFamiliesForHex, namedGarmentHex, NEUTRAL_UNKNOWN_HEX } from './garmentColors.ts'
import { hasLongSleeves, hasSleeves } from './layerFit.ts'

export const BROWSER_FEAT_DIM = 62
export const PAIR_FEAT_DIM = 16
export const NUM_ARCHETYPES = 24

const ROLE_TO_IDX: Readonly<Record<LayerRole, number>> = {
  inner: 0,
  mid: 1,
  outer: 2,
  bottom: 3,
}
const SUB_TO_IDX: Readonly<Record<string, number>> = {
  none: 0,
  pants: 1,
  shorts: 2,
  skirt: 3,
}
const LEN_TO_IDX: Readonly<Record<FiveDimGarment['length'], number>> = {
  cropped: 0,
  regular: 1,
  mid_long: 2,
  long: 3,
}
const FIT_TO_IDX: Readonly<Record<FiveDimGarment['fit'], number>> = {
  slim: 0,
  regular: 1,
  relaxed: 2,
}
const TEX_TO_IDX: Readonly<Record<FiveDimGarment['texture'], number>> = {
  smooth: 0,
  balanced: 1,
  fuzzy: 2,
}
const THK_TO_IDX: Readonly<Record<FiveDimGarment['thickness'], number>> = {
  thin: 0,
  medium: 1,
  thick: 2,
}

const RE_ARCH = {
  shorts: /短裤|热裤|五分裤|百慕大|\bshorts?\b|\bbermuda\b|\bskort\b/i,
  skirt_mini: /短裙|超短裙|A字短裙|\bmini[- ]?skirt\b|\bskater skirt\b|\bmicro skirt\b/i,
  skirt_midi_maxi:
    /半身裙|半裙|长裙|中裙|百褶裙|直筒裙|鱼尾裙|包臀裙|伞裙|裙|\bskirt\b|\bmidi skirt\b|\bmaxi skirt\b|\bpencil skirt\b|\bpleated skirt\b/i,
  jeans_denim: /牛仔裤|\bjeans?\b|\bdenim pant|\bdenim trouser/i,
  leggings_skinny: /打底裤|瑜伽裤|铅笔裤|紧身裤|\bleggings?\b|\bjeggings?\b|\bskinny pant|\bpencil pant|\btights?\b/i,
  casual_jogger_cargo:
    /卫裤|运动裤|工装裤|机能裤|慢跑裤|灯芯绒裤|锥形裤|\bjoggers?\b|\bsweatpants?\b|\bcargo\b|\btrack pant|\bcorduroy pant|\bharem\b|\bpyjama\b|\blounge pant/i,
  down_puffer_parka:
    /羽绒服|羽绒衣|棉服|棉袄|冲锋衣|派克|面包服|\bpuffer\b|\bdown jacket\b|\bdown coat\b|\bparka\b|\bquilted jacket\b|\bski jacket\b|\bshearling\b|\bfur coat\b/i,
  leather_moto:
    /皮衣|机车|翻毛皮外套|麂皮外套|\bleather jacket\b|\bmoto jacket\b|\bbiker jacket\b|\bsuede jacket\b|\bmoto\b|\bbiker\b/i,
  blazer_suit: /西装|西服|小香风|\bblazer\b|\bsuit jacket\b|\btailored jacket\b|\btuxedo\b/i,
  coat_wool_trench:
    /大衣|风衣|双面呢|麦尔登|斗篷|披肩|\btrench\b|\bovercoat\b|\bpeacoat\b|\bwool coat\b|\bcoat\b|\bcape\b|\bponcho\b|\bduster\b/i,
  jacket_casual_denim:
    /夹克|牛仔外套|棒球服|教练夹克|工装外套|防晒衣|\bbomber\b|\bdenim jacket\b|\btrucker\b|\butility jacket\b|\bchore\b|\banorak\b|\bwindbreaker\b|\bvarsity\b|\bblouson\b|\bjacket\b/i,
  hoodie_sweatshirt: /卫衣|连帽衫|套头卫衣|抓绒衫|\bhoodie\b|\bsweatshirt\b|\bsweathirt\b|\bfleece pullover\b/i,
  cardigan: /开衫|针织开衫|\bcardigan\b/i,
  vest_gilet: /马甲|坎肩|毛背心|\bvest\b|\bgilet\b|\bwaistcoat\b/i,
  sweater_knit: /毛衣|针织衫|羊绒衫|羊毛衫|绞花|套头衫|\bsweater\b|\bjumper\b|\bpullover\b|\bknitwear\b|\bknitted top\b|\bcashmere\b/i,
  polo_shirt: /\bpolo\b|翻领短袖/i,
  shirt_button: /衬衫|衬衣|牛津纺|\bbutton[- ]?down\b|\boxford\b|\bchambray\b|\bpoplin\b|\bshirt\b/i,
  blouse_drape: /雪纺衫|丝绸上衣|衬衣裙|\bblouse\b|\btunic\b|\bpeplum\b|\bchiffon\b/i,
  tank_cami:
    /背心|吊带|抹胸|\btank\b|\bcami\b|\bcamisole\b|\bhalter\b|\bbustier\b|\bsleeveless\b|\bbodysuit\b|\bbralette\b|\bcrop top\b/i,
  base_knit_longsleeve:
    /打底衫|高领|半高领|罗纹|长袖上衣|\bturtleneck\b|\bmock neck\b|\broll neck\b|\bhenley\b|\bthermal\b|\blong[- ]?sleeve\b/i,
  tee_basic: /T恤|短袖|\btee\b|\bt[- ]?shirt\b|\btshirt\b|\bjersey top\b/i,
} as const

const RE_FABRICS: readonly RegExp[] = [
  /牛仔|\bdenim\b|\bchambray\b|\bselvedge\b|\bjeans?\b/i,
  /皮衣|真皮|羊皮|牛皮|麂皮|漆皮|\bleather\b|\bsuede\b|\bshearling\b|\bfur\b|\bfaux leather\b/i,
  /羊毛|羊绒|针织|毛衣|双面呢|麦尔登|罗纹|绞花|粗针|美利奴|\bwool\b|\bwoolen\b|\bcashmere\b|\bmerino\b|\bknit\b|\bribbed\b|\btweed\b|\bmohair\b|\balpaca\b|\bboucle\b|\bflannel\b/i,
  /真丝|丝绸|醋酸|缎面|雪纺|丝光|天鹅绒|蕾丝|垂感|垂顺|\bsilk\b|\bsatin\b|\bchiffon\b|\bvelvet\b|\blace\b|\bcrepe\b|\borganza\b|\bviscose\b|\brayon\b|\bmodal\b|\bacetate\b|\bdrape/i,
  /棉|亚麻|麻料|牛津纺|精梳|斜纹|帆布|灯芯绒|\bcotton\b|\blinen\b|\boxford\b|\bpoplin\b|\btwill\b|\bcanvas\b|\bcorduroy\b|\bjersey\b|\bchino\b/i,
  /速干|机能|冲锋|羽绒|抓绒|尼龙|卫衣|防风|\bnylon\b|\bpolyester\b|\bfleece\b|\bdown\b|\bpuffer\b|\bneoprene\b|\bspandex\b|\btech\b|\bwaterproof\b|\bathletic\b|\bsport/i,
]

const RE_STYLES: readonly RegExp[] = [
  /西装|西服|西裤|衬衫|正肩|醋酸|精纺|通勤|烟管|\bblazer\b|\btailored\b|\bsuit\b|\btrouser|\boxford\b|\bblouse\b|\bpencil\b|\bformal\b|\bevening\b|\btuxedo\b|\bdressy\b|\boffice\b/i,
  /卫衣|牛仔|工装|机能|棒球|运动|慢跑|连帽|T恤|复古|\bhoodie\b|\bsweatshirt\b|\bdenim\b|\bjeans?\b|\bcargo\b|\bjogger\b|\bbomber\b|\bstreet\b|\bcasual\b|\bgraphic\b|\bdistressed\b|\bripped\b|\bbiker\b|\bmoto\b|\bsporty\b|\bathletic\b|\btrack\b/i,
  /半裙|半身裙|百褶|鱼尾|蕾丝|碎花|荷叶|吊带|缎面|\bpleated\b|\bfloral\b|\blace\b|\bruffle\b|\bwrap\b|\bmidi\b|\bmaxi\b|\bskater\b|\bboho\b|\bembroidered\b|\bsequin\b|\bpeplum\b|\bcami\b|\bcrochet\b|\bchiffon\b/i,
  /纯色|基础|极简|圆领|直筒|经典|垂感|双面呢|羊绒|\bclassic\b|\bbasic\b|\bminimal\b|\bcrewneck\b|\bstraight\b|\bcashmere\b|\bmerino\b|\btrench\b|\bwool\b|\bribbed\b|\bsolid\b|\bessential\b/i,
]

const RE_PATTERNED =
  /格纹|条纹|碎花|印花|波点|豹纹|迷彩|提花|拼色|字母|刺绣|绞花|\bplaid\b|\bcheck\b|\bstripe|\bfloral\b|\bprint|\bpolka\b|\bleopard\b|\bcamo\b|\bjacquard\b|\bcolorblock\b|\bgraphic\b|\blogo\b|\bembroidered\b|\bsequin\b|\bmetallic\b|\bpatchwork\b|\bgingham\b|\bhoundstooth\b|\btartan\b|\bpaisley\b|\btie[- ]?dye\b/i

/** Exact Björn Ottosson (2020) sRGB hex -> OKLab (L, C, a, b), bit-consistent with Python & culori. */
export function hexToOklabFast(hexStr: string): readonly [number, number, number, number] {
  let h = hexStr.trim().replace(/^#/, '')
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
  if (h.length !== 6) h = 'C8C3B9'
  const r = parseInt(h.slice(0, 2), 16) / 255
  const g = parseInt(h.slice(2, 4), 16) / 255
  const b = parseInt(h.slice(4, 6), 16) / 255
  const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
  const rl = toLin(r)
  const gl = toLin(g)
  const bl = toLin(b)
  const l_ = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl)
  const m_ = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl)
  const s_ = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl)
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_
  const bOk = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_
  const C = Math.hypot(a, bOk)
  return [L, C, a, bOk] as const
}

export function detectCrossLingualArchetype(
  text: string,
  role: LayerRole,
  bottomSub?: BottomSubType,
  polyvoreCatId?: string,
): number {
  if (role === 'bottom') {
    if (bottomSub === 'shorts' || polyvoreCatId === '29' || RE_ARCH.shorts.test(text)) return 21
    if (
      bottomSub === 'skirt' ||
      (polyvoreCatId !== undefined && ['7', '8', '9', '10'].includes(polyvoreCatId)) ||
      RE_ARCH.skirt_midi_maxi.test(text)
    ) {
      if (polyvoreCatId === '7' || polyvoreCatId === '8' || RE_ARCH.skirt_mini.test(text)) return 22
      return 23
    }
    if (
      (polyvoreCatId !== undefined && ['237', '27', '240', '310', '4452', '238'].includes(polyvoreCatId)) ||
      RE_ARCH.jeans_denim.test(text)
    )
      return 17
    if (RE_ARCH.leggings_skinny.test(text)) return 20
    if (polyvoreCatId === '253' || polyvoreCatId === '249' || RE_ARCH.casual_jogger_cargo.test(text)) return 19
    return 18
  }
  if (role === 'outer') {
    if (RE_ARCH.down_puffer_parka.test(text)) return 15
    if (RE_ARCH.leather_moto.test(text)) return 14
    if (polyvoreCatId === '236' || RE_ARCH.blazer_suit.test(text)) return 11
    if (polyvoreCatId === '24' || RE_ARCH.coat_wool_trench.test(text)) return 12
    if (polyvoreCatId === '25' || RE_ARCH.jacket_casual_denim.test(text)) return 13
    return 16
  }
  if (role === 'mid') {
    if (polyvoreCatId === '4495' || polyvoreCatId === '4496' || RE_ARCH.hoodie_sweatshirt.test(text)) return 9
    if (polyvoreCatId === '18' || RE_ARCH.cardigan.test(text)) return 8
    if (polyvoreCatId === '26' || RE_ARCH.vest_gilet.test(text)) return 10
    return 7
  }
  // inner
  if (RE_ARCH.polo_shirt.test(text)) return 5
  if (polyvoreCatId === '104' || RE_ARCH.tank_cami.test(text)) return 3
  if (RE_ARCH.shirt_button.test(text)) return 1
  if (polyvoreCatId === '15' || polyvoreCatId === '17' || RE_ARCH.blouse_drape.test(text)) return 2
  if (RE_ARCH.base_knit_longsleeve.test(text)) return 4
  if (polyvoreCatId === '21' || RE_ARCH.tee_basic.test(text)) return 0
  return 6
}

export interface BrowserFeatureInput {
  name: string
  fullText?: string
  role: LayerRole
  bottomSubType?: BottomSubType
  polyvoreCatId?: string
  colorHex: string
  hasKnownColor: boolean
  length: FiveDimGarment['length']
  fit: FiveDimGarment['fit']
  texture: FiveDimGarment['texture']
  thickness: FiveDimGarment['thickness']
  clo: number
  hasSleeves: boolean
  hasLongSleeves: boolean
}

export interface EncodedBrowserGarment {
  vec: Float32Array
  roleIdx: number
  archIdx: number
  fashionTokens: readonly string[]
}

const FASHION_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'your', 'our', 'are', 'was', 'has', 'have',
  'you', 'all', 'not', 'can', 'will', 'its', 'into', 'out', 'over', 'off', 'one', 'two', 'new',
  'women', 'womens', 'woman', 'female', 'gender', 'men', 'mens', 'size', 'sizes', 'clothing',
  'apparel', 'fashion', 'color', 'colour', 'material', 'materials', 'pattern', 'style', 'styles',
  'shop', 'buy', 'sale', 'online', 'price', 'free', 'shipping', 'item', 'items', 'product',
  'featuring', 'features', 'feature', 'made', 'designed', 'design', 'detail', 'details', 'detailed',
  'perfect', 'great', 'collection', 'wear', 'wearing', 'look', 'looks', 'crafted', 'finished',
  'front', 'back', 'side', 'hem', 'cut', 'fit', 'length', 'inch', 'inches', 'model',
  'imported', 'dry', 'clean', 'machine', 'wash', 'cold', 'care', 'polyvore', 'set', 'brand',
  'more', 'also', 'just', 'very', 'super', 'easy', 'soft', 'comfortable', 'quality', 'high',
])

/**
 * Deterministic ZH -> EN canonical fashion token bridge (160+ pure domain fashion roots).
 * Aligns Chinese e-commerce titles & wardrobe garments into the same fine-grained token space
 * learned strictly on the Polyvore Disjoint train split — zero test leakage, 100% offline.
 */
const ZH_TO_EN_FASHION_BRIDGE: readonly (readonly [string, readonly string[]])[] = [
  // Garment categories & silhouettes
  ['羊绒衫', ['cashmere', 'sweater', 'knit']],
  ['羊毛衫', ['wool', 'sweater', 'knit']],
  ['高领毛衣', ['turtleneck', 'sweater', 'knit']],
  ['麻花毛衣', ['cable', 'knit', 'sweater']],
  ['绞花毛衣', ['cable', 'knit', 'sweater']],
  ['毛衣', ['sweater', 'knit', 'pullover']],
  ['针织开衫', ['knit', 'cardigan', 'sweater']],
  ['针织衫', ['knit', 'sweater', 'top']],
  ['针织', ['knit', 'knitted']],
  ['开衫', ['cardigan']],
  ['套头卫衣', ['pullover', 'sweatshirt', 'hoodie']],
  ['连帽卫衣', ['hoodie', 'sweatshirt']],
  ['卫衣', ['sweatshirt', 'hoodie']],
  ['马甲', ['vest', 'sleeveless']],
  ['背心', ['tank', 'vest', 'sleeveless']],
  ['吊带', ['cami', 'camisole', 'sleeveless']],
  ['打底衫', ['long', 'sleeve', 'fitted', 'top']],
  ['牛津纺衬衫', ['oxford', 'cotton', 'shirt', 'button']],
  ['牛津纺', ['oxford', 'cotton', 'shirt']],
  ['衬衫', ['shirt', 'button', 'blouse']],
  ['衬衣', ['shirt', 'blouse']],
  ['雪纺衫', ['chiffon', 'blouse']],
  ['T恤', ['tee', 'shirt', 'cotton']],
  ['短袖', ['short', 'sleeve', 'tee']],
  ['长袖', ['long', 'sleeve']],
  ['无袖', ['sleeveless']],
  ['西装', ['blazer', 'tailored', 'jacket']],
  ['西服', ['blazer', 'suit', 'jacket']],
  ['双面呢大衣', ['wool', 'coat', 'overcoat', 'trench']],
  ['双面呢', ['wool', 'coat']],
  ['麦尔登', ['wool', 'coat']],
  ['风衣', ['trench', 'coat']],
  ['大衣', ['coat', 'overcoat', 'wool']],
  ['鹅绒服', ['down', 'puffer', 'parka', 'coat']],
  ['羽绒服', ['down', 'puffer', 'parka', 'coat']],
  ['羽绒', ['down', 'puffer']],
  ['冲锋衣', ['parka', 'jacket', 'outerwear']],
  ['棉服', ['quilted', 'puffer', 'jacket']],
  ['皮衣', ['leather', 'moto', 'jacket']],
  ['机车', ['moto', 'biker', 'leather']],
  ['牛仔外套', ['denim', 'jacket']],
  ['棒球服', ['bomber', 'jacket']],
  ['教练夹克', ['jacket', 'casual', 'nylon']],
  ['夹克', ['jacket']],
  ['外套', ['jacket', 'coat']],
  ['牛仔裤', ['jeans', 'denim']],
  ['阔腿裤', ['wide', 'leg', 'trousers', 'pants']],
  ['宽腿', ['wide', 'leg']],
  ['直筒裤', ['straight', 'trousers', 'pants']],
  ['西裤', ['tailored', 'trousers', 'pants']],
  ['烟管裤', ['tailored', 'slim', 'trousers']],
  ['铅笔裤', ['skinny', 'pants', 'slim']],
  ['打底裤', ['leggings', 'skinny']],
  ['瑜伽裤', ['leggings', 'active']],
  ['工装裤', ['cargo', 'pants', 'casual']],
  ['机能裤', ['cargo', 'pants', 'tech']],
  ['慢跑裤', ['joggers', 'pants', 'casual']],
  ['卫裤', ['sweatpants', 'joggers']],
  ['锥形裤', ['tapered', 'pants', 'trousers']],
  ['短裤', ['shorts']],
  ['热裤', ['shorts', 'mini']],
  ['百褶裙', ['pleated', 'skirt']],
  ['直筒裙', ['pencil', 'straight', 'skirt']],
  ['直身裙', ['pencil', 'midi', 'skirt']],
  ['包臀裙', ['pencil', 'skirt']],
  ['鱼尾裙', ['flared', 'midi', 'skirt']],
  ['短裙', ['mini', 'skirt']],
  ['长裙', ['maxi', 'long', 'skirt']],
  ['中裙', ['midi', 'skirt']],
  ['半身裙', ['midi', 'skirt']],
  ['半裙', ['skirt']],
  // Necklines, cuts & silhouettes
  ['高领', ['turtleneck', 'neck']],
  ['半高领', ['mock', 'neck', 'turtleneck']],
  ['圆领', ['crewneck', 'round', 'neck']],
  ['V领', ['neck']],
  ['翻领', ['collar', 'lapel']],
  ['半拉链', ['zip', 'pullover']],
  ['拉链', ['zip', 'zipper']],
  ['高腰', ['high', 'waist', 'waisted']],
  ['短款', ['cropped', 'crop', 'short']],
  ['短版', ['cropped', 'crop']],
  ['中长', ['midi', 'long']],
  ['长款', ['long', 'maxi']],
  ['宽松', ['oversized', 'loose', 'relaxed']],
  ['落肩', ['oversized', 'relaxed']],
  ['修身', ['slim', 'fitted']],
  ['紧身', ['skinny', 'fitted']],
  ['正肩', ['tailored', 'structured']],
  ['直筒', ['straight']],
  ['垂感', ['draped', 'fluid']],
  ['垂顺', ['draped', 'fluid']],
  // Fabrics & textures
  ['羊绒', ['cashmere', 'wool']],
  ['美利奴', ['merino', 'wool']],
  ['羊毛', ['wool']],
  ['精纺', ['wool', 'tailored']],
  ['粗针', ['chunky', 'knit', 'cable']],
  ['罗纹', ['ribbed', 'knit']],
  ['绞花', ['cable', 'knit']],
  ['灯芯绒', ['corduroy']],
  ['羊羔毛', ['shearling', 'fleece']],
  ['摇粒绒', ['fleece']],
  ['抓绒', ['fleece']],
  ['加绒', ['fleece', 'warm']],
  ['醋酸', ['satin', 'silk', 'draped']],
  ['真丝', ['silk']],
  ['缎面', ['satin', 'silk']],
  ['丝光', ['silk', 'smooth']],
  ['雪纺', ['chiffon']],
  ['蕾丝', ['lace']],
  ['天鹅绒', ['velvet']],
  ['牛仔', ['denim']],
  ['水洗', ['washed', 'denim']],
  ['棉麻', ['cotton', 'linen']],
  ['亚麻', ['linen']],
  ['精梳', ['cotton']],
  ['斜纹', ['twill', 'cotton']],
  ['纯棉', ['cotton']],
  ['速干', ['active', 'sport']],
  ['防风', ['windbreaker', 'outerwear']],
  ['重磅', ['heavy', 'thick']],
  ['加厚', ['thick', 'winter', 'warm']],
  ['轻薄', ['lightweight', 'thin']],
  // Patterns & styles
  ['格纹', ['plaid', 'check']],
  ['条纹', ['striped', 'stripe']],
  ['碎花', ['floral', 'print']],
  ['印花', ['print', 'printed']],
  ['波点', ['polka', 'dot']],
  ['提花', ['jacquard']],
  ['刺绣', ['embroidered']],
  ['通勤', ['office', 'tailored', 'classic']],
  ['复古', ['vintage', 'retro']],
  ['极简', ['minimal', 'classic']],
  ['休闲', ['casual']],
  ['运动', ['sport', 'active']],
  ['工装', ['utility', 'cargo']],
  // Colors
  ['墨黑', ['black']],
  ['炭黑', ['black']],
  ['黑色', ['black']],
  ['本白', ['white', 'ivory']],
  ['象牙白', ['ivory', 'cream', 'white']],
  ['米白', ['cream', 'ivory', 'white']],
  ['白色', ['white']],
  ['炭灰', ['charcoal', 'grey', 'gray']],
  ['石墨灰', ['charcoal', 'grey', 'gray']],
  ['烟灰', ['grey', 'gray']],
  ['深灰', ['dark', 'grey', 'gray']],
  ['灰色', ['grey', 'gray']],
  ['燕麦', ['oatmeal', 'beige', 'cream']],
  ['浅杏', ['beige', 'cream', 'nude']],
  ['米色', ['beige', 'cream']],
  ['焦糖', ['caramel', 'camel', 'brown']],
  ['美拉德', ['brown', 'camel']],
  ['驼色', ['camel', 'tan', 'beige']],
  ['咖色', ['brown', 'chocolate']],
  ['棕色', ['brown']],
  ['藏青', ['navy', 'blue']],
  ['浅蓝', ['light', 'blue', 'pastel']],
  ['蓝灰', ['blue', 'grey']],
  ['原色', ['indigo', 'dark', 'denim']],
  ['橄榄绿', ['olive', 'green']],
  ['军绿', ['olive', 'khaki', 'green']],
  ['卡其', ['khaki', 'beige', 'tan']],
  ['酒红', ['burgundy', 'wine', 'red']],
  ['安可拉', ['burgundy', 'red']],
  ['正红', ['red']],
  ['浅粉', ['blush', 'pink', 'pastel']],
]

const COLOR_FAMILY_EN_TOKENS: Readonly<Record<string, readonly string[]>> = {
  black: ['black'],
  white: ['white', 'ivory'],
  gray: ['grey', 'gray'],
  beige_oat: ['beige', 'cream'],
  camel_brown: ['camel', 'brown'],
  navy: ['navy', 'blue'],
  denim_blue: ['denim', 'blue'],
  olive_khaki: ['olive', 'khaki'],
  burgundy_red: ['burgundy', 'red'],
  pastel_soft: ['pastel'],
  bright_accent: ['bright'],
}

/**
 * Extract canonical fashion tokens (unigrams + bigrams + optional polyvore cat_id + ZH->EN bridge).
 * Mirrors extract_raw_fashion_tokens() in eval/v061_train_int8_distill.py byte-for-byte on English inputs.
 */
export function extractCanonicalFashionTokens(
  text: string,
  polyvoreCatId?: string,
  fallbackColorFamily?: string,
): string[] {
  const lower = text.toLowerCase()
  const asciiMatches = lower.match(/[a-z]{2,}/g) ?? []
  const words = asciiMatches.filter((w) => !FASHION_STOPWORDS.has(w))
  const out: string[] = [...words]
  for (let i = 0; i < words.length - 1; i++) {
    out.push(`${words[i]} ${words[i + 1]}`)
  }
  if (polyvoreCatId) {
    out.push(`cat_${polyvoreCatId}`)
  }
  // If Chinese text is present, deterministically bridge domain fashion terms to canonical EN tokens
  if (/[\u4e00-\u9fff]/.test(text)) {
    const bridged: string[] = []
    for (let i = 0; i < ZH_TO_EN_FASHION_BRIDGE.length; i++) {
      const [zh, enList] = ZH_TO_EN_FASHION_BRIDGE[i]
      if (text.includes(zh)) {
        for (let j = 0; j < enList.length; j++) bridged.push(enList[j])
      }
    }
    if (fallbackColorFamily && COLOR_FAMILY_EN_TOKENS[fallbackColorFamily]) {
      for (const c of COLOR_FAMILY_EN_TOKENS[fallbackColorFamily]) bridged.push(c)
    }
    for (let i = 0; i < bridged.length; i++) {
      out.push(bridged[i])
      if (i + 1 < bridged.length) out.push(`${bridged[i]} ${bridged[i + 1]}`)
    }
  }
  return out
}

export function encodeBrowserFeatureInput(
  g: BrowserFeatureInput,
  fallbackColorFamily?: string,
): EncodedBrowserGarment {
  const vec = new Float32Array(BROWSER_FEAT_DIM)
  const text = g.fullText || g.name || ''
  const roleIdx = ROLE_TO_IDX[g.role]
  vec[roleIdx] = 1
  const subIdx = g.role === 'bottom' ? (SUB_TO_IDX[g.bottomSubType ?? 'none'] ?? 0) : 0
  vec[4 + subIdx] = 1
  const archIdx = detectCrossLingualArchetype(text, g.role, g.bottomSubType, g.polyvoreCatId)
  vec[8 + archIdx] = 1

  const [L, C, a, bOk] = hexToOklabFast(g.colorHex || NEUTRAL_UNKNOWN_HEX)
  const cNorm = Math.min(1, C / 0.35)
  const aNorm = Math.max(-1, Math.min(1, a / 0.35))
  const bNorm = Math.max(-1, Math.min(1, bOk / 0.35))
  vec[32] = Math.max(0, Math.min(1, L))
  vec[33] = cNorm
  vec[34] = aNorm
  vec[35] = bNorm
  vec[36] = C < 0.035 ? 1 : 0
  vec[37] = L < 0.35 ? 1 : 0
  vec[38] = L > 0.78 ? 1 : 0
  vec[39] = g.hasKnownColor ? 1 : 0

  const lenNorm = LEN_TO_IDX[g.length] / 3
  const fitNorm = FIT_TO_IDX[g.fit] / 2
  const texIdx = TEX_TO_IDX[g.texture]
  const thkNorm = THK_TO_IDX[g.thickness] / 2
  vec[40] = lenNorm
  vec[41] = fitNorm
  vec[42 + texIdx] = 1
  vec[45] = thkNorm
  vec[46] = Math.min(1.5, g.clo)
  vec[47] = g.hasSleeves ? 1 : 0
  vec[48] = g.hasLongSleeves ? 1 : 0
  vec[49] = g.bottomSubType === 'shorts' ? 0 : thkNorm

  for (let i = 0; i < RE_FABRICS.length; i++) {
    if (RE_FABRICS[i].test(text)) vec[50 + i] = 1
  }
  for (let i = 0; i < RE_STYLES.length; i++) {
    if (RE_STYLES[i].test(text)) vec[56 + i] = 1
  }
  const isPat = RE_PATTERNED.test(text) ? 1 : 0
  vec[60] = isPat
  vec[61] = 1 - isPat

  const fashionTokens = extractCanonicalFashionTokens(text, g.polyvoreCatId, fallbackColorFamily)
  return { vec, roleIdx, archIdx, fashionTokens }
}

function resolveHexForFeatures(g: FiveDimGarment): string {
  const hex = g.colorHex?.trim()
  if (hex && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(hex)) {
    const owners = builtInFamiliesForHex(hex)
    if (!owners || owners.has(g.color)) return hex
  }
  return namedGarmentHex(g.name, g.color)
}

export function encodeFiveDimGarmentForLearned(g: FiveDimGarment): EncodedBrowserGarment {
  const hex = resolveHexForFeatures(g)
  const hasKnownColor =
    hex.toUpperCase() !== NEUTRAL_UNKNOWN_HEX.toUpperCase() && (g.confidence?.color ?? 1) >= 0.55
  return encodeBrowserFeatureInput(
    {
      name: g.name,
      fullText: `${g.name} ${g.family}`.trim(),
      role: g.roles[0],
      bottomSubType: g.bottomSubType,
      colorHex: hex,
      hasKnownColor,
      length: g.length,
      fit: g.fit,
      texture: g.texture,
      thickness: g.thickness,
      clo: garmentClo(g),
      hasSleeves: hasSleeves(g),
      hasLongSleeves: hasLongSleeves(g),
    },
    g.color,
  )
}

export function computePairFeaturesInto(vi: Float32Array, vj: Float32Array, out: Float32Array): void {
  const Li = vi[32]
  const Ci = vi[33]
  const ai = vi[34]
  const bi = vi[35]
  const achi = vi[36]
  const hasi = vi[39]
  const Lj = vj[32]
  const Cj = vj[33]
  const aj = vj[34]
  const bj = vj[35]
  const achj = vj[36]
  const hasj = vj[39]

  const dL = Li - Lj
  const da = (ai - aj) * 0.35
  const db = (bi - bj) * 0.35
  const okDist = Math.sqrt(dL * dL + da * da + db * db)

  let hueCos = 0
  if (Ci > 0.1 && Cj > 0.1) {
    const denom = Math.max(1e-6, Math.hypot(ai, bi) * Math.hypot(aj, bj))
    hueCos = (ai * aj + bi * bj) / denom
  }

  let sameRole = 0
  for (let k = 0; k < 4; k++) {
    if (vi[k] > 0.5 && vj[k] > 0.5) {
      sameRole = 1
      break
    }
  }
  let sameArch = 0
  for (let k = 0; k < NUM_ARCHETYPES; k++) {
    if (vi[8 + k] > 0.5 && vj[8 + k] > 0.5) {
      sameArch = 1
      break
    }
  }
  let formDot = 0
  for (let k = 0; k < 4; k++) formDot += vi[56 + k] * vj[56 + k]
  const formClash = vi[56] * vj[57] + vi[57] * vj[56]

  out[0] = Math.abs(dL)
  out[1] = 0.5 * (Li + Lj)
  out[2] = Math.min(Ci, Cj)
  out[3] = Math.max(Ci, Cj)
  out[4] = okDist
  out[5] = hueCos
  out[6] = achi * achj
  out[7] = (achi > 0.5) !== (achj > 0.5) ? 1 : 0
  out[8] = hasi * hasj
  out[9] = Math.abs(vi[45] - vj[45])
  out[10] = Math.abs(vi[46] - vj[46])
  out[11] = Math.abs(vi[41] - vj[41])
  out[12] = sameRole
  out[13] = sameArch
  out[14] = Math.min(2, formDot) / 2
  out[15] = Math.min(1, formClash)
}
