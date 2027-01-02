import { isLocalPhoto } from '../services/photoToPencilShader.ts'
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import {
  Download,
  Edit3,
  Plus,
  Shirt,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import type { ChinaCityProfile, FiveDimGarment, LayerRole, LocalTrendPack } from '../engine/types.ts'
import {
  evaluateManipulatedStageClimate,
  rankAnchoredOutfits,
  resolveGarmentHex,
  resolveGarmentPattern,
  type ExtremeScenario,
  type PersonalConstraints,
  type SeasonKey,
} from '../engine/index.ts'
import { getArchetypeLabel, inferGarmentArchetype } from '../services/garmentModeling.ts'
import { buildRerankContext } from '../services/outfitRerankHelper.ts'
import { useProgressiveOutfitRerank } from '../services/useProgressiveOutfitRerank.ts'
import {
  FIT_LABELS,
  getGarmentColorLabel,
  LENGTH_LABELS,
  PATTERN_LABELS,
  ROLE_LABELS,
  THICKNESS_LABELS,
} from '../services/labels.ts'
import { SketchSettings, XhsReference, useSketchStage } from './SketchStage.tsx'
import {
  canToggleWaistTuck,
  GarmentIllustration,
  resolveDefaultWaistTuck,
} from './GarmentIllustration.tsx'
import { LayeredOutfitSvg, OutfitRecommendationGallery } from './OutfitRecommendationGallery.tsx'
import { resolveStageLayers, scrollStageIntoViewIfNeeded } from './OutfitStageCanvas.tsx'
import type { BuilderInitialTab } from './QuickWardrobeBuilderModal.tsx'

interface WardrobeTabProps {
  garments: readonly FiveDimGarment[]
  isDemoWardrobe?: boolean
  sampleSandboxActive?: boolean
  constraints: PersonalConstraints
  activeTrendPack: LocalTrendPack
  cloudRerankEnabled: boolean
  onToggleCloudRerank: (enabled: boolean) => void
  stageCityProfile: ChinaCityProfile
  activeSeason: SeasonKey
  isIndoor: boolean
  effectiveStageThermalBias: -1 | 0 | 1
  extremeScenario: ExtremeScenario
  onOpenQuickBuilder: (tab?: BuilderInitialTab) => void
  onAddNew: () => void
  onEditGarment: (g: FiveDimGarment) => void
  onDeleteGarment: (id: string) => Promise<void>
  onTryOnStage: (g: FiveDimGarment) => void
  onExportJson: () => Promise<void>
  onImportJson: (raw: string) => Promise<void>
}

export function WardrobeTab({
  garments,
  isDemoWardrobe = false,
  sampleSandboxActive = false,
  constraints,
  activeTrendPack,
  cloudRerankEnabled,
  onToggleCloudRerank,
  stageCityProfile,
  activeSeason,
  isIndoor,
  effectiveStageThermalBias,
  extremeScenario,
  onOpenQuickBuilder,
  onAddNew,
  onEditGarment,
  onDeleteGarment,
  onTryOnStage,
  onExportJson,
  onImportJson,
}: WardrobeTabProps) {
  const [roleFilter, setRoleFilter] = useState<'all' | LayerRole>('all')
  const [selectedAnchorId, setSelectedAnchorId] = useState<string | null>(null)
  const [previewOutfitIds, setPreviewOutfitIds] = useState<readonly string[]>([])
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const pairPanelRef = useRef<HTMLElement | null>(null)

  const filtered = useMemo(() => {
    if (roleFilter === 'all') return garments
    return garments.filter((g) => g.roles.includes(roleFilter))
  }, [garments, roleFilter])

  const roleCounts = useMemo(() => {
    const counts: Record<LayerRole, number> = { inner: 0, mid: 0, outer: 0, bottom: 0 }
    for (const g of garments) {
      for (const r of g.roles) counts[r]++
    }
    return counts
  }, [garments])

  const garmentLookup = useMemo(() => {
    const map = new Map<string, FiveDimGarment>()
    for (const g of garments) map.set(g.id, g)
    return map
  }, [garments])

  const selectedAnchor = useMemo(
    () => (selectedAnchorId ? garmentLookup.get(selectedAnchorId) ?? null : null),
    [selectedAnchorId, garmentLookup],
  )

  // 100% Same-Source Engine: rankAnchoredOutfits(selectedOwnedGarment, garments, context)
  const anchoredRanking = useMemo(() => {
    if (!selectedAnchor) return null
    return rankAnchoredOutfits(selectedAnchor, garments, {
      constraints,
      trendPack: activeTrendPack,
      stageCityProfile,
      activeSeason,
      isIndoor,
      stageThermalBias: effectiveStageThermalBias,
      extremeScenario,
    })
  }, [
    selectedAnchor,
    garments,
    constraints,
    activeTrendPack,
    stageCityProfile,
    activeSeason,
    isIndoor,
    effectiveStageThermalBias,
    extremeScenario,
  ])

  const wardrobeRerankContext = useMemo(
    () =>
      buildRerankContext({
        stageCityProfile,
        activeSeason,
        isIndoor,
        effectiveThermalBias: effectiveStageThermalBias,
        extremeScenario,
        constraints,
        activeTrendPack,
      }),
    [
      stageCityProfile,
      activeSeason,
      isIndoor,
      effectiveStageThermalBias,
      extremeScenario,
      constraints,
      activeTrendPack,
    ],
  )

  const handleAutoSyncOwnedTop1 = useCallback(
    (topOutfit: { readonly itemIds: readonly string[] }) => {
      setPreviewOutfitIds(topOutfit.itemIds)
    },
    [],
  )

  const wardrobeRerank = useProgressiveOutfitRerank({
    enabled: cloudRerankEnabled && Boolean(selectedAnchor && anchoredRanking),
    localResult: anchoredRanking,
    context: wardrobeRerankContext,
    currentEquippedIds: previewOutfitIds,
    onAutoSyncTop1: handleAutoSyncOwnedTop1,
  })

  useEffect(() => {
    if (!selectedAnchor) {
      setPreviewOutfitIds([])
      return
    }
    const topOutfit = anchoredRanking?.outfits[0]
    if (topOutfit) {
      setPreviewOutfitIds(topOutfit.itemIds)
    } else {
      setPreviewOutfitIds([selectedAnchor.id])
    }
  }, [selectedAnchor?.id, anchoredRanking?.outfits[0]?.key])

  const previewItems = useMemo(
    () =>
      previewOutfitIds
        .map((id) => garmentLookup.get(id))
        .filter((g): g is FiveDimGarment => Boolean(g)),
    [previewOutfitIds, garmentLookup],
  )
  const previewLayers = useMemo(() => resolveStageLayers(previewItems), [previewItems])
  const [closetTuckOverride, setClosetTuckOverride] = useState<{ key: string; value: boolean } | null>(null)
  const closetTuckKey = previewOutfitIds.join('|')
  const showClosetTuckBtn = canToggleWaistTuck(previewLayers)
  const activeClosetTuck =
    closetTuckOverride?.key === closetTuckKey
      ? closetTuckOverride.value
      : resolveDefaultWaistTuck(previewLayers, constraints)
  const sketch = useSketchStage(previewItems)
  const previewClimate = useMemo(() => {
    if (previewItems.length === 0) return null
    return evaluateManipulatedStageClimate(
      previewItems,
      stageCityProfile,
      activeSeason,
      isIndoor,
      effectiveStageThermalBias,
      extremeScenario,
    )
  }, [
    previewItems,
    stageCityProfile,
    activeSeason,
    isIndoor,
    effectiveStageThermalBias,
    extremeScenario,
  ])

  const handleOpenOwnedPairing = (item: FiveDimGarment) => {
    setSelectedAnchorId(item.id)
    scrollStageIntoViewIfNeeded('mw-closet-pairing-stage-anchor', 'smooth')
  }

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const text = await file.text()
    await onImportJson(text)
    e.target.value = ''
  }

  return (
    <div className="mw-page-section">
      <div className="mw-section-bar">
        <div>
          <span className="mw-step-kicker">
            {isDemoWardrobe || sampleSandboxActive
              ? '示例演示衣橱 · 与个人衣橱严格隔离'
              : '本地数字衣橱 · 点任意单品可看旧衣互搭'}
          </span>
          <h2 className="mw-section-heading">
            {isDemoWardrobe
              ? `示例衣橱演示（${garments.length} 件）`
              : sampleSandboxActive
                ? `示例衣橱体验（${garments.length} 件）`
                : `我的现有衣橱（${garments.length} 件）`}
          </h2>
        </div>

        <div className="mw-section-actions">
          <button type="button" className="mw-btn mw-btn-sm" onClick={() => void onExportJson()}>
            <Download size={13} /> 导出备份
          </button>
          <button
            type="button"
            className="mw-btn mw-btn-sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={13} /> 导入恢复
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            style={{ display: 'none' }}
          />
          <button
            type="button"
            className="mw-btn mw-btn-sm"
            onClick={onAddNew}
          >
            <Plus size={13} /> 单件录入
          </button>
          <button
            type="button"
            className="mw-btn mw-btn-primary"
            onClick={() => onOpenQuickBuilder('catalog')}
          >
            <Plus size={14} /> 快速建衣橱
          </button>
        </div>
      </div>

      {isDemoWardrobe && (
        <div className="mw-wardrobe-demo-notice mw-wardrobe-demo-banner" role="status">
          <span>
            当前展示城市示例衣橱，用图鉴勾选或相册批量导入确认后即自动切换为专属衣橱。
          </span>
          <button
            type="button"
            className="mw-btn mw-btn-primary mw-btn-sm"
            onClick={() => onOpenQuickBuilder('catalog')}
          >
            <Plus size={13} /> 建立我的衣橱
          </button>
        </div>
      )}

      {/* Same-Source Old-Clothes Mutual Pairing Studio */}
      {selectedAnchor && anchoredRanking && (
        <section
          ref={pairPanelRef}
          className="mw-panel mw-closet-pairing-studio"
          aria-label={`旧衣互搭方案：${selectedAnchor.name}`}
        >
          <div className="mw-closet-pairing-head">
            <div>
              <span className="mw-step-kicker">旧衣互搭 · 与买前试搭 100% 同源引擎</span>
              <h3 className="mw-closet-pairing-title">
                围绕「{selectedAnchor.name}」的衣橱互搭方案（共 {anchoredRanking.totalQualifiedCount}{' '}
                套）
              </h3>
            </div>
            <button
              type="button"
              className="mw-icon-btn"
              onClick={() => setSelectedAnchorId(null)}
              aria-label="收起旧衣互搭"
            >
              <X size={15} />
            </button>
          </div>

          <div className="mw-closet-pairing-grid">
            {/* 2.5D Preview Mannequin for Selected Owned Outfit */}
            <div id="mw-closet-pairing-stage-anchor" className="mw-closet-mini-mannequin-card">
              <div className="mw-closet-mini-mannequin-head">
                <strong>
                  {stageCityProfile.city}{' '}
                  {previewClimate
                    ? `${isIndoor ? previewClimate.indoorTempC : previewClimate.outdoorTempC}°C`
                    : ''}
                </strong>
                {previewClimate && (
                  <span className="mw-stat-pill">
                    {previewClimate.thermalState === 'comfortable'
                      ? '🌿 体感舒适'
                      : previewClimate.thermalState === 'cool' ||
                          previewClimate.thermalState === 'freezing'
                        ? '❄️ 当前偏冷'
                        : '🔥 当前偏暖'}
                  </span>
                )}
                {showClosetTuckBtn && (
                  <button
                    type="button"
                    aria-pressed={activeClosetTuck}
                    className={`mw-stage-action-btn mw-stage-tuck-btn ${activeClosetTuck ? 'is-active' : ''}`}
                    onClick={() =>
                      setClosetTuckOverride({ key: closetTuckKey, value: !activeClosetTuck })
                    }
                  >
                    <span>↕</span>
                    <span>{activeClosetTuck ? '放衣摆自然穿' : '塞衣角看高腰'}</span>
                  </button>
                )}
              </div>

              <SketchSettings stage={sketch} />
              <LayeredOutfitSvg
                run={sketch.run}
                items={previewItems}
                tucked={showClosetTuckBtn ? activeClosetTuck : undefined}
                bodyPrefs={constraints}
                withMannequin
                className="mw-closet-mannequin-svg"
                ariaLabel={`旧衣互搭彩铅人台预览：${previewItems.map((g) => g.name).join(' + ')}`}
              />

              <div className="mw-stage-worn-pills" aria-label="旧衣互搭当前上身单品">
                {previewItems.map((item) => (
                  <span key={item.id} className="mw-stage-worn-pill">
                    <i
                      className="mw-swatch-dot"
                      style={{ backgroundColor: resolveGarmentHex(item) }}
                    />
                    <span>{item.name}</span>
                    {item.id === selectedAnchor.id && <em className="mw-new-pill">主单品</em>}
                  </span>
                ))}
              </div>
              <XhsReference items={previewItems} />
            </div>

            <div className="mw-closet-pairing-gallery-col">
              <OutfitRecommendationGallery
                title={`「${selectedAnchor.name}」的旧衣互搭推荐`}
                subtitle="点选搭配，在人台上看整套效果。"
                outfits={wardrobeRerank.outfits}
                activeEquippedIds={previewOutfitIds}
                anchorId={selectedAnchor.id}
                anchorBadgeLabel="主单品"
                bodyPrefs={constraints}
                cloudRerankEnabled={cloudRerankEnabled}
                onToggleCloudRerank={onToggleCloudRerank}
                cloudRerankStatus={wardrobeRerank.status}
                cloudFallbackReason={wardrobeRerank.fallbackReason}
                cloudStylistNote={wardrobeRerank.stylistNote}
                emptyMessage="衣橱里其余旧衣暂时无法与这件组成保暖且松量达标的整套搭配，可再补充一件互补单品。"
                onSelectOutfit={(ids) => {
                  wardrobeRerank.markManualSelection()
                  setPreviewOutfitIds(ids)
                  scrollStageIntoViewIfNeeded('mw-closet-pairing-stage-anchor', 'smooth')
                }}
              />
            </div>
          </div>
        </section>
      )}

      <div className="mw-filter-bar">
        <button
          type="button"
          className={`mw-chip ${roleFilter === 'all' ? 'is-active' : ''}`}
          onClick={() => setRoleFilter('all')}
        >
          全部 {garments.length}
        </button>
        {(['inner', 'mid', 'outer', 'bottom'] as const).map((r) => (
          <button
            key={r}
            type="button"
            className={`mw-chip ${roleFilter === r ? 'is-active' : ''}`}
            onClick={() => setRoleFilter(r)}
          >
            {ROLE_LABELS[r]} {roleCounts[r]}
          </button>
        ))}
      </div>

      <div className="mw-closet-grid">
        {filtered.map((item) => {
          const archetypeName = getArchetypeLabel(inferGarmentArchetype(item))
          const pat = resolveGarmentPattern(item)
          const isPairingActive = selectedAnchorId === item.id
          return (
            <article
              key={item.id}
              className={`mw-closet-card ${isPairingActive ? 'is-pairing-active' : ''}`}
            >
              <div
                className="mw-closet-art"
                style={{ cursor: 'pointer' }}
                onClick={() => handleOpenOwnedPairing(item)}
                title="点击查看这件单品的旧衣互搭方案"
              >
                <span className="mw-closet-role-tag">
                  {item.roles.map((r) => ROLE_LABELS[r]).join(' / ')}
                </span>
                {isLocalPhoto(item.imageThumb) && (
                  <img
                    src={item.imageThumb}
                    alt=""
                    className="mw-closet-photo-badge"
                    title="实拍原图缩略"
                  />
                )}
                <GarmentIllustration garment={item} size={108} />
              </div>

              <div className="mw-closet-body">
                <h3 className="mw-closet-name">{item.name}</h3>
                <p className="mw-closet-sub">{archetypeName}</p>
                <div className="mw-closet-tags">
                  <span className="mw-color-tag">
                    <i
                      className="mw-swatch-dot"
                      style={{ backgroundColor: resolveGarmentHex(item) }}
                    />
                    {getGarmentColorLabel(item)}
                  </span>
                  {pat !== 'solid' && <span>{PATTERN_LABELS[pat]}</span>}
                  <span>{LENGTH_LABELS[item.length]}</span>
                  <span>{FIT_LABELS[item.fit]}</span>
                  <span>{THICKNESS_LABELS[item.thickness]}</span>
                </div>
              </div>

              <div className="mw-closet-foot">
                <button
                  type="button"
                  className={`mw-btn mw-btn-sm ${isPairingActive ? 'mw-btn-primary' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => handleOpenOwnedPairing(item)}
                >
                  <Sparkles size={13} /> 看旧衣互搭
                </button>
                <button
                  type="button"
                  className="mw-icon-btn"
                  onClick={() => onTryOnStage(item)}
                  title="穿上试衣台"
                >
                  <Shirt size={13} />
                </button>
                <button
                  type="button"
                  className="mw-icon-btn"
                  onClick={() => onEditGarment(item)}
                  title="编辑衣物"
                >
                  <Edit3 size={13} />
                </button>
                <button
                  type="button"
                  className="mw-icon-btn"
                  onClick={() => void onDeleteGarment(item.id)}
                  title="移出衣橱"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </article>
          )
        })}
      </div>
    </div>
  )
}
