import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { oklch } from 'culori'
import { ISO_9920_CLO_BASE, officialFITB, splitAudit, trainGraph, warmHub, type FitbRow, type Meta, type Protocol, type Sealed } from '../src/engine/types.ts'

const dir='eval/datasets/'
const sha=(s:string)=>createHash('sha256').update(s).digest('hex')
export function rng(seed:number) {
  return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
}
const roles=['inner','mid','outer','bottom'] as const
const palette=['#222222','#fafafa','#808080','#c2a785','#684b39','#182b48','#567ca9','#646c46','#942938','#f7c9cc','#ed5812']
function garment(id:string, family:string, category:string, role:number, title:string, random:()=>number):Meta{
  const pick=(n:number)=>Math.floor(random()*n)
  const color=['黑','白','灰','米','棕','藏青','蓝','绿','红','粉','橙'].findIndex(c=>title.includes(c))
  const {l,c,h}=oklch(palette[color<0?pick(palette.length):color])!
  const thickness=/加厚|羽绒|加绒/.test(title)?2:/薄|夏/.test(title)?0:pick(3)
  const clo=ISO_9920_CLO_BASE[roles[role]][(['thin','medium','thick'] as const)[thickness]]
  const sub=role!==3?0:/裙/.test(title)?3:/短裤/.test(title)?2:title?1:1+pick(3)
  return {id,family,category,attributes:[role,sub,+l.toFixed(5),+c.toFixed(5),h??0,
    /短款|短裤/.test(title)?0:/长款/.test(title)?3:pick(4),
    /宽松|阔腿/.test(title)?2:/修身|紧身/.test(title)?0:pick(3),
    /绒|毛衣/.test(title)?2:pick(3),thickness,+(clo*(.9+random()*.2)).toFixed(4),
    role===3||/背心|马甲|无袖/.test(title)?0:1,/冬/.test(title)?1:/夏/.test(title)?0:thickness/2]}
}
type Slice={mode:string, catalog:Meta[],train:string[][],valid:string[][],test:string[][],refs?:Record<string,string>,questions?:FitbRow[]}
type Outfit={set_id:string,items:{index:number,item_id:string}[]}
async function polyvore():Promise<Slice>{
  const random=rng(1247)
  async function request(url:string){
    const res=await fetch(url,{signal:AbortSignal.timeout(5000)})
    if(!res.ok)throw Error('HTTP '+res.status)
    return res.json()
  }
  const rows=(config:string,split:string,offset=0)=>request('https://datasets-server.huggingface.co/rows?dataset=owj0421%2Fpolyvore-outfits&config=disjoint_'+config+'&split='+split+'&offset='+offset+'&length=100').then(data=>data.rows.map((r:{row:unknown})=>r.row))
  const [train,valid,test,...pages]=await Promise.all([rows('default','train'),rows('default','validation'),
    request('https://huggingface.co/datasets/owj0421/polyvore-outfits/resolve/main/disjoint_default/test.json'),
    ...[0,100,200].map(n=>rows('fill_in_the_blank','test',n))])
  const mapping=new Map<string,string>()
  for(const row of test as Outfit[])for(const i of row.items)mapping.set(row.set_id+'_'+i.index,i.item_id)
  const refs:Record<string,string>={}
  const questions:FitbRow[]=[]
  const positives:string[][]=[]
  for(const {items,candidates,label} of pages.flat() as FitbRow[]){
    const keys=[...items,...candidates]
    const ids=keys.map(k=>mapping.get(k))
    if(ids.includes(undefined)||new Set(ids).size!==keys.length)continue
    keys.forEach(k=>refs[k]=mapping.get(k)!)
    questions.push({items,candidates,label})
    positives.push([...items,candidates[Number(label)]].map(k=>refs[k]))
    if(questions.length===200)break
  }
  const ids=(rows:Outfit[])=>rows.map(r=>r.items.map(i=>i.item_id))
  const all=[...new Set([...ids(train).flat(),...ids(valid).flat(),...Object.values(refs)])].sort()
  const catalog=all.map(id=>{
    const role=Math.floor(random()*4)
    return garment(id,id,roles[role],role,'',random)
  })
  return {mode:'HF disjoint FITB real IDs/questions, simulated 12D incl. roles; family=item_id',catalog,train:ids(train),valid:ids(valid),test:positives,refs,questions}
}

