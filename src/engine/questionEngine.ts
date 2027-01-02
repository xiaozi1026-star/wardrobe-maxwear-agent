import { compileWorldsSlice, questionSlices } from './types.ts'
import type { Card, Decision, FiveDimGarment, QuestionReply, Revision, UserConstraints, WorldSliceReply } from './types.ts'
import { climateRows, resolveClimate } from './chinaClimateAndTrends.ts'
import { isExcluded, prepareOutfit } from './compatibility.ts'
import { pivotPool, purchaseCost } from './evaluator.ts'
import { redundant } from './solver.ts'
import type { Dimension } from './titleParser.ts'

type Item = FiveDimGarment
export interface DiagnosticQuestionCardMeta {
  id: string
  dimension: Dimension
  promptZh: string
  optionsZh: readonly string[]
  cost: number
}
export interface QuestionPlanOutput {
  topActions: readonly Decision[]
  worldReply: WorldSliceReply
  questionReply: QuestionReply
  selectedCardMeta: DiagnosticQuestionCardMeta | null
  elapsedMs: number
}
export type QuestionWorkerRequest = {
  type:'PLAN_QUESTION'
  rev:Revision
  wardrobe:readonly Item[]
  candidate:Item
  constraints:UserConstraints
  sliceMs?: number
}
export type QuestionWorkerResponse = {
  type:'QUESTION_PROGRESS' | 'QUESTION_READY'
  rev:Revision
  output:QuestionPlanOutput
}

const dimensions: readonly Dimension[] = ['fit','thickness','length','texture','color']
const options: { [D in Dimension]:Record<Item[D],string> } = {
  fit:{ slim:'修身贴合', regular:'正常合身', relaxed:'宽松廓形' },
  thickness:{ thin:'轻薄单层', medium:'常规厚度', thick:'厚实或加绒' },
  length:{ cropped:'短款', regular:'常规', mid_long:'中长', long:'长款' },
  texture:{ smooth:'光滑细腻', balanced:'平纹哑光', fuzzy:'绒毛明显' },
  color:{ black:'黑', white:'白', gray:'灰', beige_oat:'米杏', camel_brown:'驼棕', navy:'藏青', denim_blue:'牛仔蓝',
    olive_khaki:'橄榄卡其', burgundy_red:'酒红', pastel_soft:'柔粉浅彩', bright_accent:'鲜亮彩色' },
}
const prompts = {
  fit:'参照尺码表和试穿图，这件穿起来有多宽松？',
  thickness:'看面料克重或内衬，这件有多厚？',
  length:'按你的身高，穿上后衣长或裤裙长属于哪一档？',
  texture:'放大面料细节，表面更接近哪种质感？',
  color:'自然光下，面料主色最接近哪一组？',
}

export function applyQuestionAnswer(candidate: Item, card: string | DiagnosticQuestionCardMeta, answerIndex:number): Item {
  const dim = typeof card==='string' ? dimensions.find(d=>d===card || 'ask-'+d===card) : card.dimension
  if (!dim || !Number.isInteger(answerIndex) || answerIndex<0) return candidate
  const value = Object.keys(options[dim])[answerIndex]
  if (!value) return candidate // Skip leaves the prior untouched.
  const updated = { ...candidate, [dim]:value, confidence:{ ...candidate.confidence,[dim]:1 } }
  if (dim==='color' && candidate.color!==value) delete updated.colorHex
  if (dim==='thickness' && candidate.thickness!==value) delete updated.clo
  if (dimensions.every(d=>updated.confidence[d]===1)) updated.source='confirmed'
  return updated
}

export function posterior(candidate:Item) {
  const confidence = (d:Dimension)=>candidate.confidence[d] ?? (candidate.source==='measured'||candidate.source==='confirmed' ? 1 : .5)
  // Bound quadrature at 3^3. The next answer re-opens the remaining dimensions.
  const uncertain = dimensions.filter(d=>confidence(d)<.75).sort((a,b)=>confidence(a)-confidence(b)).slice(0,3)
  let worlds = [{ item:candidate, p:1 }]
  const meta:DiagnosticQuestionCardMeta[] = []
  for (const d of uncertain) {
    const keys = Object.keys(options[d])
    const index = keys.indexOf(candidate[d])
    const choices = d==='color' ? [...new Set([index,0,1,10])].slice(0,3)
      : [0,1,2].map(i=>i+Math.min(Math.max(index-1,0),keys.length-3))
    const peak = Math.max(1/3,confidence(d))
    worlds = worlds.flatMap(({ item,p })=>choices.map(i=>{
      const next = applyQuestionAnswer(item,d,i)
      // A hypothetical world is not a real confirmation.
      return { item:{ ...next, source:candidate.source }, p:p*(i===index ? peak : (1-peak)/2) }
    }))
    meta.push({ id:'ask-'+d,dimension:d,promptZh:prompts[d],optionsZh:[...Object.values(options[d]),'不确定/跳过'],
      cost:d==='color' ? .002 : .001 })
  }
  const probs = Float64Array.from(worlds,w=>w.p)
  let prefix = 0
  for (let i=0;i<probs.length-1;i++) prefix += probs[i]
  probs[probs.length-1] = 1-prefix
  const cards:Card[] = meta.map(({ id,dimension:d,optionsZh,cost })=>{
    const keys = Object.keys(options[d])
    const answers = optionsZh.length
    const likelihood = new Float64Array(worlds.length*answers)
    worlds.forEach(({ item },i)=>{
      let sum = 0
      for (let j=0;j<keys.length;j++) {
        const p = keys[j]===item[d] ? .86 : .06/(keys.length-1)
        sum += p
        likelihood[i*answers+j] = p
      }
      likelihood[(i+1)*answers-1] = 1-sum
    })
    return { id,cost,answers,likelihood }
  })
  return { probs, cards, meta, worlds }
}

