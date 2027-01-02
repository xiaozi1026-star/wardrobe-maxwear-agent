/// <reference types="vite/client" />
import type { EvalBenchmarkReport, EvalMetricSummary, Protocol } from '../engine/types.ts'

export interface LoadedEvalReport {
  isLiveData: boolean
  report: EvalBenchmarkReport
}

const FALLBACK_PROTOCOL_ROWS: Record<Protocol, EvalMetricSummary[]> = {
  'polyvore-disjoint-fitb': [],
  'pog-warm-hub': [],
  'pog-item-cold': [],
}

const FALLBACK_REPORT: EvalBenchmarkReport = {
  generatedAt: 'pending-eval-run',
  datasetVersions: {
    polyvore: 'Polyvore Outfits Disjoint FITB (awaiting npm run eval)',
    pog: 'Alibaba iFashion POG Warm-Hub & Item-Cold (awaiting npm run eval)',
  },
  protocols: FALLBACK_PROTOCOL_ROWS,
  notes: [
    '当前展示为契约兜底预览数据；当 eval/run_eval.ts 生成 src/data/evalResults.json 后将自动无缝切换为实测机器消融报告。',
  ],
}

// Vite static glob safely handles missing src/data/evalResults.json during parallel builds.
const evalModules = import.meta.glob('../data/evalResults.json', { eager: true }) as Record<
  string,
  { default?: unknown } | unknown
>

function isValidEvalReport(value: unknown): value is EvalBenchmarkReport {
  if (!value || typeof value !== 'object') return false
  const obj = value as Partial<EvalBenchmarkReport>
  return (
    typeof obj.generatedAt === 'string' &&
    Boolean(obj.protocols) &&
    Array.isArray(obj.protocols?.['polyvore-disjoint-fitb']) &&
    Array.isArray(obj.protocols?.['pog-warm-hub']) &&
    Array.isArray(obj.protocols?.['pog-item-cold'])
  )
}

export function loadEvalBenchmarkReport(): LoadedEvalReport {
  const entries = Object.values(evalModules)
  if (entries.length > 0) {
    const raw = entries[0]
    const unwrapped =
      raw && typeof raw === 'object' && 'default' in raw
        ? (raw as { default: unknown }).default
        : raw
    if (isValidEvalReport(unwrapped)) {
      return { isLiveData: true, report: unwrapped }
    }
  }
  return { isLiveData: false, report: FALLBACK_REPORT }
}
