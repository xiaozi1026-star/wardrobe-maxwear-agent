import { ArrowRight, MapPin, Sparkles } from 'lucide-react'
import type {
  ChinaCityProfile,
  DualTrackRecommendation,
  FiveDimGarment,
  LocalTrendPack,
} from '../engine/types.ts'
import {
  resolveGarmentHex,
  type BottomPreference,
  type SeasonalCityStay,
  type StyleCapsuleId,
} from '../engine/index.ts'
import {
  FIT_LABELS,
  getGarmentColorLabel,
  LENGTH_LABELS,
  ROLE_LABELS,
  THICKNESS_LABELS,
} from '../services/labels.ts'
import { GarmentIllustration } from './GarmentIllustration.tsx'
import { StylePreferencesPanel, VISUAL_STYLE_CARDS } from './StylePreferencesPanel.tsx'

interface DualTrackTabProps {
  dualTrack: DualTrackRecommendation
  cityProfile: ChinaCityProfile
  stays: readonly SeasonalCityStay[]
  styleId: StyleCapsuleId
  bottomPreference: BottomPreference
  customTrendPack: LocalTrendPack | null
  onSelectStyleId: (styleId: StyleCapsuleId) => void
  onApplyCustomPreference: (pack: LocalTrendPack | null, summaryLabel?: string) => void
  onOpenPreferences: () => void
  onTryOnFittingStage: (garment: FiveDimGarment) => void
}

const BOTTOM_PREF_LABELS: Readonly<Record<BottomPreference, string>> = {
  all: '裙裤不限',
  pants_only: '仅裤装',
  skirts_only: '仅裙装',
}

export function DualTrackTab({
  dualTrack,
  cityProfile,
  stays,
  styleId,
  bottomPreference,
  customTrendPack,
  onSelectStyleId,
  onApplyCustomPreference,
  onOpenPreferences,
  onTryOnFittingStage,
}: DualTrackTabProps) {
  const activeStyleMeta =
    VISUAL_STYLE_CARDS.find((s) => s.id === styleId) ?? VISUAL_STYLE_CARDS[0]

  const renderGapCard = (
    kind: 'anchor' | 'trend',
    garment: FiveDimGarment,
    litCount: number,
    orphanCount: number,
    kicker: string,
  ) => (
    <article className={`mw-gap-card is-${kind}`}>
      <div className="mw-gap-art-stage">
        <span className="mw-gap-kicker">{kicker}</span>
        <GarmentIllustration garment={garment} size={136} />
      </div>

      <div className="mw-gap-content">
        <h3 className="mw-gap-title">{garment.name}</h3>
        <div className="mw-closet-tags" style={{ margin: '8px 0 12px' }}>
          <span>{garment.roles.map((r) => ROLE_LABELS[r]).join('/')}</span>
          <span className="mw-color-tag">
            <i
              className="mw-swatch-dot"
              style={{ backgroundColor: resolveGarmentHex(garment) }}
            />
            {getGarmentColorLabel(garment)}
          </span>
          <span>{LENGTH_LABELS[garment.length]}</span>
          <span>{FIT_LABELS[garment.fit]}</span>
          <span>{THICKNESS_LABELS[garment.thickness]}</span>
        </div>

        <div className="mw-compact-stat-pills" style={{ marginBottom: 14 }}>
          <span className="mw-stat-pill">
            能组 <strong>+{litCount}</strong> 套新穿法
          </span>
          <span className="mw-stat-pill is-sage">
            ✨ 救活闲置 <strong>{orphanCount}</strong> 件
          </span>
        </div>

        <button
          type="button"
          className="mw-btn mw-btn-primary"
          style={{ width: '100%' }}
          onClick={() => onTryOnFittingStage(garment)}
        >
          <Sparkles size={14} /> 上身试搭 <ArrowRight size={14} />
        </button>
      </div>
    </article>
  )

  return (
    <div className="mw-page-section">
      {/* Unified Visual Style Palette Selector + City/Bottom Context */}
      <section className="mw-trend-hero">
        <div className="mw-trend-hero-top" style={{ marginBottom: 12 }}>
          <div>
            <span className="mw-step-kicker">穿搭风格偏好 · 切换城市不重置</span>
            <h2 className="mw-trend-hero-title">选一种顺眼的日常风格</h2>
          </div>

          <button
            type="button"
            className="mw-btn mw-btn-sm"
            style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
            onClick={onOpenPreferences}
          >
            <MapPin size={13} />
            <span>
              {cityProfile.city}
              {stays.length > 0 ? ` +${stays.length}城` : ''} · {BOTTOM_PREF_LABELS[bottomPreference]}
            </span>
          </button>
        </div>

        <StylePreferencesPanel
          styleId={styleId}
          customTrendPack={customTrendPack}
          onSelectStyleId={onSelectStyleId}
          onApplyCustomPreference={onApplyCustomPreference}
        />
      </section>

      {/* Dual-Track Wardrobe Gap Cards: Warm Practical Gap vs Selected Style Upgrade */}
      <div className="mw-gap-grid">
        {renderGapCard(
          'anchor',
          dualTrack.anchor,
          dualTrack.anchorStats.lit.size,
          dualTrack.anchorStats.rescuedOrphans.length,
          '保暖实用补缺推荐',
        )}

        {dualTrack.trend && dualTrack.trendStats ? (
          renderGapCard(
            'trend',
            dualTrack.trend,
            dualTrack.trendStats.lit.size,
            dualTrack.trendStats.rescuedOrphans.length,
            `换种风格升级推荐 · ${customTrendPack ? '自定义偏好' : activeStyleMeta.title.replace(/（.*）/, '')}`,
          )
        ) : (
          <article className="mw-gap-card is-trend">
            <div className="mw-gap-content" style={{ justifyContent: 'center' }}>
              <span className="mw-step-kicker">换种风格升级推荐</span>
              <h3 className="mw-gap-title">实用补缺款也最贴合你的当前风格</h3>
              <p className="mw-trend-hero-summary" style={{ marginTop: 6 }}>
                按你现在的衣橱与城市天气，最实用和最好看指向了同一件单品。
              </p>
            </div>
          </article>
        )}
      </div>
    </div>
  )
}
