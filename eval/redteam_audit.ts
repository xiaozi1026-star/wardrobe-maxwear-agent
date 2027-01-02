import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fit,ordinalToClearance,limits,readBounded,route,RouteError,singleFlight,
  type FiveDimGarment,type Route,type Flight,type UserConstraints } from '../src/engine/types.ts'
import { getCityProfile,evaluateClimateScore } from '../src/engine/chinaClimateAndTrends.ts'
import { prepareOutfit } from '../src/engine/compatibility.ts'
import { evaluateCandidate } from '../src/engine/index.ts'

function garment(name:string,role:FiveDimGarment['roles'][number],changes:Partial<FiveDimGarment>={}):FiveDimGarment{
  return {id:name,family:name,name,roles:[role],color:'black',texture:'smooth',length:'long',fit:'relaxed',
    thickness:'medium',source:'confirmed',confidence:{fit:1,thickness:1,length:1,color:1,texture:1},...changes}
}
const constraints:UserConstraints={city:'杭州',petiteRedline:true,pearBodyRedline:true,broadShoulderRedline:false,
  thermalBias:0,blacklistColors:[],blacklistTextures:[]}

async function gateway(){
  const server=readFileSync('server/index.ts','utf8')
  for(const re of [/limits\.port/,/route\(/,/singleFlight[<(]/,/readBounded\(/,/zeroSpendEnforced/,/siliconflow-cn/])assert.match(server,re)
  assert.equal(limits.port,7860)
  const signal=new AbortController().signal
  const f:Flight={signal,deadline:performance.now()+limits.totalMs,needImage:true,allowed:new Set(['zhipu','siliconflow-cn'])}
  const a:Route={provider:'zhipu',model:'mock',vision:true,zeroSpendEnforced:true,verifiedUntilEpochMs:Date.now()+60000}
  const b:Route={...a,provider:'siliconflow-cn'}
  for(const code of ['auth','billing','schema','rate','attempt_timeout'] as const){
    const calls:string[]=[]
    const result=await route(f,a,b,async r=>{
      calls.push(r.provider)
      if(r.provider==='zhipu')throw new RouteError(code)
      return 'ok'
    })
    assert.equal(result.provider,b.provider)
    assert.deepEqual(calls,[a.provider,b.provider])
  }
  for(const code of ['invalid','oversize','policy'] as const){
    let calls=0
    await assert.rejects(route(f,a,b,async()=>{calls++;throw new RouteError(code)}),{code})
    assert.equal(calls,1)
  }
  let spent=0
  const paid={...a,zeroSpendEnforced:false}
  await assert.rejects(route(f,paid,{...b,zeroSpendEnforced:false},async()=>++spent),{code:'unavailable'})
  assert.equal(spent,0)
  assert.equal((await route(f,paid,b,async r=>r.provider)).data,b.provider)
  const bytes=new Uint8Array(limits.outputBytes)
  assert.equal((await readBounded(new Response(bytes),signal)).length,bytes.length)
  await assert.rejects(readBounded(new Response(new Uint8Array(bytes.length+1)),signal),{code:'oversize'})
  let commits=0,starts=0
  const flights=singleFlight<number>(()=>commits++)
  const join=()=>flights.join('same',signal,async()=>++starts)
  assert.deepEqual(await Promise.all([join(),join()]),[1,1])
  assert.deepEqual([starts,commits,flights.size()],[1,1,0])
}
export async function redteam(){
  const hoodies=[1,2,3].map(n=>garment('卫衣'+n,'mid',{thickness:'thick'}))
  const suit=garment('西装大衣','outer',{fit:'slim'})
  for(const hoodie of hoodies)for(const zone of ['chest','armhole','sleeve'] as const){
    const c=ordinalToClearance(suit.fit,suit.thickness,[hoodie],zone,true,'confirmed')
    assert.deepEqual(fit([c],true,2),{kind:'block',zone})
  }
  const pants=garment('高腰拖地阔腿裤','bottom',{bottomSubType:'pants'})
  assert.equal(evaluateCandidate([...hoodies,pants],suit,constraints).verdict.verdict,'NO_BUY')
  console.log('PASS 1 · chest/armhole/sleeve blocked')
  const coat=garment('薄款防风衣','outer',{thickness:'thin',texture:'smooth'})
  const knit=garment('不可脱高领','mid',{thickness:'thick',clo:.79})
  const north=evaluateClimateScore([coat,knit,pants],getCityProfile('北京'),'winter')
  const south=evaluateClimateScore([coat,knit,pants],getCityProfile('杭州'),'winter')
  const wet=evaluateClimateScore([{...coat,texture:'fuzzy'},knit,pants],getCityProfile('杭州'),'winter')
  assert(!north.peelable&&north.warnings.some(w=>w.includes('24°C')&&w.includes('过厚')))
  assert(north.score<.1 && south.score>.5 && south.score>north.score)
  // A surface change alone calls for a material advisory, with unchanged insulation.
  assert.equal(wet.outdoorClo,south.outdoorClo)
  assert.equal(wet.score,south.score)
  assert(wet.warnings.some(w=>w.includes('吸湿')))
  assert(!south.warnings.some(w=>w.includes('吸湿')))
  console.log('PASS 2 · Beijing / Hangzhou / fuzzy',north.score,south.score,wet.score)
  const inner=garment('长款内搭','inner',{thickness:'thin',fit:'regular',color:'white'})
  const long=garment('长大衣','outer')
  const outfit=[inner,long,pants]
  const risky=prepareOutfit(outfit,constraints)
  const normal=prepareOutfit(outfit,{...constraints,petiteRedline:false})
  assert(risky.style<normal.style*.1&&risky.conflicts.some(s=>s.includes('腰线')))
  const pear=prepareOutfit([{...inner,length:'cropped',fit:'slim'},{...pants,color:'white',fit:'slim'}],constraints)
  assert(pear.conflicts.some(s=>s.includes('胯部')))
  const {verdict}=evaluateCandidate([inner,pants],long,constraints)
  console.log('Petite',verdict.verdict,verdict.smartPivot?.candidate.name)
  assert(['NO_BUY','CONSIDER'].includes(verdict.verdict))
  assert(verdict.smartPivot&&verdict.smartPivot.liftVsOriginal>0&&verdict.smartPivot.candidate.length==='cropped')
  console.log('PASS 3 · petite/pear and pivot')
  await gateway()
  console.log('PASS 4 · mocked gateway, static server references only')
}

