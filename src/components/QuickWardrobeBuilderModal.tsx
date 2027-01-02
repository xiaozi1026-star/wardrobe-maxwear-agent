import { isLocalPhoto } from '../services/photoToPencilShader.ts'
import { useMemo, useRef, useState, type ChangeEvent } from 'react'
import { AlertCircle, Camera, Check, Plus, RotateCcw, Shirt, Trash2, X } from 'lucide-react'
import type {
  BottomSubType,
  ColorFamily,
  ExtendedFiveDimGarment,
  FiveDimGarment,
  GarmentPattern,
  LayerRole,
} from '../engine/index.ts'
import { modelGarmentFromPhoto, type PhotoModelingResult } from '../services/garmentModeling.ts'
import {
  getQuickCategoryPreset,
  QUICK_CATEGORY_PRESETS,
  resolveQuickCategoryId,
  type QuickCategoryId,
} from '../services/garmentQuickDraft.ts'
import { findActiveQuickSwatchIndex, getGarmentColorLabel, PATTERN_LABELS, QUICK_COLOR_SWATCHES } from '../services/labels.ts'
import { resolveGarmentHex } from '../engine/index.ts'
import {
  buildGarmentFromCatalogSelection,
  CATALOG_GROUPS,
  WARDROBE_CATALOG_STAPLES,
  type CatalogGroupId,
} from '../services/wardrobeCatalog.ts'
import { GarmentIllustration } from './GarmentIllustration.tsx'
import { PatternPills } from './PatternPills.tsx'

export type BuilderInitialTab = 'catalog' | 'batch_photo'

interface QuickWardrobeBuilderModalProps {
  initialTab?: BuilderInitialTab
  existingPersonalCount: number
  isDemoWardrobe: boolean
  onClose: () => void
  onConfirmBatchSave: (garments: readonly FiveDimGarment[]) => Promise<void>
  onSwitchToSingleAdd: () => void
}

interface CatalogDraftOverride {
  color: ColorFamily
  colorHex: string
  pattern: GarmentPattern
  colorConfirmed: boolean
  patternConfirmed: boolean
}

interface BatchPhotoItem {
  readonly rowId: string
  readonly fileName: string
  status: 'ready' | 'error'
  errorText?: string
  garment?: ExtendedFiveDimGarment
}

function buildGarmentFromPhotoModel(model: PhotoModelingResult, rowId: string): ExtendedFiveDimGarment {
  return {
    id: `batch_${rowId}`,
    family: model.inferredFamily,
    name: model.inferredGarmentName,
    roles: [...model.inferredRoles],
    ...(model.inferredBottomSubType ? { bottomSubType: model.inferredBottomSubType } : {}),
    color: model.colorFamily,
    colorHex: model.primaryHex,
    length: model.inferredLength,
    fit: model.inferredFit,
    texture: model.inferredTexture,
    thickness: model.inferredThickness,
    pattern: model.inferredPattern,
    patternEstimated: model.patternEstimated,
    patternConfidence: model.patternConfidence,
    imageThumb: model.dataUrl,
    confidence: { color: 0.88, length: 0.68, fit: 0.68, texture: 0.72, thickness: 0.68 },
    source: 'ocr',
  }
}