function pog(){
  const random=rng(926)
  const items=new Map<string,Meta>()
  for(const line of readFileSync('eval/items.tmp','utf8').split('\n')){
    const [id,category,title]=line.split('\t')
    if(!title||items.has(id))continue
    const role=[/T恤|衬衫|打底衫|吊带衫/i,/卫衣|毛衣|针织衫|马甲/,/外套|大衣|夹克|风衣|羽绒服|西装/,/裤|半身裙|短裙/].findIndex(re=>re.test(title))
    if(role<0||/鞋|包包|袜|项链|连衣裙/.test(title))continue
    const family=sha(title.toLowerCase().replace(/[\s黑白灰红蓝绿粉紫黄橙色]/g,'')).slice(0,20)
    items.set(id,garment(id,family,category,role,title,random))
  }
  const rows:string[][]=[]
  const seen=new Set<string>()
  for(const line of readFileSync('eval/outfits.tmp','utf8').split('\n')){
    const ids=line.split(',')[1]?.trim().split(';').filter(id=>items.has(id))
    if(!ids||ids.length<2)continue
    const families=ids.map(id=>items.get(id)!.family).sort()
    if(new Set(families).size!==ids.length)continue
    const key=families.join('/')
    if(seen.has(key))continue
    seen.add(key)
    rows.push(ids)
  }
  return {items,rows}
}
function select(data:ReturnType<typeof pog>,cold:boolean,mode:string):Slice{
  const {items,rows}=data
  const train:string[][]=[],valid:string[][]=[],test:string[][]=[]
  const reserved=new Set<string>(), groups=new Set<string>()
  for(const row of rows){
    const f=row.map(id=>items.get(id)!.family).sort()
    const near=f.slice(0,Math.max(2,f.length-1)).join('/')
    if(groups.has(near)||cold&&f.some(k=>reserved.has(k)))continue
    groups.add(near)
    const split=test.length<(cold?500:4200)?test:valid.length<100?valid:train
    split.push(row)
    if(cold&&split!==train)f.forEach(k=>reserved.add(k))
    if(train.length===8000)break
  }
  const catalog=[...new Set([...train,...valid,...test].flat())].map(id=>items.get(id)!)
  return {mode,catalog,train,valid,test}
}

