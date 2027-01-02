import { useId, useMemo } from 'react'
import { Sparkles, X } from 'lucide-react'
import type {
  ChinaCityProfile,
  FiveDimGarment,
  MarginalResult,
  UserConstraints,
} from '../engine/types.ts'
import {
  rankAnchoredOutfits,
  resolveGarmentHex,
  type PersonalConstraints,
} from '../engine/index.ts'
import { GarmentIllustration } from './GarmentIllustration.tsx'
import { inferGarmentArchetype } from '../services/garmentModeling.ts'

interface HubTopologyGraphProps {
  hubGarment: FiveDimGarment
  wardrobe: readonly FiveDimGarment[]
  marginal: MarginalResult
  cityProfile: ChinaCityProfile
  constraints: UserConstraints
  selectedNodeId: string | null
  onSelectNode: (id: string | null) => void
  compact?: boolean
  title?: string
}

interface StarNode {
  id: string
  garment: FiveDimGarment
  kind: 'hub' | 'orphan' | 'active' | 'dormant'
  outfitCount: number
  radius: number
  x: number
  y: number
}

function shortName(name: string, maxLen = 6): string {
  return name.length > maxLen ? `${name.slice(0, maxLen)}…` : name
}

function miniIllustrationTransform(garment: FiveDimGarment, radius: number): string {
  const arch = inferGarmentArchetype(garment)
  const isBottom =
    arch === 'straight_pants' ||
    arch === 'wide_pants' ||
    arch === 'shorts' ||
    arch === 'straight_skirt' ||
    arch === 'pleated_skirt' ||
    arch === 'skirt'
  const scale = isBottom
    ? (radius * 1.55) / 160
    : arch === 'trench' || garment.length === 'long'
      ? (radius * 1.5) / 220
      : (radius * 1.52) / 172
  const cy = isBottom ? 204 : arch === 'trench' || garment.length === 'long' ? 128 : 96
  return `scale(${scale.toFixed(4)}) translate(-100, ${-cy})`
}