export function QuickWardrobeBuilderModal({
  initialTab = 'catalog',
  existingPersonalCount,
  isDemoWardrobe,
  onClose,
  onConfirmBatchSave,
  onSwitchToSingleAdd,
}: QuickWardrobeBuilderModalProps) {
  const [activeTab, setActiveTab] = useState<BuilderInitialTab>(initialTab)
  const [catalogGroup, setCatalogGroup] = useState<CatalogGroupId | 'all'>('all')
  const [selectedMap, setSelectedMap] = useState<Map<string, CatalogDraftOverride>>(() => new Map())
  const [editingCatalogId, setEditingCatalogId] = useState<string | null>(null)
  const [batchRows, setBatchRows] = useState<BatchPhotoItem[]>([])
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchTimingNote, setBatchTimingNote] = useState('')
  const [expandedColorRowId, setExpandedColorRowId] = useState<string | null>(null)
  const batchSeqRef = useRef(0)
  const [saving, setSaving] = useState(false)
  const savingLockRef = useRef(false)

  const visibleTemplates = useMemo(
    () =>
      catalogGroup === 'all'
        ? WARDROBE_CATALOG_STAPLES
        : WARDROBE_CATALOG_STAPLES.filter((t) => t.group === catalogGroup),
    [catalogGroup],
  )

  const selectedCatalogGarments = useMemo(() => {
    const out: { templateId: string; garment: ExtendedFiveDimGarment }[] = []
    for (const [templateId, ov] of selectedMap.entries()) {
      const tpl = WARDROBE_CATALOG_STAPLES.find((t) => t.templateId === templateId)
      if (tpl) out.push({ templateId, garment: buildGarmentFromCatalogSelection(tpl, ov) })
    }
    return out
  }, [selectedMap])

  const editingCatalogEntry = useMemo(
    () =>
      selectedCatalogGarments.find((e) => e.templateId === editingCatalogId) ??
      selectedCatalogGarments[selectedCatalogGarments.length - 1] ??
      null,
    [selectedCatalogGarments, editingCatalogId],
  )

  const toggleCatalogItem = (templateId: string) => {
    const tpl = WARDROBE_CATALOG_STAPLES.find((t) => t.templateId === templateId)
    if (!tpl) return
    setSelectedMap((prev) => {
      const next = new Map(prev)
      if (next.has(templateId)) {
        next.delete(templateId)
        if (editingCatalogId === templateId) setEditingCatalogId(null)
      } else {
        next.set(templateId, {
          color: tpl.color,
          colorHex: tpl.colorHex,
          pattern: tpl.pattern,
          colorConfirmed: false,
          patternConfirmed: tpl.pattern !== 'solid',
        })
        setEditingCatalogId(templateId)
      }
      return next
    })
  }

  const updateCatalogOverride = (templateId: string, patch: Partial<CatalogDraftOverride>) => {
    setSelectedMap((prev) => {
      const cur = prev.get(templateId)
      if (!cur) return prev
      const next = new Map(prev)
      next.set(templateId, { ...cur, ...patch })
      return next
    })
  }

  const processLocalFiles = async (files: File[], replaceRowId?: string) => {
    if (files.length === 0) return
    setBatchBusy(true)
    const tBatchStart = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const created: BatchPhotoItem[] = []
    let sumDecodeMs = 0
    let sumPatternMs = 0
    let okCount = 0

    for (const file of files) {
      batchSeqRef.current += 1
      const rowId = replaceRowId ?? `row_${Date.now()}_${batchSeqRef.current}`
      try {
        const modeled = await modelGarmentFromPhoto(file)
        sumDecodeMs += modeled.decodeCompressMs
        sumPatternMs += modeled.patternDetectMs
        okCount += 1
        created.push({
          rowId,
          fileName: file.name || `衣物图 ${batchSeqRef.current}`,
          status: 'ready',
          garment: buildGarmentFromPhotoModel(modeled, rowId),
        })
      } catch {
        created.push({
          rowId,
          fileName: file.name || `损坏图片 ${batchSeqRef.current}`,
          status: 'error',
          errorText: '图片已损坏或无法解析，可移除或单独重选（不影响其余正常照片）',
        })
      }
    }

    const batchElapsed = Math.round(
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tBatchStart,
    )
    setBatchRows((prev) =>
      replaceRowId && created[0]
        ? prev.map((r) => (r.rowId === replaceRowId ? created[0] : r))
        : [...prev, ...created],
    )
    setBatchTimingNote(
      okCount > 0
        ? `已本地离线处理 ${files.length} 张（成功 ${okCount} 张 · 总耗时 ${batchElapsed} ms · 解码压缩 ${Math.round(sumDecodeMs)} ms / 纹样初判 ${sumPatternMs.toFixed(1)} ms · 零外传）`
        : '本批图片均无法解析，请重新选择清晰衣物照片。',
    )
    setBatchBusy(false)
  }

  const handleBatchFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : []
    e.target.value = ''
    if (fileList.length > 0) await processLocalFiles(fileList)
  }

  const handleRetrySingleRow = async (rowId: string, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) await processLocalFiles([file], rowId)
  }

  const patchBatchGarment = (rowId: string, updater: (g: ExtendedFiveDimGarment) => ExtendedFiveDimGarment) => {
    setBatchRows((prev) =>
      prev.map((row) => (row.rowId === rowId && row.garment ? { ...row, garment: updater(row.garment) } : row)),
    )
  }

  const removeBatchRow = (rowId: string) => setBatchRows((prev) => prev.filter((r) => r.rowId !== rowId))

  const validBatchGarments = useMemo(
    () =>
      batchRows
        .filter((r): r is BatchPhotoItem & { garment: ExtendedFiveDimGarment } => r.status === 'ready' && Boolean(r.garment))
        .map((r) => r.garment),
    [batchRows],
  )

  const confirmableGarments =
    activeTab === 'catalog' ? selectedCatalogGarments.map((s) => s.garment) : validBatchGarments

  const handleConfirm = async () => {
    if (savingLockRef.current || confirmableGarments.length === 0) return
    savingLockRef.current = true
    setSaving(true)
    try {
      await onConfirmBatchSave(confirmableGarments)
      onClose()
    } finally {
      setSaving(false)
      savingLockRef.current = false
    }
  }

  const renderColorRow = (garment: FiveDimGarment, onPick: (family: ColorFamily, hex: string) => void) => {
    const activeSwatch = findActiveQuickSwatchIndex(garment.color, resolveGarmentHex(garment))
    return (
      <div className="mw-chip-row">
        {QUICK_COLOR_SWATCHES.map((sw, idx) => (
          <button
            key={sw.label}
            type="button"
            aria-pressed={idx === activeSwatch}
            className={`mw-chip mw-chip-xs ${idx === activeSwatch ? 'is-active' : ''}`}
            onClick={() => onPick(sw.family, sw.hex)}
          >
            <span className="mw-swatch-dot" style={{ backgroundColor: sw.hex }} />
            {sw.label}
          </button>
        ))}
      </div>
    )
  }

  return (
    <div
      className="mw-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="快速建立我的个人衣橱"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose()
      }}
    >
      <div className="mw-modal mw-modal-wide mw-modal-sticky-shell mw-builder-modal">
        <div className="mw-modal-header">
          <div>
            <span className="mw-step-kicker">
              {isDemoWardrobe || existingPersonalCount === 0
                ? '预览可改 · 确认后保存，不混入示例'
                : `我的衣橱已有 ${existingPersonalCount} 件 · 确认后追加写入`}
            </span>
            <h2 className="mw-modal-title">快速建立我的衣橱</h2>
          </div>
          <button type="button" className="mw-icon-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="mw-builder-tabs" role="tablist" aria-label="建衣橱方式">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'catalog'}
            className={`mw-builder-tab ${activeTab === 'catalog' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('catalog')}
          >
            <Shirt size={14} />
            <span>彩铅图鉴</span>
            {selectedCatalogGarments.length > 0 && <em className="mw-builder-count">{selectedCatalogGarments.length}</em>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'batch_photo'}
            className={`mw-builder-tab ${activeTab === 'batch_photo' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('batch_photo')}
          >
            <Camera size={14} />
            <span>相册批量导入</span>
            {validBatchGarments.length > 0 && <em className="mw-builder-count">{validBatchGarments.length}</em>}
          </button>
          <button
            type="button"
            className="mw-builder-tab mw-builder-tab-single"
            onClick={() => {
              onClose()
              onSwitchToSingleAdd()
            }}
          >
            <Plus size={14} />
            <span>单件录入</span>
          </button>
        </div>

        <div className="mw-modal-scroll-body">
          {activeTab === 'catalog' ? (
            <div className="mw-catalog-wrap">
              <div className="mw-chip-row" style={{ marginBottom: 10 }}>
                <button
                  type="button"
                  className={`mw-chip ${catalogGroup === 'all' ? 'is-active' : ''}`}
                  onClick={() => setCatalogGroup('all')}
                >
                  全部 {WARDROBE_CATALOG_STAPLES.length}
                </button>
                {CATALOG_GROUPS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className={`mw-chip ${catalogGroup === g.id ? 'is-active' : ''}`}
                    onClick={() => setCatalogGroup(g.id)}
                  >
                    {g.labelZh}
                  </button>
                ))}
              </div>

              <div className="mw-catalog-grid">
                {visibleTemplates.map((tpl) => {
                  const ov = selectedMap.get(tpl.templateId)
                  const selected = Boolean(ov)
                  const previewItem = buildGarmentFromCatalogSelection(tpl, ov)
                  return (
                    <button
                      key={tpl.templateId}
                      type="button"
                      aria-pressed={selected}
                      className={`mw-catalog-card ${selected ? 'is-selected' : ''} ${
                        editingCatalogEntry?.templateId === tpl.templateId ? 'is-editing' : ''
                      }`}
                      onClick={() => toggleCatalogItem(tpl.templateId)}
                    >
                      {selected && (
                        <span className="mw-catalog-check" aria-hidden="true">
                          <Check size={11} />
                        </span>
                      )}
                      <div className="mw-catalog-art">
                        <GarmentIllustration garment={previewItem} size={64} />
                      </div>
                      <span className="mw-catalog-name">{previewItem.name}</span>
                      <span className="mw-catalog-meta">
                        <i className="mw-swatch-dot" style={{ backgroundColor: previewItem.colorHex }} />
                        {getGarmentColorLabel(previewItem)} · {PATTERN_LABELS[previewItem.pattern ?? 'solid']}
                      </span>
                    </button>
                  )
                })}
              </div>

              {selectedCatalogGarments.length > 0 && editingCatalogEntry && (
                <div className="mw-catalog-editor" role="region" aria-label="已选单品改色与改纹样">
                  <div className="mw-catalog-editor-chips">
                    <span className="mw-catalog-editor-label">已选（点单品可改色/纹样）：</span>
                    {selectedCatalogGarments.map((entry) => (
                      <button
                        key={entry.templateId}
                        type="button"
                        className={`mw-chip ${editingCatalogEntry.templateId === entry.templateId ? 'is-active' : ''}`}
                        onClick={() => setEditingCatalogId(entry.templateId)}
                      >
                        <span className="mw-swatch-dot" style={{ backgroundColor: entry.garment.colorHex }} />
                        {entry.garment.name}
                      </button>
                    ))}
                  </div>

                  <div className="mw-catalog-editor-controls">
                    <div className="mw-catalog-editor-row">
                      <span className="mw-editor-sub">颜色：</span>
                      {renderColorRow(editingCatalogEntry.garment, (color, colorHex) =>
                        updateCatalogOverride(editingCatalogEntry.templateId, { color, colorHex, colorConfirmed: true }),
                      )}
                    </div>
                    <div className="mw-catalog-editor-row">
                      <span className="mw-editor-sub">纹样：</span>
                      <PatternPills
                        compact
                        value={editingCatalogEntry.garment.pattern ?? 'solid'}
                        estimated={Boolean(editingCatalogEntry.garment.patternEstimated)}
                        onChange={(pat) =>
                          updateCatalogOverride(editingCatalogEntry.templateId, { pattern: pat, patternConfirmed: true })
                        }
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="mw-batch-wrap">
              <div className="mw-batch-upload-box">
                <div className="mw-batch-upload-copy">
                  <strong>相册多选本地离线识别（照片不上传服务器）</strong>
                  <span>确认前可改名称、品类、颜色和纹样。</span>
                </div>
                <label className="mw-btn mw-btn-primary mw-btn-sm" style={{ cursor: 'pointer', flexShrink: 0 }}>
                  <Camera size={14} />
                  <span>{batchBusy ? '本地处理中…' : '选择多张衣物照片'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={batchBusy}
                    onChange={(e) => void handleBatchFileChange(e)}
                    style={{ display: 'none' }}
                  />
                </label>
              </div>

              {batchTimingNote && (
                <p className="mw-batch-timing-note" role="status">
                  {batchTimingNote}
                </p>
              )}

              {batchRows.length === 0 ? (
                <div className="mw-batch-empty">
                  <p>可多选照片，也可切回图鉴勾选。</p>
                </div>
              ) : (
                <div className="mw-batch-list">
                  {batchRows.map((row) => {
                    if (row.status === 'error' || !row.garment) {
                      return (
                        <div key={row.rowId} className="mw-batch-row is-error" role="alert">
                          <div className="mw-batch-err-copy">
                            <strong>
                              <AlertCircle size={13} /> {row.fileName}
                            </strong>
                            <span>{row.errorText}</span>
                          </div>
                          <div className="mw-batch-err-actions">
                            <label className="mw-btn mw-btn-sm" style={{ cursor: 'pointer' }}>
                              <RotateCcw size={12} /> 重选
                              <input
                                type="file"
                                accept="image/*"
                                disabled={batchBusy}
                                onChange={(e) => void handleRetrySingleRow(row.rowId, e)}
                                style={{ display: 'none' }}
                              />
                            </label>
                            <button
                              type="button"
                              className="mw-icon-btn"
                              aria-label="移除损坏照片"
                              onClick={() => removeBatchRow(row.rowId)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      )
                    }

                    const g = row.garment
                    const catId = resolveQuickCategoryId(g)
                    const colorOpen = expandedColorRowId === row.rowId
                    return (
                      <div key={row.rowId} className="mw-batch-row">
                        <div className="mw-batch-row-main">
                          <div className="mw-batch-thumbs">
                            {isLocalPhoto(g.imageThumb) && <img src={g.imageThumb} alt={g.name} className="mw-batch-photo-thumb" />}
                            <div className="mw-batch-25d-thumb">
                              <GarmentIllustration garment={g} size={50} />
                            </div>
                          </div>

                          <div className="mw-batch-fields">
                            <div className="mw-batch-top-line">
                              <input
                                className="mw-input mw-batch-name-input"
                                value={g.name}
                                aria-label="衣物名称"
                                onChange={(e) => patchBatchGarment(row.rowId, (cur) => ({ ...cur, name: e.target.value }))}
                              />
                              <select
                                className="mw-select mw-batch-cat-select"
                                value={catId}
                                aria-label="衣物品类"
                                onChange={(e) => {
                                  const preset = getQuickCategoryPreset(e.target.value as QuickCategoryId)
                                  patchBatchGarment(row.rowId, (cur) => ({
                                    ...cur,
                                    roles: [...preset.roles] as LayerRole[],
                                    bottomSubType: preset.bottomSubType as BottomSubType | undefined,
                                    family: preset.family,
                                    tags: preset.tags,
                                  }))
                                }}
                              >
                                {QUICK_CATEGORY_PRESETS.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.shortLabel}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                className="mw-icon-btn"
                                aria-label={`剔除 ${g.name}`}
                                onClick={() => removeBatchRow(row.rowId)}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>

                            <div className="mw-batch-controls-line">
                              <button
                                type="button"
                                className={`mw-chip mw-chip-xs ${colorOpen ? 'is-active' : ''}`}
                                onClick={() => setExpandedColorRowId(colorOpen ? null : row.rowId)}
                              >
                                <span className="mw-swatch-dot" style={{ backgroundColor: g.colorHex }} />
                                {getGarmentColorLabel(g)} ▾
                              </button>
                              <PatternPills
                                compact
                                value={g.pattern ?? 'solid'}
                                estimated={Boolean(g.patternEstimated)}
                                onChange={(pat) =>
                                  patchBatchGarment(row.rowId, (cur) => ({
                                    ...cur,
                                    pattern: pat,
                                    patternEstimated: false,
                                    patternConfidence: 1,
                                  }))
                                }
                              />
                            </div>

                            {colorOpen && (
                              <div style={{ marginTop: 6 }}>
                                {renderColorRow(g, (color, colorHex) => {
                                  patchBatchGarment(row.rowId, (cur) => ({
                                    ...cur,
                                    color,
                                    colorHex,
                                    confidence: { ...cur.confidence, color: 1 },
                                  }))
                                  setExpandedColorRowId(null)
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="mw-modal-footer mw-builder-footer">
          <button type="button" className="mw-btn" disabled={saving} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="mw-btn mw-btn-primary"
            disabled={saving || batchBusy || confirmableGarments.length === 0}
            onClick={() => void handleConfirm()}
          >
            {saving
              ? '写入中…'
              : activeTab === 'catalog'
                ? `确认加入我的衣橱（已选 ${selectedCatalogGarments.length} 件）`
                : `确认加入我的衣橱（有效 ${validBatchGarments.length} 件）`}
          </button>
        </div>
      </div>
    </div>
  )
}
