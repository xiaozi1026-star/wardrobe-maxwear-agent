import type { FiveDimGarment as Item, LayerRole, LocalTrendPack, Look, UserConstraints } from './types.ts'
import { garmentClo } from './chinaClimateAndTrends.ts'
import { isExcluded, trendAffinity, upperFit } from './compatibility.ts'
import { isOnePieceDress } from './garmentExtensions.ts'

export type Slots = Record<LayerRole, Item[]>
const patterns: readonly (readonly LayerRole[])[] = [
  ['inner', 'bottom'],
  ['mid', 'bottom'],
  ['inner', 'mid', 'bottom'],
  ['inner', 'outer', 'bottom'],
  ['mid', 'outer', 'bottom'],
  ['inner', 'mid', 'outer', 'bottom'],
]

// One-piece dresses cover both upper and lower body: never pair with `bottom`,
// wearable solo in warm weather or layered under open mid (cardigan/vest) and outerwear.
const dressPatterns: readonly (readonly LayerRole[])[] = [
  ['inner'],
  ['inner', 'mid'],
  ['inner', 'outer'],
  ['inner', 'mid', 'outer'],
]

export function isDressLayerableMid(g: Item): boolean {
  if (g.roles.includes('outer')) return true
  return /开衫|马甲|坎肩|背心|罩衫|披肩|cardigan|vest|gilet/i.test(`${g.name} ${g.family}`)
}

function assign(g: Item, role: LayerRole): Item {
  // A multi-role garment keeps its intrinsic insulation in every assignment.
  return g.roles[0] === role ? g : { ...g, roles: [role], clo: garmentClo(g) }
}

export function makeSlots(
  wardrobe: readonly Item[],
  c: UserConstraints,
  pack?: LocalTrendPack,
  exact = false,
) {
  const slots: Slots = { inner: [], mid: [], outer: [], bottom: [] }
  for (const g of wardrobe) {
    if (isExcluded(g, c)) continue
    for (const role of new Set(g.roles)) slots[role].push(assign(g, role))
  }
  // The ledger must count every distinct real combination. Candidate pool
  // screening can instead use a bounded summary of a large wardrobe.
  if (exact) return slots
  // Bound the large-closet search independently of the new item. Preserve
  // representatives of different warmth and cut strata before filling by trend.
  for (const rows of Object.values(slots)) {
    if (rows.length <= 10) continue
    const strata = new Set<string>()
    const sorted = [...rows].sort(
      (a, b) =>
        (pack ? trendAffinity(b, pack) - trendAffinity(a, pack) : 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    const first = sorted.filter((g) => {
      const key = g.thickness + g.fit + (isOnePieceDress(g) ? ':dress' : '')
      if (strata.has(key)) return false
      strata.add(key)
      return true
    })
    rows.splice(0, rows.length, ...[...new Set([...first, ...sorted])].slice(0, 10))
  }
  return slots
}

// The visitor sees a reusable stack. Copy any IDs needed after the callback.
// Both annual and stage searches use the same physical assignments and fits.
export function visitOutfits(
  slots: Slots,
  candidate: Item | undefined,
  inspect: (items: readonly Item[], geometry?: Look['fit']) => void,
) {
  const items: Item[] = []
  const hasAnyDress =
    (candidate !== undefined && isOnePieceDress(candidate)) || slots.inner.some(isOnePieceDress)

  function visit(
    pattern: readonly LayerRole[],
    dressMode: boolean,
    forced?: Item,
    geometry?: Look['fit'],
  ) {
    const role = pattern[items.length]
    if (role) {
      const options = forced?.roles[0] === role ? [forced] : slots[role]
      // Bottom choice cannot change upper-layer clearance.
      const cachedFit = role === 'bottom' && options.length ? upperFit(items) : undefined
      for (const g of options) {
        if (items.some((t) => t.id === g.id)) continue
        if (!dressMode && role === 'inner' && isOnePieceDress(g)) continue
        if (dressMode && role === 'inner' && !isOnePieceDress(g)) continue
        if (dressMode && role === 'mid' && !isDressLayerableMid(g)) continue
        items.push(g)
        visit(pattern, dressMode, forced, cachedFit)
        items.pop()
      }
      return
    }
    inspect(items, dressMode ? upperFit(items) : geometry)
  }

  for (const pattern of patterns) {
    if (!candidate) {
      visit(pattern, false)
    } else if (!isOnePieceDress(candidate)) {
      for (const role of new Set(candidate.roles)) {
        if (pattern.includes(role)) visit(pattern, false, assign(candidate, role))
      }
    }
  }

  if (hasAnyDress) {
    for (const pattern of dressPatterns) {
      if (!candidate) {
        visit(pattern, true)
      } else {
        for (const role of new Set(candidate.roles)) {
          if (role === 'bottom') continue
          if (role === 'inner' && !isOnePieceDress(candidate)) continue
          if (role === 'mid' && !isDressLayerableMid(candidate)) continue
          if (pattern.includes(role)) visit(pattern, true, assign(candidate, role))
        }
      }
    }
  }
}
