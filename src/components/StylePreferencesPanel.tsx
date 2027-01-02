import { useEffect, useRef, useState } from 'react'
import { Check, Palette, RotateCcw, Sparkles } from 'lucide-react'
import type { LocalTrendPack } from '../engine/types.ts'
import { compileTrendWithFallback, type TrendCompileOutcome } from '../services/aiClient.ts'
import { compileTrendTextToPack, type StyleCapsuleId } from '../engine/index.ts'
import { FIT_LABELS, LENGTH_LABELS } from '../services/labels.ts'

export interface StyleCardMeta {
  readonly id: StyleCapsuleId
  readonly title: string
  readonly desc: string
  readonly activeHint: string
  readonly swatches: readonly [string, string, string, string]
}

export const VISUAL_STYLE_CARDS: readonly StyleCardMeta[] = [
  {
    id: 'neutral_all',
    title: '百搭实用优先（默认）',
    desc: '不追特定潮流，谁最百搭耐看、最能多穿旧衣谁排前面',
    activeHint: '按耐看百搭与旧衣复用率自然排序',
    swatches: ['#222428', '#FAFAF7', '#A6AAB2', '#4C7298'],
  },
  {
    id: 'quiet_commute',
    title: '极简通勤（干练质感）',
    desc: '偏爱驼/灰/米白/黑顺色，优先推垂感大衣、西装与利落直筒裤',
    activeHint: '推荐列表已优先将顺色干练搭配排在前列',
    swatches: ['#C3B091', '#5C6068', '#E6DEC8', '#1B1C20'],
  },
  {
    id: 'academia',
    title: '知识分子风（书卷叠穿）',
    desc: '偏爱牛津衬衫、针织开衫、灯芯绒与暖棕格纹层次',
    activeHint: '推荐列表已优先突出衬衫针织叠穿与书卷配色',
    swatches: ['#202E48', '#83283D', '#B66B32', '#969BA3'],
  },
  {
    id: 'clean_fit',
    title: '松弛日常（清爽休闲）',
    desc: '偏爱白 T、卫衣、原色牛仔与外松内紧日常感',
    activeHint: '推荐列表已优先展示干净清爽的日常休闲组合',
    swatches: ['#FAFAF7', '#E6DEC8', '#ACD2F1', '#4C7298'],
  },
  {
    id: 'urban_outdoor',
    title: '都市机能（防风利落）',
    desc: '偏爱冲锋夹克、工装锥形裤与橄榄绿/炭灰耐脏色系',
    activeHint: '推荐列表已优先突出利落防风外套与耐脏色系',
    swatches: ['#737D4A', '#414449', '#1B1C20', '#C3B091'],
  },
  {
    id: 'cozy_knit',
    title: '温柔雅致（轻熟裙装）',
    desc: '偏爱柔软针织、垂感/百褶过膝半裙与低饱和柔和色',
    activeHint: '推荐列表已优先展示柔和浅调与针织半裙搭配',
    swatches: ['#E8B8C2', '#E6DEC8', '#B66B32', '#FAFAF7'],
  },
  {
    id: 'vintage_workwear',
    title: '复古暖棕（秋冬美拉德）',
    desc: '偏爱焦糖、卡其、燕麦与毛呢/绒面温暖质感',
    activeHint: '推荐列表已优先展示焦糖卡其等温暖复古配色',
    swatches: ['#B66B32', '#C3B091', '#E6DEC8', '#737D4A'],
  },
]

const QUICK_PALETTE_WISHES: readonly {
  label: string
  prompt: string
  dots: readonly [string, string, string]
}[] = [
  { label: '黑白灰极简', prompt: '喜欢黑色白色灰色极简垂感利落剪裁', dots: ['#1B1C20', '#FAFAF7', '#969BA3'] },
  { label: '大地驼棕', prompt: '喜欢焦糖棕卡其燕麦色温暖毛呢质感', dots: ['#B66B32', '#C3B091', '#E6DEC8'] },
  { label: '清爽丹宁蓝白', prompt: '喜欢浅蓝牛仔蓝纯白清爽休闲搭配', dots: ['#4C7298', '#ACD2F1', '#FAFAF7'] },
  { label: '酒红复古点缀', prompt: '喜欢酒红藏青灰复古学院叠穿', dots: ['#83283D', '#202E48', '#A6AAB2'] },
]

const EXAMPLES = ['日杂松弛感，低调耐脏', '利落通勤，秋冬好脱穿', '温柔显高，有点针织质感']

