import { isLocalPhoto } from '../services/photoToPencilShader.ts'
import { useState, type ChangeEvent, type FormEvent } from 'react'
import { AlertCircle, Camera, Sparkles, X } from 'lucide-react'
import type {
  BottomSubType,
  ColorFamily,
  FiveDimGarment,
  FitTier,
  LayerRole,
  LengthTier,
  TextureTier,
  ThicknessTier,
} from '../engine/types.ts'
import {
  COLOR_WORDS,
  isGarmentPatternEstimated,
  NEUTRAL_UNKNOWN_HEX,
  resolveGarmentHex,
  resolveGarmentPattern,
  type ExtendedFiveDimGarment,
  type GarmentPattern,
} from '../engine/index.ts'
import {
  mapHexToColorFamily,
  modelGarmentFromPhoto,
  type PhotoModelingResult,
} from '../services/garmentModeling.ts'
import {
  getQuickCategoryPreset,
  inferMinimalDraftFromTitle,
  QUICK_CATEGORY_PRESETS,
  resolveQuickCategoryId,
  type QuickCategoryId,
} from '../services/garmentQuickDraft.ts'
import {
  BOTTOM_SUBTYPE_LABELS,
  findBuiltInColorFamilyByHex,
  FIT_LABELS,
  getCustomPickerSelection,
  getGarmentColorLabel,
  LENGTH_LABELS,
  QUICK_COLOR_SWATCHES,
  TEXTURE_LABELS,
  THICKNESS_LABELS,
} from '../services/labels.ts'
import {
  extractCatalogAutoBase,
  formatAutoGarmentName,
  resolveShortColorPrefix,
} from '../services/wardrobeCatalog.ts'
import { GarmentIllustration } from './GarmentIllustration.tsx'
import { PatternPills } from './PatternPills.tsx'

interface GarmentModalProps {
  initial: FiveDimGarment | null
  hasSelectedCandidate?: boolean
  defaultCategoryHint?: QuickCategoryId
  prefilledPhoto?: PhotoModelingResult | null
  initialError?: string | null
  onClose: () => void
  onSave: (garment: FiveDimGarment, opts?: { tryWithCandidate?: boolean }) => Promise<void>
}

const ALL_LENGTHS: readonly LengthTier[] = ['cropped', 'regular', 'mid_long', 'long']
const ALL_FITS: readonly FitTier[] = ['slim', 'regular', 'relaxed']
const ALL_TEXTURES: readonly TextureTier[] = ['smooth', 'balanced', 'fuzzy']
const ALL_THICKNESSES: readonly ThicknessTier[] = ['thin', 'medium', 'thick']