// A bounded proxy for EVSI only. Probe actual separates, a fitted shell and
// an insulating layer. Full marginal utility is recomputed after an answer.
function diagnosticUtility(wardrobe:readonly Item[], c:UserConstraints) {
  const city = resolveClimate(c)
  const rows = climateRows(city,c.thermalBias)
  const usable = wardrobe.filter(g=>!isExcluded(g,c))
  // One representative per slot, selected independently of wardrobe order.
  const representatives = new Map<string,Item>()
  const priority = (g:Item)=>4*Number(g.source==='measured')+2*Number(g.source==='confirmed')+Number(g.fit==='regular')
  for (const g of usable) {
    const prev = representatives.get(g.roles[0])
    if (!prev || priority(g)>priority(prev) || (priority(g)===priority(prev) && g.id<prev.id))
      representatives.set(g.roles[0],g)
  }
  const bottom = representatives.get('bottom'), shell = representatives.get('outer')
  const tops = [representatives.get('inner'),representatives.get('mid')].filter((g):g is Item=>!!g)
  return (g:Item)=>{
    if (isExcluded(g,c)) return -1
    const probes:Item[][] = []
    const role = g.roles[0]
    if (role==='bottom') {
      for (const t of tops) probes.push([t,g])
    } else if (role==='outer') {
      for (const t of tops) if (bottom) probes.push([t,g,bottom])
    } else if (bottom) {
      probes.push([g,bottom])
      if (shell) probes.push([g,shell,bottom])
    }
    let total = 0
    for (const items of probes) {
      const prepared = prepareOutfit(items,c)
      if (prepared.fit.kind==='block') continue
      let thermal = 0
      const row = rows(items)
      for (let i=0;i<city.cells.length;i++) {
        const cell = city.cells[i]
        const climate = row[i]
        if (climate.peelable) thermal += cell.mass*climate.score
      }
      total += thermal*prepared.style*prepared.fit.factor
    }
    const value = total/Math.max(1,probes.length) - purchaseCost(g) - (usable.some(w=>redundant(g,w)) ? .09 : 0)
    return Math.max(-1,Math.min(1,value))
  }
}

const initial:Revision = { requestId:0, wardrobeRev:0, posteriorRev:0, contextRev:0, rulesRev:0, actionsRev:0 }
export function createPlanner(wardrobe:readonly Item[],candidate:Item,c:UserConstraints,rev:Revision=initial) {
  const start = performance.now()
  const { probs, worlds, cards, meta } = posterior(candidate)
  const reward = diagnosticUtility(wardrobe,c)
  const pool = pivotPool(wardrobe,candidate,c)
  const ranked:{ item:Item; value:number }[] = []
  let cursor = 0
  let actions:Decision[] = ['NO_BUY','BUY']
  let worldReply:WorldSliceReply = { ...rev,state:'partial',completedCells:0,totalCells:worlds.length*(2+Math.min(4,pool.length)),worlds:null }
  let questionReply:QuestionReply = { ...rev,state:'partial',evaluated:0,total:cards.length,best:null }
  let build:ReturnType<typeof compileWorldsSlice> | undefined
  let ask:ReturnType<typeof questionSlices> | undefined
  function step(deadline:number):QuestionPlanOutput {
    while (cursor<pool.length && performance.now()<deadline) {
      const item = { ...pool[cursor++], priceCny:candidate.priceCny }
      // Compare at the same budget. A suggested specification has no live
      // listing. A conservative 50% availability prior discounts its benefit.
      ranked.push({ item, value:.5*reward(item)-.015 })
    }
    if (cursor===pool.length && !build) {
      ranked.sort((a,b)=>b.value-a.value)
      actions = ['NO_BUY','BUY',...ranked.slice(0,4).map(({ item }):Decision=>`PIVOT:${item.id}`)]
      build = compileWorldsSlice(rev,worlds.length,actions,probs,(i,j)=>
        j===0 ? 0 : j===1 ? reward(worlds[i].item) : ranked[j-2].value)
    }
    if (build && !worldReply.worlds) worldReply = build(deadline)
    if (worldReply.worlds && performance.now()<deadline) {
      ask ??= questionSlices(rev,worldReply.worlds,cards)
      questionReply = ask(deadline)
    }
    const selectedCardMeta = meta.find(m=>m.id===questionReply.best?.id) ?? null
    return { topActions:actions, worldReply, questionReply, selectedCardMeta, elapsedMs:performance.now()-start }
  }
  return { start,step }
}

export function planDiagnosticQuestion(wardrobe:readonly Item[],candidate:Item,constraints:UserConstraints,
  rev:Revision=initial,budgetMs=30):QuestionPlanOutput {
  const planner = createPlanner(wardrobe,candidate,constraints,rev)
  return planner.step(planner.start + Math.min(29,Math.max(0,budgetMs)))
}
