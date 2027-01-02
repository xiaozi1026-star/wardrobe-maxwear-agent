/**
 * Climate inputs and provenance are in climateAnchors.ts. GB 50176's
 * coldest/hottest-month regions inform an approximate heating and humidity
 * model, not a building-code determination. Indoor conditions, wind frequency
 * and extreme-day budgets are scenario estimates, not observed event counts.
 * A 90 / 183 / 92 calendar makes equal-length travel substitutions possible
 * even where a meteorological season is much longer or shorter.
 */
import { anchors } from './climateAnchors.ts'
import type { HeightBand, ShapeFocus, ShapeFocusId } from './garmentExtensions.ts'
import type { Cell, ChinaCityProfile, ChinaClimateZone, UserConstraints } from './types.ts'

export type SeasonKey = 'winter' | 'transition' | 'summer'
export type ExtremeScenario = 'none' | 'cold_snap' | 'strong_wind_rain' | 'heatwave'
export type WeatherMood = 'snow' | 'cold_mist' | 'breeze' | 'sun' | 'heated_indoor' | 'cool_indoor'
export interface SeasonalCityStay { city:string; season:SeasonKey; days:number }
export type BottomPreference = 'all' | 'pants_only' | 'skirts_only'
export interface PersonalConstraints extends UserConstraints {
  stays?:readonly SeasonalCityStay[]
  heatingOverride?:boolean|null
  climateProfile?:ChinaCityProfile
  styleId?:string
  bottomPreference?:BottomPreference
  pantsOnly?:boolean
  heightBand?:HeightBand
  shapeFocus?:ShapeFocus
  shapeFocuses?:readonly ShapeFocusId[]
}
export const SEASON_DAYS:Readonly<Record<SeasonKey,number>> = { winter:90, transition:183, summer:92 }

type Scene = readonly [outdoor:number, indoor:number, humidity:number, mood:WeatherMood, label:string, target:number]
type Climate = {
  winter:Scene
  transition:Scene
  summer:Scene
  winterRange:readonly [number,number]
}

// Representative commute scenarios, not live weather or station normals.
// Climate references: China Weather city profiles (see the Stage 1 log).
// Indoor temperatures, RH, exposure and comfort windows are planning priors.
// ISO 9920 is used only to combine garment insulation, not to infer comfort.
const coreScenes:Readonly<Record<string,Climate>> = {
  上海: {
    winter:[5,11,80,'cold_mist','湿冷细雨',1.53], winterRange:[1.21,1.9],
    transition:[18,21,72,'breeze','江风微凉',.91], summer:[32,25,77,'sun','闷热晴间云',.39],
  },
  杭州: {
    winter:[5,10,81,'cold_mist','湖畔湿冷',1.55], winterRange:[1.23,1.92],
    transition:[17,21,76,'breeze','春秋微雨',.94], summer:[33,25,75,'sun','晴热高湿',.38],
  },
  武汉: {
    winter:[4,10,78,'cold_mist','江面寒风',1.59], winterRange:[1.26,1.94],
    transition:[18,21,72,'breeze','江城微风',.91], summer:[34,25,74,'sun','高温闷热',.37],
  },
  北京: {
    winter:[-4,24,40,'snow','干冷北风',1.68], winterRange:[1.27,2.02],
    transition:[16,21,46,'breeze','晴朗有风',.96], summer:[31,25,65,'sun','日晒炎热',.4],
  },
  哈尔滨: {
    winter:[-18,24,68,'snow','严寒积雪',2.08], winterRange:[1.71,2.47],
    transition:[12,20,55,'breeze','冷风过境',1.12], summer:[27,24,70,'sun','晴暖有风',.48],
  },
  广州: {
    winter:[14,17,72,'breeze','温和湿凉',1.1], winterRange:[.82,1.38],
    transition:[23,24,84,'breeze','回南潮湿',.65], summer:[33,25,82,'sun','长夏湿热',.38],
  },
  深圳: {
    winter:[15,18,70,'breeze','海风微凉',1.06], winterRange:[.78,1.34],
    transition:[24,24,83,'breeze','海风潮润',.61], summer:[32,25,81,'sun','滨海湿热',.39],
  },
  成都: {
    winter:[6,10,85,'cold_mist','盆地湿冷阴雾',1.62], winterRange:[1.28,1.95],
    transition:[17,20,77,'breeze','多云微凉',.94], summer:[30,25,80,'sun','闷热多云',.41],
  },
  昆明: {
    winter:[11,15,55,'sun','高原暖阳',1.08], winterRange:[.8,1.36],
    transition:[18,20,57,'breeze','日暖风凉',.84], summer:[24,23,72,'breeze','雨后清凉',.59],
  },
  西安: {
    winter:[0,21,54,'cold_mist','干冷晨雾',1.65], winterRange:[1.3,2],
    transition:[16,21,59,'breeze','干爽微风',.96], summer:[32,25,63,'sun','晴热干燥',.39],
  },
}

