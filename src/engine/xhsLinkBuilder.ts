import { matchColorWords, NEUTRAL_UNKNOWN_HEX, COLOR_WORDS } from './garmentColors.ts'
import type { FiveDimGarment } from './types.ts'

const categories = [
  '羽绒服', '短夹克', '夹克', '风衣', '大衣', '西装', '外套', '棉服', '皮衣',
  '开衫', '毛衣', '针织衫', '马甲', '背心', '衬衫', '卫衣', '高领衫', '打底衫',
  '长袖衫', '短袖', '圆领衫', 'T恤', '上衣', '工装裤', '西裤', '阔腿裤', '牛仔裤',
  '直筒裤', '铅笔裤', '休闲裤', '小脚裤', '短裤', '长裤', '百褶裙', '直筒裙', '半裙', '伞裙',
].sort((a,b) => b.length - a.length)
const colors = new Map(Object.values(COLOR_WORDS).flatMap(dict =>
  Object.entries(dict).map(([word, hex]) => [hex.toUpperCase(), word] as const)))

function category(text: string) {
  const clean = text.replace(/鹅绒服|鸭绒服/g, '羽绒服').replace(/西装裤/g, '西裤')
    .replace(/直身裙/g, '直筒裙').replace(/半身裙/g, '半裙').replace(/衬衣/g, '衬衫')
    .replace(/高领针织/g, '高领衫').replace(/打底(?!衫)/g, '打底衫').replace(/t恤/gi, 'T恤')
  return categories.find(c => clean.includes(c))
}

function term(g: FiveDimGarment) {
  const file = /^(?:IMG[_-]|mmexport|DSC\d)|\.(?:png|jpe?g|webp|heic)$/i.test(g.name.trim())
  const name = file ? '' : g.name
  const family = category(g.family)
  const label = category(name)
  const core = family && !/^(上衣|外套|长裤|半裙|夹克|短袖)$/.test(family) ? family : label ?? family
  if (!core) return
  const hex = g.colorHex?.toUpperCase()
  const named = matchColorWords(name).find(m => !m.descriptor && m.family === g.color)?.word
  const known = hex && hex !== NEUTRAL_UNKNOWN_HEX ? colors.get(hex) : undefined
  const color = (known ?? named ?? '').replace(/^焦糖.*/, '焦糖').replace(/^(曜石黑|墨黑|纯黑)$/, '黑')
    .replace(/^橄榄$/, '橄榄绿').replace(/^(低饱和|美拉德|马卡龙|莫兰迪|亮色|高饱和|荧光|电光)$/, '')
  const score = (/工装裤|百褶裙|阔腿裤/.test(core) ? 5 : g.roles.includes('outer') ? 4 :
    g.roles.includes('mid') ? 4 : g.roles.includes('bottom') ? 2 : 1) + (color ? 1 : 0)
  return { word: color + core, score }
}

export function buildXhsLink(items: readonly FiveDimGarment[]) {
  const terms = items.map(term).filter(t => t !== undefined).sort((a,b) => b.score - a.score)
  const words = [...new Set(terms.map(t => t.word))].slice(0,2)
  if (!words.length) return null
  const keyword = [...words, '穿搭'].join(' ')
  return { keyword, href: 'https://www.xiaohongshu.com/search_result?keyword=' + encodeURIComponent(keyword) }
}
