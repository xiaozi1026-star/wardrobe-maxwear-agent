import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { differenceCiede2000, oklch, rgb } from 'culori'
import {
  ALL_CHINA_CITIES, buildCompositeClimateProfile, calibrateThermalBiasFromFeedback, getCityMetadata,
  getStyleCapsule, searchChinaCities, SEASON_DAYS, STYLE_CAPSULES,
  CHINA_CITIES, COLOR_HEX_MAP, COLOR_WORDS, DEFAULT_TREND_PACKS, NEUTRAL_UNKNOWN_HEX, OUTFIT_FORMULAS, PERSONA_PRESETS, ISO_9920_CLO_BASE,
  HEIGHT_BAND_OPTIONS, SHAPE_FOCUS_OPTIONS, detectPatternFromTitle, isGarmentPatternEstimated, resolveGarmentPattern, withGarmentPattern,
  rankAnchoredOutfits, scoreChineseEverydayAesthetics,
  applyQuestionAnswer, compileTrendTextToPack, computeColorHarmony, computeEnsembleClo, encodeGarmentAttributes,
  evaluateCandidate, evaluateClimateScore, evaluateManipulatedStageClimate, generateWardrobeLooks, getCityProfile, getDefaultTrendPack,
  marginal, namedGarmentHex, parseEcommerceTitle, planDiagnosticQuestion, recommendDualTrack, resolveGarmentHex,
  resolveSceneMatchedSubstitute, scoreFeatureRankInput, scoreLearnedOutfitCompatibility, scoreOutfitCompatibility,
} from '../src/engine/index.ts'
import type { FiveDimGarment, GarmentPattern, HeightBand, QuestionWorkerRequest, QuestionWorkerResponse, Revision, ShapeFocus } from '../src/engine/index.ts'
import { createPlanner, posterior } from '../src/engine/questionEngine.ts'
import { capsulePool, makeEvaluator } from '../src/engine/solver.ts'
import { hasArmholeBulk, hasLongSleeves, prepareOutfit, upperFit } from '../src/engine/compatibility.ts'
import {
  analyzeSilhouetteFromRgba,
  buildOklchShadingPalette,
  detectGarmentPatternFromCanvas,
  inferGarmentArchetype,
  modelGarmentFromPhoto,
} from '../src/services/garmentModeling.ts'
import {
  computeTopHemY,
  RIG_WAIST_Y,
} from '../src/components/GarmentIllustration.tsx'
import {
  buildGarmentFromCatalogSelection,
  extractCatalogAutoBase,
  formatAutoGarmentName,
  WARDROBE_CATALOG_STAPLES,
} from '../src/services/wardrobeCatalog.ts'
import {
  resolveIncompleteThermalPrompt,
  resolveStageLayers,
} from '../src/components/OutfitStageCanvas.tsx'
import { inferMinimalDraftFromTitle } from '../src/services/garmentQuickDraft.ts'
import { GarmentModal } from '../src/components/GarmentModal.tsx'
import { findActiveQuickSwatchIndex, getCustomPickerSelection, getGarmentColorLabel, QUICK_COLOR_SWATCHES } from '../src/services/labels.ts'
import { extractCanonicalFashionTokens } from '../src/engine/learnedFeatures.ts'
import { LEARNED_WEIGHTS_META } from '../src/engine/learnedCompatibility.ts'

const [sh,bj,gz] = PERSONA_PRESETS
const [linen,tee,blouse,knit,cardigan,down,coat,jacket,wool,pants,summerPants] = capsulePool
const city = getCityProfile('北京')
const winter = city.cells[0].id
const base = { ...sh.constraints,pearBodyRedline:false }
const evaluate = (items:FiveDimGarment[],c=base)=>scoreOutfitCompatibility(items,getCityProfile(c.city),'transition-commute',c)
const sum = (v:Iterable<number>)=>[...v].reduce((a,b)=>a+b,0)
const rev:Revision = { requestId:42, wardrobeRev:1, posteriorRev:2, contextRev:3, rulesRev:4, actionsRev:5 }

describe('v0.4.0 Round-2 · 当前场景的纯旧衣替代',()=>{
  const { wardrobe, sampleCandidate:cart, constraints } = sh
  const shanghai = getCityProfile('上海'), harbin = getCityProfile('哈尔滨')
  const owned = (ids:string[])=>ids.map(id=>wardrobe.find(g=>g.id===id)!)
  const skirts = { ...constraints,bottomPreference:'skirts_only' as const }

  it('上海 5°C 室外选出带双面呢大衣的保暖旧衣，回放达标且保留全年口径',()=>{
    const before = evaluateCandidate(wardrobe,cart,constraints).incrementLedger
    expect(before.suitableDaysPerYear).toBe(273)
    expect(before.newlyCoveredDays).toBe(0)
    const match = resolveSceneMatchedSubstitute(cart,wardrobe,shanghai,'winter',false,0,'none',constraints)
    expect(match.outfitIds).toContain('sh07')
    expect(match.outfitIds.some(id=>id==='sh04' || id==='sh03')).toBe(true)
    expect(match.outfitIds).not.toContain(cart.id)
    const outfit = owned(match.outfitIds)
    expect(outfit.filter(g=>g.roles.includes('bottom'))).toHaveLength(1)
    expect(prepareOutfit(outfit,constraints).conflicts).toEqual([])
    expect(evaluateManipulatedStageClimate(outfit,shanghai,'winter',false)).toMatchObject({
      outdoorTempC:5,thermalState:'comfortable',
    })
    expect(match).toMatchObject({ meetsCurrentSceneComfort:true,thermalState:'comfortable',candidateFitsCurrentScene:true })
    expect(match.sceneSummaryZh).toContain('跨季')
    expect(evaluateCandidate(wardrobe,cart,constraints).incrementLedger).toEqual(before)
  })

  it('仅裙装在舞台和全年新旧方案均生效，无符合条件的半裙时不回退裤装',()=>{
    const match = resolveSceneMatchedSubstitute(cart,wardrobe,shanghai,'winter',false,0,'none',skirts)
    const ledger = evaluateCandidate(wardrobe,cart,skirts).incrementLedger
    for (const ids of [match.outfitIds,ledger.existingSubstituteOutfitIds,ledger.bestNewOutfitIds]) {
      expect(owned(ids.filter(id=>id!==cart.id)).filter(g=>g.roles.includes('bottom')).map(g=>g.bottomSubType)).toEqual(['skirt'])
    }
    expect(match.meetsCurrentSceneComfort).toBe(true)
    const noSkirts = wardrobe.filter(g=>g.bottomSubType!=='skirt')
    const missing = resolveSceneMatchedSubstitute(cart,noSkirts,shanghai,'winter',false,0,'none',skirts)
    expect(missing).toMatchObject({ outfitIds:[],thermalState:null,meetsCurrentSceneComfort:false,candidateFitsCurrentScene:false })
    expect(missing.sceneSummaryZh).toMatch(/缺少.*半裙/)
    expect(evaluateCandidate(noSkirts,cart,skirts).incrementLedger).toMatchObject({
      existingSubstituteOutfitIds:[],bestNewOutfitIds:[],wardrobeCompleteness:'missing_bottom',
    })
    const blocked = { ...skirts,blacklistColors:wardrobe.filter(g=>g.bottomSubType==='skirt').map(g=>g.color) }
    expect(resolveSceneMatchedSubstitute(cart,wardrobe,shanghai,'winter',false,0,'none',blocked).outfitIds).toEqual([])
  })

  it('哈尔滨 −18°C 旧衣仍偏冷，分别说明待购单品可补缺和双方都不适合',()=>{
    const match = resolveSceneMatchedSubstitute(cart,wardrobe,harbin,'winter',false)
    expect(match).toMatchObject({ meetsCurrentSceneComfort:false,thermalState:'cool',candidateFitsCurrentScene:false })
    expect(match.sceneSummaryZh).toMatch(/缺口.*偏冷.*切换季节/)
    const replay = evaluateManipulatedStageClimate(owned(match.outfitIds),harbin,'winter',false)
    expect(replay.outdoorTempC).toBe(-18)
    expect(replay.thermalState).toBe(match.thermalState)
    expect(replay.currentClo).toBeLessThan(replay.comfortRangeClo[0])
    const warmCoat = { ...down,clo:1.65 }
    const gap = resolveSceneMatchedSubstitute(warmCoat,wardrobe,harbin,'winter',false)
    expect(gap).toMatchObject({ outfitIds:match.outfitIds,meetsCurrentSceneComfort:false,candidateFitsCurrentScene:true })
    expect(gap.sceneSummaryZh).toMatch(/缺口.*待购单品能/)
  })

  it('暖气室内不把已脱去的外套算作候选贡献，偏移和寒潮分别改变判断',()=>{
    const indoor = resolveSceneMatchedSubstitute(down,wardrobe,harbin,'winter',true)
    expect(indoor).toMatchObject({ meetsCurrentSceneComfort:true,candidateFitsCurrentScene:false })
    expect(owned(indoor.outfitIds).some(g=>g.roles.includes('outer'))).toBe(false)
    const warm = resolveSceneMatchedSubstitute(cart,wardrobe,harbin,'winter',false,-1)
    expect(warm.meetsCurrentSceneComfort).toBe(true)
    const cold = resolveSceneMatchedSubstitute(cart,wardrobe,harbin,'winter',false,1,'cold_snap')
    expect(cold.meetsCurrentSceneComfort).toBe(false)
    expect(cold.thermalState).toBe('freezing')
    expect(evaluateManipulatedStageClimate(owned(cold.outfitIds),harbin,'winter',false,1,'cold_snap').thermalState).toBe(cold.thermalState)
  })

  it('缺下装时待购半裙能独立补齐，但不进入旧衣列表，空衣橱不虚构替代',()=>{
    const skirt = wardrobe.find(g=>g.bottomSubType==='skirt')!
    const tops = wardrobe.filter(g=>!g.roles.includes('bottom'))
    const match = resolveSceneMatchedSubstitute(skirt,tops,shanghai,'winter',false,0,'none',skirts)
    expect(match).toMatchObject({ outfitIds:[],thermalState:null,meetsCurrentSceneComfort:false,candidateFitsCurrentScene:true })
    expect(match.sceneSummaryZh).toMatch(/缺少.*半裙.*补上/)
    expect(resolveSceneMatchedSubstitute(cart,[],shanghai,'winter',false)).toMatchObject({
      outfitIds:[],thermalState:null,meetsCurrentSceneComfort:false,candidateFitsCurrentScene:false,
    })
  })
})

describe('城市、热阻与趋势',()=>{
  it('覆盖五区十城，场景权重严格归一，需求与标识有效',()=>{
    expect(CHINA_CITIES.length).toBeGreaterThanOrEqual(10)
    expect(new Set(CHINA_CITIES.map(c=>c.zone)).size).toBe(5)
    for (const c of CHINA_CITIES) {
      expect(sum(c.cells.map(cell=>cell.mass))).toBe(1)
      expect(new Set(c.cells.map(cell=>cell.id)).size).toBe(c.cells.length)
      expect(c.cells.every(cell=>cell.k>=2 && cell.mass>0)).toBe(true)
    }
    expect(getCityProfile('广州市').cells.filter(c=>c.id.includes('summer')).reduce((s,c)=>s+c.mass,0)).toBeGreaterThan(.5)
  })
  it('整套热阻和脱外套后的室内热阻分别调用线性公式',()=>{
    const result = evaluateClimateScore([tee,knit,down,pants],city,winter,0)
    expect(result.outdoorClo).toBeCloseTo(.835*(.14+.22+.85+.25)+.161)
    expect(result.indoorClo).toBeCloseTo(computeEnsembleClo([.14,.22,.25]))
    expect(result.peelable).toBe(true)
    expect(result.score).toBeGreaterThan(.8)
  })
  it('暖气房禁止内厚外薄和无独立内搭',()=>{
    const result = evaluateClimateScore([tee,{ ...knit,thickness:'thick' },coat,pants],city,winter,0)
    expect(result.peelable).toBe(false)
    expect(result.score).toBeLessThan(.05)
    expect(result.warnings.join()).toContain('暖气房')
    expect(evaluateClimateScore([down,pants],city,winter,0).peelable).toBe(false)
  })
  it('江南湿冷提高目标热阻并提示绒面吸湿',()=>{
    const humid = getCityProfile('杭州')
    const items = [tee,coat,pants]
    const score = evaluateClimateScore(items,humid,'winter',0)
    expect(score.score).toBeLessThan(evaluateClimateScore(items,{ ...humid,humidityFactor:1 },'winter',0).score)
    expect(evaluateClimateScore([tee,wool,pants],humid,'winter',0).warnings.join()).toContain('湿冷')
  })
  it('怕热与怕冷的目标窗相反',()=>{
    const clothes = [tee,summerPants]
    expect(evaluateClimateScore(clothes,city,'summer-ac',-1).score).toBeGreaterThan(evaluateClimateScore(clothes,city,'summer-ac',1).score)
  })
  it('流行编译确定且包含四类权重和风格',()=>{
    const text = '静奢通勤  CLEAN fit 美拉德驼色 短款 宽松 缎面'
    const pack = compileTrendTextToPack(text)
    expect(pack).toEqual(compileTrendTextToPack(text))
    expect(pack.styleTags).toContain('Clean Fit')
    expect([pack.colorBoosts.camel_brown,pack.textureBoosts.smooth,pack.fitBoosts.relaxed,pack.lengthBoosts.cropped]).toEqual([1,1,1,1])
    expect(new Set(DEFAULT_TREND_PACKS.map(p=>p.id)).size).toBeGreaterThanOrEqual(5)
  })
})

