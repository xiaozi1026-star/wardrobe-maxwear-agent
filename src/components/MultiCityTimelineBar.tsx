import { useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  MapPin,
  Plane,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import {
  buildCompositeClimateProfile,
  describeActiveShapeFocuses,
  getCityMetadata,
  HEIGHT_BAND_AUTHORITY_NOTE_ZH,
  HEIGHT_BAND_OPTIONS,
  normalizeHeightBand,
  normalizeShapeFocuses,
  searchChinaCities,
  SHAPE_FOCUS_OPTIONS,
  toggleShapeFocusSelection,
  type CanonicalHeightBand,
  type HeightBand,
  type SeasonKey,
  type SeasonalCityStay,
  type ShapeFocus,
  type ShapeFocusId,
} from '../engine/index.ts'

interface MultiCityTimelineBarProps {
  primaryCity: string
  stays: readonly SeasonalCityStay[]
  heatingOverride: boolean | null
  stagePreviewCity: string | null
  heightBand: HeightBand
  shapeFocus?: ShapeFocus
  shapeFocuses?: readonly ShapeFocusId[]
  onUpdateStays: (nextStays: SeasonalCityStay[]) => void
  onSelectStagePreviewCity: (city: string | null, preferredSeason?: SeasonKey) => void
  onUpdateBodyPrefs: (patch: {
    heightBand?: CanonicalHeightBand
    shapeFocus?: ShapeFocus
    shapeFocuses?: ShapeFocusId[]
  }) => void
}

const SEASON_ZH: Readonly<Record<SeasonKey, string>> = {
  winter: '冬季',
  transition: '春秋',
  summer: '夏季',
}

const POPULAR_MIGRATORY_PRESETS: readonly {
  label: string
  emoji: string
  city: string
  season: SeasonKey
  days: number
}[] = [
  { label: '哈尔滨 冬季 10天', emoji: '❄️', city: '哈尔滨', season: 'winter', days: 10 },
  { label: '哈尔滨 冬季 90天', emoji: '❄️', city: '哈尔滨', season: 'winter', days: 90 },
  { label: '三亚 冬季 15天', emoji: '🌴', city: '三亚', season: 'winter', days: 15 },
  { label: '昆明 夏季 30天', emoji: '🌿', city: '昆明', season: 'summer', days: 30 },
]

const QUICK_DAYS = [10, 30, 90] as const

export function MultiCityTimelineBar({
  primaryCity,
  stays,
  heatingOverride,
  stagePreviewCity,
  heightBand,
  shapeFocus,
  shapeFocuses,
  onUpdateStays,
  onSelectStagePreviewCity,
  onUpdateBodyPrefs,
}: MultiCityTimelineBarProps) {
  const [stayDrawerOpen, setStayDrawerOpen] = useState(false)
  const [bodyDrawerOpen, setBodyDrawerOpen] = useState(false)
  const [stayQuery, setStayQuery] = useState('')
  const [draftCity, setDraftCity] = useState('哈尔滨')
  const [draftSeason, setDraftSeason] = useState<SeasonKey>('winter')
  const [draftDays, setDraftDays] = useState<number>(10)

  const normalizedHeight = normalizeHeightBand(heightBand)
  const activeFocuses = useMemo(
    () => normalizeShapeFocuses(shapeFocuses, shapeFocus),
    [shapeFocuses, shapeFocus],
  )
  const activeShapeSummary = useMemo(
    () => describeActiveShapeFocuses(activeFocuses),
    [activeFocuses],
  )

  const searchResults = useMemo(() => {
    const q = stayQuery.trim()
    if (!q) return []
    return searchChinaCities(q, 8).filter((c) => c.name !== primaryCity)
  }, [stayQuery, primaryCity])

  // Compute exact 365-day allocation directly from engine `buildCompositeClimateProfile`
  const allocation = useMemo(() => {
    const profile = buildCompositeClimateProfile(primaryCity, stays, heatingOverride)
    const primaryDays = profile.cells
      .filter((c) => c.city === profile.city)
      .reduce((sum, c) => sum + c.days, 0)
    const stayMap = new Map<string, { city: string; days: number; season: SeasonKey }>()
    for (const c of profile.cells) {
      if (c.city === profile.city) continue
      const existing = stayMap.get(c.city)
      if (existing) {
        existing.days += c.days
      } else {
        stayMap.set(c.city, { city: c.city, days: c.days, season: c.season })
      }
    }
    const stayEntries = [...stayMap.values()]
    const totalDays = primaryDays + stayEntries.reduce((s, e) => s + e.days, 0)
    return { primaryDays, stayEntries, totalDays }
  }, [primaryCity, stays, heatingOverride])

  const activeStageCity = stagePreviewCity ?? primaryCity
  const hasMultiCity = allocation.stayEntries.length > 0

  const heightLabel =
    HEIGHT_BAND_OPTIONS.find((h) => h.id === normalizedHeight)?.shortLabelZh ?? '未设置'
  const firstShapeLabel =
    activeFocuses.length > 0
      ? (SHAPE_FOCUS_OPTIONS.find((s) => s.id === activeFocuses[0])?.labelZh ?? '')
      : ''
  const compactShapeBadge =
    activeFocuses.length <= 1
      ? firstShapeLabel
      : `${firstShapeLabel} +${activeFocuses.length - 1}`
  const hasBodyCustom = normalizedHeight !== 'unset' || activeFocuses.length > 0

  const handleToggleShape = (clicked: 'unset' | ShapeFocusId) => {
    const next = toggleShapeFocusSelection(activeFocuses, clicked)
    onUpdateBodyPrefs({ shapeFocuses: next, shapeFocus: next[0] ?? 'unset' })
  }

  const upsertStayPreset = (city: string, season: SeasonKey, days: number) => {
    if (city === primaryCity) return
    const clampedDays = Math.max(
      1,
      Math.min(season === 'transition' ? 183 : season === 'summer' ? 92 : 90, Math.round(days)),
    )
    const existingIdx = stays.findIndex((s) => s.city === city && s.season === season)
    if (existingIdx >= 0) {
      const next = stays.map((s, idx) => (idx === existingIdx ? { ...s, days: clampedDays } : s))
      onUpdateStays(next)
    } else if (stays.length < 3) {
      onUpdateStays([...stays, { city, season, days: clampedDays }])
    } else {
      onUpdateStays([...stays.slice(0, 2), { city, season, days: clampedDays }])
    }
    setStayQuery('')
  }

  const updateStayDays = (city: string, days: number) => {
    const next = stays.map((s) =>
      s.city === city
        ? {
            ...s,
            days: Math.max(
              1,
              Math.min(
                s.season === 'transition' ? 183 : s.season === 'summer' ? 92 : 90,
                Math.round(days),
              ),
            ),
          }
        : s,
    )
    onUpdateStays(next)
  }

  const removeStayCity = (city: string) => {
    const next = stays.filter((s) => s.city !== city)
    onUpdateStays(next)
    if (stagePreviewCity === city) {
      onSelectStagePreviewCity(null)
    }
  }

  return (
    <section className="mw-timeline-shell" aria-label="候鸟多城生活时间轴与身材胶囊">
      <div className="mw-timeline-main-row">
        {!hasMultiCity ? (
          <div className="mw-timeline-single-bar">
            <span className="mw-timeline-city-chip is-active">
              <MapPin size={12} />
              <strong>{primaryCity}</strong>
              <span>· 全年 365 天</span>
            </span>
            <button
              type="button"
              className={`mw-timeline-add-btn ${stayDrawerOpen ? 'is-active' : ''}`}
              aria-expanded={stayDrawerOpen}
              onClick={() => {
                setStayDrawerOpen((v) => !v)
                setBodyDrawerOpen(false)
              }}
            >
              <Plus size={12} />
              <span>添加异地 / 出差返乡</span>
            </button>
          </div>
        ) : (
          <div className="mw-timeline-multi-bar">
            <div className="mw-timeline-proportional-track" role="group" aria-label="切换人台预览城市">
              <button
                type="button"
                className={`mw-timeline-seg is-home ${activeStageCity === primaryCity ? 'is-selected' : ''}`}
                style={{ flexGrow: Math.max(45, allocation.primaryDays) }}
                onClick={() => onSelectStagePreviewCity(null)}
                title={`点击在试衣人台预览 ${primaryCity} 天气`}
              >
                <span>🌆 {primaryCity}</span>
                <strong className="mw-mono">{allocation.primaryDays}天</strong>
              </button>

              {allocation.stayEntries.map((entry) => {
                const isSelected = activeStageCity === entry.city
                const meta = getCityMetadata(entry.city)
                const icon =
                  meta.climate[entry.season][0] <= 0
                    ? '❄️'
                    : meta.climate[entry.season][0] >= 26
                      ? '🌴'
                      : '🌿'
                return (
                  <button
                    key={entry.city}
                    type="button"
                    className={`mw-timeline-seg is-stay ${isSelected ? 'is-selected' : ''}`}
                    style={{ flexGrow: Math.max(36, entry.days * 1.4) }}
                    onClick={() => onSelectStagePreviewCity(entry.city, entry.season)}
                    title={`点击在试衣人台预览 ${entry.city} ${SEASON_ZH[entry.season]}天气`}
                  >
                    <span>
                      {icon} {entry.city}
                    </span>
                    <strong className="mw-mono">{entry.days}天</strong>
                  </button>
                )
              })}
            </div>

            <div className="mw-timeline-multi-actions">
              <span className="mw-timeline-total-badge mw-mono">合 {allocation.totalDays} 天</span>
              <button
                type="button"
                className={`mw-timeline-mini-btn ${stayDrawerOpen ? 'is-active' : ''}`}
                aria-expanded={stayDrawerOpen}
                onClick={() => {
                  setStayDrawerOpen((v) => !v)
                  setBodyDrawerOpen(false)
                }}
              >
                <Plane size={11} />
                <span>调天数 / 加城</span>
                {stayDrawerOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
              </button>
            </div>
          </div>
        )}

        {/* Compact Skippable Graphical Body Capsule Pill */}
        <button
          type="button"
          className={`mw-timeline-body-pill ${hasBodyCustom || bodyDrawerOpen ? 'is-active' : ''}`}
          aria-expanded={bodyDrawerOpen}
          onClick={() => {
            setBodyDrawerOpen((v) => !v)
            setStayDrawerOpen(false)
          }}
        >
          <SlidersHorizontal size={12} />
          <span>
            {hasBodyCustom
              ? `比例：${normalizedHeight !== 'unset' ? heightLabel : ''}${
                  normalizedHeight !== 'unset' && compactShapeBadge ? ' · ' : ''
                }${compactShapeBadge}`
              : '身高/身形（可选）'}
          </span>
          {bodyDrawerOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
        </button>
      </div>

      {/* Explicit Scope Boundary Clarity when Multi-City is Active */}
      {hasMultiCity && (
        <div className="mw-timeline-scope-line">
          <span>
            人台预览：<strong>{activeStageCity}</strong>（点上方城市胶囊可切天气）
          </span>
          <span>·</span>
          <span>
            全年购买建议按{' '}
            <strong>
              {primaryCity} {allocation.primaryDays}天 +{' '}
              {allocation.stayEntries.map((e) => `${e.city} ${e.days}天`).join(' + ')}（共{' '}
              {allocation.totalDays} 天）
            </strong>{' '}
            合算
          </span>
        </div>
      )}

      {/* Expandable Inline Migratory Multi-City Drawer */}
      {stayDrawerOpen && (
        <div className="mw-timeline-drawer" role="region" aria-label="设置异地出差或返乡天数">
          {stays.length > 0 && (
            <div className="mw-timeline-active-stays">
              {stays.map((st) => (
                <div key={`${st.city}-${st.season}`} className="mw-timeline-stay-edit-row">
                  <span className="mw-timeline-stay-title">
                    <strong>{st.city}</strong> · {SEASON_ZH[st.season]}
                  </span>
                  <div className="mw-chip-row">
                    {QUICK_DAYS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        className={`mw-chip mw-chip-xs ${st.days === d ? 'is-active' : ''}`}
                        onClick={() => updateStayDays(st.city, d)}
                      >
                        {d}天
                      </button>
                    ))}
                    <input
                      type="number"
                      min={1}
                      max={st.season === 'transition' ? 183 : st.season === 'summer' ? 92 : 90}
                      value={st.days}
                      aria-label={`${st.city}停留天数`}
                      className="mw-timeline-days-input"
                      onChange={(e) => {
                        const n = Number(e.target.value)
                        if (Number.isFinite(n) && n >= 1) updateStayDays(st.city, n)
                      }}
                    />
                    <button
                      type="button"
                      className="mw-icon-btn"
                      aria-label={`移除 ${st.city}`}
                      onClick={() => removeStayCity(st.city)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="mw-timeline-presets">
            <span className="mw-timeline-drawer-label">热门候鸟一键添加：</span>
            <div className="mw-chip-row">
              {POPULAR_MIGRATORY_PRESETS.filter((p) => p.city !== primaryCity).map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className="mw-chip mw-chip-xs"
                  onClick={() => {
                    upsertStayPreset(preset.city, preset.season, preset.days)
                    onSelectStagePreviewCity(preset.city, preset.season)
                  }}
                >
                  {preset.emoji} {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mw-timeline-custom-row">
            <div className="mw-city-search-wrap" style={{ flex: '1 1 150px', minWidth: 140 }}>
              <Search size={12} className="mw-city-search-icon" />
              <input
                className="mw-input mw-city-search-input mw-timeline-search-input"
                value={stayQuery}
                onChange={(e) => setStayQuery(e.target.value)}
                placeholder={`搜 343 城（当前：${draftCity}）`}
              />
              {stayQuery && (
                <button
                  type="button"
                  className="mw-city-search-clear"
                  onClick={() => setStayQuery('')}
                  aria-label="清空"
                >
                  <X size={11} />
                </button>
              )}
            </div>
            <select
              className="mw-select mw-timeline-select"
              value={draftSeason}
              aria-label="停留季节"
              onChange={(e) => setDraftSeason(e.target.value as SeasonKey)}
            >
              <option value="winter">冬季</option>
              <option value="transition">春秋</option>
              <option value="summer">夏季</option>
            </select>
            <input
              type="number"
              min={1}
              max={draftSeason === 'transition' ? 183 : draftSeason === 'summer' ? 92 : 90}
              value={draftDays}
              aria-label="自定义天数"
              className="mw-timeline-days-input"
              onChange={(e) => setDraftDays(Math.max(1, Number(e.target.value) || 10))}
            />
            <button
              type="button"
              className="mw-btn mw-btn-sm mw-btn-primary"
              disabled={draftCity === primaryCity}
              onClick={() => {
                upsertStayPreset(draftCity, draftSeason, draftDays)
                onSelectStagePreviewCity(draftCity, draftSeason)
              }}
            >
              添加 {draftCity}
            </button>
          </div>

          {searchResults.length > 0 && (
            <div className="mw-chip-row" style={{ marginTop: 6 }}>
              {searchResults.map((c) => (
                <button
                  key={`${c.province}-${c.name}`}
                  type="button"
                  className={`mw-chip mw-chip-xs ${draftCity === c.name ? 'is-active' : ''}`}
                  onClick={() => {
                    setDraftCity(c.name)
                    setStayQuery('')
                  }}
                >
                  {c.name} ({c.province})
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Expandable Inline GB/T 1335 Height Band & 8D Multi-Select Shape Focus Drawer */}
      {bodyDrawerOpen && (
        <div className="mw-timeline-drawer" role="region" aria-label="身高区间与身形修饰偏好">
          <div className="mw-body-drawer-head">
            <span className="mw-body-authority-note">{HEIGHT_BAND_AUTHORITY_NOTE_ZH}</span>
            {hasBodyCustom && (
              <button
                type="button"
                className="mw-btn mw-btn-sm"
                onClick={() =>
                  onUpdateBodyPrefs({
                    heightBand: 'unset',
                    shapeFocus: 'unset',
                    shapeFocuses: [],
                  })
                }
              >
                <RotateCcw size={11} /> 重置
              </button>
            )}
          </div>

          <div className="mw-body-group">
            <span className="mw-timeline-drawer-label">身高档位（可跳过）：</span>
            <div className="mw-chip-row" role="radiogroup" aria-label="身高档位">
              {HEIGHT_BAND_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={normalizedHeight === opt.id}
                  className={`mw-chip mw-chip-xs ${normalizedHeight === opt.id ? 'is-active' : ''}`}
                  title={opt.gbt1335CodeZh}
                  onClick={() => onUpdateBodyPrefs({ heightBand: opt.id })}
                >
                  {opt.labelZh}
                </button>
              ))}
            </div>
          </div>

          <div className="mw-body-group" style={{ marginBottom: 0 }}>
            <span className="mw-timeline-drawer-label">身形修饰（可多选，可跳过）：</span>
            <div className="mw-chip-row" role="group" aria-label="身形修饰偏好（可多选）">
              {SHAPE_FOCUS_OPTIONS.map((opt) => {
                const isSelected =
                  opt.id === 'unset' ? activeFocuses.length === 0 : activeFocuses.includes(opt.id)
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={isSelected}
                    className={`mw-chip mw-chip-xs ${isSelected ? 'is-active' : ''}`}
                    title={opt.hintZh}
                    onClick={() => handleToggleShape(opt.id)}
                  >
                    {opt.labelZh}
                  </button>
                )
              })}
            </div>
            {activeShapeSummary && (
              <p className="mw-shape-active-hint" role="status">
                {activeShapeSummary}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
