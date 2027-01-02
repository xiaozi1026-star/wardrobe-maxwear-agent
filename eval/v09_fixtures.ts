import { PERSONA_PRESETS, type FiveDimGarment } from '../src/engine/index.ts'
import { namedGarmentHex } from '../src/engine/garmentColors.ts'
import type { PersonalConstraints } from '../src/engine/chinaCitiesCatalog.ts'

// Fixed fixtures from eval/v06_verify_browser_scorer.ts, without importing its test runner.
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

export const fiveChinaScenarios = [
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
