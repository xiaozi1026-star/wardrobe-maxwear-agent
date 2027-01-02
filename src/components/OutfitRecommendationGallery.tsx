import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Sparkles } from 'lucide-react'
import type { RankedOutfitOption } from '../engine/index.ts'
import { resolveGarmentHex } from '../engine/index.ts'
import type { RerankStatus } from '../services/outfitRerankHelper.ts'
import type { RerankFallbackReason } from '../services/rerankContract.ts'
import { SketchReveal } from './SketchStage.tsx'
import { OutfitRigLayers, type BodyTuckPreferenceContext } from './GarmentIllustration.tsx'
import { resolveStageLayers } from './OutfitStageCanvas.tsx'

interface OutfitRecommendationGalleryProps {
  title: string
  subtitle?: string
  outfits: readonly RankedOutfitOption[]
  activeEquippedIds: readonly string[]
  anchorId: string
  anchorBadgeLabel?: string
  emptyMessage?: string
  bodyPrefs?: BodyTuckPreferenceContext
  cloudRerankEnabled?: boolean
  onToggleCloudRerank?: (enabled: boolean) => void
  cloudRerankStatus?: RerankStatus
  cloudFallbackReason?: RerankFallbackReason
  cloudStylistNote?: string
  onSelectOutfit: (itemIds: readonly string[]) => void
}

const INITIAL_VISIBLE = 3
const BATCH_INCREMENT = 6

export function LayeredOutfitSvg({
  items,
  run,
  withMannequin = false,
  className = 'mw-outfit-card-mini-svg',
  ariaLabel,
  tucked,
  bodyPrefs,
}: {
  items: readonly import('../engine/types.ts').FiveDimGarment[]
  run?: number
  withMannequin?: boolean
  className?: string
  ariaLabel: string
  tucked?: boolean
  bodyPrefs?: BodyTuckPreferenceContext
}) {
  const layers = useMemo(() => resolveStageLayers(items), [items])

  return (
    <svg
      viewBox={withMannequin ? '0 0 280 318' : '46 14 188 286'}
      className={className}
      role="img"
      aria-label={ariaLabel}
    >
      <g transform="translate(40, 9)">
        <SketchReveal run={run}>
          <OutfitRigLayers
            bottom={layers.bottom}
            inner={layers.inner}
            mid={layers.mid}
            outer={layers.outer}
            tucked={tucked}
            bodyPrefs={bodyPrefs}
          />
        </SketchReveal>
      </g>
    </svg>
  )
}

