import { useState } from 'react'
import {
  Activity,
  Cpu,
  Globe,
  Layers,
  RefreshCw,
  Ruler,
  ShieldCheck,
  Sparkles,
  Thermometer,
} from 'lucide-react'
import type { GatewayHealthSnapshot } from '../services/aiClient.ts'

interface BenchmarkTabProps {
  gatewayHealth: GatewayHealthSnapshot | null
  onRefreshHealth: () => Promise<void>
}

interface PolyvoreRow {
  readonly model: string
  readonly badge?: string
  readonly badgeTone?: 'primary' | 'research'
  readonly spec: string
  readonly hit1: string
  readonly ci95: string
  readonly highlight?: boolean
}

interface PogRow {
  readonly model: string
  readonly badge?: string
  readonly badgeTone?: 'primary' | 'research'
  readonly spec: string
  readonly hit1: string
  readonly auc: string
  readonly highlight?: boolean
}

const HERO_KPIS = [
  {
    eyebrow: '国际公开服装离线四选一',
    value: '40.91%',
    sub: 'ECCV’18 Polyvore Disjoint 3,845 题离线基准（英文端侧主力；随机 25.00%，含图像研究对照 60.51%）',
  },
  {
    eyebrow: '中国本土达人离线四选一',
    value: '55.36%',
    valueSuffix: 'AUC 0.74',
    sub: '淘宝 Alibaba POG 2,305 题三级零交集离线基准（中文端侧主力；随机 25.00%）',
  },
  {
    eyebrow: '端侧 Int8 量化推理引擎',
    value: '115.0 KB',
    valueSuffix: '~0.05–0.10 ms',
    sub: '中文 POG（115.0 KB）与英文 Polyvore（130.7 KB）语种自适应，端侧本地亚毫秒级初排',
  },
  {
    eyebrow: '物理气候与质量防线',
    value: '343 城',
    valueSuffix: '187 项测试',
    sub: 'ISO 9920 热阻 + GB/T 1335 松量硬冲突 0 违规，全仓自动化测试全绿',
  },
] as const

const POLYVORE_ROWS: readonly PolyvoreRow[] = [
  {
    model: '四选一随机基准',
    spec: '理论随机下界',
    hit1: '25.00%',
    ci95: '—',
  },
  {
    model: '品类共现统计基线',
    spec: '仅按训练集款式共现频次',
    hit1: '25.96%',
    ci95: '[25.29%, 26.67%]',
  },
  {
    model: '线上端侧纯离线模型',
    badge: '线上英文主力',
    badgeTone: 'primary',
    spec: '130.7 KB Int8 · 无图像纯属性推理',
    hit1: '40.91%',
    ci95: '[39.42%, 42.42%]',
    highlight: true,
  },
  {
    model: '同架构多模态研究模型（纯服装零重叠）',
    badge: '研究对照',
    badgeTone: 'research',
    spec: 'ResNet-34 图像 + 文本 + 物理护栏 · n = 3,845',
    hit1: '57.14%',
    ci95: '[55.64%, 58.74%]',
  },
  {
    model: '同架构多模态研究模型（官方全品类）',
    badge: '文献对齐',
    badgeTone: 'research',
    spec: 'n = 15,145（文献 Type-Aware 基线 55.20%）',
    hit1: '60.51%',
    ci95: '[59.31%, 61.78%]',
  },
]

const POG_ROWS: readonly PogRow[] = [
  {
    model: '四选一随机基准',
    spec: '理论随机下界',
    hit1: '25.00%',
    auc: '0.5000',
  },
  {
    model: '跨文化未适配基线',
    spec: '欧美服装模型直接迁移中文套装',
    hit1: '30.67%',
    auc: '0.5351',
  },
  {
    model: '本土中文蒸馏端侧模型',
    badge: '线上中文主力',
    badgeTone: 'primary',
    spec: '115.0 KB Int8 · 95% CI [53.30%, 57.44%] · 端侧本地亚毫秒级推理 (~0.05–0.10 ms)',
    hit1: '55.36%',
    auc: '0.7366',
    highlight: true,
  },
]

