import type { FiveDimGarment, LayerRole, UserConstraints } from './types.ts'
import { namedGarmentHex } from './garmentColors.ts'

export interface PersonaPreset {
  id: string
  name: string
  personaTag: string
  city: string
  description: string
  constraints: UserConstraints
  wardrobe: readonly FiveDimGarment[]
  sampleCandidate: FiveDimGarment
}

type G = FiveDimGarment
function piece(id:string, name:string, role:LayerRole, color:G['color'], length:G['length'], fit:G['fit'],
  texture:G['texture'], thickness:G['thickness'], bottomSubType?:G['bottomSubType']): G {
  return { id, name, roles:[role], family:name, color, colorHex:namedGarmentHex(name,color), length, fit, texture, thickness, bottomSubType,
    confidence:{ color:1, length:1, fit:1, texture:1, thickness:1 }, source:'confirmed' }
}
function listing(g:G, priceCny:number):G {
  return { ...g, source:'ocr', priceCny, confidence:{ color:.94, texture:.8, fit:.58, thickness:.54, length:.5 } }
}
function preferences(city:string, options:Partial<UserConstraints>):UserConstraints {
  return { city, petiteRedline:false, pearBodyRedline:false, broadShoulderRedline:false,
    thermalBias:0, blacklistColors:[], blacklistTextures:[], ...options }
}

export const PERSONA_PRESETS: readonly PersonaPreset[] = [
  {
    id:'shanghai-commute-pear', name:'静安 · 林悦', city:'上海', personaTag:'陆家嘴通勤 · 梨形',
    description:'工作日穿梭于静安和陆家嘴。想穿好浅色裤和缎面裙，梅雨季和湿冷天都需要好打理的外层。',
    constraints:preferences('上海',{ pearBodyRedline:true }),
    wardrobe:[
      piece('sh01','墨黑小圆领打底','inner','black','cropped','slim','balanced','thin'),
      piece('sh02','橄榄绿轻薄斜纹夹克','outer','olive_khaki','regular','regular','balanced','thin'),
      piece('sh03','本白加厚罗纹高领衫','inner','white','regular','slim','balanced','thick'),
      piece('sh04','咖色绞花毛衣','mid','camel_brown','regular','relaxed','fuzzy','thick'),
      piece('sh05','石墨灰精纺马甲','mid','gray','regular','regular','balanced','medium'),
      piece('sh06','黑色正肩羊毛西装','outer','black','mid_long','regular','balanced','medium'),
      piece('sh07','炭灰落肩双面呢大衣','outer','gray','long','relaxed','balanced','thick'),
      piece('sh08','藏青高腰西裤','bottom','navy','long','regular','balanced','medium','pants'),
      piece('sh09','酒红醋酸直身裙','bottom','burgundy_red','mid_long','regular','smooth','thin','skirt'),
      piece('sh10','象牙白铅笔裤','bottom','white','long','slim','smooth','thin','pants'),
      piece('sh11','黑色垂感阔腿裤','bottom','black','long','relaxed','smooth','medium','pants'),
    ],
    sampleCandidate:listing(piece('sh-cart','焦糖色粗针短款厚毛衣','mid','camel_brown','cropped','relaxed','fuzzy','thick'),699),
  },
  {
    id:'beijing-heating-tech', name:'海淀 · 周扬', city:'北京', personaTag:'望京研发 · 暖气房',
    description:'骑车接驳地铁，到工位室温约 24°C。厚卫衣在室内闷热，薄打底和通勤裤又扛不住早高峰的风。',
    constraints:preferences('北京',{ broadShoulderRedline:true }),
    wardrobe:[
      piece('bj01','白色精梳圆领衫','inner','white','regular','regular','balanced','thin'),
      piece('bj02','浅蓝牛津纺衬衫','inner','pastel_soft','regular','regular','balanced','medium'),
      piece('bj03','深灰速干打底','inner','gray','regular','slim','smooth','thin'),
      piece('bj04','藏青重磅套头卫衣','mid','navy','regular','relaxed','fuzzy','thick'),
      piece('bj05','灰色半拉链针织衫','mid','gray','regular','regular','balanced','medium'),
      piece('bj06','修身黑色通勤风衣','outer','black','mid_long','slim','smooth','thin'),
      piece('bj07','橄榄绿教练夹克','outer','olive_khaki','regular','regular','smooth','thin'),
      piece('bj08','黑色锥形机能裤','bottom','black','long','regular','smooth','medium','pants'),
      piece('bj09','原色直筒牛仔裤','bottom','denim_blue','long','regular','balanced','medium','pants'),
      piece('bj10','卡其灯芯绒长裤','bottom','olive_khaki','long','relaxed','fuzzy','thick','pants'),
      piece('bj11','藏青轻薄慢跑裤','bottom','navy','regular','regular','smooth','thin','pants'),
    ],
    sampleCandidate:listing(piece('bj-cart','重磅加绒宽松连帽卫衣','mid','gray','regular','relaxed','fuzzy','thick'),489),
  },
  {
    id:'guangzhou-petite-creative', name:'广州 · 阿禾', city:'广州', personaTag:'158 cm · 设计买手',
    description:'广深两地看展、跑档口，回南天偏爱易干材质。长上衣搭阔腿裤常压身高，进空调房还要照顾温差。',
    constraints:preferences('广州',{ petiteRedline:true, thermalBias:-1 }),
    wardrobe:[
      piece('gz01','黑色长版宽松棉衬衫','inner','black','mid_long','relaxed','balanced','medium'),
      piece('gz02','藏青落肩长 T','inner','navy','long','relaxed','balanced','thin'),
      piece('gz03','烟灰色丝光长衫','inner','gray','mid_long','relaxed','smooth','thin'),
      piece('gz04','蓝灰亚麻开衫','mid','denim_blue','mid_long','regular','balanced','thin'),
      piece('gz05','橄榄绿薄风衣','outer','olive_khaki','long','relaxed','smooth','thin'),
      piece('gz06','水洗蓝宽腿牛仔裤','bottom','denim_blue','long','relaxed','balanced','medium','pants'),
      piece('gz07','黑色高腰垂坠裤','bottom','black','long','relaxed','smooth','thin','pants'),
      piece('gz08','浅杏色百褶长裙','bottom','beige_oat','long','relaxed','balanced','thin','skirt'),
      piece('gz09','米白西装短裤','bottom','white','cropped','regular','smooth','medium','shorts'),
      piece('gz10','藏青直筒中裙','bottom','navy','mid_long','regular','smooth','medium','skirt'),
    ],
    sampleCandidate:listing(piece('gz-cart','美拉德宽松长款羊绒开衫','mid','camel_brown','long','relaxed','fuzzy','thick'),1299),
  },
]
