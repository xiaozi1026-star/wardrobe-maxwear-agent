import assert from 'node:assert/strict'
import { mkdirSync,writeFileSync } from 'node:fs'
import { fit,hit1,marginal,ordinalToClearance,type EvalBenchmarkReport,type EvalMetricSummary,type RankInput } from '../src/engine/types.ts'
import { prepare,protocols,rng } from './prepare_datasets.ts'

const variants=['no_clo_gbt','no_color_oklch','no_texture_proportion','no_redundancy_guard','full'] as const
const names=['Random Baseline','Popularity (Train Degree)','Category-Role Co-occurrence','Item-KNN (12D Cosine)',
  'MaxWear w/o Physics (No Clo & GB/T 1335)','MaxWear w/o OKLCH Color (No CIEDE2000)',
  'MaxWear w/o Texture & Proportion','MaxWear w/o Redundancy Guard','MaxWear Full (Physics + OKLCH + Submodular)']
const mean=(a:number[])=>a.reduce((s,x)=>s+x,0)/a.length
const round=(n:number)=>+n.toFixed(4)
type Vector=readonly number[]
function knn(input:RankInput){
  return input.candidates.map(a=>Math.max(...input.context.map(b=>
    a.reduce((s,x,i)=>s+x*b[i],0)/(Math.hypot(...a)*Math.hypot(...b)))))
}
const fits=['slim','regular','relaxed'] as const
const thickness=['thin','medium','thick'] as const
function inspect(ctx:RankInput['context'],x:Vector){
  const layers=[...ctx,x].filter(a=>a[0]!==3)
  let conflict=ctx.some(a=>Math.abs(a[11]-x[11])===1&&Math.max(x[9],a[9])>=.5&&Math.min(x[9],a[9])<=.2)
  let factor=1
  for(const shell of layers){
    const inside=layers.filter(a=>a[0]<shell[0])
    if(!inside.length||shell!==x&&!inside.includes(x))continue
    const checks=(['chest','armhole','sleeve'] as const).map(zone=>ordinalToClearance(fits[shell[6]],thickness[shell[8]],
      inside.filter(a=>zone!=='sleeve'||a[10]).map(a=>({fit:fits[a[6]],thickness:thickness[a[8]]})),zone,true,'confirmed'))
    const f=fit(checks,!!shell[10],1)
    if(f.kind==='block')conflict=true
    else factor=Math.min(factor,f.factor)
  }
  const duplicate=ctx.some(a=>[0,1,5,6].every(j=>a[j]===x[j])&&Math.hypot(a[2]-x[2],
    a[3]*Math.cos(a[4]*Math.PI/180)-x[3]*Math.cos(x[4]*Math.PI/180),
    a[3]*Math.sin(a[4]*Math.PI/180)-x[3]*Math.sin(x[4]*Math.PI/180))<.1)
  const owned=ctx.map((_,i)=>String(i))
  const gain=marginal([{id:'slot',mass:1,k:12}],new Set(owned),'x',[],[{
    ids:[...owned,'x'],recipe:'completion',cell:'slot',quality:conflict||duplicate?0:1,
    fit:{kind:'score',factor,unknown:[]}}]).delta
  return [+conflict,+duplicate,365*gain]
}
function ranks(scores:readonly number[],gold:number){
  const ahead=scores.filter(x=>x>scores[gold]).length
  const ties=scores.filter(x=>x===scores[gold]).length
  const positions=Array.from({length:ties},(_,i)=>ahead+i+1)
  return [hit1(scores,gold),mean(positions.map(r=>1/r)),mean(positions.map(r=>r<=5?1/Math.log2(r+1):0))]
}
assert.deepEqual(ranks([0,0,0,0],1).slice(0,2),[.25,(1+.5+1/3+.25)/4])
function interval(values:number[]){
  // Replay the same query indices across every model and paired difference.
  const random=rng(7719)
  const means=Array.from({length:1000},()=>{
    let sum=0
    for(let i=0;i<values.length;i++)sum+=values[Math.floor(random()*values.length)]
    return sum/values.length
  }).sort((a,b)=>a-b)
  return [round(means[24]),round(means[974])] as const
}
const {sets,versions}=await prepare()
const notes=[
  '排序使用 scoreFeatureRankInput 兼容性代理，不等价于运行完整衣橱级次模优化。Warm 按桶匹配仍有桶内度差。',
  '研究切片，非官方全量分数。Vasileva et al. ECCV 2018（HF license other），Chen et al. SIGIR 2019（未核实再分发授权）。详见 eval/datasets/MANIFEST.json。',
  'Polyvore 公开题目无服装属性，角色和属性模拟。POG 仅保留标题识别服装，标题推断与模拟补全混合。家族以商品 ID 或规范化标题近似。',
  'Random 为均匀随机排列的精确期望。平分按随机破平期望。KNN 使用原始 12 维余弦。宏平均按目标品类。CI 为同种子 1000 次按题重采样百分位数，未校正题间相关性。',
  '违规率按离散松量视为已确认的硬阻塞或夏冬单件 Clo ≤0.2 与 ≥0.5 冲突。重复要求同角色、下装子类、长短和版型且 OKLab 距离 <0.1。',
  '年化天数为 365 × marginal 增益代理，假设 12 个空缺轮换位，每题至多新增一套，以松量系数折算，冲突或重复计零。非穿着观测。']
