import type { LocalTrendPack } from './types.ts'

export type StyleCapsuleId = 'neutral_all' | 'clean_fit' | 'quiet_commute' | 'vintage_workwear'
  | 'academia' | 'urban_outdoor' | 'cozy_knit'
export interface StyleCapsule extends LocalTrendPack { id:StyleCapsuleId; name:string; labelZh:string }

function style(id:StyleCapsuleId,name:string,summary:string,styleTags:string[],colorBoosts:LocalTrendPack['colorBoosts'],
  textureBoosts:LocalTrendPack['textureBoosts'],fitBoosts:LocalTrendPack['fitBoosts'],lengthBoosts:LocalTrendPack['lengthBoosts']):StyleCapsule {
  return { id,name,labelZh:name,summary,styleTags,colorBoosts,textureBoosts,fitBoosts,lengthBoosts,
    season:'四季',region:'通用',updatedAt:'2026-12-30' }
}
export const STYLE_CAPSULES:readonly StyleCapsule[] = [
  style('neutral_all','百搭优先','优先考虑已有衣物的复用，不指定流行风格。',[],{},{},{},{}),
  style('clean_fit','清爽日常','少量浅色和轻盈廓形，让日常搭配更干净。',['Clean Fit','透气','简洁'],
    { white:1,beige_oat:.9,pastel_soft:.8,denim_blue:.6 },{ balanced:1,smooth:.9 },{ regular:1,relaxed:.75 },{ cropped:1,regular:.8 }),
  style('quiet_commute','极简职场静奢','顺色精纺和垂感面料，利落而柔和。',['静奢','通勤','精纺'],
    { navy:1,gray:.9,beige_oat:.85,black:.7 },{ smooth:1,balanced:.9 },{ regular:1,slim:.5 },{ mid_long:1,regular:.8 }),
  style('vintage_workwear','复古松弛工装','大地色、粗斜纹与水洗丹宁错层搭配。',['工装','巴恩风','复古'],
    { olive_khaki:1,camel_brown:.95,denim_blue:.85 },{ balanced:1,fuzzy:.5 },{ relaxed:1,regular:.6 },{ regular:1,cropped:.65 }),
  style('academia','学院知识分子','粉笔灰与酒红点缀，衬衫叠穿细针织。',['学院','知识分子','叠穿'],
    { gray:1,burgundy_red:.85,navy:.95,camel_brown:.8 },{ balanced:1,fuzzy:.75 },{ regular:1,relaxed:.65 },{ regular:1,mid_long:.8 }),
  style('urban_outdoor','都市轻户外','轻量外壳搭配明快的小面积亮色。',['轻户外','机能','防风'],
    { olive_khaki:1,bright_accent:.8,black:.7 },{ smooth:1,balanced:.65 },{ relaxed:1,regular:.75 },{ regular:1,cropped:.75 }),
  style('cozy_knit','温柔针织松弛','浅彩、奶油色和柔软针织，保留自然垂感。',['温柔','松弛','针织'],
    { pastel_soft:1,beige_oat:1,camel_brown:.7 },{ fuzzy:1,balanced:.85 },{ relaxed:1,regular:.7 },{ mid_long:1,regular:.8 }),
]
export function getStyleCapsule(id?:string):StyleCapsule {
  return STYLE_CAPSULES.find(s=>s.id===id) ?? STYLE_CAPSULES[0]
}
export const getStyleTrendPack = getStyleCapsule
