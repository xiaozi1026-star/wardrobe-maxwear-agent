import { fit, ordinalToClearance } from './types.ts'
import type { Fit, FiveDimGarment, LayerSpec, ObservationSource, Zone } from './types.ts'
import type { PersonalConstraints } from './chinaCitiesCatalog.ts'
import { isOnePieceDress } from './garmentExtensions.ts'

export function hasSleeves(g: FiveDimGarment) {
  return g.roles[0] !== 'bottom' && !/无袖|马甲|背心|吊带|坎肩|vest|sleeveless/i.test(g.name)
}
export function hasLongSleeves(g: FiveDimGarment) {
  if (!hasSleeves(g)) return false
  if (/长袖|long[ -]?sleeve/i.test(g.name)) return true
  return !/短袖|半袖|五分袖|短[ＴT]|[ＴT]\s*恤|tee|polo|short[ -]?sleeve/i.test(g.name)
}

export function hasArmholeBulk(g: FiveDimGarment): 'none' | 'short' | 'full' {
  return !hasSleeves(g) ? 'none' : hasLongSleeves(g) ? 'full' : 'short'
}

type Layer = LayerSpec & {
  source: ObservationSource
  sleeves: boolean
  armhole?: ReturnType<typeof hasArmholeBulk>
  baseLayer?: boolean
}
const softLambda = 1.3
export const warningFactor = Math.exp(-softLambda * .65)
const compressed: LayerSpec = { thickness:'thin', fit:'slim' }

// The capacity table is a closed-shell envelope. Shirt ease drapes or tucks
// inside it. Do not count the uncompressed shirt silhouette as solid bulk.
function occupiedLayers(inner:readonly Layer[], zone:Zone): LayerSpec[] {
  const occupied:LayerSpec[] = []
  for (const g of inner) {
    const sleeve = g.armhole ?? (g.sleeves ? 'full' : 'none')
    if (zone==='sleeve' && sleeve!=='full' || zone==='armhole' && sleeve==='none') continue
    const lightBase = g.baseLayer && (g.thickness==='thin' || g.thickness==='medium' && g.fit!=='relaxed')
    occupied.push(lightBase || zone==='armhole' && sleeve==='short' ? compressed : g)
  }
  return occupied
}

const zones: readonly Zone[] = ['chest','armhole','sleeve','waist','hip']
export function checkLayers(layers: readonly Layer[]): Fit {
  const unknown = new Set<Zone>()
  let factor = 1
  for (let i = 1; i < layers.length; i++) {
    const shell = layers[i]
    const inner = layers.slice(0,i)
    const verified = [...inner,shell].every(g => g.source === 'confirmed' || g.source === 'measured')
    const checks = zones.map(z => ordinalToClearance(shell.fit,shell.thickness,
      occupiedLayers(inner,z),z,verified,verified ? shell.source : 'inferred'))
    const result = fit(checks,shell.sleeves,softLambda)
    if (result.kind === 'block') return result
    factor = Math.min(factor,result.factor)
    for (const z of result.unknown) unknown.add(z)
  }
  return { kind: 'score', factor, unknown: [...unknown] }
}

export function isExcluded(g: FiveDimGarment, c: PersonalConstraints) {
  const preference = c.bottomPreference ?? (c.pantsOnly ? 'pants_only' : 'all')
  if (isOnePieceDress(g) && preference === 'pants_only') return true
  if (g.roles.includes('bottom')) {
    const skirt = g.bottomSubType==='skirt' || (!g.bottomSubType && /裙/.test(g.name))
    if (preference==='pants_only' && skirt || preference==='skirts_only' && !skirt) return true
  }
  return c.blacklistColors.includes(g.color) || c.blacklistTextures.includes(g.texture)
}
export function upperFit(tops:readonly FiveDimGarment[]) {
  return checkLayers(tops.map(g=>({
    fit:g.fit, thickness:g.thickness, source:g.source, sleeves:hasLongSleeves(g),
    armhole:hasArmholeBulk(g), baseLayer:g.roles[0]==='inner',
  })))
}