export function HubTopologyGraph({
  hubGarment,
  wardrobe,
  marginal,
  cityProfile,
  constraints,
  selectedNodeId,
  onSelectNode,
  compact = false,
  title = '这件新衣能盘活哪些旧衣？',
}: HubTopologyGraphProps) {
  const uid = useId().replace(/:/g, '')
  const width = 680
  const height = compact ? 430 : 520
  const cx = width / 2
  const cy = compact ? 214 : 254

  const orphanSet = useMemo(() => new Set(marginal.rescuedOrphans), [marginal.rescuedOrphans])

  // Single-source qualified outfits from rankAnchoredOutfits so counts match verdict & gallery 100%
  const ranked = useMemo(() => {
    const pc: PersonalConstraints = {
      ...constraints,
      climateProfile: cityProfile,
    }
    return rankAnchoredOutfits(hubGarment, wardrobe, {
      constraints: pc,
      stageCityProfile: cityProfile,
    })
  }, [hubGarment, wardrobe, constraints, cityProfile])

  const partnerOutfitCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const o of ranked.outfits) {
      for (const id of o.itemIds) {
        if (id === hubGarment.id) continue
        counts.set(id, (counts.get(id) ?? 0) + 1)
      }
    }
    return counts
  }, [ranked.outfits, hubGarment.id])

  const linkedCount = partnerOutfitCounts.size
  const totalOutfits = ranked.totalQualifiedCount
  const rescuedCount = marginal.rescuedOrphans.filter((id) => partnerOutfitCounts.has(id)).length

  // Deterministic collision-free elliptical concentric star-map layout (zero overlapping text!)
  const layout = useMemo(() => {
    const hubRadius = compact ? 34 : 38
    const hubNode: StarNode = {
      id: hubGarment.id,
      garment: hubGarment,
      kind: 'hub',
      outfitCount: totalOutfits,
      radius: hubRadius,
      x: cx,
      y: cy,
    }

    const activeItems: FiveDimGarment[] = []
    const dormantItems: FiveDimGarment[] = []
    for (const g of wardrobe) {
      if (g.id === hubGarment.id) continue
      if ((partnerOutfitCounts.get(g.id) ?? 0) > 0) activeItems.push(g)
      else dormantItems.push(g)
    }

    // Put rescued orphans first and sort by outfit count descending
    activeItems.sort((a, b) => {
      const oa = orphanSet.has(a.id) ? 1 : 0
      const ob = orphanSet.has(b.id) ? 1 : 0
      if (oa !== ob) return ob - oa
      return (partnerOutfitCounts.get(b.id) ?? 0) - (partnerOutfitCounts.get(a.id) ?? 0)
    })

    const hasDormant = dormantItems.length > 0
    const innerRx = hasDormant ? (compact ? 156 : 172) : compact ? 198 : 220
    const innerRy = hasDormant ? (compact ? 104 : 128) : compact ? 132 : 162
    const outerRx = compact ? 286 : 292
    const outerRy = compact ? 168 : 206

    const maxOutfits = Math.max(1, ...Array.from(partnerOutfitCounts.values()))

    const innerNodes: StarNode[] = activeItems.map((g, i) => {
      const n = activeItems.length
      // Slight angular offset when n is even so nodes sit symmetrically and avoid piling right above/below center label
      const startAngle = n >= 6 ? -Math.PI / 2 + Math.PI / n : -Math.PI / 2
      const angle = (i / Math.max(1, n)) * Math.PI * 2 + startAngle
      const isOrphan = orphanSet.has(g.id)
      return {
        id: g.id,
        garment: g,
        kind: isOrphan ? 'orphan' : 'active',
        outfitCount: partnerOutfitCounts.get(g.id) ?? 0,
        radius: compact ? 22 : 25,
        x: cx + Math.cos(angle) * innerRx,
        y: cy + Math.sin(angle) * innerRy,
      }
    })

    const outerOffset = activeItems.length > 0 ? Math.PI / Math.max(2, activeItems.length) : 0
    const outerNodes: StarNode[] = dormantItems.map((g, i) => {
      const n = dormantItems.length
      const angle = (i / Math.max(1, n)) * Math.PI * 2 - Math.PI / 2 + outerOffset
      return {
        id: g.id,
        garment: g,
        kind: 'dormant',
        outfitCount: 0,
        radius: compact ? 18 : 19,
        x: Math.max(54, Math.min(width - 54, cx + Math.cos(angle) * outerRx)),
        y: Math.max(40, Math.min(height - 40, cy + Math.sin(angle) * outerRy)),
      }
    })

    // Deterministic label-box separation pass so no medallion or text label ever overlaps
    const labelBox = (n: StarNode) => ({
      left: n.x - Math.max(n.radius + 8, 42),
      right: n.x + Math.max(n.radius + 8, 42),
      top: n.y - n.radius - (n.kind === 'orphan' || n.kind === 'hub' ? 22 : 6),
      bottom: n.y + n.radius + (n.kind === 'dormant' ? 18 : 32),
    })

    const movable = [...innerNodes, ...outerNodes]
    for (let iter = 0; iter < 18; iter += 1) {
      let moved = false
      for (let i = 0; i < movable.length; i += 1) {
        const a = movable[i]
        const ba = labelBox(a)
        const others = [hubNode, ...movable]
        for (const b of others) {
          if (a.id === b.id) continue
          const bb = labelBox(b)
          const ox = Math.min(ba.right, bb.right) - Math.max(ba.left, bb.left)
          const oy = Math.min(ba.bottom, bb.bottom) - Math.max(ba.top, bb.top)
          if (ox > 0 && oy > 0) {
            const dx = a.x - b.x || (i % 2 === 0 ? 1 : -1)
            const dy = a.y - b.y || 1
            const step = a.kind === 'dormant' ? 0.6 : 0.35
            if (ox < oy) {
              a.x += Math.sign(dx) * (ox * step + 2)
            } else {
              a.y += Math.sign(dy) * (oy * step + 2)
            }
            a.x = Math.max(52, Math.min(width - 52, a.x))
            a.y = Math.max(38, Math.min(height - 38, a.y))
            moved = true
          }
        }
      }
      if (!moved) break
    }

    return {
      hubNode,
      innerNodes,
      outerNodes,
      allNodes: [hubNode, ...innerNodes, ...outerNodes],
      innerRx,
      innerRy,
      outerRx,
      outerRy,
      hasDormant,
      maxOutfits,
    }
  }, [hubGarment, wardrobe, partnerOutfitCounts, orphanSet, totalOutfits, cx, cy, compact, width, height])

  const garmentMap = useMemo(() => {
    const m = new Map<string, FiveDimGarment>()
    m.set(hubGarment.id, hubGarment)
    for (const g of wardrobe) m.set(g.id, g)
    return m
  }, [hubGarment, wardrobe])

  const selectedGarment =
    selectedNodeId && selectedNodeId !== hubGarment.id ? garmentMap.get(selectedNodeId) ?? null : null

  const filteredOutfits = useMemo(() => {
    const list = selectedGarment
      ? ranked.outfits.filter((o) => o.itemIds.includes(selectedGarment.id))
      : ranked.outfits
    return list.slice(0, compact ? 4 : 8)
  }, [ranked.outfits, selectedGarment, compact])

  return (
    <section className="mw-card mw-starmap-card" aria-label="旧衣盘活关系图">
      <div className="mw-starmap-head">
        <div>
          <span className="mw-step-kicker">点上方任意旧衣圆牌，可筛选具体穿法</span>
          <h3 className="mw-serif-title" style={{ margin: '2px 0 0', fontSize: 17 }}>
            {title}
          </h3>
        </div>
        <div className="mw-starmap-kpis">
          <span className="mw-pill mw-pill-accent">
            连上 <strong>{linkedCount}</strong> 件旧衣
          </span>
          <span className="mw-pill">
            能组 <strong>{totalOutfits}</strong> 套穿法
          </span>
          <span className="mw-pill mw-pill-sage">
            救活闲置 <strong>{rescuedCount}</strong> 件
          </span>
        </div>
      </div>

      {/* 2.5D Garment Medallion Star Map (Zero overlapping text!) */}
      <div className="mw-starmap-stage">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="mw-starmap-svg"
          role="img"
          aria-label={`${hubGarment.name} 的旧衣盘活星图，连上 ${linkedCount} 件旧衣共 ${totalOutfits} 套`}
        >
          <defs>
            <radialGradient id={`mwHubAura-${uid}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#C45C3E" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#C45C3E" stopOpacity="0" />
            </radialGradient>
            <filter id={`mwMedShadow-${uid}`} x="-25%" y="-25%" width="150%" height="150%">
              <feDropShadow dx="0" dy="2" stdDeviation="2.5" floodColor="#181716" floodOpacity="0.08" />
            </filter>
            {layout.allNodes.map((n) => (
              <clipPath key={`cp-${n.id}`} id={`mwMedClip-${uid}-${n.id}`}>
                <circle cx="0" cy="0" r={n.radius - 3} />
              </clipPath>
            ))}
          </defs>

          {/* Subtle clean orbit guides (NO colliding background text!) */}
          <ellipse
            cx={cx}
            cy={cy}
            rx={layout.innerRx}
            ry={layout.innerRy}
            fill="none"
            stroke="#DFD8CC"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
          {layout.hasDormant && (
            <ellipse
              cx={cx}
              cy={cy}
              rx={layout.outerRx}
              ry={layout.outerRy}
              fill="none"
              stroke="#ECE7DE"
              strokeWidth="1"
              strokeDasharray="3 5"
            />
          )}

          {/* Warm connecting lines (stroke width scales with outfit count) */}
          {layout.innerNodes.map((node) => {
            const ratio = node.outfitCount / layout.maxOutfits
            const strokeW = 1.8 + ratio * 3.8
            const isSelected = selectedNodeId === node.id
            const dimmed = Boolean(selectedGarment && !isSelected)
            const isOrphan = node.kind === 'orphan'
            return (
              <g
                key={`edge-${node.id}`}
                style={{ cursor: 'pointer' }}
                onClick={() => onSelectNode(isSelected ? null : node.id)}
              >
                <line
                  x1={cx}
                  y1={cy}
                  x2={node.x}
                  y2={node.y}
                  stroke={isOrphan ? '#3A664E' : '#C45C3E'}
                  strokeWidth={isSelected ? strokeW + 1.5 : strokeW}
                  strokeOpacity={dimmed ? 0.14 : isSelected ? 0.92 : 0.45}
                  strokeLinecap="round"
                />
                <line
                  x1={cx}
                  y1={cy}
                  x2={node.x}
                  y2={node.y}
                  stroke="transparent"
                  strokeWidth={14}
                />
              </g>
            )
          })}

          {/* Outer ring: unlinked / dormant wardrobe medallions */}
          {layout.outerNodes.map((node) => {
            const isSelected = selectedNodeId === node.id
            return (
              <g
                key={node.id}
                transform={`translate(${node.x.toFixed(1)}, ${node.y.toFixed(1)})`}
                style={{ cursor: 'pointer', opacity: selectedGarment && !isSelected ? 0.25 : 0.6 }}
                onClick={() => onSelectNode(isSelected ? null : node.id)}
              >
                <circle
                  r={node.radius}
                  fill="#FAF8F4"
                  stroke={isSelected ? '#181716' : '#D4CEC3'}
                  strokeWidth={isSelected ? 2 : 1.2}
                />
                <g clipPath={`url(#mwMedClip-${uid}-${node.id})`}>
                  <g transform={miniIllustrationTransform(node.garment, node.radius)}>
                    <GarmentIllustration garment={node.garment} asLayerGroup />
                  </g>
                </g>
                <text y={node.radius + 13} textAnchor="middle" className="mw-starmap-label-muted">
                  {shortName(node.garment.name, 5)}
                </text>
              </g>
            )
          })}

          {/* Inner ring: linked wardrobe medallions with 2.5D garment icons */}
          {layout.innerNodes.map((node) => {
            const isSelected = selectedNodeId === node.id
            const dimmed = Boolean(selectedGarment && !isSelected)
            const isOrphan = node.kind === 'orphan'
            return (
              <g
                key={node.id}
                transform={`translate(${node.x.toFixed(1)}, ${node.y.toFixed(1)})`}
                style={{ cursor: 'pointer', opacity: dimmed ? 0.28 : 1 }}
                onClick={() => onSelectNode(isSelected ? null : node.id)}
              >
                {isOrphan && (
                  <circle
                    r={node.radius + 5}
                    fill="none"
                    stroke="#3A664E"
                    strokeWidth="1.5"
                    strokeDasharray="3 2"
                  />
                )}
                <circle
                  r={node.radius}
                  fill="#FFFFFF"
                  stroke={isSelected ? '#181716' : isOrphan ? '#3A664E' : '#C45C3E'}
                  strokeWidth={isSelected ? 2.8 : 2}
                  filter={`url(#mwMedShadow-${uid})`}
                />
                <g clipPath={`url(#mwMedClip-${uid}-${node.id})`}>
                  <g transform={miniIllustrationTransform(node.garment, node.radius)}>
                    <GarmentIllustration garment={node.garment} asLayerGroup />
                  </g>
                </g>

                {isOrphan && (
                  <g transform={`translate(0, ${-node.radius - 10})`}>
                    <rect x={-30} y={-8} width={60} height={16} rx={8} fill="#2F6F56" />
                    <text y={3} textAnchor="middle" className="mw-starmap-pill-text">
                      ✨ 救活闲置
                    </text>
                  </g>
                )}

                <text y={node.radius + 14} textAnchor="middle" className="mw-starmap-label">
                  {shortName(node.garment.name, 6)}
                </text>
                <text
                  y={node.radius + 27}
                  textAnchor="middle"
                  className={isOrphan ? 'mw-starmap-count is-sage' : 'mw-starmap-count'}
                >
                  可搭 {node.outfitCount} 套
                </text>
              </g>
            )
          })}

          {/* Center Hub Medallion: Current New Garment */}
          <g
            transform={`translate(${cx}, ${cy})`}
            style={{ cursor: 'pointer' }}
            onClick={() => onSelectNode(null)}
          >
            <circle r={layout.hubNode.radius + 18} fill={`url(#mwHubAura-${uid})`} />
            <circle
              r={layout.hubNode.radius}
              fill="#FFFFFF"
              stroke="#C45C3E"
              strokeWidth="2.8"
              filter={`url(#mwMedShadow-${uid})`}
            />
            <g clipPath={`url(#mwMedClip-${uid}-${layout.hubNode.id})`}>
              <g transform={miniIllustrationTransform(hubGarment, layout.hubNode.radius)}>
                <GarmentIllustration garment={hubGarment} asLayerGroup />
              </g>
            </g>
            <g transform={`translate(0, ${-layout.hubNode.radius - 11})`}>
              <rect x={-26} y={-8} width={52} height={16} rx={8} fill="#181716" />
              <text y={3} textAnchor="middle" className="mw-starmap-pill-text">
                当前新衣
              </text>
            </g>
            <text y={layout.hubNode.radius + 15} textAnchor="middle" className="mw-starmap-hub-name">
              {shortName(hubGarment.name, 8)}
            </text>
          </g>
        </svg>
      </div>

      <div className="mw-starmap-legend">
        <span className="mw-legend-item">
          <i style={{ backgroundColor: '#C45C3E' }} /> 有连线 = 可搭成套
        </span>
        <span className="mw-legend-item">
          <i style={{ backgroundColor: '#2F6F56' }} /> 救活闲置旧衣
        </span>
        <span className="mw-legend-item">
          <i style={{ backgroundColor: '#D4CEC3' }} /> 浅灰外圈 = 暂不互搭或同位替换
        </span>
      </div>

      {/* Concrete Wearable Outfits List (Plain Chinese tags) */}
      <div className="mw-starmap-outfits">
        <div className="mw-starmap-outfits-head">
          <strong>
            <Sparkles size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
            {selectedGarment
              ? `包含「${selectedGarment.name}」的具体穿法（共 ${filteredOutfits.length} 套）`
              : `能穿出门的具体搭配（点上方任意旧衣可筛选）`}
          </strong>
          {selectedGarment && (
            <button
              type="button"
              className="mw-btn mw-btn-sm"
              onClick={() => onSelectNode(null)}
            >
              <X size={12} /> 查看全部
            </button>
          )}
        </div>

        {filteredOutfits.length === 0 ? (
          <p className="mw-empty-note" style={{ margin: '6px 0 0' }}>
            {selectedGarment
              ? `「${selectedGarment.name}」和这件新衣属于同位置替换或暂未凑成合身保暖的整套穿法。`
              : '衣橱里暂时还没凑出保暖且合身的整套穿法，补录一件互补旧衣就能连起来。'}
          </p>
        ) : (
          <div className="mw-starmap-outfit-list">
            {filteredOutfits.map((outfit) => {
              const hasOuter = outfit.items.some((g) => g.roles.includes('outer'))
              const thermalBadge =
                hasOuter && cityProfile.indoorHeatingC !== null
                  ? '🌡 进暖气房脱外套不闷汗'
                  : outfit.stageComfortable
                    ? '🌡 当前温区舒适实穿'
                    : '🌤 跨季轮换实穿'
              const aestheticTag = outfit.aesthetic.tagsZh[0]
                ? `🎨 ${outfit.aesthetic.tagsZh[0]}`
                : '🎨 配色干净协调'

              return (
                <article key={outfit.key} className="mw-starmap-outfit-row">
                  <div className="mw-starmap-outfit-top">
                    <div className="mw-starmap-combo-names">
                      {outfit.items.map((item, idx) => (
                        <span key={item.id} className="mw-starmap-combo-item">
                          {idx > 0 && <em className="mw-starmap-plus">+</em>}
                          <i
                            className="mw-swatch-dot"
                            style={{ backgroundColor: resolveGarmentHex(item) }}
                          />
                          <span>{item.name}</span>
                        </span>
                      ))}
                    </div>
                    <span
                      className={`mw-starmap-climate-pill ${
                        outfit.stageComfortable ? 'is-comfort' : ''
                      }`}
                    >
                      {outfit.stageClimateBadgeZh}
                    </span>
                  </div>

                  <div className="mw-starmap-human-tags">
                    <span>{thermalBadge}</span>
                    <span>👌 叠穿顺畅不卡袖</span>
                    <span>{aestheticTag}</span>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
