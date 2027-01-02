import { X } from 'lucide-react'
import type {
  DualTrackRecommendation,
  FiveDimGarment,
  LocalTrendPack,
  UserConstraints,
} from '../engine/types.ts'
import type { CandidateEvaluation, StyleCapsuleId } from '../engine/index.ts'
import type { GatewayHealthSnapshot } from '../services/aiClient.ts'
import type { ExpertDrawerTab, TopologyTargetMode } from '../services/store.ts'
import { BenchmarkTab } from './BenchmarkTab.tsx'
import { HubTopologyGraph } from './HubTopologyGraph.tsx'
import { StylePreferencesPanel } from './StylePreferencesPanel.tsx'

interface ExpertDrawerProps {
  open: boolean
  activeTab: ExpertDrawerTab
  topologyTarget: TopologyTargetMode
  wardrobe: readonly FiveDimGarment[]
  candidate: FiveDimGarment
  evaluation: CandidateEvaluation
  dualTrack: DualTrackRecommendation
  constraints: UserConstraints
  styleId: StyleCapsuleId
  customTrendPack: LocalTrendPack | null
  selectedNodeId: string | null
  gatewayHealth: GatewayHealthSnapshot | null
  onClose: () => void
  onChangeTab: (tab: ExpertDrawerTab) => void
  onChangeTopologyTarget: (target: TopologyTargetMode) => void
  onSelectNode: (id: string | null) => void
  onSelectStyleId: (id: StyleCapsuleId) => void
  onApplyCustomPreference: (pack: LocalTrendPack | null, summaryLabel?: string) => void
  onRefreshHealth: () => Promise<void>
}

export function ExpertDrawer({
  open,
  activeTab,
  topologyTarget,
  wardrobe,
  candidate,
  evaluation,
  dualTrack,
  constraints,
  styleId,
  customTrendPack,
  selectedNodeId,
  gatewayHealth,
  onClose,
  onChangeTab,
  onChangeTopologyTarget,
  onSelectNode,
  onSelectStyleId,
  onApplyCustomPreference,
  onRefreshHealth,
}: ExpertDrawerProps) {
  if (!open) return null

  const activeHub =
    topologyTarget === 'anchor'
      ? {
          garment: dualTrack.anchor,
          marginal: dualTrack.anchorStats,
          title: `保暖实用补缺推荐 · ${dualTrack.anchor.name}`,
        }
      : topologyTarget === 'trend' && dualTrack.trend && dualTrack.trendStats
        ? {
            garment: dualTrack.trend,
            marginal: dualTrack.trendStats,
            title: `换种风格升级推荐 · ${dualTrack.trend.name}`,
          }
        : {
            garment: candidate,
            marginal: evaluation.marginal,
            title: `当前试穿这件 · ${candidate.name}`,
          }

  const headerMeta =
    activeTab === 'benchmark'
      ? { kicker: '实测数据与技术底座', title: '技术验证报告' }
      : activeTab === 'topology'
        ? { kicker: '一眼看清旧衣怎么串起来穿', title: '旧衣盘活关系图' }
        : { kicker: '按你的日常审美排序推荐', title: '穿搭风格偏好' }

  return (
    <div
      className="mw-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="技术验证、旧衣盘活与风格偏好抽屉"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <aside className="mw-drawer-panel">
        <header className="mw-drawer-header">
          <div>
            <span className="mw-step-kicker">{headerMeta.kicker}</span>
            <h2 className="mw-modal-title">{headerMeta.title}</h2>
          </div>
          <button type="button" className="mw-icon-btn" onClick={onClose} aria-label="关闭抽屉">
            <X size={16} />
          </button>
        </header>

        <nav className="mw-drawer-tabs" aria-label="抽屉分栏">
          <button
            type="button"
            className={activeTab === 'benchmark' ? 'is-active' : ''}
            onClick={() => onChangeTab('benchmark')}
          >
            技术验证报告
          </button>
          <button
            type="button"
            className={activeTab === 'topology' ? 'is-active' : ''}
            onClick={() => onChangeTab('topology')}
          >
            旧衣盘活关系图
          </button>
          <button
            type="button"
            className={activeTab === 'trend' ? 'is-active' : ''}
            onClick={() => onChangeTab('trend')}
          >
            穿搭风格偏好
          </button>
        </nav>

        <div className="mw-drawer-body">
          {activeTab === 'topology' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="mw-chip-row">
                <button
                  type="button"
                  className={`mw-chip ${topologyTarget === 'candidate' ? 'is-active' : ''}`}
                  onClick={() => {
                    onSelectNode(null)
                    onChangeTopologyTarget('candidate')
                  }}
                >
                  当前试穿这件
                </button>
                <button
                  type="button"
                  className={`mw-chip ${topologyTarget === 'anchor' ? 'is-active' : ''}`}
                  onClick={() => {
                    onSelectNode(null)
                    onChangeTopologyTarget('anchor')
                  }}
                >
                  保暖实用补缺推荐
                </button>
                {dualTrack.trend && (
                  <button
                    type="button"
                    className={`mw-chip ${topologyTarget === 'trend' ? 'is-active' : ''}`}
                    onClick={() => {
                      onSelectNode(null)
                      onChangeTopologyTarget('trend')
                    }}
                  >
                    换种风格升级推荐
                  </button>
                )}
              </div>

              <HubTopologyGraph
                hubGarment={activeHub.garment}
                wardrobe={wardrobe}
                marginal={activeHub.marginal}
                cityProfile={evaluation.cityProfile}
                constraints={constraints}
                selectedNodeId={selectedNodeId}
                onSelectNode={onSelectNode}
                title={activeHub.title}
              />
            </div>
          )}

          {activeTab === 'trend' && (
            <StylePreferencesPanel
              styleId={styleId}
              customTrendPack={customTrendPack}
              onSelectStyleId={onSelectStyleId}
              onApplyCustomPreference={onApplyCustomPreference}
            />
          )}

          {activeTab === 'benchmark' && (
            <BenchmarkTab gatewayHealth={gatewayHealth} onRefreshHealth={onRefreshHealth} />
          )}
        </div>
      </aside>
    </div>
  )
}