export function GarmentModal({
  initial,
  hasSelectedCandidate = false,
  defaultCategoryHint,
  prefilledPhoto = null,
  initialError = null,
  onClose,
  onSave,
}: GarmentModalProps) {
  const hintPreset = defaultCategoryHint ? getQuickCategoryPreset(defaultCategoryHint) : null

  const initRoles: LayerRole[] = initial
    ? [...initial.roles]
    : prefilledPhoto
      ? [...prefilledPhoto.inferredRoles]
      : hintPreset
        ? [...hintPreset.roles]
        : ['mid']
  const initBottomSub: BottomSubType = initial?.bottomSubType
    ?? prefilledPhoto?.inferredBottomSubType
    ?? hintPreset?.bottomSubType
    ?? 'pants'
  const initFamily = initial?.family
    ?? prefilledPhoto?.inferredFamily
    ?? hintPreset?.family
    ?? '毛衣'
  const initColor: ColorFamily = initial?.color ?? prefilledPhoto?.colorFamily ?? 'gray'
  const initColorHex: string | undefined = initial
    ? (initial.colorHex ? resolveGarmentHex(initial) : undefined)
    : prefilledPhoto
      ? prefilledPhoto.primaryHex
      : undefined
  const initPriceStr = initial?.priceCny !== undefined ? String(initial.priceCny) : ''

  const [name, setName] = useState(initial?.name ?? '')
  const [roles, setRoles] = useState<LayerRole[]>(initRoles)
  const [bottomSubType, setBottomSubType] = useState<BottomSubType>(initBottomSub)
  const [family, setFamily] = useState<string>(initFamily)
  const [tags, setTags] = useState<readonly string[] | undefined>(
    (initial as ExtendedFiveDimGarment | null)?.tags ?? hintPreset?.tags,
  )
  const [color, setColor] = useState<ColorFamily>(initColor)
  const [colorHex, setColorHex] = useState<string | undefined>(initColorHex)
  const [length, setLength] = useState<LengthTier>(
    initial?.length ?? prefilledPhoto?.inferredLength ?? hintPreset?.defaultLength ?? 'regular',
  )
  const [fit, setFit] = useState<FitTier>(initial?.fit ?? prefilledPhoto?.inferredFit ?? 'regular')
  const [texture, setTexture] = useState<TextureTier>(
    initial?.texture ?? prefilledPhoto?.inferredTexture ?? 'balanced',
  )
  const [thickness, setThickness] = useState<ThicknessTier>(
    initial?.thickness ?? prefilledPhoto?.inferredThickness ?? hintPreset?.defaultThickness ?? 'medium',
  )
  const [pattern, setPattern] = useState<GarmentPattern>(
    initial ? resolveGarmentPattern(initial) : prefilledPhoto?.inferredPattern ?? 'solid',
  )
  const [patternEstimated, setPatternEstimated] = useState<boolean>(
    initial ? isGarmentPatternEstimated(initial) : prefilledPhoto?.patternEstimated ?? true,
  )
  const [priceInput, setPriceInput] = useState(initPriceStr)
  const [imageThumb, setImageThumb] = useState<string | undefined>(
    initial?.imageThumb ?? prefilledPhoto?.dataUrl,
  )
  const [photoAutoName, setPhotoAutoName] = useState<string>(
    prefilledPhoto?.inferredGarmentName ?? '',
  )
  const [modelingHint, setModelingHint] = useState(
    prefilledPhoto
      ? `已自动识别：${prefilledPhoto.inferredGarmentName} · ${prefilledPhoto.primaryHex.toUpperCase()}`
      : '',
  )
  const [inlineError, setInlineError] = useState<string | null>(initialError)
  const [compressing, setCompressing] = useState(false)
  const [saving, setSaving] = useState(false)

  // Manual touch locks (only active in add mode; cleared when name is emptied or a new photo is uploaded)
  const [userTouchedCategory, setUserTouchedCategory] = useState(false)
  const [userTouchedColor, setUserTouchedColor] = useState(false)
  const [userTouchedPattern, setUserTouchedPattern] = useState(false)
  const [userTouchedDetails, setUserTouchedDetails] = useState(false)

  // Auto-generated name base (present only for catalog/auto-named garments; cleared immediately if user types a custom name)
  const initialAutoBase = initial
    ? ((initial as ExtendedFiveDimGarment).autoNameBase &&
      initial.name.endsWith((initial as ExtendedFiveDimGarment).autoNameBase!)
        ? (initial as ExtendedFiveDimGarment).autoNameBase!
        : extractCatalogAutoBase(initial.name))
    : null
  const [autoNameBase, setAutoNameBase] = useState<string | null>(initialAutoBase)
  const [userEditedName, setUserEditedName] = useState(false)

  const initialColorPrefix =
    initial && initialAutoBase
      ? initial.name
          .slice(0, initial.name.length - initialAutoBase.length)
          .replace(/(?:条纹|格纹|印花)$/, '')
      : ''

  const syncAutoNameIfManaged = (
    nextColor: ColorFamily,
    nextHex: string | undefined,
    nextPattern: GarmentPattern,
  ) => {
    if (!initial || userEditedName || !autoNameBase) return
    const unchangedColor =
      nextColor === initColor &&
      (nextHex ?? '').toLowerCase() === (initColorHex ?? '').toLowerCase()
    const colorLabel =
      unchangedColor && initialColorPrefix
        ? initialColorPrefix
        : resolveShortColorPrefix(nextColor, nextHex)
    setName(formatAutoGarmentName(autoNameBase, colorLabel, nextPattern))
  }

  const activeCategoryId = resolveQuickCategoryId({
    name: name.trim() || photoAutoName,
    family,
    tags,
    roles,
    bottomSubType: roles.includes('bottom') ? bottomSubType : undefined,
  })
  const activePreset = getQuickCategoryPreset(activeCategoryId)

  const effectiveDisplayName = name.trim() || photoAutoName || (imageThumb ? activePreset.autoPhotoName : '')

  const draftForColor: ExtendedFiveDimGarment = {
    id: initial?.id ?? 'preview_item',
    family: family || activePreset.family,
    name: effectiveDisplayName || activePreset.autoPhotoName,
    roles,
    bottomSubType: roles.includes('bottom') ? bottomSubType : undefined,
    color,
    colorHex,
    length,
    fit,
    texture,
    thickness,
    pattern,
    patternEstimated,
    patternConfidence: patternEstimated ? 0.55 : 1,
    ...(tags ? { tags } : {}),
    confidence: { color: 1, length: 1, fit: 1, texture: 1, thickness: 1 },
    source: 'confirmed',
    imageThumb,
  }
  const resolvedPreviewHex =
    colorHex ?? (name.trim() ? resolveGarmentHex(draftForColor) : NEUTRAL_UNKNOWN_HEX)
  const { activeSwatch, customColor } = getCustomPickerSelection(draftForColor, resolvedPreviewHex)
  const previewGarment: ExtendedFiveDimGarment = {
    ...draftForColor,
    colorHex: resolvedPreviewHex,
  }

  const handleSelectQuickCategory = (catId: QuickCategoryId) => {
    const preset = getQuickCategoryPreset(catId)
    setUserTouchedCategory(true)
    setRoles([...preset.roles])
    setFamily(preset.family)
    setTags(preset.tags)
    if (preset.bottomSubType) {
      setBottomSubType(preset.bottomSubType)
    }
    if (!initial && !userTouchedDetails) {
      if (preset.defaultLength) setLength(preset.defaultLength)
      setThickness(preset.defaultThickness)
    }
    setInlineError(null)
  }

  const handleNameChange = (nextVal: string) => {
    setName(nextVal)
    setUserEditedName(true)
    setAutoNameBase(null)
    setInlineError(null)
    if (initial) return

    if (!nextVal.trim()) {
      setUserTouchedCategory(false)
      setUserTouchedColor(false)
      setUserTouchedPattern(false)
      setUserTouchedDetails(false)
      return
    }

    const inferred = inferMinimalDraftFromTitle(nextVal)
    if (!inferred) return

    if (!userTouchedCategory && inferred.hasCategorySignal) {
      setRoles([...inferred.roles])
      setFamily(inferred.family)
      setTags(inferred.tags)
      if (inferred.bottomSubType) {
        setBottomSubType(inferred.bottomSubType)
      }
    }
    if (!userTouchedColor && inferred.hasColorSignal) {
      setColor(inferred.color)
      // Map generic 黑 to the quick-add swatch, preserving explicit shades like 墨黑.
      setColorHex(inferred.colorHex === COLOR_WORDS.black['黑']
        ? COLOR_WORDS.black['曜石黑']
        : inferred.colorHex)
    }
    if (!userTouchedPattern) {
      setPattern(inferred.pattern)
      setPatternEstimated(inferred.patternEstimated)
    }
    if (!userTouchedDetails) {
      setLength(inferred.length)
      setFit(inferred.fit)
      setTexture(inferred.texture)
      setThickness(inferred.thickness)
      if (inferred.priceCny !== undefined && !priceInput.trim()) {
        setPriceInput(String(inferred.priceCny))
      }
    }
  }

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setCompressing(true)
    setInlineError(null)
    try {
      const modeled = await modelGarmentFromPhoto(file)
      setImageThumb(modeled.dataUrl)
      setPhotoAutoName(modeled.inferredGarmentName)
      setColor(modeled.colorFamily)
      setColorHex(modeled.primaryHex)
      setLength(modeled.inferredLength)
      setFit(modeled.inferredFit)
      setTexture(modeled.inferredTexture)
      setThickness(modeled.inferredThickness)
      setPattern(modeled.inferredPattern)
      setPatternEstimated(modeled.patternEstimated)
      if (!initial) {
        // Uploading a fresh photo resets manual category/color locks so photo structure takes effect immediately
        setUserTouchedCategory(false)
        setUserTouchedColor(false)
        setUserTouchedPattern(false)
        setUserTouchedDetails(false)
        setRoles([...modeled.inferredRoles])
        setFamily(modeled.inferredFamily)
        if (modeled.inferredBottomSubType) {
          setBottomSubType(modeled.inferredBottomSubType)
        }
      }
      setModelingHint(
        `已自动识别：${modeled.inferredGarmentName} · ${modeled.primaryHex.toUpperCase()}`,
      )
    } catch {
      setModelingHint('')
      setInlineError('图片无法识别，请重新选择清晰照片，或直接输入衣物名称（如：黑色直筒裤）')
    } finally {
      setCompressing(false)
      e.target.value = ''
    }
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const trimmedName = effectiveDisplayName.trim()
    if (!trimmedName) {
      setInlineError('请上传一张衣物照片，或输入衣服名称（例如：黑色直筒裤）。')
      return
    }
    setSaving(true)
    try {
      let garment: FiveDimGarment
      const trimmedPrice = priceInput.trim()
      const parsedPrice = trimmedPrice ? Number(trimmedPrice) : undefined
      const validPrice =
        parsedPrice !== undefined && Number.isFinite(parsedPrice) && parsedPrice > 0
          ? Math.round(parsedPrice)
          : undefined

      if (initial) {
        // Preserve v0.5.1 regression invariant: untouched fields (including priceCny, clo, source)
        // and untouched dimension confidences MUST remain 100% verbatim!
        const prevResolvedHex = (initial.colorHex ?? resolveGarmentHex(initial)).toUpperCase()
        const nextResolvedHex = resolvedPreviewHex.toUpperCase()
        const colorChanged = color !== initial.color || nextResolvedHex !== prevResolvedHex
        const lengthChanged = length !== initial.length
        const fitChanged = fit !== initial.fit
        const textureChanged = texture !== initial.texture
        const thicknessChanged = thickness !== initial.thickness
        const prevPattern = resolveGarmentPattern(initial)
        const prevPatternEst = isGarmentPatternEstimated(initial)
        const patternChanged = pattern !== prevPattern || patternEstimated !== prevPatternEst
        const rolesChanged =
          roles.length !== initial.roles.length || roles.some((r, idx) => r !== initial.roles[idx])
        const nextHasBottom = roles.includes('bottom')
        const nextBottomSubType = nextHasBottom ? bottomSubType : undefined
        const bottomSubTypeChanged = nextBottomSubType !== initial.bottomSubType
        const priceChanged = trimmedPrice !== initPriceStr

        const nextConfidence: Partial<
          Record<'color' | 'length' | 'fit' | 'texture' | 'thickness', number>
        > = { ...initial.confidence }
        if (colorChanged) nextConfidence.color = 1
        if (lengthChanged) nextConfidence.length = 1
        if (fitChanged) nextConfidence.fit = 1
        if (textureChanged) nextConfidence.texture = 1
        if (thicknessChanged) nextConfidence.thickness = 1

        const prevTags = (initial as ExtendedFiveDimGarment).tags
        const tagsChanged = JSON.stringify(tags ?? null) !== JSON.stringify(prevTags ?? null)

        garment = {
          ...initial,
          ...(trimmedName !== initial.name ? { name: trimmedName } : {}),
          ...(rolesChanged || tagsChanged ? { roles: [...roles], family } : {}),
          ...(tagsChanged ? (tags ? { tags } : { tags: undefined }) : {}),
          ...(colorChanged ? { color, colorHex: resolvedPreviewHex } : {}),
          ...(lengthChanged ? { length } : {}),
          ...(fitChanged ? { fit } : {}),
          ...(textureChanged ? { texture } : {}),
          ...(thicknessChanged ? { thickness } : {}),
          ...(patternChanged
            ? {
                pattern,
                patternEstimated,
                patternConfidence: patternEstimated ? 0.55 : 1,
              }
            : {}),
          ...(imageThumb !== initial.imageThumb ? { imageThumb } : {}),
          confidence: nextConfidence,
        } as ExtendedFiveDimGarment
        if (bottomSubTypeChanged) {
          if (nextBottomSubType !== undefined) {
            garment.bottomSubType = nextBottomSubType
          } else {
            delete garment.bottomSubType
          }
        }
        if (userEditedName) {
          delete (garment as ExtendedFiveDimGarment).autoNameBase
        } else if (autoNameBase) {
          ;(garment as ExtendedFiveDimGarment).autoNameBase = autoNameBase
        }
        if (priceChanged) {
          if (validPrice !== undefined) {
            garment.priceCny = validPrice
          } else {
            delete garment.priceCny
          }
        }
      } else {
        garment = {
          ...previewGarment,
          id: `item_${Date.now()}`,
          family: family || trimmedName,
          name: trimmedName,
          roles: [...roles],
          ...(validPrice !== undefined ? { priceCny: validPrice } : {}),
          confidence: { color: 1, length: 1, fit: 1, texture: 1, thickness: 1 },
          source: 'confirmed',
        }
        if (!roles.includes('bottom')) {
          delete garment.bottomSubType
        }
        if (imageThumb === undefined) {
          delete garment.imageThumb
        }
      }
      await onSave(garment, { tryWithCandidate: !initial && hasSelectedCandidate })
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const submitLabel = saving
    ? '保存中…'
    : !initial && hasSelectedCandidate
      ? '保存并试搭'
      : '保存进我的衣橱'

  return (
    <div
      className="mw-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={initial ? '编辑衣橱单品' : '添加我的旧衣'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="mw-modal mw-modal-wide mw-modal-sticky-shell">
        <div className="mw-modal-header">
          <div>
            <span className="mw-step-kicker">
              {initial ? '编辑单品' : '极简录衣 · 只需 1 步'}
            </span>
            <h2 className="mw-modal-title">{initial ? '编辑衣橱单品' : '添加我的旧衣'}</h2>
          </div>
          <button type="button" className="mw-icon-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <form className="mw-modal-form-shell" onSubmit={handleSubmit}>
          <div className="mw-modal-scroll-body">
            {inlineError && (
              <div className="mw-chooser-inline-error" role="alert" style={{ marginBottom: 12 }}>
                <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{inlineError}</span>
              </div>
            )}

            {/* Item 1: Live 2.5D Preview + Photo OR Name (either one is enough) */}
            <div className="mw-modal-preview">
              <div className="mw-modal-preview-art">
                <GarmentIllustration garment={previewGarment} size={96} />
              </div>
              <div className="mw-modal-preview-info">
                <label className="mw-btn mw-btn-primary mw-btn-sm" style={{ cursor: 'pointer' }}>
                  <Camera size={14} />
                  {compressing
                    ? '正在识别色票与品类…'
                    : inlineError
                      ? '重新选图'
                      : '拍照 / 选图自动填'}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoUpload}
                    style={{ display: 'none' }}
                  />
                </label>
                <p className="mw-modal-preview-hint">
                  {modelingHint ? (
                    <>
                      <Sparkles size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                      {modelingHint}
                    </>
                  ) : (
                    '拍一张图，或直接写名字（如「黑色直筒裤」），品类与颜色会自动同步。'
                  )}
                </p>
                {isLocalPhoto(imageThumb) && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <img
                      src={imageThumb}
                      alt="实拍缩图"
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: 6,
                        objectFit: 'cover',
                        border: '1px solid var(--mw-line)',
                      }}
                    />
                    <span style={{ fontSize: 11.5, color: 'var(--mw-muted)' }}>已附实拍缩略图</span>
                  </div>
                )}
              </div>
            </div>

          <div className="mw-form-field">
            <label htmlFor="mw-garment-name-input">
              衣物名称{imageThumb ? '（可选，留空将按识别结果命名）' : '（或上方直接传图）'}
            </label>
            <input
              id="mw-garment-name-input"
              className="mw-input"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder={
                photoAutoName
                  ? `留空将保存为「${photoAutoName}」`
                  : '例如：黑色直筒裤、浅蓝牛津纺衬衫、燕麦色羊绒毛衣'
              }
              autoFocus={!initial}
            />
          </div>

          {/* Item 2: 6 Intuitive Single-Select Category Pills */}
          <div className="mw-form-field">
            <label>品类</label>
            <div className="mw-chip-row" role="radiogroup" aria-label="选择衣物品类">
              {QUICK_CATEGORY_PRESETS.map((preset) => {
                const isActive = activeCategoryId === preset.id
                return (
                  <button
                    type="button"
                    key={preset.id}
                    role="radio"
                    aria-checked={isActive}
                    className={`mw-chip ${isActive ? 'is-active' : ''}`}
                    onClick={() => handleSelectQuickCategory(preset.id)}
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Item 3: 13 Curated Color Swatches + Custom Color Picker */}
          <div className="mw-form-field">
            <label>
              颜色（当前：
              <span
                className="mw-swatch-dot"
                style={{
                  backgroundColor: resolvedPreviewHex,
                  display: 'inline-block',
                  verticalAlign: '-1px',
                  margin: '0 4px',
                }}
              />
              {getGarmentColorLabel(previewGarment)}）
            </label>
            <div className="mw-chip-row">
              {QUICK_COLOR_SWATCHES.map((swatch, idx) => (
                <button
                  type="button"
                  key={swatch.label}
                  aria-pressed={idx === activeSwatch}
                  className={`mw-chip ${idx === activeSwatch ? 'is-active' : ''}`}
                  onClick={() => {
                    setUserTouchedColor(true)
                    setColor(swatch.family)
                    setColorHex(swatch.hex)
                    syncAutoNameIfManaged(swatch.family, swatch.hex, pattern)
                  }}
                >
                  <span className="mw-swatch-dot" style={{ backgroundColor: swatch.hex }} />
                  {swatch.label}
                </button>
              ))}
              <label className={`mw-chip mw-custom-color-chip ${customColor ? 'is-active' : ''}`} title="自定义取色">
                <span
                  className="mw-swatch-dot"
                  style={{ backgroundColor: resolvedPreviewHex }}
                />
                <span>自定义</span>
                <input
                  type="color"
                  value={resolvedPreviewHex}
                  onChange={(e) => {
                    const nextHex = e.target.value.toUpperCase()
                    const nextFamily = findBuiltInColorFamilyByHex(nextHex) ?? mapHexToColorFamily(nextHex)
                    setUserTouchedColor(true)
                    setColor(nextFamily)
                    setColorHex(nextHex)
                    syncAutoNameIfManaged(nextFamily, nextHex, pattern)
                  }}
                  style={{
                    width: 1,
                    height: 1,
                    opacity: 0,
                    position: 'absolute',
                    pointerEvents: 'none',
                  }}
                />
              </label>
            </div>
          </div>

          {/* Item 4: 4-Icon Pattern Selector (Pure Solid / Stripe / Check / Print) */}
          <div className="mw-form-field">
            <label>纹样（未知默认纯色，点选后永久记住）</label>
            <PatternPills
              value={pattern}
              estimated={patternEstimated}
              onChange={(nextPat) => {
                setUserTouchedPattern(true)
                setPattern(nextPat)
                setPatternEstimated(false)
                syncAutoNameIfManaged(color, colorHex ?? resolvedPreviewHex, nextPat)
              }}
            />
          </div>

          {/* Default-Collapsed Auto-Inferred Details */}
          <details className="mw-modal-details-collapse">
            <summary>
              更多细节（可选，已自动推断：{LENGTH_LABELS[length]} · {FIT_LABELS[fit]} ·{' '}
              {THICKNESS_LABELS[thickness]}）
            </summary>

            <div className="mw-modal-details-body">
              {roles.includes('bottom') && (
                <div className="mw-form-field">
                  <label>下装细分</label>
                  <div className="mw-chip-row">
                    {(['pants', 'shorts', 'skirt'] as const).map((sub) => (
                      <button
                        type="button"
                        key={sub}
                        className={`mw-chip ${bottomSubType === sub ? 'is-active' : ''}`}
                        onClick={() => {
                          setUserTouchedCategory(true)
                          setBottomSubType(sub)
                          setFamily(sub === 'skirt' ? '半身裙' : sub === 'shorts' ? '短裤' : '长裤')
                        }}
                      >
                        {BOTTOM_SUBTYPE_LABELS[sub]}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="mw-form-field">
                <label>长短与版型松紧</label>
                <div className="mw-chip-row" style={{ marginBottom: 6 }}>
                  {ALL_LENGTHS.map((l) => (
                    <button
                      type="button"
                      key={l}
                      className={`mw-chip ${length === l ? 'is-active' : ''}`}
                      onClick={() => {
                        setUserTouchedDetails(true)
                        setLength(l)
                      }}
                    >
                      {LENGTH_LABELS[l]}
                    </button>
                  ))}
                </div>
                <div className="mw-chip-row">
                  {ALL_FITS.map((f) => (
                    <button
                      type="button"
                      key={f}
                      className={`mw-chip ${fit === f ? 'is-active' : ''}`}
                      onClick={() => {
                        setUserTouchedDetails(true)
                        setFit(f)
                      }}
                    >
                      {FIT_LABELS[f]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mw-form-field">
                <label>面料肌理与厚薄</label>
                <div className="mw-chip-row">
                  {ALL_TEXTURES.map((t) => (
                    <button
                      type="button"
                      key={t}
                      className={`mw-chip ${texture === t ? 'is-active' : ''}`}
                      onClick={() => {
                        setUserTouchedDetails(true)
                        setTexture(t)
                      }}
                    >
                      {TEXTURE_LABELS[t]}
                    </button>
                  ))}
                  {ALL_THICKNESSES.map((th) => (
                    <button
                      type="button"
                      key={th}
                      className={`mw-chip ${thickness === th ? 'is-active' : ''}`}
                      onClick={() => {
                        setUserTouchedDetails(true)
                        setThickness(th)
                      }}
                    >
                      {THICKNESS_LABELS[th]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mw-form-field" style={{ marginBottom: 0 }}>
                <label htmlFor="mw-garment-price-input">购入价格（可选，人民币 ¥）</label>
                <input
                  id="mw-garment-price-input"
                  className="mw-input"
                  type="number"
                  min={0}
                  step={1}
                  value={priceInput}
                  onChange={(e) => setPriceInput(e.target.value)}
                  placeholder="可选，不填不影响试搭"
                />
              </div>
            </div>
          </details>

          </div>

          <div className="mw-modal-footer">
            <button type="button" className="mw-btn" onClick={onClose}>
              取消
            </button>
            <button type="submit" className="mw-btn mw-btn-primary" disabled={saving || compressing}>
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