function preferenceWords(pack: LocalTrendPack) {
  function group<K extends string>(weights: Partial<Record<K, number>>, labels: Record<K, string>) {
    return (Object.keys(weights) as K[]).map(key => ({ word: labels[key], weight: weights[key] ?? 0 }))
  }
  const words = [
    ...group(pack.colorBoosts, {
      black: '炭黑', gray: '灰色', white: '白色', navy: '藏青', denim_blue: '牛仔蓝',
      camel_brown: '驼棕', beige_oat: '燕麦米', olive_khaki: '橄榄卡其', bright_accent: '亮色点缀',
      burgundy_red: '酒红', pastel_soft: '柔和浅色',
    }),
    ...group(pack.textureBoosts, {
      fuzzy: '绒感针织', smooth: '光面丝滑', balanced: pack.styleTags.some(tag => tag.includes('工装')) ? '挺括耐磨' : '挺括垂顺',
    }),
    ...group(pack.fitBoosts, FIT_LABELS),
    ...group(pack.lengthBoosts, LENGTH_LABELS),
  ].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight))
  const likes = words.filter(w => w.weight > 0).map(w => w.word)
  const avoids = words.filter(w => w.weight < 0).map(w => w.word)
  const summary = [
    likes.length && `偏爱${likes.slice(0, 3).join('、')}`,
    avoids.length && `少选${avoids.slice(0, 2).join('、')}`,
  ].filter(Boolean).join('，')
  return { likes, avoids, summary }
}

interface StylePreferencesPanelProps {
  styleId: StyleCapsuleId
  customTrendPack: LocalTrendPack | null
  onSelectStyleId: (id: StyleCapsuleId) => void
  onApplyCustomPreference: (pack: LocalTrendPack | null, summaryLabel?: string) => void
}

