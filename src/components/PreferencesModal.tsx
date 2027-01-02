import { useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Info,
  MapPin,
  Plane,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react'
import {
  buildCompositeClimateProfile,
  CHINA_CITIES,
  describeActiveShapeFocuses,
  getCityMetadata,
  HEIGHT_BAND_AUTHORITY_NOTE_ZH,
  HEIGHT_BAND_OPTIONS,
  normalizeHeightBand,
  normalizeShapeFocuses,
  PERSONA_PRESETS,
  searchChinaCities,
  SHAPE_FOCUS_OPTIONS,
  STYLE_CAPSULES,
  toggleShapeFocusSelection,
  type BottomPreference,
  type SeasonKey,
  type SeasonalCityStay,
  type ShapeFocusId,
} from '../engine/index.ts'
import type { SampleSandboxStatus } from '../services/db.ts'
import type { StoredPersonalPrefs } from '../services/preferences.ts'

interface PreferencesModalProps {
  prefs: StoredPersonalPrefs
  activePersonaId: string
  wardrobeCount: number
  isPersonalWardrobe?: boolean
  sampleSandbox: SampleSandboxStatus
  onClose: () => void
  onUpdatePrefs: (patch: Partial<StoredPersonalPrefs>) => void
  onResetDefaults: () => void
  onSwitchPersona: (personaId: string) => Promise<void>
  onClearWardrobe: () => Promise<void>
  onRestoreSampleWardrobe: () => Promise<void>
  onExitSampleSandbox: () => Promise<void>
}

const SEASON_LABEL_ZH: Readonly<Record<SeasonKey, string>> = {
  winter: '冬季',
  transition: '春秋',
  summer: '夏季',
}

const STAY_DURATION_PRESETS = [
  { label: '约10天 (返乡/短差)', days: 10 },
  { label: '半个月 (15天)', days: 15 },
  { label: '1个月 (30天)', days: 30 },
  { label: '整季 (90天)', days: 90 },
] as const

const PERSONA_PLAIN_TITLES: Record<string, string> = {
  'shanghai-commute-pear': '上海通勤示例',
  'beijing-heating-tech': '北京暖气房示例',
  'guangzhou-petite-creative': '广深轻薄通勤示例',
}

export function PreferencesModal({
  prefs,
  activePersonaId,
  wardrobeCount,
  isPersonalWardrobe = true,
  sampleSandbox,
  onClose,
  onUpdatePrefs,
  onResetDefaults,
  onSwitchPersona,
  onClearWardrobe,
  onRestoreSampleWardrobe,
  onExitSampleSandbox,
}: PreferencesModalProps) {
  const [cityQuery, setCityQuery] = useState('')
  const [moreOpen, setMoreOpen] = useState(
    prefs.stays.length > 0 ||
      prefs.bottomPreference !== 'all' ||
      prefs.heatingOverride !== null ||
      sampleSandbox.active,
  )
  const [stayQuery, setStayQuery] = useState('')
  const [stayCity, setStayCity] = useState('哈尔滨')
  const [staySeason, setStaySeason] = useState<SeasonKey>('winter')
  const [stayDays, setStayDays] = useState<number>(10)
  const [confirmClearOpen, setConfirmClearOpen] = useState(false)
  const [pendingSampleAction, setPendingSampleAction] = useState<
    { type: 'persona'; personaId: string; label: string } | { type: 'restore' } | null
  >(null)

  const cityMeta = useMemo(() => getCityMetadata(prefs.city), [prefs.city])
  const selectedStayMeta = useMemo(() => getCityMetadata(stayCity), [stayCity])

  const citySearchResults = useMemo(() => {
    const q = cityQuery.trim()
    if (!q) return []
    return searchChinaCities(q, 20)
  }, [cityQuery])

  const staySearchResults = useMemo(() => {
    const q = stayQuery.trim()
    if (!q) return []
    return searchChinaCities(q, 12).filter((c) => c.name !== prefs.city)
  }, [stayQuery, prefs.city])

  const calendarSummary = useMemo(() => {
    const profile = buildCompositeClimateProfile(prefs.city, prefs.stays, prefs.heatingOverride)
    const homeDays = profile.cells
      .filter((c) => c.city === profile.city)
      .reduce((sum, c) => sum + c.days, 0)
    const otherMap = new Map<string, number>()
    for (const c of profile.cells) {
      if (c.city === profile.city) continue
      const key = `${c.city}(${SEASON_LABEL_ZH[c.season]})`
      otherMap.set(key, (otherMap.get(key) ?? 0) + c.days)
    }
    const parts = [`${profile.city} ${homeDays} 天`]
    for (const [k, d] of otherMap.entries()) {
      parts.push(`${k} ${d} 天`)
    }
    const total = profile.cells.reduce((sum, c) => sum + c.days, 0)
    return { text: `${parts.join(' + ')} = ${total} 天`, total }
  }, [prefs.city, prefs.stays, prefs.heatingOverride])

  const handleAddStay = () => {
    if (!stayCity || stayCity === prefs.city) return
    if (prefs.stays.length >= 3) return
    const nextStay: SeasonalCityStay = {
      city: stayCity,
      season: staySeason,
      days: stayDays,
    }
    onUpdatePrefs({ stays: [...prefs.stays, nextStay] })
    setStayQuery('')
  }

  const handleRemoveStay = (idx: number) => {
    onUpdatePrefs({ stays: prefs.stays.filter((_, i) => i !== idx) })
  }

  return (
    <div
      className="mw-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="城市气候与个人偏好定制"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="mw-modal mw-modal-wide">
        <div className="mw-modal-head">
          <div>
            <span className="mw-step-kicker">按需渐进定制 · 本地自动记忆</span>
            <h2 className="mw-modal-title">气候、体感与风格偏好</h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="mw-btn mw-btn-sm"
              onClick={onResetDefaults}
              title="将城市、行程、体感、风格与品类限制全部重置为默认"
            >
              <RotateCcw size={13} /> 恢复默认偏好
            </button>
            <button type="button" className="mw-icon-btn" onClick={onClose} aria-label="关闭">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* HIGH-FREQUENCY 1: Primary City (343-city instant search + honest provenance) */}
        <div className="mw-pref-block">
          <div className="mw-pref-label">
            <MapPin size={14} /> 常住城市（支持全国 343 城中文 / 拼音 / 首字母检索）
          </div>

          <div className="mw-city-search-wrap">
            <Search size={14} className="mw-city-search-icon" />
            <input
              className="mw-input mw-city-search-input"
              value={cityQuery}
              onChange={(e) => setCityQuery(e.target.value)}
              placeholder="搜城市：如 成都 / cd / 哈尔滨 / hrb / 深圳 / sz / 拉萨"
            />
            {cityQuery && (
              <button
                type="button"
                className="mw-city-search-clear"
                onClick={() => setCityQuery('')}
                aria-label="清空搜索"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {citySearchResults.length > 0 ? (
            <div className="mw-city-search-results">
              {citySearchResults.map((c) => {
                const active = c.name === prefs.city
                return (
                  <button
                    key={`${c.province}-${c.name}`}
                    type="button"
                    className={`mw-city-result-item ${active ? 'is-active' : ''}`}
                    onClick={() => {
                      onUpdatePrefs({ city: c.name })
                      setCityQuery('')
                    }}
                  >
                    <div>
                      <strong>{c.name}</strong>
                      <span>{c.province}</span>
                    </div>
                    <em
                      className={
                        c.dataTier === 'cma_normal_anchor'
                          ? 'mw-tier-anchor'
                          : 'mw-tier-estimate'
                      }
                    >
                      {c.dataTier === 'cma_normal_anchor' ? '标准值锚点' : '区域气候近似估算'}
                    </em>
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="mw-chip-row" style={{ marginTop: 8 }}>
              {CHINA_CITIES.map((c) => (
                <button
                  key={c.city}
                  type="button"
                  className={`mw-chip ${c.city === prefs.city ? 'is-active' : ''}`}
                  onClick={() => onUpdatePrefs({ city: c.city })}
                >
                  {c.city}
                </button>
              ))}
            </div>
          )}

          {/* Honest Climate Provenance Bar */}
          <div className="mw-provenance-box">
            <div className="mw-provenance-top">
              <strong>
                当前常住：{cityMeta.name}（{cityMeta.province}）
              </strong>
              <span
                className={`mw-pill ${
                  cityMeta.dataTier === 'cma_normal_anchor' ? 'mw-pill-sage' : 'mw-pill-gold'
                }`}
              >
                <Info size={11} />
                {cityMeta.dataTier === 'cma_normal_anchor'
                  ? '1991–2020 气温标准值锚点'
                  : '区域气候近似估算'}
              </span>
            </div>
            <p className="mw-provenance-note">{cityMeta.dataBasisZh}</p>
          </div>
        </div>

        {/* HIGH-FREQUENCY 2: Long-term Thermal Bias (verified: +1=怕冷, 0=标准, -1=怕热) */}
        <div className="mw-pref-block">
          <div className="mw-pref-label">长期冷热体感</div>
          <div className="mw-toggle-row">
            {(
              [
                [1, '❄️ 怕冷 · 喜保暖'],
                [0, '⚖️ 标准体感'],
                [-1, '🔥 怕热 · 喜轻薄'],
              ] as const
            ).map(([bias, label]) => (
              <button
                key={bias}
                type="button"
                className={`mw-pref-toggle ${prefs.thermalBias === bias ? 'is-active' : ''}`}
                onClick={() => onUpdatePrefs({ thermalBias: bias })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* HIGH-FREQUENCY 3: Style Capsule (strictly decoupled from city!) */}
        <div className="mw-pref-block">
          <div className="mw-pref-label">
            <Sparkles size={14} /> 喜欢的穿搭风格（与城市独立解绑，切城不重置）
          </div>
          <div className="mw-chip-row">
            {STYLE_CAPSULES.map((style) => (
              <button
                key={style.id}
                type="button"
                className={`mw-chip ${prefs.styleId === style.id ? 'is-active' : ''}`}
                onClick={() => onUpdatePrefs({ styleId: style.id })}
                title={style.summary}
              >
                {style.labelZh}
              </button>
            ))}
          </div>
        </div>

        {/* HIGH-FREQUENCY 4: GB/T 1335 Label-Free Height Tiers & 8D Multi-Select Shape Modifiers */}
        {(() => {
          const normHeight = normalizeHeightBand(prefs.heightBand)
          const activeFocuses = normalizeShapeFocuses(prefs.shapeFocuses, prefs.shapeFocus)
          const activeShapeSummary = describeActiveShapeFocuses(activeFocuses)
          const hasAnyBody = normHeight !== 'unset' || activeFocuses.length > 0
          return (
            <div className="mw-pref-block">
              <div className="mw-pref-label" style={{ justifyContent: 'space-between', width: '100%' }}>
                <span>身高区间与身形修饰（可选，仅微调排序，绝不禁穿）</span>
                {hasAnyBody && (
                  <button
                    type="button"
                    className="mw-btn mw-btn-sm"
                    onClick={() =>
                      onUpdatePrefs({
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
              <p className="mw-body-authority-note" style={{ margin: '0 0 8px' }}>
                {HEIGHT_BAND_AUTHORITY_NOTE_ZH}
              </p>
              <div className="mw-pref-sublabel">身高档位（GB/T 1335 严格无重叠区间）</div>
              <div className="mw-chip-row" style={{ marginBottom: 10 }} role="radiogroup" aria-label="身高档位">
                {HEIGHT_BAND_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={normHeight === opt.id}
                    className={`mw-chip ${normHeight === opt.id ? 'is-active' : ''}`}
                    title={opt.gbt1335CodeZh}
                    onClick={() => onUpdatePrefs({ heightBand: opt.id })}
                  >
                    {opt.labelZh}
                  </button>
                ))}
              </div>
              <div className="mw-pref-sublabel">身形修饰（可多选，可跳过）：</div>
              <div className="mw-chip-row" role="group" aria-label="身形修饰重点（可多选）">
                {SHAPE_FOCUS_OPTIONS.map((opt) => {
                  const isSelected =
                    opt.id === 'unset' ? activeFocuses.length === 0 : activeFocuses.includes(opt.id)
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={isSelected}
                      className={`mw-chip ${isSelected ? 'is-active' : ''}`}
                      title={opt.hintZh}
                      onClick={() => {
                        const next = toggleShapeFocusSelection(activeFocuses, opt.id as 'unset' | ShapeFocusId)
                        onUpdatePrefs({ shapeFocuses: next, shapeFocus: next[0] ?? 'unset' })
                      }}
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
          )
        })()}

        {/* LOW-FREQUENCY COLLAPSIBLE SECTION: Multi-city stays, Bottom 3-state, Redlines & Wardrobe presets */}
        <div className="mw-more-prefs-card">
          <button
            type="button"
            className="mw-accordion-trigger"
            onClick={() => setMoreOpen((v) => !v)}
          >
            <span>
              更多定制：异地多城 / 品类限制 / 衣橱预设
              {prefs.stays.length > 0 && `（已加 ${prefs.stays.length} 城）`}
            </span>
            {moreOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>

          {moreOpen && (
            <div className="mw-more-prefs-body">
              {/* Multi-city Seasonal Stays */}
              <div className="mw-pref-subblock">
                <div className="mw-pref-label">
                  <Plane size={13} /> 添加其他常住或季节性城市（返乡 / 出差，最多 3 段）
                </div>

                <div className="mw-calendar-bar">{calendarSummary.text}</div>

                {prefs.stays.length > 0 && (
                  <div className="mw-stay-list">
                    {prefs.stays.map((st, idx) => {
                      const stMeta = getCityMetadata(st.city)
                      return (
                        <div key={`${st.city}-${st.season}-${idx}`} className="mw-stay-row">
                          <div className="mw-stay-row-meta">
                            <span>
                              <strong>{st.city}</strong> · {SEASON_LABEL_ZH[st.season]} · {st.days} 天
                            </span>
                            <em
                              className={
                                stMeta.dataTier === 'cma_normal_anchor'
                                  ? 'mw-tier-anchor'
                                  : 'mw-tier-estimate'
                              }
                            >
                              {stMeta.dataTier === 'cma_normal_anchor'
                                ? '标准值锚点'
                                : '区域气候近似估算'}
                            </em>
                          </div>
                          <button
                            type="button"
                            className="mw-icon-btn"
                            onClick={() => handleRemoveStay(idx)}
                            aria-label="移除异地行程"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}

                {prefs.stays.length < 3 && (
                  <div className="mw-stay-adder">
                    <div className="mw-stay-city-row">
                      <input
                        className="mw-input"
                        value={stayQuery}
                        onChange={(e) => setStayQuery(e.target.value)}
                        placeholder={`搜目的地城市（已选：${stayCity}）`}
                      />
                      <select
                        className="mw-select"
                        style={{ width: 96, flexShrink: 0 }}
                        value={staySeason}
                        onChange={(e) => setStaySeason(e.target.value as SeasonKey)}
                      >
                        <option value="winter">冬季</option>
                        <option value="transition">春秋</option>
                        <option value="summer">夏季</option>
                      </select>
                    </div>

                    {staySearchResults.length > 0 && (
                      <div className="mw-stay-suggestions">
                        {staySearchResults.slice(0, 6).map((c) => (
                          <button
                            key={`${c.province}-${c.name}`}
                            type="button"
                            className={`mw-chip mw-stay-suggestion-chip ${stayCity === c.name ? 'is-active' : ''}`}
                            onClick={() => {
                              setStayCity(c.name)
                              setStayQuery('')
                            }}
                          >
                            <span>
                              {c.name} ({c.province})
                            </span>
                            <em
                              className={
                                c.dataTier === 'cma_normal_anchor'
                                  ? 'mw-tier-anchor'
                                  : 'mw-tier-estimate'
                              }
                            >
                              {c.dataTier === 'cma_normal_anchor' ? '标准值锚点' : '区域近似估算'}
                            </em>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="mw-stay-selected-basis">
                      <span>
                        已选目的地：<strong>{selectedStayMeta.name}</strong>
                      </span>
                      <em
                        className={
                          selectedStayMeta.dataTier === 'cma_normal_anchor'
                            ? 'mw-tier-anchor'
                            : 'mw-tier-estimate'
                        }
                      >
                        {selectedStayMeta.dataTier === 'cma_normal_anchor'
                          ? '标准值锚点'
                          : '区域气候近似估算'}
                      </em>
                    </div>

                    <div className="mw-chip-row">
                      {STAY_DURATION_PRESETS.map((d) => (
                        <button
                          key={d.days}
                          type="button"
                          className={`mw-chip ${stayDays === d.days ? 'is-active' : ''}`}
                          onClick={() => setStayDays(d.days)}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      className="mw-btn mw-btn-sm mw-btn-primary"
                      onClick={handleAddStay}
                      disabled={stayCity === prefs.city}
                    >
                      <Plus size={13} /> 添加：{stayCity}（{SEASON_LABEL_ZH[staySeason]} · {stayDays}天）
                    </button>
                  </div>
                )}

                {/* Main-city heating override */}
                <div style={{ marginTop: 10 }}>
                  <div className="mw-pref-sublabel">主城冬季室内供暖</div>
                  <div className="mw-toggle-row">
                    {(
                      [
                        [null, '默认按城市'],
                        [true, '有供暖'],
                        [false, '无供暖'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={String(val)}
                        type="button"
                        className={`mw-pref-toggle ${prefs.heatingOverride === val ? 'is-active' : ''}`}
                        onClick={() => onUpdatePrefs({ heatingOverride: val })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 3-State Bottom Category Preference */}
              <div className="mw-pref-subblock">
                <div className="mw-pref-label">穿衣品类限制（下装范围）</div>
                <div className="mw-toggle-row">
                  {(
                    [
                      ['all', '不限（裙裤皆穿）'],
                      ['pants_only', '仅裤装'],
                      ['skirts_only', '仅裙装'],
                    ] as const satisfies readonly [BottomPreference, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`mw-pref-toggle ${prefs.bottomPreference === val ? 'is-active' : ''}`}
                      onClick={() => onUpdatePrefs({ bottomPreference: val })}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="mw-pref-sublabel" style={{ marginTop: 10 }}>
                  身材比例提醒（可选）
                </div>
                <div className="mw-toggle-row">
                  <button
                    type="button"
                    className={`mw-pref-toggle ${prefs.petiteRedline ? 'is-active' : ''}`}
                    onClick={() => onUpdatePrefs({ petiteRedline: !prefs.petiteRedline })}
                  >
                    防双长款压重心
                  </button>
                  <button
                    type="button"
                    className={`mw-pref-toggle ${prefs.pearBodyRedline ? 'is-active' : ''}`}
                    onClick={() => onUpdatePrefs({ pearBodyRedline: !prefs.pearBodyRedline })}
                  >
                    梨形遮假胯宽
                  </button>
                  <button
                    type="button"
                    className={`mw-pref-toggle ${prefs.broadShoulderRedline ? 'is-active' : ''}`}
                    onClick={() =>
                      onUpdatePrefs({ broadShoulderRedline: !prefs.broadShoulderRedline })
                    }
                  >
                    宽肩防显壮
                  </button>
                </div>
              </div>

              {/* Wardrobe Sample Presets + Clear / Restore (Protected with Backup Sandbox) */}
              <div className="mw-pref-subblock" style={{ marginBottom: 0 }}>
                <div className="mw-pref-label">
                  <UserCheck size={13} /> 衣橱示例与空衣橱测试（当前衣橱 {wardrobeCount} 件）
                </div>

                {sampleSandbox.active && (
                  <div className="mw-sandbox-banner is-inline">
                    <span>
                      当前为示例体验 · 已备份你的原衣橱（{sampleSandbox.backupCount} 件）与个人偏好
                    </span>
                    <button
                      type="button"
                      className="mw-btn mw-btn-sm mw-btn-primary"
                      onClick={async () => {
                        setPendingSampleAction(null)
                        await onExitSampleSandbox()
                        onClose()
                      }}
                    >
                      ← 退出并恢复我的衣橱与设置
                    </button>
                  </div>
                )}

                <div className="mw-chip-row" style={{ marginBottom: 8 }}>
                  {PERSONA_PRESETS.map((preset) => {
                    const active = preset.id === activePersonaId && wardrobeCount > 0
                    const title = PERSONA_PLAIN_TITLES[preset.id] ?? preset.name
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`mw-chip ${active ? 'is-active' : ''}`}
                        onClick={async () => {
                          setConfirmClearOpen(false)
                          if (isPersonalWardrobe && wardrobeCount > 0 && !sampleSandbox.active) {
                            setPendingSampleAction({
                              type: 'persona',
                              personaId: preset.id,
                              label: title,
                            })
                            return
                          }
                          await onSwitchPersona(preset.id)
                          onClose()
                        }}
                      >
                        {title} ({preset.wardrobe.length}件)
                      </button>
                    )
                  })}
                </div>

                {pendingSampleAction && (
                  <div className="mw-confirm-sample-bar" role="alert">
                    <p>
                      当前衣橱已有 <strong>{wardrobeCount}</strong>{' '}
                      件衣物。进入示例体验前将自动备份你的原衣橱，体验后可随时一键退回恢复。
                    </p>
                    <div className="mw-confirm-sample-actions">
                      <button
                        type="button"
                        className="mw-btn mw-btn-sm mw-btn-primary"
                        onClick={async () => {
                          const action = pendingSampleAction
                          setPendingSampleAction(null)
                          if (action.type === 'persona') {
                            await onSwitchPersona(action.personaId)
                          } else {
                            await onRestoreSampleWardrobe()
                          }
                          onClose()
                        }}
                      >
                        备份并体验示例
                      </button>
                      <button
                        type="button"
                        className="mw-btn mw-btn-sm"
                        onClick={() => setPendingSampleAction(null)}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {!confirmClearOpen ? (
                    <button
                      type="button"
                      className="mw-btn mw-btn-sm"
                      disabled={wardrobeCount === 0}
                      onClick={() => {
                        setPendingSampleAction(null)
                        setConfirmClearOpen(true)
                      }}
                    >
                      <Trash2 size={13} /> 清空衣橱（测试从零自建）
                    </button>
                  ) : (
                    <div className="mw-confirm-clear-bar" role="alert">
                      <span>确认清空当前 {wardrobeCount} 件衣物？</span>
                      <button
                        type="button"
                        className="mw-btn mw-btn-sm mw-btn-danger"
                        onClick={async () => {
                          await onClearWardrobe()
                          setConfirmClearOpen(false)
                          onClose()
                        }}
                      >
                        确认清空
                      </button>
                      <button
                        type="button"
                        className="mw-btn mw-btn-sm"
                        onClick={() => setConfirmClearOpen(false)}
                      >
                        取消
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    className="mw-btn mw-btn-sm"
                    onClick={async () => {
                      setConfirmClearOpen(false)
                      if (isPersonalWardrobe && wardrobeCount > 0 && !sampleSandbox.active) {
                        setPendingSampleAction({ type: 'restore' })
                        return
                      }
                      await onRestoreSampleWardrobe()
                      onClose()
                    }}
                  >
                    <RotateCcw size={13} /> 恢复示例衣橱
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