export function OutfitRecommendationGallery({
  title,
  subtitle,
  outfits,
  activeEquippedIds,
  anchorId,
  anchorBadgeLabel = '新衣',
  emptyMessage = '当前气候或版型条件下暂无同时满足保暖与松量的达标成套搭配。',
  bodyPrefs,
  cloudRerankEnabled = false,
  onToggleCloudRerank,
  cloudRerankStatus = 'idle',
  cloudFallbackReason,
  cloudStylistNote = '',
  onSelectOutfit,
}: OutfitRecommendationGalleryProps) {
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE)

  // Reset lazy mount slice whenever anchor or outfit count changes
  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE)
  }, [anchorId, outfits.length])

  const activeSig = useMemo(
    () => JSON.stringify([...new Set(activeEquippedIds)].sort()),
    [activeEquippedIds],
  )

  const mountedOutfits = useMemo(
    () => outfits.slice(0, Math.min(visibleCount, outfits.length)),
    [outfits, visibleCount],
  )
  const remainingCount = Math.max(0, outfits.length - mountedOutfits.length)
  const count = Math.min(6, outfits.length)
  const cloudReranked = cloudRerankEnabled && cloudRerankStatus === 'applied'
  const statusText = {
    idle: count < 2 ? '至少有 2 套可穿搭配时才会云端精排' : '',
    loading: `正在请云端穿搭师微调前 ${count} 套…`,
    applied: `已微调前 ${count} 套顺序${cloudStylistNote ? '，#1 附穿搭师短评' : ''}`,
    unavailable: cloudFallbackReason === 'NO_API_KEY'
      ? '当前未配置云端密钥，先按本地模型排序'
      : cloudFallbackReason === 'RATE_LIMITED'
        ? '云端免费通道当前繁忙，先按本地模型排序'
        : '云端暂时没回应或超时，先按本地模型排序',
  }[cloudRerankStatus]

  return (
    <section className="mw-panel mw-outfit-gallery-panel" aria-label={title}>
      <div className="mw-outfit-gallery-head">
        <div className="mw-outfit-gallery-head-row">
          <div className="mw-outfit-gallery-title-col">
            <h3 className="mw-outfit-gallery-title">
              <Sparkles size={14} />
              <span>{title}</span>
              <span className="mw-outfit-gallery-count">共 {outfits.length} 套可穿</span>
            </h3>
            {subtitle && <p className="mw-outfit-gallery-sub">{subtitle}</p>}
          </div>
          {onToggleCloudRerank && (
            <button
              type="button"
              role="switch"
              aria-checked={cloudRerankEnabled}
              data-testid="cloud-rerank-toggle"
              className={`mw-cloud-rerank-toggle ${cloudRerankEnabled ? 'is-on' : ''}`}
              title="开启后仅发送脱敏品类与色系结构供免费模型微调前 6 套顺序，不含照片与自定义名称"
              onClick={() => onToggleCloudRerank(!cloudRerankEnabled)}
            >
              <span className="mw-cloud-toggle-dot" aria-hidden="true" />
              <span>✨ 云端精排</span>
              <em className="mw-cloud-toggle-state">{cloudRerankEnabled ? '已开启' : '未开启'}</em>
            </button>
          )}
        </div>
        {cloudRerankEnabled && statusText && (
          <p className="mw-cloud-rerank-status" role="status" data-testid="cloud-rerank-status">
            {statusText}
          </p>
        )}
        {onToggleCloudRerank && (
          <p className="mw-cloud-rerank-disclosure">
            开启后仅发送脱敏品类与色系结构供免费模型微调前 6 套顺序，不含照片与自定义名称
          </p>
        )}
      </div>

      {outfits.length === 0 ? (
        <p className="mw-paired-empty-note">{emptyMessage}</p>
      ) : (
        <>
          <div className="mw-outfit-gallery-grid">
            {mountedOutfits.map((outfit, idx) => {
              const isSelected = outfit.key === activeSig
              return (
                <button
                  key={outfit.key}
                  type="button"
                  aria-pressed={isSelected}
                  data-outfit-key={outfit.key}
                  className={`mw-outfit-gallery-card ${isSelected ? 'is-active' : ''}`}
                  onClick={() => onSelectOutfit(outfit.itemIds)}
                >
                  <div className="mw-outfit-card-top">
                    <span className="mw-outfit-card-top-left">
                      <span className="mw-outfit-rank-badge">#{idx + 1}</span>
                      {idx === 0 && cloudReranked && (
                        <span className="mw-outfit-cloud-badge" data-testid="cloud-rerank-badge">
                          ✨ 云端穿搭师精排
                        </span>
                      )}
                    </span>
                    {isSelected && (
                      <span className="mw-outfit-wearing-badge">
                        <Check size={10} /> 人台试穿中
                      </span>
                    )}
                  </div>

                  <div className="mw-outfit-card-stage">
                    <LayeredOutfitSvg
                      items={outfit.items}
                      bodyPrefs={bodyPrefs}
                      ariaLabel={`整套搭配预览：${outfit.items.map((g) => g.name).join(' + ')}`}
                    />
                  </div>

                  <div className="mw-outfit-card-body">
                    <div
                      className={`mw-outfit-climate-pill ${
                        outfit.stageComfortable ? 'is-comfort' : 'is-other-season'
                      }`}
                    >
                      {outfit.stageClimateBadgeZh}
                    </div>

                    <div className="mw-outfit-items-list">
                      {outfit.items.map((item) => (
                        <span key={item.id} className="mw-outfit-item-tag">
                          <i
                            className="mw-swatch-dot"
                            style={{ backgroundColor: resolveGarmentHex(item) }}
                          />
                          <span>{item.name}</span>
                          {item.id === anchorId && (
                            <em className="mw-new-pill">{anchorBadgeLabel}</em>
                          )}
                        </span>
                      ))}
                    </div>

                    {outfit.aesthetic.tagsZh.length > 0 && (
                      <div className="mw-outfit-aesthetic-tags">
                        {outfit.aesthetic.tagsZh.map((tag) => (
                          <span key={tag} className="mw-aesthetic-tag">
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}

                    {idx === 0 && cloudReranked && cloudStylistNote && (
                      <p className="mw-outfit-stylist-note" data-testid="cloud-stylist-note">
                        {cloudStylistNote}
                      </p>
                    )}

                    {outfit.aesthetic.gentleTipZh && (
                      <p className="mw-outfit-gentle-tip">{outfit.aesthetic.gentleTipZh}</p>
                    )}
                  </div>
                </button>
              )
            })}
          </div>

          {outfits.length > INITIAL_VISIBLE && (
            <div className="mw-outfit-gallery-footer">
              {remainingCount > 0 ? (
                <button
                  type="button"
                  className="mw-btn mw-btn-sm mw-gallery-expand-btn"
                  onClick={() =>
                    setVisibleCount((n) => Math.min(outfits.length, n + BATCH_INCREMENT))
                  }
                >
                  <span>展开其余 {remainingCount} 套可穿搭配</span>
                  <ChevronDown size={14} />
                </button>
              ) : (
                <button
                  type="button"
                  className="mw-btn mw-btn-sm mw-gallery-expand-btn"
                  onClick={() => setVisibleCount(INITIAL_VISIBLE)}
                >
                  <span>收起至前 {INITIAL_VISIBLE} 套</span>
                  <ChevronUp size={14} />
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