describe('穿搭公式、色差和松量包络',()=>{
  it('公式、名称和实际指导均互异，覆盖五种场合及 2–4 件搭配',()=>{
    expect(OUTFIT_FORMULAS.length).toBeGreaterThanOrEqual(60)
    for (const k of ['id','name','description'] as const)
      expect(new Set(OUTFIT_FORMULAS.map(f=>f[k])).size).toBe(OUTFIT_FORMULAS.length)
    expect(new Set(OUTFIT_FORMULAS.flatMap(f=>f.occasions)).size).toBeGreaterThanOrEqual(5)
    expect(new Set(OUTFIT_FORMULAS.map(f=>f.requiredRoles.length))).toEqual(new Set([2,3,4]))
  })
  it('自定义色优先且实际输出与 culori 的 CIEDE2000 相同',()=>{
    const red = { ...tee,colorHex:'#ff0000' }
    const green = { ...pants,colorHex:'#00ff00' }
    expect(resolveGarmentHex(red)).toBe('#ff0000')
    const loud = computeColorHarmony([red,green])
    expect(loud.avgDeltaE).toBeCloseTo(differenceCiede2000()('#f00','#0f0'),5)
    expect(loud.score).toBeLessThan(computeColorHarmony([tee,pants]).score)
    expect(loud.summary).toContain('亮色')
    expect(resolveGarmentHex({ ...tee,colorHex:'invalid' })).toBe(resolveGarmentHex(tee))
  })
  it('已核实宽厚内层塞进修身壳层阻断，OCR 只降权',()=>{
    const shell = { ...coat,fit:'slim' as const }
    const hoodie = { ...knit,thickness:'thick' as const, fit:'relaxed' as const }
    expect(evaluate([hoodie,shell,pants]).fit.kind).toBe('block')
    const risk = evaluate([{ ...hoodie,source:'ocr' },shell,pants]).fit
    expect(risk.kind==='score' && risk.factor).toBeCloseTo(Math.exp(-1.3*.85),8)
    expect(evaluate([{ ...hoodie,source:'ocr' },shell,pants]).conflicts.join()).toContain('松量风险')
    expect(evaluate([tee,knit,down,pants]).fit.kind).toBe('score')
  })
  it('肌理、梨形、小个子与宽肩规则各自生效',()=>{
    const fuzzy = [tee,knit,pants].map(g=>({ ...g,texture:'fuzzy' as const }))
    expect(evaluate(fuzzy).breakdown.texture).toBeLessThan(evaluate([tee,wool,pants]).breakdown.texture)
    const pear = [{ ...tee,length:'cropped' as const },{ ...pants,color:'white' as const,fit:'slim' as const }]
    expect(evaluate(pear,sh.constraints).quality).toBeLessThan(evaluate(pear).quality*.1)
    const long = [gz.wardrobe[1],pants]
    expect(evaluate(long,{ ...base,petiteRedline:true }).quality).toBeLessThan(evaluate(long).quality*.1)
    expect(evaluate([tee,wool,pants],bj.constraints).conflicts.join()).toContain('肩部')
  })
  it('两种黑名单均严格排除',()=>{
    for (const c of [{ ...base,blacklistColors:[tee.color] },{ ...base,blacklistTextures:[tee.texture] }]) {
      expect(evaluate([tee,pants],c).quality).toBe(0)
      expect(generateWardrobeLooks([pants],city,c,undefined,tee).freshLooks).toHaveLength(0)
    }
  })
})

describe('边际守恒与双轨',()=>{
  it('同一件多角色单品不会被重复穿着，候选严格分区',()=>{
    const multi = { ...tee,roles:['inner','mid'] as const }
    const { baseLooks,freshLooks } = generateWardrobeLooks([multi,pants],city,bj.constraints,undefined,down)
    expect(baseLooks.length*freshLooks.length).toBeGreaterThan(0)
    expect(baseLooks.every(l=>!l.ids.includes(down.id))).toBe(true)
    expect(freshLooks.every(l=>l.ids.includes(down.id))).toBe(true)
    for (const look of [...baseLooks,...freshLooks]) {
      expect(look.ids).toContain(pants.id)
      expect(new Set(look.ids).size).toBe(look.ids.length)
      if (look.cell===winter) expect(look.ids).toContain(down.id)
    }
  })
  it.each(PERSONA_PRESETS)('$city 抑制冲动候选，改买有实际孤品证据，剪枝与全量相等',p=>{
    const { wardrobe:w,sampleCandidate:g,constraints:c } = p
    expect(w.length).toBeGreaterThanOrEqual(10)
    expect(w.length).toBeLessThanOrEqual(12)
    const result = evaluateCandidate(w,g,c)
    expect(result.verdict.verdict).toBe('NO_BUY')
    const pivot = result.verdict.smartPivot!
    expect(pivot.liftVsOriginal).toBeGreaterThanOrEqual(.025)
    const { baseLooks,freshLooks } = generateWardrobeLooks(w,result.cityProfile,c,result.activeTrendPack,pivot.candidate)
    const direct = marginal(result.cityProfile.cells,new Set(w.map(t=>t.id)),pivot.candidate.id,baseLooks,freshLooks)
    expect(direct.delta).toBeCloseTo(pivot.delta,12)
    expect(sum(direct.itemGains.values())).toBeCloseTo(direct.delta,12)
    expect(sum(direct.lit.values())).toBeCloseTo(direct.delta,12)
    expect(direct.rescuedOrphans.length).toBeGreaterThan(0)
    expect(direct.witnesses.every(v=>v.key.includes(pivot.candidate.id))).toBe(true)
  })
  it('长期选择独立于趋势包，当季款排除同一实例和同款',()=>{
    const pool = [coat,down,linen,knit]
    const a = recommendDualTrack(bj.wardrobe,bj.constraints,undefined,pool)
    const b = recommendDualTrack(bj.wardrobe,bj.constraints,getDefaultTrendPack('上海'),pool)
    expect(a.anchor).toEqual(b.anchor)
    expect(a.anchorStats).toEqual(b.anchorStats)
    expect(a.trend!.family).not.toBe(a.anchor.family)
    expect(a.trend!.id).not.toBe(a.anchor.id)
    expect(a.trendStats!.delta).toBeGreaterThan(0)
    expect(recommendDualTrack(bj.wardrobe,bj.constraints,undefined,[coat]).trend).toBeNull()
  })
  it('近重复款触发拔草，价格越高净收益越低',()=>{
    const dup = { ...tee,id:'copy' }
    expect(evaluateCandidate([tee,pants],dup,base).verdict.redundancyHit).toBe(true)
    const test = (priceCny:number)=>evaluateCandidate([pants],{ ...tee,priceCny },base).verdict
    expect(test(100).netUtility).toBeGreaterThan(test(1800).netUtility)
    expect(test(100).verdict).toBe('BUY')
  })
})

describe('12 维固有特征与消融',()=>{
  it('编码对 ID、来源链接、家族和价格不敏感，袖和子类准确',()=>{
    const v = encodeGarmentAttributes(tee)
    expect(v).toHaveLength(12)
    expect(v).toEqual(encodeGarmentAttributes({ ...tee,id:'other',imageThumb:'https://example.com',family:'other',priceCny:888 }))
    expect(v.slice(5)).toEqual([1,0,0,0,ISO_9920_CLO_BASE.inner.thin,1,0])
    expect(encodeGarmentAttributes(pants).slice(0,2)).toEqual([3,1])
    expect(encodeGarmentAttributes({ ...coat,name:'无袖马甲' })[10]).toBe(0)
    expect(encodeGarmentAttributes(pants)[10]).toBe(0)
  })
  it('候选和上下文排列等变，缺维直接拒绝',()=>{
    const context = [tee,pants].map(encodeGarmentAttributes)
    const candidates = [knit,coat,down].map(encodeGarmentAttributes)
    const full = scoreFeatureRankInput({ context,candidates })
    expect(scoreFeatureRankInput({ context:[...context].reverse(),candidates:[...candidates].reverse() })).toEqual([...full].reverse())
    expect(()=>scoreFeatureRankInput({ context,candidates:[[0]] })).toThrow()
  })
  it.each([
    ['no_clo_gbt',8,2], ['no_color_oklch',3,.35], ['no_texture_proportion',7,2],
  ] as const)('%s 移除相应特征的分差',(variant,dim,value)=>{
    const v = encodeGarmentAttributes(blouse)
    const altered = [...v]
    altered[dim]=value
    if (dim===8) { altered[9]=.8; altered[11]=1 }
    const input = { context:[pants,cardigan].map(encodeGarmentAttributes),candidates:[v,altered] }
    const [a,b] = scoreFeatureRankInput(input)
    expect(a).not.toBeCloseTo(b,6)
    const [x,y] = scoreFeatureRankInput(input,variant)
    expect(x).toBeCloseTo(y,10)
  })
  it('重复槽位去除冗余项后得分上升',()=>{
    const v = encodeGarmentAttributes(tee)
    const input = { context:[v], candidates:[v] }
    expect(scoreFeatureRankInput(input,'no_redundancy_guard')[0]).toBeGreaterThan(scoreFeatureRankInput(input)[0])
  })
})