const STACK_PILLARS = [
  {
    icon: Thermometer,
    title: 'ISO 9920 叠穿热阻与 343 城双城日历',
    desc: '全年 365 天逐日温区守恒建模，支持异地出差/返乡按天合算与北方供暖室内外自动脱卸。',
  },
  {
    icon: Ruler,
    title: 'GB/T 1335 五维松量与中国日常审美四法则',
    desc: '肩胸袖窿物理冲突 0 违规拦截；繁简平衡、不过三色、身材比例与材质协调软排序，绝不按身材禁穿。',
  },
  {
    icon: Layers,
    title: 'v1.0.0 彩铅试衣台与本地相册',
    desc: '20 款手绘单品按肩线和腰线叠穿，可选 158 个色名、4 种纹样。实拍照片在本机转成彩铅画，背景杂乱时用竖版相框居中展示。',
  },
  {
    icon: Cpu,
    title: '端云双阶段协同精排 & Hono 16MB LRU 主备网关',
    desc: '端侧本地亚毫秒级初排 (~0.05–0.10 ms) → 用户知情开启后仅发脱敏品类与色系结构供免费模型异步微调 Top-6 与点评；超时、关闭或断网静默回退本地。',
  },
] as const

export function BenchmarkTab({ gatewayHealth, onRefreshHealth }: BenchmarkTabProps) {
  const [refreshing, setRefreshing] = useState(false)

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      await onRefreshHealth()
    } finally {
      setRefreshing(false)
    }
  }

  const cacheBytes = gatewayHealth?.cache.calculatedSize ?? 0
  const maxCacheBytes = gatewayHealth?.cache.maxBytes ?? 16 * 1024 * 1024
  const cachePct = Math.min(100, (cacheBytes / Math.max(1, maxCacheBytes)) * 100)

  return (
    <div className="mw-report-editorial">
      {/* Compact Editorial Eyebrow & Verified Pill Strip */}
      <header className="mw-report-hero-bar" style={{ alignItems: 'center' }}>
        <p className="mw-eyebrow" style={{ margin: 0 }}>
          TECHNICAL SPECIFICATION &amp; BENCHMARKS
        </p>
        <span className="mw-pill mw-pill-sage">
          <ShieldCheck size={12} />
          双公开基准实测 · 端云协同精排
        </span>
      </header>

      {/* Section 1: 2x2 Swiss Editorial Core Capability KPI Grid */}
      <section className="mw-report-kpi-grid" aria-label="核心技术实力指标">
        {HERO_KPIS.map((item) => (
          <article key={item.eyebrow} className="mw-report-kpi-card">
            <span className="mw-report-kpi-eyebrow">{item.eyebrow}</span>
            <div className="mw-report-kpi-metric">
              <strong className="mw-mono">{item.value}</strong>
              {'valueSuffix' in item && item.valueSuffix && (
                <em className="mw-mono">{item.valueSuffix}</em>
              )}
            </div>
            <p className="mw-report-kpi-sub">{item.sub}</p>
          </article>
        ))}
      </section>

      {/* Section 2A: ECCV 2018 Polyvore Outfits Disjoint */}
      <section className="mw-report-sheet" aria-label="国际公开服装兼容基准">
        <div className="mw-report-sheet-head">
          <div className="mw-report-sheet-title">
            <Globe size={15} />
            <div>
              <h3>国际公开服装兼容基准（ECCV 2018 Polyvore Outfits Disjoint）</h3>
              <p>真实服装元数据与 ResNet-34 视觉特征 · 严格商品零重叠评测集</p>
            </div>
          </div>
          <span className="mw-report-tag">3,845 / 15,145 题</span>
        </div>

        <div className="mw-report-table-wrap">
          <table className="mw-report-table">
            <thead>
              <tr>
                <th>模型体系与运行形态</th>
                <th className="is-num">四选一准确率</th>
                <th className="is-num">95% 置信区间</th>
              </tr>
            </thead>
            <tbody>
              {POLYVORE_ROWS.map((row) => (
                <tr key={row.model} className={row.highlight ? 'is-hero' : ''}>
                  <td>
                    <div className="mw-report-model-cell">
                      <span className="mw-report-model-name">
                        {row.model}
                        {row.badge && (
                          <em
                            className={`mw-report-badge ${
                              row.badgeTone === 'primary' ? 'is-primary' : 'is-subtle'
                            }`}
                          >
                            {row.badge}
                          </em>
                        )}
                      </span>
                      <span className="mw-report-model-spec">{row.spec}</span>
                    </div>
                  </td>
                  <td className="is-num mw-mono mw-report-strong-num">{row.hit1}</td>
                  <td className="is-num mw-mono mw-report-ci-num">{row.ci95}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 2B: Alibaba POG Chinese Everyday Outfit Benchmark */}
      <section className="mw-report-sheet" aria-label="中国本土日常穿搭基准">
        <div className="mw-report-sheet-head">
          <div className="mw-report-sheet-title">
            <Sparkles size={15} />
            <div>
              <h3>中国本土日常穿搭基准（Alibaba POG 淘宝真实中文达人套装）</h3>
              <p>商品、套装与标题家族三级零交集（n = 2,305） · 含汉字穿搭自动激活，仅用于物理达标套装排序</p>
            </div>
          </div>
          <span className="mw-report-tag">2,305 题 · 线上中文主力</span>
        </div>

        <div className="mw-report-table-wrap">
          <table className="mw-report-table">
            <thead>
              <tr>
                <th>模型与运行状态</th>
                <th className="is-num">四选一准确率</th>
                <th className="is-num">整套区分 AUC</th>
              </tr>
            </thead>
            <tbody>
              {POG_ROWS.map((row) => (
                <tr key={row.model} className={row.highlight ? 'is-hero' : ''}>
                  <td>
                    <div className="mw-report-model-cell">
                      <span className="mw-report-model-name">
                        {row.model}
                        {row.badge && (
                          <em
                            className={`mw-report-badge ${
                              row.badgeTone === 'primary' ? 'is-primary' : 'is-subtle'
                            }`}
                          >
                            {row.badge}
                          </em>
                        )}
                      </span>
                      <span className="mw-report-model-spec">{row.spec}</span>
                    </div>
                  </td>
                  <td className="is-num mw-mono mw-report-strong-num">{row.hit1}</td>
                  <td className="is-num mw-mono mw-report-ci-num">{row.auc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 3: Four Engineering Pillars + Live Gateway Strip */}
      <section className="mw-report-pillars-grid" aria-label="四大工程技术底座">
        {STACK_PILLARS.map((pillar) => {
          const Icon = pillar.icon
          return (
            <article key={pillar.title} className="mw-report-pillar-card">
              <div className="mw-report-pillar-icon">
                <Icon size={15} />
              </div>
              <h4>{pillar.title}</h4>
              <p>{pillar.desc}</p>
            </article>
          )
        })}
      </section>

      <section className="mw-report-gateway-bar" aria-label="在线网关实时状态">
        <div className="mw-report-gateway-left">
          <span
            className={`mw-gateway-dot ${gatewayHealth?.reachable ? 'is-online' : 'is-offline'}`}
          />
          <div className="mw-report-gateway-copy">
            <strong>
              <Activity size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
              {gatewayHealth?.reachable
                ? `Hono 容灾网关在线 · 端口 ${gatewayHealth.port}`
                : '纯端侧离线运行 · 本地引擎全量就绪'}
            </strong>
            <span>
              Zero-Spend 白名单硬锁 · 主通道({gatewayHealth?.freeModels?.zhipu.text ?? 'glm-4.7-flash'})：
              {gatewayHealth?.providersConfigured.zhipu ? '已配置' : '本地降级'} · 热备(Qwen-Free)：
              {gatewayHealth?.providersConfigured.siliconflow ? '已配置' : '本地降级'} · 缓存{' '}
              {gatewayHealth?.cache.size ?? 0} 条 ({cachePct.toFixed(1)}%)
            </span>
          </div>
        </div>
        <button
          type="button"
          className="mw-btn mw-btn-sm"
          style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
          disabled={refreshing}
          onClick={() => void handleRefresh()}
        >
          <RefreshCw size={12} /> {refreshing ? '探活中' : '刷新探活'}
        </button>
      </section>

      {/* Honest Single-Line Scope Footnote */}
      <p className="mw-report-footnote">
        说明：55.36%（淘宝 POG 2,305 题）与 40.91%（Polyvore 3,845 题）均为各自离线四选一基准成绩，线上完整画廊额外融合用户身材与风格软规则，可选云端 API 精排增益未混报于离线集；Alibaba POG 蒸馏权重仅基于公开学术数据集用于个人研究与作品集演示（设 VITE_EXCLUDE_POG_WEIGHTS=true 可纯回退 Polyvore + 规则）。
      </p>
    </div>
  )
}