export interface ChinaCityMetadata {
  name:string
  province:string
  pinyin:string
  abbr:string
  latitude:number
  longitude:number
  elevationM:number
  coastKm:number
  dataTier:'cma_normal_anchor'|'regional_zone_estimate'
  sourceIds:string
  dataBasisZh:string
  zone:ChinaClimateZone
  hasCentralHeating:boolean
  heatingC:number|null
  humidityFactor:number
  climate:Climate
  seasons:Record<SeasonKey,{
    outdoorTempC:number; indoorTempC:number; humidityPct:number; windyFrequency:number; rainFrequency:number
  }>
  coldSnapDays:number
  strongWindRainDays:number
  heatwaveDays:number
  coldDropC:number
  heatRiseC:number
}
export interface ClimateCell extends Cell {
  city:string
  season:SeasonKey
  days:number
  extreme:ExtremeScenario
  heatingC:number|null
  outdoorTempC:number
  indoorTempC:number
  humidityPct:number
  targetClo:number
  halfWidths:readonly [number,number]
}
export interface AnnualClimateProfile extends ChinaCityProfile { cells:readonly ClimateCell[] }
const clamp = (x:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,x))
const round2 = (x:number)=>Math.round(x*100)/100
const heatingRegions = new Set('黑龙江 吉林 辽宁 内蒙古 河北 北京 天津 山西 山东 陕西 甘肃 宁夏 青海 新疆 河南'.split(' '))
const dryRegions = new Set('陕西 甘肃 宁夏 青海 新疆'.split(' '))
const coreHumidity:Record<string,number> = { 上海:1.2,杭州:1.22,武汉:1.18,广州:1.16,深圳:1.15,成都:1.14 }
function metadata(row:typeof anchors[number]):ChinaCityMetadata {
  const [name,province,pinyin,abbr,latitude,longitude,elevationM,coastKm,jan,shoulder,july,high,
    winterRH,midRH,summerRH,winterRain,midRain,summerRain,sourceIds] = row
  const regional = sourceIds.includes('/')
  const dry = dryRegions.has(province)
  const heating = heatingRegions.has(province) && (latitude>=33 || jan<=0)
  const heatingC = heating ? dry ? 21 : 24 : null
  const zone:ChinaClimateZone = heating ? dry ? 'northwest_dry' : 'north_heating'
    : jan>=10 ? 'south_warm' : longitude<108 || july<24 ? 'southwest_mild' : 'jiangnan_humid_cold'
  const humidityFactor = coreHumidity[name] ?? (heating ? 1 : round2(1+clamp((winterRH-60)/120,0,.23)))
  const cold = Math.round(jan)
  const mild = Math.round(shoulder)
  const hot = Math.round(high)
  const target = round2(clamp(1.58 - jan*(jan<0 ? .028 : .041) + (humidityFactor-1)*.61, .59, 2.4))
  const climate:Climate = coreScenes[name] ?? {
    winter:[cold,heatingC ?? Math.max(7,cold+5),winterRH,cold<0?'snow':cold<10?'cold_mist':'breeze',
      cold<0?'严寒':cold<10?'冬日阴冷':'冬日微凉',target],
    winterRange:[round2(target-.32),round2(target+.34)],
    transition:[mild,clamp(mild+3,16,25),midRH,'breeze','春秋微风',round2(clamp(.91+(18-shoulder)*.041,.49,1.65))],
    summer:[hot,clamp(hot-4,20,26),summerRH,hot>27?'sun':'breeze',hot>27?'晴热':'温凉',
      round2(clamp(.39+(32-high)*.022,.35,.95))],
  }
  const span = clamp((july-jan)/40,.1,1.3)
  const coast = Math.exp(-coastKm/110)
  const wind = clamp(.055+.12*span+.14*coast+elevationM/28000,.05,.43)
  function season(key:SeasonKey,rain:number,windScale:number) {
    const [outdoorTempC,indoorTempC,humidityPct] = climate[key]
    return { outdoorTempC,indoorTempC,humidityPct,rainFrequency:rain/100,windyFrequency:round2(wind*windScale) }
  }
  return {
    name,province,pinyin,abbr,latitude,longitude,elevationM,coastKm,sourceIds,
    dataTier:regional?'regional_zone_estimate':'cma_normal_anchor',
    dataBasisZh:(regional?'区域气候近似估算（邻站与地形插值）':'公开气温标准值锚点')+' · 1991–2020，室温及极端天数为情景估算',
    zone,hasCentralHeating:heating,heatingC,humidityFactor,climate,
    seasons:{ winter:season('winter',winterRain,1),transition:season('transition',midRain,1.16),summer:season('summer',summerRain,.82) },
    coldSnapDays:Math.max(1,Math.round(1+8*span*span)), coldDropC:Math.round(5+7*span),
    strongWindRainDays:Math.max(1,Math.round((midRain+summerRain)*wind*.46)),
    heatwaveDays:Math.max(1,Math.round((high-24)*.8+2*span)), heatRiseC:Math.round(4+2*span),
  }
}