describe('电商标题与 EVSI',()=>{
  it('区分卫衣和营销尾缀，提取克重与五维',()=>{
    const result = parseEcommerceTitle('【秋冬新款】重磅480g加绒宽松连帽卫衣女美拉德咖色短款外套','sku')
    expect(result.garment).toMatchObject({ roles:['mid'],color:'camel_brown',fit:'relaxed',length:'cropped',texture:'fuzzy',thickness:'thick' })
    expect(result.matchedKeywords).toContain('480g')
    expect(result.uncertainDims).toEqual([])
  })
  it('缺项待问且可识别下装与否定词',()=>{
    expect(parseEcommerceTitle('薄款半身裙').garment.bottomSubType).toBe('skirt')
    expect(parseEcommerceTitle('不加绒卫衣').uncertainDims).toEqual(expect.arrayContaining(['length','fit','thickness']))
  })
  it('后验与卡片严格行归一，保留跳过选项',()=>{
    const { probs,cards,meta } = posterior(bj.sampleCandidate)
    expect(probs.length).toBe(27)
    expect(sum(probs)).toBe(1)
    cards.forEach((card,i)=>{
      expect(meta[i].optionsZh.at(-1)).toBe('不确定/跳过')
      for (let j=0;j<probs.length;j++) expect(sum(card.likelihood.slice(j*card.answers,(j+1)*card.answers))).toBe(1)
    })
  })
  it('实际规划在 30 ms 内完成，动作与收益满足内核边界',()=>{
    const start = performance.now()
    const out = planDiagnosticQuestion(bj.wardrobe,bj.sampleCandidate,bj.constraints,rev)
    expect(performance.now()-start).toBeLessThanOrEqual(30)
    expect(out.elapsedMs).toBeLessThanOrEqual(30)
    expect(out.topActions.slice(0,2)).toEqual(['NO_BUY','BUY'])
    expect(out.topActions.length).toBeLessThanOrEqual(6)
    expect(out.questionReply.state).toBe('complete')
    expect(out.worldReply.worlds!.reward.every((v,i)=>i%out.topActions.length ? Math.abs(v)<=1 : v===0)).toBe(true)
    expect(out.selectedCardMeta?.dimension).toBe('thickness')
    expect(out.questionReply.best!.net).toBeGreaterThan(0)
  })
  it('确认值更新对应字段，跳过保持原值，全部确定不提问',()=>{
    const g = bj.sampleCandidate
    expect(applyQuestionAnswer(g,'ask-thickness',3)).toBe(g)
    const updated = applyQuestionAnswer(g,'ask-thickness',0)
    expect(updated.thickness).toBe('thin')
    expect(updated.confidence.thickness).toBe(1)
    expect(g.thickness).toBe('thick')
    expect(planDiagnosticQuestion(bj.wardrobe,tee,bj.constraints).selectedCardMeta).toBeNull()
  })
  it('时间片耗尽保留进度，可继续执行',()=>{
    const planner = createPlanner(bj.wardrobe,bj.sampleCandidate,bj.constraints,rev)
    expect(planner.step(0).worldReply.state).toBe('partial')
    expect(planner.step(Infinity).questionReply.state).toBe('complete')
  })
  it('Worker 在让出后抛弃过期请求并只交付最新结果',async()=>{
    const sent:QuestionWorkerResponse[] = []
    const worker = { onmessage:(_: { data:QuestionWorkerRequest })=>{}, postMessage:(m:QuestionWorkerResponse)=>sent.push(m) }
    vi.stubGlobal('self',worker)
    try {
      await import('../src/engine/question.worker.ts')
      const data:QuestionWorkerRequest = { type:'PLAN_QUESTION',rev,wardrobe:bj.wardrobe,candidate:bj.sampleCandidate,constraints:bj.constraints,sliceMs:1 }
      worker.onmessage({ data })
      worker.onmessage({ data:{ ...data,rev:{ ...rev,requestId:43 },sliceMs:12 } })
      worker.onmessage({ data })
      await vi.waitFor(()=>expect(sent.some(m=>m.type==='QUESTION_READY' && m.rev.requestId===43)).toBe(true))
      expect(sent.at(-1)!.rev.requestId).toBe(43)
      expect(sent.filter(m=>m.rev.requestId===42)).toHaveLength(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('v0.3 · 袖窿、袖筒和宽肩红线',()=>{
  const garment = (name:string)=>parseEcommerceTitle(name).garment
  const outfit = (items:FiveDimGarment[])=>prepareOutfit([...items,pants],bj.constraints)
  it.each(['短袖','半袖','T恤','tee','POLO','五分袖'])('%s 占袖窿，不占前臂袖筒',name=>{
    expect(hasLongSleeves(garment(name))).toBe(false)
    expect(hasArmholeBulk(garment(name))).toBe('short')
  })
  it('无袖与明确长袖分开，短袖不改变 12 维协议的有袖位',()=>{
    expect(hasArmholeBulk(garment('无袖马甲'))).toBe('none')
    expect(hasArmholeBulk(garment('长袖POLO'))).toBe('full')
    expect(encodeGarmentAttributes(garment('短袖T恤'))[10]).toBe(1)
    // With inferred measurements even an empty sleeve has uncertain bounds.
    // Hold fabric bulk constant and isolate how far the inner sleeve extends.
    const shell = { ...garment('加厚合身西装'),source:'confirmed' as const }
    const heavy = { ...garment('重磅短袖T恤'),source:'confirmed' as const }
    const short = upperFit([heavy,shell])
    const long = upperFit([{ ...heavy,name:'重磅长袖T恤' },shell])
    expect(short.kind==='score' && short.unknown).not.toContain('sleeve')
    expect(long.kind==='score' && long.unknown).toContain('sleeve')
  })
  it.each(['修身','合身','宽松'])('%s 外套基底层矩阵均可穿，无误警',cut=>{
    for (const fabric of ['双面呢大衣','精纺呢西装','麦尔登呢大衣']) {
      for (const name of ['合身常规厚度衬衫','修身薄短袖T恤','宽松薄款半袖']) {
        for (const source of ['confirmed','ocr'] as const) {
          const outer = { ...garment(cut+'厚款羊毛'+fabric),source }
          expect(outer.texture).toBe('balanced')
          const r = outfit([{ ...garment(name),source },outer])
          expect(r.fit.kind==='score' && r.fit.factor>=.5).toBe(true)
          expect(r.conflicts).toEqual([])
        }
      }
    }
  })
  it('老衣柜误标绒感双面呢仍可搭薄T，厚叠与紧壳碰撞保持告警',()=>{
    const shell = { ...garment('宽松长款厚双面呢大衣'),texture:'fuzzy' as const }
    expect(outfit([tee,shell]).conflicts).toEqual([])
    for (const name of ['厚毛衣','宽松中厚卫衣','加厚打底衫']) {
      expect(outfit([garment(name),shell]).conflicts.join()).toContain('肩部体积')
    }
    const hoodie = garment('重磅宽松连帽卫衣')
    const blazer = garment('修身西装')
    expect(outfit([hoodie,blazer]).conflicts.join()).toContain('松量风险')
    expect(upperFit([{ ...hoodie,source:'confirmed' },{ ...blazer,source:'confirmed' }]).kind).toBe('block')
    expect(outfit([garment('加厚打底衫'),hoodie,garment('合身厚大衣')]).conflicts.join()).toContain('松量')
  })
  it.each(['羊羔毛','泰迪绒','马海毛','粗花呢','摇粒绒','珊瑚绒','粗棒针'])('%s 的膨胀外层触发肩部提示',fabric=>{
    const shell = garment('短款宽松'+fabric+'外套')
    expect(shell.texture).toBe('fuzzy')
    expect(outfit([tee,shell]).conflicts.join()).toContain('肩部体积')
    expect(prepareOutfit([tee,shell,pants],base).conflicts.join()).not.toContain('肩部体积')
  })
})

describe('v0.3 · 季节舞台与求解器共享气候窗',()=>{
  const stage = evaluateManipulatedStageClimate
  const chengdu = getCityProfile('成都')
  const light = [tee,{ ...coat,thickness:'thin' as const },summerPants]
  const warm = [{ ...tee,thickness:'medium' as const },{ ...knit,thickness:'thick' as const },down,pants]
  it.each(CHINA_CITIES)('$city 四季三档，室内外及偏好均有界',profile=>{
    const contexts = (['winter','transition','summer'] as const).map(season=>{
      const outside = stage(light,profile,season,false)
      const inside = stage(light,profile,season,true)
      expect(outside.humidityPct).toBeGreaterThan(0)
      expect(outside.humidityPct).toBeLessThanOrEqual(100)
      expect(inside.currentClo).toBeLessThanOrEqual(outside.currentClo)
      expect(inside.weatherLabelZh).not.toEqual(outside.weatherLabelZh)
      for (const indoor of [false,true]) {
        const a = stage(light,profile,season,indoor,-1)
        const b = stage(light,profile,season,indoor,1)
        expect(a.targetClo).toBeLessThan(b.targetClo)
        for (const v of [a,b]) {
          expect(v.comfortRangeClo[0]).toBeLessThan(v.targetClo)
          expect(v.comfortRangeClo[1]).toBeGreaterThan(v.targetClo)
          expect(Math.abs(v.thermalDeltaNorm)<=1).toBe(v.thermalState==='comfortable')
        }
      }
      return outside
    })
    expect(contexts[0].outdoorTempC).toBeLessThan(contexts[1].outdoorTempC)
    expect(contexts[1].outdoorTempC).toBeLessThan(contexts[2].outdoorTempC)
    expect(contexts[0].targetClo).toBeGreaterThan(contexts[1].targetClo)
    expect(contexts[1].targetClo).toBeGreaterThan(contexts[2].targetClo)
    const targetRanges = { 上海:[1.48,1.62],杭州:[1.48,1.62],武汉:[1.48,1.62],北京:[1.65,1.8],西安:[1.65,1.8],
      哈尔滨:[1.95,2.15],成都:[1.52,1.62],昆明:[1.08,1.08],广州:[1.05,1.15],深圳:[1.05,1.15] }
    const [lo,hi] = targetRanges[profile.city as keyof typeof targetRanges]
    expect(contexts[0].targetClo).toBeGreaterThanOrEqual(lo)
    expect(contexts[0].targetClo).toBeLessThanOrEqual(hi)
  })
  it('成都盆地湿冷无供暖，薄套与未穿下装均保暖不足',()=>{
    for (const items of [[],[tee],light,warm.slice(0,-1)]) {
      const state = stage(items,chengdu,'winter',false)
      expect(state).toMatchObject({ outdoorTempC:6, indoorTempC:10, hasCentralHeating:false, comfortRangeClo:[1.28,1.95] })
      expect(state.thermalDeltaNorm).toBeLessThan(-1)
      expect(['freezing','cool']).toContain(state.thermalState)
      expect(state.shortHintZh).toContain('保暖不足')
      expect(evaluateClimateScore(items,chengdu,'winter').warnings.join()).toContain('保暖不足')
    }
  })
  it('成都保暖四件套进入舒适核心，临界点内外单调',()=>{
    for (const shell of [down,wool]) {
      const items = [warm[0],warm[1],shell,pants]
      const state = stage(items,chengdu,'winter',false)
      expect(state.thermalState).toBe('comfortable')
      expect(Math.abs(state.thermalDeltaNorm)).toBeLessThanOrEqual(.6)
      expect(evaluateClimateScore(items,chengdu,'winter').score).toBeGreaterThan(.85)
    }
    const deltas = [1.27,1.29,1.55,1.62,1.85,1.94,1.96].map(clo=>
      stage([{ ...tee,clo:(clo-.161)/.835-.25 },pants],chengdu,'winter',false).thermalDeltaNorm)
    expect(deltas).toEqual([...deltas].sort((a,b)=>a-b))
    expect(deltas[0]).toBeLessThan(-1)
    expect(deltas[1]).toBeGreaterThan(-1)
    expect(deltas[2]).toBeGreaterThan(-.6)
    expect(deltas[4]).toBeLessThan(.6)
    expect(deltas[5]).toBeLessThan(1)
    expect(deltas[6]).toBeGreaterThan(1)
  })
  it('北京冬季室外保暖，暖气房自动脱外套，厚中层仍热',()=>{
    expect(stage(warm,city,'winter',false).thermalState).toBe('comfortable')
    const indoor = stage(warm,city,'winter',true)
    expect(indoor.indoorTempC).toBe(24)
    expect(indoor.indoorMood).toBe('heated_indoor')
    expect(indoor.currentClo).toBeCloseTo(computeEnsembleClo([.25,.56,.25]))
    expect(['warm','hot']).toContain(indoor.thermalState)
    expect(indoor.thermalDeltaNorm).toBeGreaterThan(1)
    expect(evaluateClimateScore(warm,city,winter).peelable).toBe(false)
    expect(stage([tee,knit,down,pants],city,'winter',true).thermalState).toBe('comfortable')
  })
  it('昆明冬季日照与成都湿冷分离，广深长夏薄装舒适，厚装闷热',()=>{
    const kunming = stage(warm,getCityProfile('昆明'),'winter',false)
    expect(kunming.outdoorMood).toBe('sun')
    expect(kunming.thermalDeltaNorm).toBeGreaterThan(1)
    for (const name of ['广州','深圳']) {
      const profile = getCityProfile(name)
      expect(stage([tee,summerPants],profile,'summer',false).thermalState).toBe('comfortable')
      expect(stage(warm,profile,'summer',false).thermalState).toBe('hot')
      expect(stage(light,profile,'summer',true).indoorMood).toBe('cool_indoor')
    }
  })
})

describe('v0.3 · 2026/27 趋势与三城回归',()=>{
  it('八套有独立权重，成都按城市优先，与昆明分流',()=>{
    expect(DEFAULT_TREND_PACKS).toHaveLength(8)
    expect(new Set(DEFAULT_TREND_PACKS.map(p=>p.id)).size).toBe(8)
    for (const p of DEFAULT_TREND_PACKS) {
      expect(p.season).toMatch(/202[67]/)
      expect(p.styleTags.length).toBeGreaterThanOrEqual(4)
      for (const weights of [p.colorBoosts,p.textureBoosts,p.fitBoosts,p.lengthBoosts]) {
        expect(new Set(Object.values(weights)).size).toBeGreaterThan(1)
        expect(Object.values(weights).every(n=>n>0 && n<=1)).toBe(true)
      }
    }
    expect(getDefaultTrendPack('成都市').styleTags).toContain('巴恩风')
    expect(getDefaultTrendPack('成都').summary).toContain('松弛叠穿')
    expect(getDefaultTrendPack(getCityProfile('成都'))).not.toEqual(getDefaultTrendPack('昆明'))
    expect(DEFAULT_TREND_PACKS.some(p=>p.summary.includes('摩卡慕斯与安可拉红'))).toBe(true)
    expect(DEFAULT_TREND_PACKS.some(p=>p.season.includes('2027') && p.styleTags.includes('Gorpcore'))).toBe(true)
  })
  it.each(PERSONA_PRESETS)('$city 默认当季推荐能实际盘活孤品',p=>{
    const result = recommendDualTrack(p.wardrobe,p.constraints)
    expect(result.anchorStats.delta).toBeGreaterThan(0)
    expect(result.trendStats!.rescuedOrphans.length).toBeGreaterThan(0)
  })
})

describe('v0.4.0 · 地理、日历与尾部',()=>{
  it('全国目录覆盖 34 区与全部地级主体，检索支持拼音、首字母及地名',()=>{
    expect(ALL_CHINA_CITIES.length).toBeGreaterThanOrEqual(340)
    expect(new Set(ALL_CHINA_CITIES.map(c=>c.name)).size).toBe(ALL_CHINA_CITIES.length)
    expect(new Set(ALL_CHINA_CITIES.map(c=>c.province)).size).toBe(34)
    for (const name of ['香港','澳门','台北','重庆','天津','台州','儋州','阿里','乌鲁木齐','伊犁','石家庄','拉萨'])
      expect(getCityProfile(name).city).toBe(name)
    for (const [q,city] of [['cd','成都'],['hrb','哈尔滨'],['S Z','深圳'],['ChengDu','成都'],['西安市','西安'],['wulumuqi','乌鲁木齐']])
      expect(searchChinaCities(q,1).map(c=>c.name)).toEqual([city])
    expect(searchChinaCities('不存在')).toEqual([])
    expect(getCityProfile('不在目录里').city).toBe('上海')
    expect(new Set(ALL_CHINA_CITIES.map(c=>c.dataTier))).toEqual(new Set(['cma_normal_anchor','regional_zone_estimate']))
    expect(getCityMetadata('成都').sourceIds).toBe('56187')
  })
  it('逐城整数天、正概率、独立尾部及三季总量守恒',()=>{
    for (const meta of ALL_CHINA_CITIES) {
      const cells = getCityProfile(meta.name).cells
      expect(sum(cells.map(c=>c.mass))).toBe(1)
      expect(sum(cells.map(c=>Math.round(c.mass*365)))).toBe(365)
      expect(cells.every(c=>Number.isInteger(c.days) && c.days>0 && c.days===Math.round(c.mass*365) && c.targetClo>0)).toBe(true)
      expect(new Set(cells.map(c=>c.id)).size).toBe(cells.length)
      expect(cells.filter(c=>c.extreme!=='none').map(c=>c.days)).toEqual([meta.coldSnapDays,meta.strongWindRainDays,meta.heatwaveDays])
      expect(Object.values(meta.seasons).every(s=>s.rainFrequency>=0 && s.rainFrequency<=1 && s.windyFrequency>0 &&
        s.windyFrequency<=1 && s.humidityPct>0 && s.humidityPct<=100)).toBe(true)
      for (const [season,days] of Object.entries(SEASON_DAYS))
        expect(sum(cells.filter(c=>c.season===season).map(c=>c.days))).toBe(days)
    }
    expect(getCityMetadata('昆明').coldSnapDays).toBeLessThan(getCityMetadata('哈尔滨').coldSnapDays)
  })
  it('深广寒潮保留但低频，全年推荐以日常衣物为先',()=>{
    for (const city of ['广州','深圳']) {
      const meta = getCityMetadata(city)
      expect(meta.coldSnapDays).toBeLessThanOrEqual(5)
      const result = recommendDualTrack([tee,pants],{ ...base,city },undefined,[down,knit,jacket])
      expect(result.anchor.id).not.toBe(down.id)
      expect(result.trend?.id).not.toBe(down.id)
    }
  })
  it('同季停留按输入次序封顶，同城合并，供暖覆盖仅影响主城',()=>{
    const profile = buildCompositeClimateProfile('上海',[
      { city:'哈尔滨',season:'winter',days:20 },{ city:'哈尔滨',season:'winter',days:13 },
      { city:'广州',season:'winter',days:100 },{ city:'西宁',season:'summer',days:30 },
      { city:'西安',season:'winter',days:-5 },{ city:'广州',season:'summer',days:NaN },
    ],true)
    const count = (city:string)=>sum(profile.cells.filter(c=>c.city===city).map(c=>c.days))
    expect([count('哈尔滨'),count('广州'),count('西宁'),count('上海')]).toEqual([33,57,30,245])
    expect(profile.cells.find(c=>c.city==='广州')!.heatingC).toBeNull()
    expect(profile.indoorHeatingC).not.toBeNull()
    expect(new Set(profile.cells.map(c=>c.id)).size).toBe(profile.cells.length)
    expect(sum(profile.cells.map(c=>c.mass))).toBe(1)
    expect(buildCompositeClimateProfile('北京',[],false).indoorHeatingC).toBeNull()
  })
  it('上海至哈尔滨冬季停留从 1 到 90 天，重型防寒服收益随所在地天数变化',()=>{
    const wardrobe = [tee,knit,pants,wool]
    const expedition = { ...down,id:'expedition',name:'重型防寒羽绒服',clo:1.8,priceCny:699 }
    const results = [1,10,15,30,60,90].map(days=>{
      const r = evaluateCandidate(wardrobe,expedition,{ ...base,stays:[{ city:'哈尔滨',season:'winter',days }] })
      expect(sum(r.cityProfile.cells.filter(c=>c.id.startsWith('哈尔滨-')).map(c=>Math.round(c.mass*365)))).toBe(days)
      expect(sum(r.cityProfile.cells.map(c=>c.mass))).toBe(1)
      return r
    })
    const added = results.map(r=>r.incrementLedger.newlyCoveredDays)
    expect(added).toEqual([...added].sort((a,b)=>a-b))
    expect(added[5]-added[1]).toBeGreaterThan(50)
    expect(results[1].verdict.verdict).toBe('NO_BUY')
    expect(results[5].verdict.verdict).toBe('BUY')
    expect(results[5].incrementLedger.suitableDaysPerYear).toBeGreaterThan(results[1].incrementLedger.suitableDaysPerYear)
  })
})

describe('v0.5.1 · 买前衣橱与合格搭配',()=>{
  it('同 ID 的待购单品不进入买前基线、旧衣替代或重复款判断',()=>{
    const { wardrobe, sampleCandidate:cart, constraints } = sh
    const mixed = [...wardrobe,{ ...cart },cart]
    const expected = evaluateCandidate(wardrobe,cart,constraints)
    const result = evaluateCandidate(mixed,cart,constraints)
    expect(result).toEqual(expected)
    expect(result.incrementLedger.existingSubstituteOutfitIds).not.toContain(cart.id)
    expect(result.incrementLedger.qualifiedPartnerIds).not.toContain(cart.id)
    expect(result.verdict.redundancyHit).toBe(false)
    const scene = (items:readonly FiveDimGarment[]) =>
      resolveSceneMatchedSubstitute(cart,items,result.cityProfile,'winter',false,0,'none',constraints)
    const match = scene(mixed)
    expect(match).toEqual(scene(wardrobe))
    expect(match.outfitIds).not.toContain(cart.id)

    const bottom = wardrobe.find(g=>g.roles.includes('bottom'))!
    const pair = [bottom,{ ...cart }]
    expect(evaluateCandidate(pair,cart,constraints).incrementLedger).toMatchObject({
      wardrobeCompleteness:'missing_top',baselineCoveredDays:0,existingSubstituteOutfitIds:[],
    })
    expect(scene(pair).outfitIds).toEqual([])
    const {baseLooks,freshLooks} = generateWardrobeLooks(pair,result.cityProfile,constraints,undefined,cart)
    expect(baseLooks).toEqual([])
    expect(freshLooks.length).toBeGreaterThan(0)
    const evaluate = makeEvaluator(pair,constraints,undefined,true)
    expect(evaluate(cart).baseline.size).toBe(0)
    expect(evaluate(tee).baseline.size).toBeGreaterThan(0)
  })

  it('北京暖气房示例换到呼伦贝尔，卫衣的边际得分不产生合格旧衣标签',()=>{
    const {wardrobe,sampleCandidate:hoodie} = bj
    expect(hoodie.name).toBe('重磅加绒宽松连帽卫衣')
    const {incrementLedger:ledger,marginal} = evaluateCandidate(wardrobe,hoodie,{ ...bj.constraints,city:'呼伦贝尔' })
    expect([...marginal.itemGains.keys()].sort()).toEqual(['bj02','bj07','bj10'])
    expect(ledger.qualifiedOutfitCount).toBe(0)
    expect(ledger.qualifiedPartnerIds).toEqual([])
    expect(ledger.bestQualifiedCandidateOutfitIds).toEqual([])
    expect(ledger.newValidLookCount).toBe(ledger.qualifiedOutfitCount)
    expect(ledger.linkedExistingItemCount).toBe(ledger.qualifiedPartnerIds.length)
    expect(ledger.bestNewOutfitIds).toEqual(ledger.bestQualifiedCandidateOutfitIds)
  })
})

describe('v0.4.0 · 增量账单与去重',()=>{
  const gapHeadline = '该单品适穿时段已有旧衣覆盖、未填补剩余温区缺口，建议暂缓购买。'
  const coveredHeadline = '该单品适穿时段现有衣橱已可覆盖，建议暂缓购买。'
  it('上海衣橱切至哈尔滨，毛衣暂缓建议与严寒场景缺口一致',()=>{
    const result = evaluateCandidate(sh.wardrobe,sh.sampleCandidate,{ ...sh.constraints,city:'哈尔滨' })
    expect(result.verdict.redundancyHit).toBe(false)
    expect(result.incrementLedger).toMatchObject({
      functionalOverlap:'high',newlyCoveredDays:0,headlineSummaryZh:gapHeadline,
    })
    expect(365-result.incrementLedger.afterCoveredDays).toBeGreaterThanOrEqual(15)
    const scene = resolveSceneMatchedSubstitute(sh.sampleCandidate,sh.wardrobe,result.cityProfile,'winter',false,0,'none',sh.constraints)
    expect(scene.meetsCurrentSceneComfort).toBe(false)
    expect(scene.candidateFitsCurrentScene).toBe(false)
    expect(scene.sceneSummaryZh).toContain('仍有缺口')
    expect(evaluateCandidate(sh.wardrobe,sh.sampleCandidate,sh.constraints).incrementLedger).toMatchObject({
      afterCoveredDays:365,newlyCoveredDays:0,headlineSummaryZh:coveredHeadline,
    })
  })
  it.each([14,15])('重复款即使提升轮换分，也按买后剩余 %i 天缺口限定暂缓理由',gap=>{
    const climateProfile = { ...getCityProfile('上海'),cells:[
      { id:'transition-commute',mass:1-gap/365,k:3 },{ id:'winter-commute',mass:gap/365,k:3 },
    ] }
    const result = evaluateCandidate([tee,pants,coat],{ ...coat,id:'copy' },{ ...base,climateProfile })
    expect(result.verdict.redundancyHit).toBe(true)
    expect(result.marginal.delta).toBeGreaterThan(.035)
    expect(result.incrementLedger).toMatchObject({
      afterCoveredDays:365-gap,newlyCoveredDays:0,headlineSummaryZh:gap===15 ? gapHeadline : coveredHeadline,
    })
  })
  it('同一天一套或十五套都只计一天，所有实物和独立组合仍保留',()=>{
    const climateProfile = { ...getCityProfile('上海'),cells:[{ id:'summer-outdoor',mass:1,k:3 }] }
    const c = { ...base,climateProfile }
    const wardrobe = Array.from({length:15},(_,i)=>({ ...summerPants,id:'trouser-'+i }))
    const one = evaluateCandidate(wardrobe.slice(0,1),tee,c).incrementLedger
    const many = evaluateCandidate(wardrobe,tee,c).incrementLedger
    expect(one.newValidLookCount).toBe(1)
    expect(many.newValidLookCount).toBe(15)
    expect(many.linkedExistingItemCount).toBe(15)
    expect(many.qualifiedOutfitCount).toBe(15)
    expect([...many.qualifiedPartnerIds].sort()).toEqual(wardrobe.map(g=>g.id).sort())
    expect(many.bestQualifiedCandidateOutfitIds).toEqual(many.bestNewOutfitIds)
    expect(many.bestQualifiedCandidateOutfitIds).toContain(tee.id)
    expect(one.suitableDaysPerYear).toBe(365)
    expect(many.suitableDaysPerYear).toBe(one.suitableDaysPerYear)
    expect(many.afterCoveredDays-many.baselineCoveredDays).toBe(many.newlyCoveredDays)
    expect(many.newlyCoveredDays).toBeLessThanOrEqual(many.suitableDaysPerYear)
  })
  it('已有同功能外套时返回纯旧衣替代，重复购买明确暂缓',()=>{
    const wardrobe = [tee,pants,coat]
    const copy = { ...coat,id:'copy' }
    const result = evaluateCandidate(wardrobe,copy,base)
    const ledger = result.incrementLedger
    expect(ledger.functionalOverlap).toBe('high')
    expect(ledger.newlyCoveredDays).toBe(0)
    expect(ledger.existingSubstituteOutfitIds.sort()).toEqual(wardrobe.map(g=>g.id).sort())
    expect(ledger.headlineSummaryZh).toContain('暂缓')
    expect(result.verdict.verdict).toBe('NO_BUY')
  })
  it('覆盖未增加但盘活了孤品，标题认可搭配收益',()=>{
    const r = evaluateCandidate(sh.wardrobe,linen,sh.constraints)
    expect(r.incrementLedger.newlyCoveredDays).toBe(0)
    expect(r.marginal.rescuedOrphans.length).toBeGreaterThan(0)
    expect(r.incrementLedger.headlineSummaryZh).toContain('盘活')
    expect(r.incrementLedger.bestNewOutfitIds).toContain(linen.id)
  })
  it('空衣柜与缺上下装使用虚拟基础件，虚拟证据不进入真实账单',()=>{
    for (const [wardrobe,status] of [[[],'empty'],[[tee],'missing_bottom'],[[pants],'missing_top']] as const) {
      const r = evaluateCandidate(wardrobe,coat,base)
      const ledger = r.incrementLedger
      expect(ledger.wardrobeCompleteness).toBe(status)
      expect(ledger.suitableDaysPerYear).toBeGreaterThan(0)
      expect(ledger.suitableDaysPerYear).toBeLessThanOrEqual(365)
      expect(ledger.opportunitySummaryZh).toContain('历史气候适穿机会估算')
      expect(ledger.existingSubstituteOutfitIds).toEqual([])
      expect(ledger.bestNewOutfitIds).toEqual([])
      expect([ledger.linkedExistingItemCount,ledger.newValidLookCount,ledger.newlyCoveredDays]).toEqual([0,0,0])
      expect(r.verdict.verdict).toBe('CONSIDER')
      expect(r.verdict.smartPivot).toBeNull()
    }
  })
  it('各城市样本新增恒等于买后减买前，所有计数均为合法整数',()=>{
    for (const p of PERSONA_PRESETS) for (const g of [p.sampleCandidate,down,linen]) {
      const {incrementLedger:l,activeTrendPack} = evaluateCandidate(p.wardrobe,g,p.constraints)
      const {fresh} = makeEvaluator(p.wardrobe,p.constraints,activeTrendPack,true)(g)
      const outfits = [...fresh.values()].map(look=>look.ids)
      const partners = new Set(outfits.flat().filter(id=>id!==g.id))
      expect(l.qualifiedOutfitCount).toBe(outfits.length)
      expect([...l.qualifiedPartnerIds].sort()).toEqual([...partners].sort())
      expect(l.linkedExistingItemCount).toBe(partners.size)
      if (outfits.length) expect(outfits).toContainEqual(l.bestQualifiedCandidateOutfitIds)
      else expect(l.bestQualifiedCandidateOutfitIds).toEqual([])
      expect(l.newlyCoveredDays).toBe(l.afterCoveredDays-l.baselineCoveredDays)
      expect(l.newlyCoveredDays).toBeLessThanOrEqual(l.suitableDaysPerYear)
      expect([l.suitableDaysPerYear,l.baselineCoveredDays,l.afterCoveredDays,l.newlyCoveredDays]
        .every(n=>Number.isInteger(n) && n>=0 && n<=365)).toBe(true)
    }
  })
})

describe('v0.4.0 · 风格、品类与天气试穿隔离',()=>{
  it('风格切换由用户指定，换城市不改审美，默认中性',()=>{
    expect(new Set(STYLE_CAPSULES.map(p=>p.id)).size).toBe(7)
    expect(getStyleCapsule().id).toBe('neutral_all')
    for (const city of ['成都','北京','深圳']) {
      const c = { ...base,city,styleId:'academia' }
      expect(evaluateCandidate([tee,pants],coat,c).activeTrendPack.id).toBe('academia')
      expect(recommendDualTrack([tee,pants],c,undefined,[blouse,coat]).activeTrendPack.id).toBe('academia')
      expect(evaluateCandidate([tee,pants],coat,{ ...base,city }).activeTrendPack.id).toBe('neutral_all')
    }
  })
  it('仅裤装兼容旧别名，仅裙装过滤裤子，双轨和改买遵守同一偏好',()=>{
    const skirt = capsulePool[11]
    const skirt2 = { ...skirt,id:'second-skirt',family:'短裙',color:'black' as const }
    for (const option of [{ pantsOnly:true },{ bottomPreference:'pants_only' },{ bottomPreference:'skirts_only' }] as const) {
      const c = { ...base,...option }
      const onlySkirts = 'bottomPreference' in c && c.bottomPreference==='skirts_only'
      const result = recommendDualTrack([tee],c,undefined,[pants,summerPants,skirt,skirt2])
      for (const g of [result.anchor,result.trend]) if (g) expect(g.bottomSubType==='skirt').toBe(onlySkirts)
      const review = evaluateCandidate([tee,onlySkirts ? skirt : pants],onlySkirts ? pants : skirt,c)
      expect(review.incrementLedger.newValidLookCount).toBe(0)
      expect(review.verdict.conflicts.join()).toContain('裙裤偏好')
      const alternative = review.verdict.smartPivot?.candidate
      if (alternative) expect(alternative.bottomSubType==='skirt').toBe(onlySkirts)
    }
  })
  it('强风只提示暴露针织，雨水只提示外露绒面和拖地裤，天气试穿不改变全年收益',()=>{
    const wardrobe = [tee,knit,down,pants]
    const climate = getCityProfile('成都')
    const before = evaluateCandidate(wardrobe,coat,base)
    const stage = (items:FiveDimGarment[])=>evaluateManipulatedStageClimate(items,climate,'transition',false,0,'strong_wind_rain',wardrobe)
    const exposed = stage([knit,pants])
    expect(exposed.materialWarnings.join()).toContain('防风')
    expect(stage([knit,down,pants]).materialWarnings).toEqual([])
    expect(stage([knit,wool,{ ...pants,name:'超长拖地裤' }]).materialWarnings).toHaveLength(2)
    expect(exposed.existingEmergencyOutfitIds.length).toBeGreaterThan(1)
    expect(exposed.existingEmergencyOutfitIds.every(id=>wardrobe.some(g=>g.id===id))).toBe(true)
    expect(exposed.safetyNoteZh).toContain('安全')
    const normal = evaluateManipulatedStageClimate([knit,pants],climate,'winter',false)
    const cold = evaluateManipulatedStageClimate([knit,pants],climate,'winter',false,0,'cold_snap',wardrobe)
    const heat = evaluateManipulatedStageClimate([knit,pants],climate,'summer',false,0,'heatwave',wardrobe)
    expect(cold.currentClo).toBe(normal.currentClo)
    expect(cold.targetClo).toBeGreaterThan(normal.targetClo)
    expect(heat.outdoorTempC).toBeGreaterThan(getCityMetadata('成都').seasons.summer.outdoorTempC)
    expect(evaluateCandidate(wardrobe,coat,base)).toEqual(before)
  })
  it('体感反馈单步饱和，刚好不修改，恢复默认由前端显式设零',()=>{
    const adjust = calibrateThermalBiasFromFeedback
    expect(adjust(0,'too_cold')).toBe(1)
    expect(adjust(1,'too_cold')).toBe(1)
    expect(adjust(1,'just_right')).toBe(1)
    expect(adjust(0,'too_warm')).toBe(-1)
    expect(adjust(-1,'too_warm')).toBe(-1)
    expect(adjust(1,'too_warm')).toBe(0)
  })
})

describe('v0.5.0 · 全量衣物颜色与 OKLCH→sRGB 语义真值',()=>{
  const toSrgb = (g:FiveDimGarment)=>{
    const vec = encodeGarmentAttributes(g)
    const hex = resolveGarmentHex(g)
    const lch = oklch(hex)!
    expect(vec[2]).toBeCloseTo(lch.l ?? 0,6)
    expect(vec[3]).toBeCloseTo(Math.min(.4,lch.c ?? 0),6)
    expect(vec[4]).toBeGreaterThanOrEqual(0)
    expect(vec[4]).toBeLessThan(360)
    const s = rgb({ mode:'oklch', l:vec[2], c:vec[3], h:vec[4] })
    return {
      hex,
      l:vec[2],
      c:vec[3],
      h:vec[4],
      r:Math.round(Math.max(0,Math.min(1,s.r))*255),
      g:Math.round(Math.max(0,Math.min(1,s.g))*255),
      b:Math.round(Math.max(0,Math.min(1,s.b))*255),
    }
  }

  const assertColorSemantics = (label:string, garment:FiveDimGarment)=>{
    const { r, g, b, c } = toSrgb(garment)
    if (/蓝|藏青|牛仔/.test(label)) {
      expect(b, `${label} 应满足 B > R (RGB=${r},${g},${b})`).toBeGreaterThan(r)
    }
    if (/浅蓝/.test(label)) {
      expect(r < g && g < b, `${label} 应为清爽浅蓝 R < G < B (RGB=${r},${g},${b})`).toBe(true)
    }
    if (/红|粉|酒红/.test(label) && !/粉笔灰/.test(label)) {
      expect(r, `${label} 应满足 R > B (RGB=${r},${g},${b})`).toBeGreaterThan(b)
    }
    if (/绿|橄榄/.test(label)) {
      expect(g > r && g > b, `${label} 应满足 G > R && G > B (RGB=${r},${g},${b})`).toBe(true)
    }
    const stripped = label.replace(/粉笔灰/g,'')
    const isAchromatic = (garment.color==='black' || garment.color==='white' || garment.color==='gray')
      && !/蓝|红|粉|绿/.test(stripped)
    if (isAchromatic) {
      expect(c, `${label} 黑白灰无彩色应满足 oklchC <= 0.035 (C=${c.toFixed(4)})`).toBeLessThanOrEqual(.035)
    }
  }

  it('bj02 浅蓝牛津纺衬衫与胶囊浅蓝半裙严格呈清爽浅蓝，无 colorHex 旧数据也能自愈',()=>{
    const bj02 = bj.wardrobe.find(g=>g.id==='bj02')!
    const skirt = capsulePool.find(g=>g.name.includes('浅蓝'))!
    for (const item of [bj02, { ...bj02, colorHex:undefined }, skirt, { ...skirt, colorHex:undefined }]) {
      const s = toSrgb(item)
      expect(s.hex.toUpperCase()).toBe('#ACD2F1')
      expect(s.r).toBeLessThan(s.g)
      expect(s.g).toBeLessThan(s.b)
      expect(s.b - s.r).toBeGreaterThan(50)
    }
  })

  it('全部三城预设衣橱、待购候选与胶囊单品 100% 满足 RGB 色系与低彩度约束',()=>{
    const allBuiltIns = [
      ...PERSONA_PRESETS.flatMap(p=>[...p.wardrobe, p.sampleCandidate]),
      ...capsulePool,
    ]
    expect(allBuiltIns.length).toBeGreaterThanOrEqual(48)
    for (const item of allBuiltIns) {
      assertColorSemantics(item.name, item)
      // 模拟历史 IndexedDB 仅保存 color family 的旧记录，同样必须 100% 名实相符
      assertColorSemantics(item.name, { ...item, colorHex:undefined })
    }
  })

  it('titleParser 全部颜色词经 OKLCH→sRGB 后 100% 语义吻合，未知色与浅色桶默认绝不猜粉色',()=>{
    const wordEntries = Object.entries(COLOR_WORDS).flatMap(([family, dict])=>
      Object.entries(dict).map(([word, hex])=>({ family, word, hex })),
    )
    expect(wordEntries.length).toBeGreaterThanOrEqual(100)
    for (const { word, hex } of wordEntries) {
      const parsed = parseEcommerceTitle(`${word}通勤外套`).garment
      expect(resolveGarmentHex(parsed).toLowerCase()).toBe(hex.toLowerCase())
      assertColorSemantics(word, parsed)
    }
    // 快捷体验词与防误触发标题
    for (const title of [
      '重磅加绒宽松连帽卫衣 灰色',
      '焦糖色短款灯芯绒夹克外套 宽松通勤',
      '燕麦色美利奴羊毛 V领针织开衫 适中',
      '极寒加厚长款鹅绒服外套 炭黑 ¥699',
      '浅蓝牛津纺衬衫',
      '原色直筒牛仔裤',
      '粉笔灰羊绒开衫',
    ]) {
      assertColorSemantics(title, parseEcommerceTitle(title).garment)
    }
    // 营销词「小红书/网红」不得误触发红色
    expect(parseEcommerceTitle('小红书爆款白色衬衫').garment.color).toBe('white')
    expect(parseEcommerceTitle('网红同款黑色西装外套').garment.color).toBe('black')

    // 未知色名与 pastel_soft 缺省桶必须回退中性灰米色（oklchC <= 0.035），严禁猜粉色
    for (const unknownTitle of ['极光幻彩宽松外套', '神秘氛围感毛衣', '基础通勤衬衫']) {
      const g = parseEcommerceTitle(unknownTitle).garment
      const s = toSrgb(g)
      expect(s.hex.toUpperCase()).toBe(NEUTRAL_UNKNOWN_HEX)
      expect(s.c).toBeLessThanOrEqual(.035)
    }
    expect(COLOR_HEX_MAP.pastel_soft.toUpperCase()).toBe(NEUTRAL_UNKNOWN_HEX)
    const fallbackPastel = toSrgb({ ...bj.wardrobe[1], name:'柔和基础衬衫', color:'pastel_soft', colorHex:undefined })
    expect(fallbackPastel.hex.toUpperCase()).toBe(NEUTRAL_UNKNOWN_HEX)
    expect(fallbackPastel.c).toBeLessThanOrEqual(.035)
    expect(namedGarmentHex('浅蓝牛津纺衬衫','pastel_soft').toUpperCase()).toBe('#ACD2F1')

    // 修改 color family 后忽略残留旧内置色票，但保留用户自定义照片色票
    expect(resolveGarmentHex({ ...pants, color:'white' })).toBe(COLOR_HEX_MAP.white)
    expect(resolveGarmentHex({ ...tee, colorHex:'#ff0000' })).toBe('#ff0000')
  })
})

describe('v0.6.0 · 实拍结构视觉分类与文本词典：根治毛衣误识为外套', () => {
  function makeCanvasRgba(
    size: number,
    drawPixel: (x: number, y: number) => [number, number, number] | null,
  ): Uint8ClampedArray {
    const data = new Uint8ClampedArray(size * size * 4)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4
        const px = drawPixel(x, y)
        if (px) {
          data[i] = px[0]
          data[i + 1] = px[1]
          data[i + 2] = px[2]
          data[i + 3] = 255
        } else {
          // Clean off-white studio background
          data[i] = 248
          data[i + 1] = 246
          data[i + 2] = 242
          data[i + 3] = 255
        }
      }
    }
    return data
  }

  it('实拍套头粗针圆领毛衣（带展开长袖 + 横向罗纹，无中轴门襟）准确判为 mid 毛衣而非 outer 外套', () => {
    const S = 160
    const rgba = makeCanvasRgba(S, (x, y) => {
      // Closed knit torso: x in [48..112], y in [32..118], shallow crewneck notch at top center
      const inNeckNotch = y >= 32 && y <= 38 && Math.abs(x - 80) <= 10
      const inTorso = x >= 48 && x <= 112 && y >= 32 && y <= 118 && !inNeckNotch
      // Outstretched long sleeves: y in [34..62], x in [18..48] or [112..142]
      const inSleeves = y >= 34 && y <= 62 && ((x >= 18 && x <= 48) || (x >= 112 && x <= 142))
      if (!inTorso && !inSleeves) return null
      // Horizontal knit rib micro-texture (uniform across chest, zero center vertical placket)
      const rib = (y % 2 === 0 ? 14 : -14) + ((x + y) % 3 === 0 ? 5 : -5)
      return [168 + rib, 108 + rib, 62 + rib]
    })
    const res = analyzeSilhouetteFromRgba(rgba, S, 600, 600)
    expect(res.inferredRoles).toEqual(['mid'])
    expect(res.inferredFamily).toBe('毛衣')
    expect(res.centerPlacketVerticalEdgeScore).toBeLessThan(1.2)
    expect(res.crotchSplitScore).toBeLessThan(0.15)
  })

  it('实拍深 V 翻领拉链/对襟外套（高前胸中轴竖向门襟能量 + 领口 V 缺口）准确判为 outer 外套', () => {
    const S = 160
    const rgba = makeCanvasRgba(S, (x, y) => {
      // Deep V lapel notch down to y=56 (depth ~ 24/96 = 0.25)
      const vHalf = y < 56 ? Math.round((56 - y) * 0.55) : 0
      const inNeckV = y >= 26 && y < 56 && Math.abs(x - 80) <= vHalf
      const inTorso = x >= 46 && x <= 114 && y >= 26 && y <= 122 && !inNeckV
      const inSleeves = y >= 28 && y <= 60 && ((x >= 20 && x <= 46) || (x >= 114 && x <= 140))
      if (!inTorso && !inSleeves) return null
      // Distinct vertical placket / zipper contrast along center axis x in [78..82]
      if (y >= 56 && x >= 78 && x <= 82) {
        return x === 80 ? [25, 25, 28] : [200, 198, 192]
      }
      return [52, 58, 72]
    })
    const res = analyzeSilhouetteFromRgba(rgba, S, 600, 720)
    expect(res.inferredRoles).toEqual(['outer'])
    expect(res.centerPlacketVerticalEdgeScore).toBeGreaterThanOrEqual(1.45)
    expect(res.neckNotchDepthRatio).toBeGreaterThanOrEqual(0.14)
  })

  it('实拍长款双面呢大衣/风衣（躯干长宽比 >= 1.68）准确判为 outer 长款外套', () => {
    const S = 160
    const rgba = makeCanvasRgba(S, (x, y) => {
      const inTorso = x >= 52 && x <= 108 && y >= 14 && y <= 146
      const inSleeves = y >= 18 && y <= 50 && ((x >= 28 && x <= 52) || (x >= 108 && x <= 132))
      if (!inTorso && !inSleeves) return null
      return [75, 78, 84]
    })
    const res = analyzeSilhouetteFromRgba(rgba, S, 600, 800)
    expect(res.inferredRoles).toEqual(['outer'])
    expect(res.torsoLengthRatio).toBeGreaterThanOrEqual(1.68)
  })

  it('实拍衣架垂挂偏长套头毛衣（躯干长宽比约 1.52，闭合无门襟/无深V）仍稳定判为 mid 套头毛衣而非外套', () => {
    const S = 160
    // Torso width = 62px (x in [49..110]), height = 94px (y in [28..121]) -> 94/62 = 1.52 on square image
    const rgba = makeCanvasRgba(S, (x, y) => {
      const inNeckNotch = y >= 28 && y <= 33 && Math.abs(x - 80) <= 9
      const inTorso = x >= 49 && x <= 110 && y >= 28 && y <= 121 && !inNeckNotch
      const inSleeves = y >= 30 && y <= 70 && ((x >= 26 && x <= 49) || (x >= 110 && x <= 134))
      if (!inTorso && !inSleeves) return null
      const rib = y % 2 === 0 ? 10 : -10
      return [178 + rib, 145 + rib, 112 + rib]
    })
    const res = analyzeSilhouetteFromRgba(rgba, S, 640, 640)
    expect(res.torsoLengthRatio).toBeGreaterThanOrEqual(1.45)
    expect(res.torsoLengthRatio).toBeLessThan(1.68)
    expect(res.inferredRoles).toEqual(['mid'])
    expect(res.inferredFamily).toBe('毛衣')
    expect(res.inferredGarmentName).toContain('毛衣')
  })

  it('实拍长裤（下半部双腿中轴镂空）准确判为 bottom/pants，半身裙判为 bottom/skirt', () => {
    const S = 160
    const pantsRgba = makeCanvasRgba(S, (x, y) => {
      if (y < 18 || y > 145) return null
      if (y <= 56) return x >= 48 && x <= 112 ? [45, 65, 95] : null
      // Two separate legs with clean center background split
      return (x >= 48 && x <= 74) || (x >= 86 && x <= 112) ? [45, 65, 95] : null
    })
    const pantsRes = analyzeSilhouetteFromRgba(pantsRgba, S, 600, 800)
    expect(pantsRes.inferredRoles).toEqual(['bottom'])
    expect(pantsRes.inferredBottomSubType).toBe('pants')
    expect(pantsRes.crotchSplitScore).toBeGreaterThanOrEqual(0.42)

    const skirtRgba = makeCanvasRgba(S, (x, y) => {
      if (y < 24 || y > 136) return null
      const progress = (y - 24) / (136 - 24)
      const halfW = Math.round(20 + progress * 34)
      return Math.abs(x - 80) <= halfW ? [130, 42, 62] : null
    })
    const skirtRes = analyzeSilhouetteFromRgba(skirtRgba, S, 600, 750)
    expect(skirtRes.inferredRoles).toEqual(['bottom'])
    expect(skirtRes.inferredBottomSubType).toBe('skirt')
  })

  it('文本解析 titleParser 锁定毛衣/羊毛衫/套头针织为 mid、开衫为两穿 [mid,outer]、大衣/西装为 outer', () => {
    const midCases = [
      '秋冬外穿加厚毛衣',
      '宽松粗针羊毛衫',
      '重磅套头针织',
      '焦糖色麻花毛衣',
      '打底毛衣 燕麦色',
      '复古绞花毛衣',
      '可外穿加厚羊绒衫',
      '灰色重磅连帽卫衣',
    ]
    for (const title of midCases) {
      const g = parseEcommerceTitle(title).garment
      expect(g.roles, `${title} 必须锁定 mid 而非 outer`).toEqual(['mid'])
    }

    expect(parseEcommerceTitle('薄打底针织衫 白色').garment.roles).toEqual(['inner'])

    for (const cardTitle of ['燕麦色V领针织开衫', '拉链开衫 灰色', '外套式开衫 驼色', '毛衣外套 宽松']) {
      expect(parseEcommerceTitle(cardTitle).garment.roles, `${cardTitle} 应为两穿开衫`).toEqual(['mid', 'outer'])
    }

    for (const outTitle of ['炭灰双面呢大衣', '黑色正肩羊毛西装', '极寒加厚鹅绒服', '牛仔夹克外套', '防风冲锋衣']) {
      expect(parseEcommerceTitle(outTitle).garment.roles, `${outTitle} 应为 outer`).toEqual(['outer'])
    }

    // 切换品类后 2.5D 插画版型必须跟随 roles / bottomSubType / family 立即切换，不被旧标题残词绑架
    const switchedToSweater = {
      name: '实拍开合外套',
      family: '毛衣',
      roles: ['mid'] as const,
      length: 'regular' as const,
      fit: 'regular' as const,
      thickness: 'medium' as const,
    }
    expect(inferGarmentArchetype(switchedToSweater)).toBe('knit_crew')

    expect(
      inferGarmentArchetype({
        name: '温柔风针织开衫',
        family: '毛衣',
        roles: ['mid'] as const,
        length: 'regular' as const,
        fit: 'regular' as const,
        thickness: 'medium' as const,
      }),
    ).toBe('knit_crew')

    expect(
      inferGarmentArchetype({
        name: '酒红百褶半身裙',
        family: '长裤',
        roles: ['bottom'] as const,
        bottomSubType: 'pants' as const,
        length: 'long' as const,
        fit: 'regular' as const,
        thickness: 'medium' as const,
      }),
    ).toBe('straight_pants')

    expect(
      inferGarmentArchetype({
        name: '米白西装短裤',
        family: '半身裙',
        roles: ['bottom'] as const,
        bottomSubType: 'skirt' as const,
        length: 'mid_long' as const,
        fit: 'regular' as const,
        thickness: 'thin' as const,
      }),
    ).toBe('skirt')
  })
})

describe('v0.6.0 · 端侧跨语言兼容模型边界、顺序无关性与硬红线零违规回归', () => {
  it('scoreLearnedOutfitCompatibility 严格有界、输入顺序无关且在兼容中文搭配上输出有效分值', () => {
    const [sh01, , , , , sh06, sh07, sh08, , , sh11] = sh.wardrobe
    const outfit = [sh.sampleCandidate, sh07, sh11]
    const s1 = scoreLearnedOutfitCompatibility(outfit)
    const s2 = scoreLearnedOutfitCompatibility([sh11, sh07, sh.sampleCandidate])
    expect(s1).toBeGreaterThan(0)
    expect(s1).toBeLessThan(1)
    expect(Math.abs(s1 - s2)).toBeLessThan(1e-6)

    // 确认 scoreOutfitCompatibility 已暴露 learned 字段且保持物理硬阻断与颜色红线
    const res = scoreOutfitCompatibility([sh01, sh06, sh08], getCityProfile('上海'), 'winter-commute', sh.constraints)
    expect(res.breakdown.learned).toBeGreaterThan(0)
    expect(res.breakdown.learned).toBeLessThan(1)
  })

  it('端侧学习兼容头绝不虚增全年适穿天数，重复单品与禁穿/黑名单仍严格拦截', () => {
    // 1. 同款重复单品：newlyCoveredDays 严格为 0 且判 NO_BUY
    const dupBlazer = { ...sh.wardrobe[5], id: 'dup-v06-blazer' }
    const dupRes = evaluateCandidate(sh.wardrobe, dupBlazer, sh.constraints)
    expect(dupRes.incrementLedger.newlyCoveredDays).toBe(0)
    expect(dupRes.verdict.verdict).toBe('NO_BUY')

    // 2. 仅裙装偏好下，绝不混入任何裤装
    const skirtsEval = evaluateCandidate(sh.wardrobe, sh.sampleCandidate, {
      ...sh.constraints,
      bottomPreference: 'skirts_only',
    })
    const skirtsLooks = generateWardrobeLooks(
      sh.wardrobe,
      skirtsEval.cityProfile,
      { ...sh.constraints, bottomPreference: 'skirts_only' } as typeof sh.constraints,
      undefined,
      sh.sampleCandidate,
    ).freshLooks
    expect(skirtsLooks.every((l) => !l.ids.some((id) => ['sh08', 'sh10', 'sh11'].includes(id)))).toBe(true)

    // 3. 已确认 GB/T 1335 修身外套塞重磅卫衣仍 100% 硬阻断
    const slimBlazer = bj.wardrobe.find((g) => g.id === 'bj06')!
    const heavyHoodie = bj.wardrobe.find((g) => g.id === 'bj04')!
    const bjPants = bj.wardrobe.find((g) => g.id === 'bj08')!
    const blocked = scoreOutfitCompatibility([heavyHoodie, slimBlazer, bjPants], getCityProfile('北京'), 'winter-outdoor', bj.constraints)
    expect(blocked.fit.kind).toBe('block')
  })

  it('v0.6.1 中英时尚词根桥接在中文衣橱标题上稳定激活细粒度词元，且 Int8 权重严格 < 200 KB', () => {
    const tokens1 = extractCanonicalFashionTokens('燕麦色高领羊绒毛衣', '毛衣')
    expect(tokens1).toContain('cashmere')
    expect(tokens1).toContain('turtleneck')
    expect(tokens1).toContain('sweater')
    expect(tokens1).toContain('knit')

    const tokens2 = extractCanonicalFashionTokens('深灰双面呢长款大衣配直筒牛仔裤', '大衣')
    expect(tokens2).toContain('wool')
    expect(tokens2).toContain('coat')
    expect(tokens2).toContain('straight')
    expect(tokens2).toContain('denim')
    expect(tokens2).toContain('jeans')

    expect(LEARNED_WEIGHTS_META.vocabSize).toBe(1280)
    expect(LEARNED_WEIGHTS_META.quantization).toBe('symmetric-int8-per-channel')
    expect(LEARNED_WEIGHTS_META.rawTotalBytes).toBeLessThan(120 * 1024)
  })
})

describe('v0.7.0 · 极简按需录衣实时联动与少量旧衣诚实核验', () => {
  it('军绿色纯色长裤保留军绿色值，录衣弹窗只高亮自定义，快捷色盘最接近橄榄绿', () => {
    const title = '军绿色纯色长裤'
    const draft = inferMinimalDraftFromTitle(title)!
    const initial = parseEcommerceTitle(title).garment
    expect(draft.color).toBe('olive_khaki')
    expect(draft.colorHex).toBe(COLOR_WORDS.olive_khaki.军绿)
    expect(getGarmentColorLabel(initial)).toBe('军绿')
    for (const hex of [draft.colorHex, '#4B5320', '#556B2F']) {
      expect(findActiveQuickSwatchIndex(draft.color, hex, 'custom')).toBe(-1)
      expect(QUICK_COLOR_SWATCHES[findActiveQuickSwatchIndex(draft.color, hex)].label).toBe('橄榄绿')
    }
    const html = renderToStaticMarkup(createElement(GarmentModal, {
      initial, onClose: () => {}, onSave: async () => {},
    }))
    const palette = html.slice(html.indexOf('颜色（当前'), html.indexOf('自定义取色'))
    expect(palette).toContain('军绿')
    expect(palette).toContain('卡其')
    expect(palette).not.toContain('aria-pressed="true"')
    expect(palette).toContain('mw-custom-color-chip is-active')
  })

  it('精确色值不区分大小写，缺色值时按色系代表色寻找最近色票', () => {
    QUICK_COLOR_SWATCHES.forEach(({ hex }, i) => {
      expect(findActiveQuickSwatchIndex('gray', hex.toLowerCase(), 'custom')).toBe(i)
      expect(findActiveQuickSwatchIndex('gray', hex.toUpperCase())).toBe(i)
    })
    expect(QUICK_COLOR_SWATCHES[findActiveQuickSwatchIndex('olive_khaki')].label).toBe('橄榄绿')
    expect(QUICK_COLOR_SWATCHES[findActiveQuickSwatchIndex('olive_khaki', '#C2AA7E')].label).toBe('卡其')
    expect(QUICK_COLOR_SWATCHES[findActiveQuickSwatchIndex('gray', '#434448')].label).toBe('炭灰')
    const legacy: FiveDimGarment = { ...pants, name: '长裤', color: 'gray', colorHex: undefined }
    const selection = getCustomPickerSelection(legacy, resolveGarmentHex(legacy))
    expect(selection.customColor).toBe(false)
    expect(QUICK_COLOR_SWATCHES[selection.activeSwatch].label).toBe('浅灰')
    const named: FiveDimGarment = { ...legacy, name: '军绿长裤', color: 'olive_khaki' }
    expect(getCustomPickerSelection(named, resolveGarmentHex(named))).toEqual({ activeSwatch: -1, customColor: true })
  })

  it('输入「黑色直筒裤」等常见中文衣名时 0 手动点击自动同步品类与色票', () => {
    const blackPants = inferMinimalDraftFromTitle('黑色直筒裤')!
    expect(blackPants.hasCategorySignal).toBe(true)
    expect(blackPants.categoryId).toBe('pants')
    expect(blackPants.roles).toEqual(['bottom'])
    expect(blackPants.bottomSubType).toBe('pants')
    expect(blackPants.hasColorSignal).toBe(true)
    expect(blackPants.color).toBe('black')
    expect(blackPants.colorHex?.toUpperCase()).toBe('#1B1B20')

    const oxford = inferMinimalDraftFromTitle('浅蓝牛津纺衬衫')!
    expect(oxford.categoryId).toBe('inner')
    expect(oxford.colorHex?.toUpperCase()).toBe('#ACD2F1')

    const sweater = inferMinimalDraftFromTitle('米白羊绒高领毛衣')!
    expect(sweater.categoryId).toBe('mid')
    expect(sweater.roles).toEqual(['mid'])

    const trench = inferMinimalDraftFromTitle('卡其风衣')!
    expect(trench.categoryId).toBe('outer')

    const skirt = inferMinimalDraftFromTitle('酒红百褶裙')!
    expect(skirt.categoryId).toBe('skirt')
    expect(skirt.bottomSubType).toBe('skirt')
    expect(skirt.color).toBe('burgundy_red')
  })

  it('仅录 1 件个人旧衣（黑色直筒裤）搭配待购毛衣时产出真实可搭套组且不武断判 NO_BUY', () => {
    const personalPants: FiveDimGarment = {
      id: 'personal_black_pants',
      family: '长裤',
      name: '黑色直筒裤',
      roles: ['bottom'],
      bottomSubType: 'pants',
      color: 'black',
      colorHex: '#222428',
      length: 'long',
      fit: 'regular',
      texture: 'balanced',
      thickness: 'medium',
      confidence: { color: 1, length: 1, fit: 1, texture: 1, thickness: 1 },
      source: 'confirmed',
    }
    const res = evaluateCandidate([personalPants], sh.sampleCandidate, sh.constraints)
    expect(res.incrementLedger.qualifiedOutfitCount).toBeGreaterThanOrEqual(1)
    expect(res.incrementLedger.qualifiedPartnerIds).toContain('personal_black_pants')
    expect(res.verdict.verdict).not.toBe('NO_BUY')
  })

  it('离线图像压缩路径均显式禁用外网 CDN WebWorker（useWebWorker: false）', async () => {
    const { readFileSync } = await import('node:fs')
    const gmSrc = readFileSync('src/services/garmentModeling.ts', 'utf8')
    const icSrc = readFileSync('src/services/imageCompressor.ts', 'utf8')
    expect(gmSrc).toContain('useWebWorker: false')
    expect(gmSrc).not.toContain('useWebWorker: true')
    expect(icSrc).toContain('useWebWorker: false')
    expect(icSrc).not.toContain('useWebWorker: true')
  })

  it('modelGarmentFromPhoto 遇到空文件或非图像文件严格抛错，绝不静默伪造默认衣物', async () => {
    const emptyFile = new File([], 'empty.png', { type: 'image/png' })
    await expect(modelGarmentFromPhoto(emptyFile)).rejects.toThrow()

    const badTextFile = new File(['not-an-image'], 'fake.txt', { type: 'text/plain' })
    await expect(modelGarmentFromPhoto(badTextFile)).rejects.toThrow()
  })
})

describe('v0.8.0 · 纹样识别与保守不强猜、身高无重叠区间、中国日常审美软排序与新旧同源画廊', () => {
  it('标题纹样解析仅在明确关键词命中时赋予条纹/格纹/印花，未知标题保守默认 solid 且标记 patternEstimated', () => {
    const stripe = parseEcommerceTitle('藏青海魂条纹针织衫').garment
    expect(resolveGarmentPattern(stripe)).toBe('stripe')
    expect(isGarmentPatternEstimated(stripe)).toBe(false)

    const check = parseEcommerceTitle('复古千鸟格羊毛西装外套').garment
    expect(resolveGarmentPattern(check)).toBe('check')
    expect(isGarmentPatternEstimated(check)).toBe(false)

    const print = parseEcommerceTitle('法式碎花雪纺半身裙').garment
    expect(resolveGarmentPattern(print)).toBe('print')
    expect(isGarmentPatternEstimated(print)).toBe(false)

    // Ambiguous / plain titles MUST conservatively default to solid + patternEstimated=true
    for (const title of ['浅蓝牛津纺衬衫', '焦糖色粗针短款厚毛衣', '黑色直筒裤', '高级感氛围外套', '图案未知的衬衫', '花纹不详']) {
      const g = parseEcommerceTitle(title).garment
      expect(resolveGarmentPattern(g), title).toBe('solid')
      expect(isGarmentPatternEstimated(g), title).toBe(true)
    }

    // Manual override locks patternEstimated = false & patternConfidence = 1
    const confirmed = withGarmentPattern(parseEcommerceTitle('浅蓝牛津纺衬衫').garment, 'stripe', true)
    expect(resolveGarmentPattern(confirmed)).toBe('stripe')
    expect(isGarmentPatternEstimated(confirmed)).toBe(false)
    expect(confirmed.patternConfidence).toBe(1)
    expect(detectPatternFromTitle('纯色基础白T').patternEstimated).toBe(false)
    expect(detectPatternFromTitle('无印花白T')).toMatchObject({ pattern: 'solid', patternEstimated: false })
  })

  it('Canvas 离屏几何纹样初判精准识别纯色/条纹/格纹且单图耗时远低于 25 ms，弱信号保守归 solid', () => {
    const size = 160
    const mask = new Uint8Array(size * size)
    const bounds = { minX: 25, maxX: 135, minY: 20, maxY: 140 }
    for (let y = bounds.minY; y <= bounds.maxY; y++) {
      for (let x = bounds.minX; x <= bounds.maxX; x++) {
        mask[y * size + x] = 1
      }
    }

    const makeBuffer = (pixelFn: (x: number, y: number) => [number, number, number]) => {
      const buf = new Uint8ClampedArray(size * size * 4)
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const i = (y * size + x) * 4
          const [r, g, b] = mask[y * size + x] ? pixelFn(x, y) : [248, 246, 242]
          buf[i] = r
          buf[i + 1] = g
          buf[i + 2] = b
          buf[i + 3] = 255
        }
      }
      return buf
    }

    // Solid with mild smooth shading -> conservatively solid + patternEstimated=true
    const solidBuf = makeBuffer((x, y) => [
      120 + Math.round((x - 80) * 0.1),
      130 + Math.round((y - 80) * 0.08),
      150,
    ])
    const solidRes = detectGarmentPatternFromCanvas(solidBuf, mask, size, bounds)
    expect(solidRes.pattern).toBe('solid')
    expect(solidRes.patternEstimated).toBe(true)
    expect(solidRes.patternDetectMs).toBeLessThan(25)

    // Horizontal Breton stripes -> stripe
    const stripeBuf = makeBuffer((_x, y) => (Math.floor(y / 6) % 2 === 0 ? [30, 45, 72] : [235, 232, 224]))
    const stripeRes = detectGarmentPatternFromCanvas(stripeBuf, mask, size, bounds)
    expect(stripeRes.pattern).toBe('stripe')
    expect(stripeRes.patternEstimated).toBe(false)
    expect(stripeRes.patternDetectMs).toBeLessThan(25)

    // Orthogonal check plaid -> check
    const checkBuf = makeBuffer((x, y) => {
      const hBand = Math.floor(y / 8) % 2 === 0
      const vBand = Math.floor(x / 8) % 2 === 0
      if (hBand && vBand) return [40, 42, 48]
      if (hBand || vBand) return [130, 128, 124]
      return [230, 226, 216]
    })
    const checkRes = detectGarmentPatternFromCanvas(checkBuf, mask, size, bounds)
    expect(checkRes.pattern).toBe('check')
    expect(checkRes.patternEstimated).toBe(false)
    expect(checkRes.patternDetectMs).toBeLessThan(25)
  })

  it('身高档位对齐国标 GB/T 1335 严格无重叠（≤157 / 158–167 / 168–177 / ≥178），零主观标签，默认未设置可跳过', () => {
    expect(HEIGHT_BAND_OPTIONS[0].id).toBe('unset')
    expect(SHAPE_FOCUS_OPTIONS[0].id).toBe('unset')
    const numericBands = HEIGHT_BAND_OPTIONS.filter((o) => o.id !== 'unset')
    expect(numericBands.map((b) => b.id)).toEqual(['lte_157', '158_167', '168_177', 'gte_178'])
    for (const opt of HEIGHT_BAND_OPTIONS) {
      expect(opt.labelZh).not.toMatch(/小个子|矮|大个|高个/)
    }
    for (let i = 1; i < numericBands.length; i++) {
      const prevMax = numericBands[i - 1].maxCm!
      const curMin = numericBands[i].minCm!
      expect(curMin).toBeGreaterThan(prevMax)
    }
  })

  it('铁律校验：切换风格胶囊、身高/身形或纹样标签前后，合格搭配集合与 newlyCoveredDays 100% 不变，仅改变软排序顺序', () => {
    const baselineEval = evaluateCandidate(sh.wardrobe, sh.sampleCandidate, sh.constraints)
    const baselineRank = rankAnchoredOutfits(sh.sampleCandidate, sh.wardrobe, {
      constraints: sh.constraints,
    })

    // Exact consistency between evaluateCandidate ledger and rankAnchoredOutfits
    expect(baselineRank.totalQualifiedCount).toBe(baselineEval.incrementLedger.qualifiedOutfitCount)
    expect(baselineRank.qualifiedPartnerIds).toEqual(
      [...baselineEval.incrementLedger.qualifiedPartnerIds].sort(),
    )

    // 1. Sweep all 7 Style Capsules
    for (const style of STYLE_CAPSULES) {
      const c = { ...sh.constraints, styleId: style.id }
      const ev = evaluateCandidate(sh.wardrobe, sh.sampleCandidate, c)
      const rk = rankAnchoredOutfits(sh.sampleCandidate, sh.wardrobe, { constraints: c })
      expect(ev.incrementLedger.newlyCoveredDays, style.id).toBe(
        baselineEval.incrementLedger.newlyCoveredDays,
      )
      expect(ev.incrementLedger.qualifiedOutfitCount, style.id).toBe(
        baselineEval.incrementLedger.qualifiedOutfitCount,
      )
      expect([...ev.incrementLedger.qualifiedPartnerIds].sort(), style.id).toEqual(
        baselineRank.qualifiedPartnerIds,
      )
      expect(rk.totalQualifiedCount, style.id).toBe(baselineRank.totalQualifiedCount)
      expect(rk.outfits.map((o) => o.key).sort(), style.id).toEqual(
        baselineRank.outfits.map((o) => o.key).sort(),
      )
    }

    // 2. Sweep all 5 Height Bands & all 4 Shape Focuses (NEVER bans any outfit!)
    const heightBands: readonly HeightBand[] = ['unset', 'under_160', '160_167', '168_175', '176_plus']
    const shapeFocuses: readonly ShapeFocus[] = ['unset', 'hip_thigh', 'shoulder_back', 'waist_belly']
    for (const hb of heightBands) {
      for (const sf of shapeFocuses) {
        const c = { ...sh.constraints, heightBand: hb, shapeFocus: sf }
        const ev = evaluateCandidate(sh.wardrobe, sh.sampleCandidate, c)
        const rk = rankAnchoredOutfits(sh.sampleCandidate, sh.wardrobe, { constraints: c })
        expect(ev.incrementLedger.newlyCoveredDays, `${hb}/${sf}`).toBe(
          baselineEval.incrementLedger.newlyCoveredDays,
        )
        expect(ev.incrementLedger.qualifiedOutfitCount, `${hb}/${sf}`).toBe(
          baselineEval.incrementLedger.qualifiedOutfitCount,
        )
        expect(rk.totalQualifiedCount, `${hb}/${sf}`).toBe(baselineRank.totalQualifiedCount)
        expect(rk.outfits.map((o) => o.key).sort(), `${hb}/${sf}`).toEqual(
          baselineRank.outfits.map((o) => o.key).sort(),
        )
      }
    }

    // 3. Sweep all 4 Garment Patterns on candidate
    const patterns: readonly GarmentPattern[] = ['solid', 'stripe', 'check', 'print']
    for (const pat of patterns) {
      const tagged = withGarmentPattern(sh.sampleCandidate, pat, true)
      const ev = evaluateCandidate(sh.wardrobe, tagged, sh.constraints)
      const rk = rankAnchoredOutfits(tagged, sh.wardrobe, { constraints: sh.constraints })
      expect(ev.incrementLedger.newlyCoveredDays, pat).toBe(
        baselineEval.incrementLedger.newlyCoveredDays,
      )
      expect(ev.incrementLedger.qualifiedOutfitCount, pat).toBe(
        baselineEval.incrementLedger.qualifiedOutfitCount,
      )
      expect(rk.totalQualifiedCount, pat).toBe(baselineRank.totalQualifiedCount)
    }

    // 4. Verify soft aesthetic laws genuinely differentiate ranking scores
    const solidTop = withGarmentPattern(tee, 'solid', true)
    const stripeTop = withGarmentPattern(tee, 'stripe', true)
    const checkBottom = withGarmentPattern(pants, 'check', true)
    const solidBottom = withGarmentPattern(pants, 'solid', true)
    const balancedScore = scoreChineseEverydayAesthetics([stripeTop, solidBottom])
    const clashScore = scoreChineseEverydayAesthetics([stripeTop, checkBottom])
    expect(balancedScore.patternBalance).toBeGreaterThan(clashScore.patternBalance)
    expect(balancedScore.total).toBeGreaterThan(clashScore.total)

    // < 160 cm soft-favors cropped top + long pants over double-long-loose without banning it
    const croppedShortCombo = scoreChineseEverydayAesthetics([solidTop, { ...solidBottom, length: 'long' }], {
      heightBand: 'under_160',
    })
    const doubleLongLooseCombo = scoreChineseEverydayAesthetics(
      [
        { ...solidTop, length: 'long', fit: 'relaxed' },
        { ...solidBottom, length: 'long', fit: 'relaxed' },
      ],
      { heightBand: 'under_160' },
    )
    expect(croppedShortCombo.bodyProportion).toBeGreaterThan(doubleLongLooseCombo.bodyProportion)
    expect(doubleLongLooseCombo.gentleTipZh).toContain('压身高')
  })

  it('新配旧与旧配旧 100% 同源无自搭无重复，且准确覆盖 0/1/2/3/12+ 套五种边界不凑数', () => {
    // Old-clothes mutual pairing: pick owned item from sh.wardrobe directly
    const ownedBlazer = sh.wardrobe.find((g) => g.id === 'sh06')!
    const ownedRank = rankAnchoredOutfits(ownedBlazer, sh.wardrobe, {
      constraints: sh.constraints,
    })
    expect(ownedRank.totalQualifiedCount).toBeGreaterThanOrEqual(12)
    const keySet = new Set<string>()
    for (const o of ownedRank.outfits) {
      expect(o.itemIds).toContain(ownedBlazer.id)
      expect(new Set(o.itemIds).size).toBe(o.itemIds.length)
      expect(o.itemIds.filter((id) => id === ownedBlazer.id)).toHaveLength(1)
      expect(keySet.has(o.key)).toBe(false)
      keySet.add(o.key)
    }

    // 0-outfit boundary (empty wardrobe -> 0, NEVER padded!)
    const zero = rankAnchoredOutfits(sh.sampleCandidate, [], { constraints: sh.constraints })
    expect(zero.totalQualifiedCount).toBe(0)
    expect(zero.outfits).toHaveLength(0)

    // 1-outfit boundary (1 compatible bottom -> exact 1)
    const bottomA = sh.wardrobe.find((g) => g.id === 'sh08')!
    const bottomB = sh.wardrobe.find((g) => g.id === 'sh11')!
    const bottomC = sh.wardrobe.find((g) => g.id === 'sh09')!
    const one = rankAnchoredOutfits(sh.sampleCandidate, [bottomA], { constraints: sh.constraints })
    expect(one.totalQualifiedCount).toBe(1)
    expect(one.outfits).toHaveLength(1)

    // 2-outfit boundary (2 compatible bottoms -> exact 2, NEVER padded to 3!)
    const two = rankAnchoredOutfits(sh.sampleCandidate, [bottomA, bottomB], {
      constraints: sh.constraints,
    })
    expect(two.totalQualifiedCount).toBe(2)
    expect(two.outfits).toHaveLength(2)

    // 3-outfit boundary (3 compatible bottoms -> exact 3)
    const three = rankAnchoredOutfits(sh.sampleCandidate, [bottomA, bottomB, bottomC], {
      constraints: sh.constraints,
    })
    expect(three.totalQualifiedCount).toBe(3)
    expect(three.outfits).toHaveLength(3)

    // 12+ outfit boundary (full wardrobe -> > 12 deduplicated qualified outfits)
    const many = rankAnchoredOutfits(sh.sampleCandidate, sh.wardrobe, {
      constraints: sh.constraints,
    })
    expect(many.totalQualifiedCount).toBeGreaterThanOrEqual(12)
  })

  it('2.5D 图鉴覆盖 18 款 4 品类且未手改版型厚度保留估算置信度 (< 1)；双城时间轴全年严格守恒 365 天', () => {
    expect(WARDROBE_CATALOG_STAPLES.length).toBeGreaterThanOrEqual(16)
    expect(new Set(WARDROBE_CATALOG_STAPLES.map((t) => t.group)).size).toBe(4)
    const draft = buildGarmentFromCatalogSelection(WARDROBE_CATALOG_STAPLES[0], {
      pattern: 'stripe',
      patternConfirmed: true,
    })
    expect(draft.pattern).toBe('stripe')
    expect(draft.patternEstimated).toBe(false)
    expect(draft.confidence.fit).toBeLessThan(1)
    expect(draft.confidence.thickness).toBeLessThan(1)

    // Migratory dual-city exact 365-day conservation
    for (const days of [10, 30, 90]) {
      const prof = buildCompositeClimateProfile('上海', [{ city: '哈尔滨', season: 'winter', days }])
      const sumDays = prof.cells.reduce((s, c) => s + c.days, 0)
      const hrbDays = prof.cells.filter((c) => c.city === '哈尔滨').reduce((s, c) => s + c.days, 0)
      const shDays = prof.cells.filter((c) => c.city === '上海').reduce((s, c) => s + c.days, 0)
      expect(sumDays).toBe(365)
      expect(hrbDays).toBe(days)
      expect(shDays).toBe(365 - days)
    }
  })

  it('v0.8.0 Round-2 回归 1：缺必要互补衣物（0 套）时仅单穿待购衣、不误报整套舒适，且窄屏按钮不竖排', async () => {
    const skirtTpl = WARDROBE_CATALOG_STAPLES.find((t) => t.templateId === 'c18')!
    const onlySkirt = buildGarmentFromCatalogSelection(skirtTpl)
    const polarDown: FiveDimGarment = {
      id: 'cand_polar_down_699',
      family: 'down_jacket',
      name: '极寒加厚长款鹅绒服',
      roles: ['outer'],
      color: 'black',
      colorHex: '#222428',
      length: 'long',
      fit: 'relaxed',
      texture: 'smooth',
      thickness: 'thick',
      clo: 1.8,
      confidence: { color: 0.95, length: 0.92, fit: 0.9, texture: 0.92, thickness: 0.95 },
      source: 'confirmed',
      priceCny: 699,
    }
    const ev = evaluateCandidate([onlySkirt], polarDown, sh.constraints)
    expect(ev.incrementLedger.wardrobeCompleteness).toBe('missing_top')
    expect(ev.incrementLedger.qualifiedOutfitCount).toBe(0)

    const soloLayers = resolveStageLayers([polarDown])
    expect(soloLayers.outer?.id).toBe(polarDown.id)
    expect(soloLayers.bottom).toBeNull()
    expect(soloLayers.inner).toBeNull()
    expect(soloLayers.mid).toBeNull()

    expect(
      resolveIncompleteThermalPrompt({
        layers: soloLayers,
        candidate: polarDown,
        stagePreviewMode: 'candidate',
        qualifiedOutfitCount: ev.incrementLedger.qualifiedOutfitCount,
        wardrobeCompleteness: ev.incrementLedger.wardrobeCompleteness,
      }),
    ).toBe('还缺上衣，暂不能判断整套冷暖')

    // Missing bottom case
    const topOnly = buildGarmentFromCatalogSelection(WARDROBE_CATALOG_STAPLES[0])
    const evMissingBottom = evaluateCandidate([topOnly], polarDown, sh.constraints)
    expect(evMissingBottom.incrementLedger.wardrobeCompleteness).toBe('missing_bottom')
    expect(
      resolveIncompleteThermalPrompt({
        layers: resolveStageLayers([polarDown]),
        candidate: polarDown,
        stagePreviewMode: 'candidate',
        qualifiedOutfitCount: evMissingBottom.incrementLedger.qualifiedOutfitCount,
        wardrobeCompleteness: evMissingBottom.incrementLedger.wardrobeCompleteness,
      }),
    ).toBe('还缺下装，暂不能判断整套冷暖')

    // Complete 2-piece outfit (sweater + skirt) returns null so normal thermal evaluation renders
    const completeLayers = resolveStageLayers([sh.sampleCandidate, onlySkirt])
    expect(
      resolveIncompleteThermalPrompt({
        layers: completeLayers,
        candidate: sh.sampleCandidate,
        stagePreviewMode: 'candidate',
        qualifiedOutfitCount: 1,
        wardrobeCompleteness: 'missing_top',
      }),
    ).toBeNull()

    const { readFileSync } = await import('node:fs')
    const css = readFileSync('src/index.css', 'utf8')
    expect(css).toMatch(/\.mw-verdict-actions\s*\{[^}]*flex-wrap:\s*wrap/)
    expect(css).toMatch(/\.mw-verdict-actions\s+\.mw-btn\s*\{[^}]*white-space:\s*nowrap[^}]*flex-shrink:\s*0/)
  })

  it('v0.8.0 Round-2 回归 2：18 款图鉴名称/入库类型/2.5D 廓形 100% 对齐，改色改纹样自动同步款名且保留手写名', () => {
    expect(WARDROBE_CATALOG_STAPLES).toHaveLength(18)
    const expectedArchetypes: Record<string, { family: string; archetype: string }> = {
      c01: { family: 'T恤', archetype: 'tee' },
      c02: { family: '长袖打底衫', archetype: 'long_sleeve' },
      c03: { family: '衬衫', archetype: 'shirt' },
      c04: { family: '长袖衫', archetype: 'long_sleeve' },
      c05: { family: '毛衣', archetype: 'knit_crew' },
      c06: { family: '卫衣', archetype: 'hoodie' },
      c07: { family: '开衫', archetype: 'cardigan' },
      c08: { family: '高领针织', archetype: 'turtleneck' },
      c09: { family: '西装', archetype: 'blazer' },
      c10: { family: '风衣', archetype: 'trench' },
      c11: { family: '大衣', archetype: 'trench' },
      c12: { family: '夹克', archetype: 'jacket' },
      c13: { family: '羽绒服', archetype: 'puffer' },
      c14: { family: '牛仔裤', archetype: 'straight_pants' },
      c15: { family: '长裤', archetype: 'wide_pants' },
      c16: { family: '休闲裤', archetype: 'straight_pants' },
      c17: { family: '百褶裙', archetype: 'pleated_skirt' },
      c18: { family: '直筒裙', archetype: 'straight_skirt' },
    }
    for (const tpl of WARDROBE_CATALOG_STAPLES) {
      const g = buildGarmentFromCatalogSelection(tpl)
      const exp = expectedArchetypes[tpl.templateId]
      expect(exp, tpl.templateId).toBeDefined()
      expect(g.family, tpl.name).toBe(exp.family)
      expect(inferGarmentArchetype(g), tpl.name).toBe(exp.archetype)
    }

    // Long-sleeve striped tee parsed from title also maps to long_sleeve
    const parsedLongTee = parseEcommerceTitle('藏青条纹长袖T恤').garment
    expect(parsedLongTee.family).toBe('长袖T恤')
    expect(inferGarmentArchetype(parsedLongTee)).toBe('long_sleeve')
    expect(hasLongSleeves(parsedLongTee)).toBe(true)

    // Color + pattern auto-name sync (solid omits "纯色")
    const jeansTpl = WARDROBE_CATALOG_STAPLES.find((t) => t.templateId === 'c14')!
    const pinkCheckJeans = buildGarmentFromCatalogSelection(jeansTpl, {
      color: 'pastel_soft',
      colorHex: '#E8B8C2',
      pattern: 'check',
      colorConfirmed: true,
      patternConfirmed: true,
    })
    expect(pinkCheckJeans.name).toBe('柔粉格纹直筒裤')
    expect(pinkCheckJeans.autoNameBase).toBe('直筒裤')

    const pinkSolidJeans = buildGarmentFromCatalogSelection(jeansTpl, {
      color: 'pastel_soft',
      colorHex: '#E8B8C2',
      pattern: 'solid',
      colorConfirmed: true,
      patternConfirmed: true,
    })
    expect(pinkSolidJeans.name).toBe('柔粉直筒裤')
    expect(pinkSolidJeans.name).not.toContain('纯色')

    // Straight skirt switched to solid preserves color prefix without "纯色"
    const skirtTpl = WARDROBE_CATALOG_STAPLES.find((t) => t.templateId === 'c18')!
    const solidSkirt = buildGarmentFromCatalogSelection(skirtTpl, {
      pattern: 'solid',
      patternConfirmed: true,
    })
    expect(solidSkirt.name).toBe('深灰直筒裙')

    // Auto-base recognizer distinguishes auto-generated names from user custom names
    expect(extractCatalogAutoBase('牛仔蓝直筒裤')).toBe('直筒裤')
    expect(extractCatalogAutoBase('柔粉格纹直筒裤')).toBe('直筒裤')
    expect(extractCatalogAutoBase('妈妈织的红毛衣')).toBeNull()
    expect(extractCatalogAutoBase('重磅加绒宽松连帽卫衣')).toBeNull()
    expect(formatAutoGarmentName('直筒裤', '柔粉', 'solid')).toBe('柔粉直筒裤')

    // v0.8.1 Unified Anatomical Rig geometry & white-garment contour clarity invariants
    const croppedJacketHem = computeTopHemY({ length: 'cropped' }, 'jacket')
    const regularTeeHem = computeTopHemY({ length: 'regular' }, 'tee')
    expect(croppedJacketHem).toBeGreaterThanOrEqual(RIG_WAIST_Y + 8)
    expect(regularTeeHem).toBeGreaterThanOrEqual(RIG_WAIST_Y + 10)
    expect(Math.min(croppedJacketHem - 5, 138)).toBeLessThan(croppedJacketHem)
    const whitePal = buildOklchShadingPalette('#FAFAF7')
    expect(whitePal.isVeryLight).toBe(true)
    expect(whitePal.stitch).toBe('#9E9588')
  })

  it('v0.8.0 Round-2 回归 3：旧衣互搭点选搭配卡复用滚屏锚点且不重置展开列表，报告仅展示当前数据', async () => {
    const { readFileSync } = await import('node:fs')
    const wardrobeTabSrc = readFileSync('src/components/WardrobeTab.tsx', 'utf8')
    const gallerySrc = readFileSync('src/components/OutfitRecommendationGallery.tsx', 'utf8')
    const benchmarkSrc = readFileSync('src/components/BenchmarkTab.tsx', 'utf8')
    expect(wardrobeTabSrc).toContain('id="mw-closet-pairing-stage-anchor"')
    expect(wardrobeTabSrc).toContain("scrollStageIntoViewIfNeeded('mw-closet-pairing-stage-anchor', 'smooth')")
    // Gallery only resets visibleCount on anchorId or outfits.length — NOT on activeEquippedIds
    expect(gallerySrc).toMatch(/setVisibleCount\(INITIAL_VISIBLE\)\s*\},\s*\[anchorId,\s*outfits\.length\]\)/)
    // v0.8.1 Editorial BenchmarkTab: zero legacy v0.5 / 600-item changelog clutter
    expect(benchmarkSrc).toContain('40.91%')
    expect(benchmarkSrc).toContain('55.36%')
    expect(benchmarkSrc).toContain('60.51%')
    expect(benchmarkSrc).not.toMatch(/v0\.5|v0\.6\.0|v0\.6\.1|旧版纯手写规则|模拟补全 600|旧题组/)

    // v0.8.1 Drawer Tab 2 & Tab 3 + DualTrackTab: zero engineering jargon & plain-Chinese UX
    const topoSrc = readFileSync('src/components/HubTopologyGraph.tsx', 'utf8')
    const drawerSrc = readFileSync('src/components/ExpertDrawer.tsx', 'utf8')
    const stylePanelSrc = readFileSync('src/components/StylePreferencesPanel.tsx', 'utf8')
    const dualSrc = readFileSync('src/components/DualTrackTab.tsx', 'utf8')
    const combinedDrawerSrc = `${topoSrc}\n${drawerSrc}\n${stylePanelSrc}\n${dualSrc}`
    expect(combinedDrawerSrc).not.toMatch(
      /ΔU|守恒分摊|ε=|边际点亮|\bClo\b|骨架缺口|流行缺口|文案编译器|权重包|LOCAL TREND PACK COMPILER/,
    )
    expect(drawerSrc).toContain('旧衣盘活关系图')
    expect(drawerSrc).toContain('穿搭风格偏好')
    expect(drawerSrc).toContain('当前试穿这件')
    expect(drawerSrc).toContain('保暖实用补缺推荐')
    expect(drawerSrc).toContain('换种风格升级推荐')
    expect(topoSrc).toContain('救活闲置')
    expect(topoSrc).toContain('能穿出门的具体搭配')
    expect(stylePanelSrc).toContain('恢复默认百搭')
    expect(stylePanelSrc).toContain('应用偏好')
    expect(stylePanelSrc).toContain('当前使用')

    // v0.8.1 Mobile preview frame (.is-mobile-frame / @container mwapp) parity & .dockerignore audit
    const cssSrc = readFileSync('src/index.css', 'utf8')
    expect(cssSrc).toContain('container-type: inline-size;')
    expect(cssSrc).toContain('@container mwapp (max-width: 720px)')
    expect(cssSrc).toContain('.mw-app.is-mobile-frame .mw-closet-pairing-grid')
    expect(cssSrc).toContain('.mw-viewport-outer.is-mobile-preview .mw-drawer-panel')
    const dockerignore = readFileSync('.dockerignore', 'utf8')
    for (const pat of ['.git/', 'node_modules/', '.venv-train/', 'eval/', '.env', 'releases/']) {
      expect(dockerignore).toContain(pat)
    }
  })
})