const report:EvalBenchmarkReport={generatedAt:new Date().toISOString(),datasetVersions:versions,
  protocols:{'polyvore-disjoint-fitb':[],'pog-warm-hub':[],'pog-item-cold':[]},notes}
const {scoreFeatureRankInput}=await import('../src/engine/index.ts')
for(const p of protocols){
  const {map,queries,train,graph}=sets.get(p)!
  const counts=Array.from({length:4},()=>[0,0,0,0])
  for(const row of train){
    const r=row.map(id=>map.get(id)!.attributes[0])
    r.forEach((a,i)=>r.forEach((b,j)=>{if(i!==j)counts[a][b]++}))
  }
  function transition(input:RankInput){
    return input.candidates.map(x=>mean(input.context.map(a=>{
      const c=counts[a[0]]
      return (1+c[x[0]])/(4+c.reduce((s,n)=>s+n,0))
    })))
  }
  const rows=queries.map(({input,ids,gold})=>{
    const diagnostics=input.candidates.map(x=>inspect(input.context,x))
    const all=[input.candidates.map(()=>0),ids.map(id=>graph.stats.get(id)?.degree??0),transition(input),knn(input),
      ...variants.map(v=>scoreFeatureRankInput(input,v))]
    const scores=all.map(s=>{
      assert.equal(s.length,input.candidates.length)
      const top=diagnostics.filter((_,i)=>s[i]===Math.max(...s))
      return [...ranks(s,gold),...[0,1,2].map(j=>mean(top.map(t=>t[j])))]
    })
    return {category:map.get(ids[gold])!.category,scores}
  })
  console.log('\n### '+p+' (n='+rows.length+')\n| Model | Hit@1 | 95% CI | MRR | NDCG@5 | Macro | Physical | Duplicate | Days | Full − model 95% CI |\n|---|---:|---|---:|---:|---:|---:|---:|---:|---|')
  report.protocols[p]=names.map((model,i):EvalMetricSummary=>{
    const groups=new Map<string,number[]>()
    const hits=rows.map(({category,scores})=>{
      if(!groups.has(category))groups.set(category,[])
      groups.get(category)!.push(scores[i][0])
      return scores[i][0]
    })
    const [h,mrr,ndcg5,physicalViolationRate,redundancyErrorRate,avgWearDaysGain]=[0,1,2,3,4,5].map(j=>round(mean(rows.map(r=>r.scores[i][j]))))
    const macroHubHit1=round(mean([...groups.values()].map(mean)))
    const ci95Hit1=interval(hits)
    const diff=interval(rows.map((r,j)=>r.scores[8][0]-hits[j]))
    console.log('| '+[model,h,ci95Hit1,mrr,ndcg5,macroHubHit1,physicalViolationRate,redundancyErrorRate,avgWearDaysGain,diff].join(' | ')+' |')
    return {model,hit1:h,mrr,ndcg5,macroHubHit1,physicalViolationRate,redundancyErrorRate,avgWearDaysGain,ci95Hit1}
  })
}
const {redteam}=await import('./redteam_audit.ts')
await redteam()
mkdirSync('src/data',{recursive:true})
writeFileSync('src/data/evalResults.json',JSON.stringify(report,null,2)+'\n')