export const ALL_CHINA_CITIES:readonly ChinaCityMetadata[] = anchors.map(metadata)
const byName = new Map(ALL_CHINA_CITIES.map(c=>[c.name,c]))
const popular = ['上海','北京','广州','深圳','成都','杭州','武汉','西安','哈尔滨','昆明']
const ordered = [...popular.map(n=>byName.get(n)!),...ALL_CHINA_CITIES.filter(c=>!popular.includes(c.name))]
const normalize = (s:string)=>s.normalize('NFKC').trim().toLowerCase().replace(/[\s'’·-]/g,'').replace(/ü/g,'v')
export function searchChinaCities(query:string,limit=20):ChinaCityMetadata[] {
  const q = normalize(query).replace(/市$/,'')
  const hits:ChinaCityMetadata[][] = [[],[],[]]
  for (const c of ordered) {
    const keys = [c.name,c.pinyin,c.abbr,c.province+c.name]
    if (c.abbr==='hrb') keys.push('heb','harbin')
    if (keys.includes(q)) hits[0].push(c)
    else if (keys.some(k=>k.startsWith(q))) hits[1].push(c)
    else if (keys.some(k=>k.includes(q))) hits[2].push(c)
  }
  return hits.flat().slice(0,Math.max(0,Math.floor(limit)))
}
export function getCityMetadata(input:string):ChinaCityMetadata {
  const name = normalize(input).replace(/特别行政区$|市$|地区$/,'')
  return byName.get(name) ?? ordered.find(c=>c.pinyin===name || c.abbr===name ||
    name===c.province+c.name || name===c.province+'省'+c.name) ?? byName.get('上海')!
}

// Hamilton allocation with fixed tie-breaking. No fractional or duplicate days.
function apportion(weights:readonly number[],days:number) {
  const total = weights.reduce((s,w)=>s+w,0)
  const quotas = weights.map(w=>days*w/total)
  const counts = quotas.map(Math.floor)
  const order = quotas.map((q,i)=>({i,fraction:q-counts[i]})).sort((a,b)=>b.fraction-a.fraction||a.i-b.i)
  const missing = days-counts.reduce((s,n)=>s+n,0)
  for (let i=0;i<missing;i++) counts[order[i].i]++
  return counts
}
export function calendarDays(profile:ChinaCityProfile) {
  return apportion(profile.cells.map(c=>c.mass),365)
}
type Bin = readonly [suffix:string, weight:number, shiftC:number, extreme?:ExtremeScenario]
function slices(meta:ChinaCityMetadata,season:SeasonKey,days:number,heatingC:number|null):ClimateCell[] {
  const climate = meta.climate
  const [outdoor,room,rh,,,nominal] = climate[season]
  const { coldSnapDays:cold,strongWindRainDays:storm,heatwaveDays:heat } = meta
  const winter = season==='winter'
  const summer = season==='summer'
  const maritime = clamp((climate.winter[0]-8)/6,0,1)
  const sheltered = Math.round((90-cold)*(.24+.64*maritime))
  const warm = Math.round((183-storm)*(.26+.39*maritime))
  const bins:Bin[] = winter ? [
    ['commute',90-cold-sheltered,0],
    ['mild',sheltered,6+maritime*2],
    ['cold_snap',cold,-meta.coldDropC,'cold_snap'],
  ] : summer ? [
    ['outdoor',Math.round((92-heat)*.55),0],
    ['ac',Math.floor((92-heat)*.45),0],
    ['heatwave',heat,meta.heatRiseC,'heatwave'],
  ] : [
    ['commute',183-storm-warm-28,0],
    [maritime>.5?'summerlike':'weekend',warm,5],
    ['cool',28,-5],
    ['strong_wind_rain',storm,-3,'strong_wind_rain'],
  ]
  const counts = apportion(bins.map(b=>b[1]),days)
  const cells:ClimateCell[] = []
  bins.forEach(([suffix,,shift,extreme='none'],i)=>{
    if (!counts[i]) return
    const ac = suffix==='ac'
    const target = ac ? .53+(25-room)*.045 : clamp(nominal-shift*(summer ? .021 : winter && shift<0 ? .026 : .043),.32,2.65)
    const width = summer || target<.6 ? .135 : .195
    cells.push({ city:meta.name,season,days:counts[i],extreme,heatingC,
      id:meta.name+'-'+season+'-'+suffix,k:3,mass:counts[i]/365,
      outdoorTempC:outdoor+shift,indoorTempC:winter ? heatingC ?? Math.max(5,room+shift*.4) : room,
      humidityPct:extreme==='strong_wind_rain'?Math.max(rh,90):rh,targetClo:round2(target),
      halfWidths:winter ? [nominal-climate.winterRange[0],climate.winterRange[1]-nominal] : [width,width] })
  })
  return cells
}

export function buildCompositeClimateProfile(primaryCity:string,stays:readonly SeasonalCityStay[]=[],
  heatingOverride?:boolean|null):AnnualClimateProfile {
  const home = getCityMetadata(primaryCity)
  const heating = heatingOverride==null ? home.heatingC : heatingOverride ? home.heatingC ?? 22 : null
  const cells:ClimateCell[] = []
  for (const season of Object.keys(SEASON_DAYS) as SeasonKey[]) {
    let left = SEASON_DAYS[season]
    const destinations = new Map<ChinaCityMetadata,number>()
    for (const stay of stays) {
      if (stay.season!==season || !Number.isFinite(stay.days) || stay.days<1 || left===0) continue
      const city = getCityMetadata(stay.city)
      if (city===home) continue
      const n = Math.min(left,Math.floor(stay.days))
      destinations.set(city,(destinations.get(city)??0)+n)
      left-=n
    }
    if (left) cells.push(...slices(home,season,left,heating))
    for (const [city,n] of destinations) cells.push(...slices(city,season,n,city.heatingC))
  }
  cells[cells.length-1].mass = 1-cells.slice(0,-1).reduce((s,c)=>s+c.mass,0)
  return { city:home.name, zone:home.zone, indoorHeatingC:heating, humidityFactor:home.humidityFactor, cells }
}
export function getCityProfile(cityName:string):AnnualClimateProfile {
  return buildCompositeClimateProfile(cityName)
}
// Keep the original ten quick picks separate from the nationwide search list.
export const CHINA_CITIES:readonly ChinaCityProfile[] = popular.map(getCityProfile)
export function resolveClimate(c:PersonalConstraints):ChinaCityProfile {
  return c.climateProfile ?? buildCompositeClimateProfile(c.city,c.stays,c.heatingOverride)
}
export function calibrateThermalBiasFromFeedback(currentBias:-1|0|1,feedback:'too_cold'|'just_right'|'too_warm'):-1|0|1 {
  if (feedback==='just_right') return currentBias
  return clamp(currentBias+(feedback==='too_cold'?1:-1),-1,1) as -1|0|1
}