export function StylePreferencesPanel({
  styleId,
  customTrendPack,
  onSelectStyleId,
  onApplyCustomPreference,
}: StylePreferencesPanelProps) {
  const [wishText, setWishText] = useState('')
  const [loading, setLoading] = useState(false)
  const [preview, setPreview] = useState<TrendCompileOutcome | null>(null)
  const request = useRef<AbortController | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const activeCard = VISUAL_STYLE_CARDS.find((c) => c.id === styleId) ?? VISUAL_STYLE_CARDS[0]
  const customSummary = customTrendPack ? preferenceWords(customTrendPack).summary : null
  const isDefault = !customTrendPack && styleId === 'neutral_all'
  const words = preview && preferenceWords(preview.pack)

  function edit(text: string) {
    request.current?.abort()
    request.current = null
    setLoading(false)
    setPreview(null)
    setWishText(text)
  }

  // Both the drawer and the recommendation page can change the active choice.
  useEffect(() => {
    edit('')
    return () => request.current?.abort()
  }, [styleId, customTrendPack])

  async function align() {
    if (loading || !wishText.trim()) return
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    const result = await compileTrendWithFallback(wishText, '全国', '四季', { signal: controller.signal })
    if (controller.signal.aborted) return
    request.current = null
    setLoading(false)
    setPreview(result)
  }

  function applyWish(raw: string, presetLabel: string) {
    const pack = compileTrendTextToPack(raw, '个人偏好', '四季', 'preference')
    const summary = `${presetLabel} · ${preferenceWords(pack).summary}`
    edit('')
    onApplyCustomPreference({ ...pack, summary }, summary)
  }

  return (
    <div className="mw-style-panel-wrap">
      {/* Plain-Language Live Status Strip */}
      <div className="mw-style-status-bar" role="status">
        <div className="mw-style-status-copy">
          <span className="mw-style-status-dot" />
          <div>
            <strong>
              {customTrendPack
                ? `当前偏好：${customSummary}`
                : `当前风格：${activeCard.title}`}
            </strong>
            <span>
              {customTrendPack
                ? '只调整推荐顺序，所有合适的搭配都会保留'
                : activeCard.activeHint}
            </span>
          </div>
        </div>
        {!isDefault && (
          <button
            type="button"
            className="mw-btn mw-btn-sm"
            style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
            onClick={() => {
              onApplyCustomPreference(null)
              onSelectStyleId('neutral_all')
            }}
          >
            <RotateCcw size={12} /> 恢复默认百搭
          </button>
        )}
      </div>

      <section className="mw-style-wish-box mw-style-align" aria-label="一句话描述你的穿搭偏好">
        <label>
          <strong className="mw-style-wish-head"><Sparkles size={15} /> 一句话描述你的穿搭偏好</strong>
          <textarea
            ref={input}
            className="mw-input"
            value={wishText}
            maxLength={200}
            rows={2}
            placeholder="比如，想穿得酷一点，别太紧身，耐脏显高"
            onChange={e => edit(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (!preview) void align()
              }
            }}
          />
        </label>
        {!preview && (
          <>
            <div className="mw-chip-row">
              {EXAMPLES.map(example => (
                <button type="button" className="mw-chip" key={example} onClick={() => edit(example)}>
                  {example}
                </button>
              ))}
            </div>
            <small>只发送这句话和通用地区、季节，不传衣橱和照片。请勿填写个人信息。</small>
            <div className="mw-style-actions">
              <button type="button" className="mw-btn mw-btn-primary mw-btn-sm" disabled={!wishText.trim() || loading}
                onClick={align} aria-busy={loading}>
                {loading ? '正在对齐…' : 'AI 智能对齐'}
              </button>
              {loading && <button type="button" className="mw-btn mw-btn-sm" onClick={() => edit(wishText)}>取消</button>}
            </div>
          </>
        )}
        {preview && words && (
          <div className="mw-style-preview" aria-live="polite">
            <div className="mw-style-source">
              {preview.source === 'cloud' && <Sparkles size={13} />}
              {words.summary ? preview.notice : '本地词典未找到匹配词'}
            </div>
            {preview.source === 'local' && <small>{preview.fallbackReason}</small>}
            {words.summary ? (
              <>
                <p>{preview.source === 'cloud' ? preview.pack.summary : `${words.summary}。`}</p>
                {words.likes.length > 0 && <div className="mw-style-words">
                  <strong>偏爱</strong>{words.likes.map(word => <span key={word}>{word}</span>)}
                </div>}
                {words.avoids.length > 0 && <div className="mw-style-words is-avoid">
                  <strong>避开</strong>{words.avoids.map(word => <span key={word}>{word}</span>)}
                </div>}
                <small>应用偏好后只调整推荐顺序，仍会保留所有合适的搭配。</small>
              </>
            ) : <p>试试写出喜欢的颜色、面料或版型，比如“藏青色，宽松一点”。</p>}
            <div className="mw-style-actions">
              {words.summary && <button type="button" className="mw-btn mw-btn-primary mw-btn-sm" onClick={() => {
                onApplyCustomPreference({ ...preview.pack, summary: preview.source === 'local' ? words.summary : preview.pack.summary }, words.summary)
                edit('')
              }}>应用这套偏好</button>}
              <button type="button" className="mw-btn mw-btn-sm" onClick={() => {
                edit(wishText)
                input.current?.focus()
              }}>改一改</button>
              <button type="button" className="mw-btn mw-btn-sm" onClick={() => edit('')}>清除</button>
            </div>
          </div>
        )}
      </section>

      {/* 7 Visual Color-Palette Style Cards */}
      <div className="mw-style-cards-grid" role="radiogroup" aria-label="选择穿搭风格偏好">
        {VISUAL_STYLE_CARDS.map((card) => {
          const isSelected = !customTrendPack && styleId === card.id
          return (
            <button
              key={card.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              className={`mw-style-card ${isSelected ? 'is-selected' : ''}`}
              onClick={() => {
                edit('')
                if (customTrendPack) onApplyCustomPreference(null)
                onSelectStyleId(card.id)
              }}
            >
              <div className="mw-style-card-top">
                <strong className="mw-style-card-title">{card.title}</strong>
                {isSelected && (
                  <span className="mw-style-active-pill">
                    <Check size={11} /> 当前使用
                  </span>
                )}
              </div>

              <div className="mw-style-palette-dots" aria-hidden="true">
                {card.swatches.map((hex, i) => (
                  <span
                    key={`${card.id}-${i}`}
                    className="mw-style-palette-dot"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>

              <p className="mw-style-card-desc">{card.desc}</p>
            </button>
          )
        })}
      </div>

      {/* Lightweight Optional Custom Color Palette & Wish Section */}
      <section className="mw-style-wish-box" aria-label="自定义偏爱色系与小愿望">
        <div className="mw-style-wish-head">
          <Palette size={14} />
          <strong>一键应用偏爱色系</strong>
        </div>

        <div className="mw-chip-row">
          {QUICK_PALETTE_WISHES.map((w) => (
            <button
              key={w.label}
              type="button"
              className="mw-chip mw-wish-palette-chip"
              onClick={() => applyWish(w.prompt, w.label)}
            >
              <span className="mw-wish-mini-dots" aria-hidden="true">
                {w.dots.map((hex, i) => (
                  <i key={i} style={{ backgroundColor: hex }} />
                ))}
              </span>
              <span>{w.label}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