function synthetic():ReturnType<typeof pog>{
  const random=rng(356)
  const items=new Map<string,Meta>()
  const rows:string[][]=[]
  for(let i=0;i<8000;i++){
    const id='sim'+i
    items.set(id,garment(id,id,roles[i%4]+'-'+(i%8),i%4,'',random))
  }
  for(let i=0;i<20000;i++)rows.push([0,1,2,3].map(j=>'sim'+(Math.floor(random()*2000)*4+j)))
  return {items,rows}
}
function mockFITB():Slice{
  const slice=select(synthetic(),true,'synthetic FITB fallback')
  const refs:Record<string,string>={}
  const keys=slice.test.map((row,i)=>row.map((id,j)=>{
    refs[i+'_'+j]=id
    return i+'_'+j
  }))
  const questions=keys.slice(0,200).map((row,i)=>{
    const j=i%4
    return {items:row.filter((_,k)=>k!==j),candidates:[row[j],...keys.slice(i+1,i+4).map(k=>k[j])],label:0}
  })
  return {...slice,refs,questions}
}
export const protocols:Protocol[]=['polyvore-disjoint-fitb','pog-warm-hub','pog-item-cold']
function seal(slice:Slice,p:Protocol){
  const map=new Map(slice.catalog.map(m=>[m.id,m]))
  const resolve=(id:string)=>{const m=map.get(id);assert(m);return m}
  for(const m of map.values()){
    const a=m.attributes
    assert(a.length===12&&a.every(Number.isFinite)&&a[2]>=0&&a[2]<=1&&a[3]>=0&&a[3]<=.4&&a[4]>=0&&a[4]<360)
  }
  const audit=splitAudit(p!=='pog-warm-hub')
  for(const split of ['train','valid','test'] as const){
    audit(split,slice[split].map(row=>{
      const items=row.map(resolve)
      return {items,nearGroup:items.map(m=>m.family).sort().slice(0,Math.max(2,row.length-1)).join('/')}
    }))
  }
  const graph=trainGraph(slice.train)
  const random=rng(841)
  const queries:Sealed[]=[]
  let skipped=0
  if(slice.questions&&slice.refs){
    const mapping=new Map(Object.entries(slice.refs).map(([k,id])=>[k,resolve(id)]))
    for(const m of mapping.values())assert(!graph.stats.has(m.id))
    for(const row of slice.questions)queries.push(officialFITB(row,mapping,random))
  }else{
    const warm=p==='pog-warm-hub'
    const all=warm?slice.catalog:slice.test.flat().map(resolve)
    const pool=[...new Map(all.map(m=>[m.family,m])).values()]
    const byCategory=new Map<string,Meta[]>()
    for(const m of pool){
      if(!byCategory.has(m.category))byCategory.set(m.category,[])
      byCategory.get(m.category)!.push(m)
    }
    for(const row of slice.test){
      const i=Math.floor(random()*row.length)
      const gold=resolve(row[i]),ctx=row.filter((_,k)=>i!==k).map(resolve)
      const candidates=byCategory.get(gold.category)??[]
      if(warm){
        if((graph.stats.get(gold.id)?.partners??0)<3){skipped++;continue}
        const q=warmHub(ctx,gold,candidates,graph,3,4,random)
        if(!q){skipped++;continue}
        queries.push(q)
      }else{
        const choices=candidates.filter(m=>!row.includes(m.id))
        if(choices.length<3){skipped++;continue}
        const negatives=Array.from({length:3},()=>choices.splice(Math.floor(random()*choices.length),1)[0])
        queries.push(officialFITB({items:ctx.map(m=>m.id),candidates:[gold,...negatives].map(m=>m.id),label:0},map,random))
      }
      if(queries.length===200)break
    }
  }
  assert(queries.length>=180,p+' insufficient queries '+queries.length)
  return {queries,graph,map,train:slice.train,skipped}
}
export async function prepare(){
  const manifestPath=dir+'MANIFEST.json'
  const prior=existsSync(manifestPath)?JSON.parse(readFileSync(manifestPath,'utf8')):null
  const versions:Record<string,string>={}
  const stats:Record<string,unknown>={}
  const sets=new Map<Protocol,ReturnType<typeof seal>>()
  let raw:ReturnType<typeof pog>|undefined
  for(const p of protocols){
    const file=dir+p+'.json'
    let slice:Slice
    if(existsSync(file)){
      const text=readFileSync(file,'utf8')
      if(prior)assert.equal(sha(text.replaceAll('\r\n','\n')),prior.stats[p].sha256,'cache checksum')
      slice=JSON.parse(text)
    }else{
      if(p===protocols[0])slice=await polyvore().catch(e=>{console.warn(e);return mockFITB()})
      else{
        const local=existsSync('eval/items.tmp')&&existsSync('eval/outfits.tmp')
        raw??=local?pog():synthetic()
        slice=select(raw,p===protocols[2],local?'POG apparel projection, title inference + simulated missing attributes':'synthetic POG fallback')
      }
      writeFileSync(file,JSON.stringify(slice)+'\n')
    }
    assert(slice.train.length && slice.valid.length && slice.test.length, 'empty split')
    const result=seal(slice,p)
    sets.set(p,result)
    const digest=sha(readFileSync(file,'utf8').replaceAll('\r\n','\n'))
    versions[p]=slice.mode+' v1 n='+result.queries.length+' SHA-256 '+digest
    stats[p]={mode:slice.mode,sha256:digest,train:slice.train.length,valid:slice.valid.length,test:slice.test.length,items:slice.catalog.length,queries:result.queries.length,skipped:result.skipped}
    console.log(p,stats[p])
  }
  const manifest={version:1,stats,sources:[
    'Vasileva et al. ECCV 2018 https://huggingface.co/datasets/owj0421/polyvore-outfits (license other)',
    'Chen et al. SIGIR 2019 https://github.com/wenyuer/POG (no explicit data redistribution license verified)'],
    terms:'Research evaluation only. Verify upstream rights before redistribution. No images, URLs of goods, user records or raw titles in slices.',
    sampling:'POG first 200k outfits and first 5M item rows via eval/source.ts. Apparel-only subsets. Family proxy = normalized title digest. Near group = sorted family prefix of length max(2,n-1). Warm threshold 3. Cold negatives from same test category. Seeds in prepare_datasets.ts.'}
  writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+'\n')
  return {sets,versions}
}
if(process.argv[1]?.endsWith('prepare_datasets.ts'))await prepare()


