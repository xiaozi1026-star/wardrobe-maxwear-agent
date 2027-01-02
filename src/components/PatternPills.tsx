import { PATTERN_OPTIONS, type GarmentPattern } from '../engine/index.ts'

interface PatternPillsProps {
  value: GarmentPattern
  estimated?: boolean
  compact?: boolean
  onChange: (next: GarmentPattern) => void
  ariaLabel?: string
}

function PatternMiniIcon({ pattern }: { pattern: GarmentPattern }) {
  switch (pattern) {
    case 'solid':
      return (
        <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true" className="mw-pat-icon">
          <rect x="1.5" y="1.5" width="11" height="11" rx="2.5" fill="currentColor" opacity="0.22" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      )
    case 'stripe':
      return (
        <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true" className="mw-pat-icon">
          <rect x="1.5" y="1.5" width="11" height="11" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.15" />
          <line x1="2.5" y1="4.5" x2="11.5" y2="4.5" stroke="currentColor" strokeWidth="1.4" />
          <line x1="2.5" y1="7.2" x2="11.5" y2="7.2" stroke="currentColor" strokeWidth="1.4" />
          <line x1="2.5" y1="9.9" x2="11.5" y2="9.9" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      )
    case 'check':
      return (
        <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true" className="mw-pat-icon">
          <rect x="1.5" y="1.5" width="11" height="11" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.15" />
          <line x1="5.2" y1="2" x2="5.2" y2="12" stroke="currentColor" strokeWidth="1.25" />
          <line x1="8.8" y1="2" x2="8.8" y2="12" stroke="currentColor" strokeWidth="1.25" />
          <line x1="2" y1="5.2" x2="12" y2="5.2" stroke="currentColor" strokeWidth="1.25" />
          <line x1="2" y1="8.8" x2="12" y2="8.8" stroke="currentColor" strokeWidth="1.25" />
        </svg>
      )
    case 'print':
      return (
        <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true" className="mw-pat-icon">
          <rect x="1.5" y="1.5" width="11" height="11" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.15" />
          <circle cx="4.8" cy="4.8" r="1.2" fill="currentColor" />
          <circle cx="9.2" cy="9.2" r="1.2" fill="currentColor" />
          <circle cx="9.4" cy="4.6" r="0.95" fill="currentColor" opacity="0.65" />
          <circle cx="4.6" cy="9.4" r="0.95" fill="currentColor" opacity="0.65" />
        </svg>
      )
  }
}

export function PatternPills({
  value,
  estimated = false,
  compact = false,
  onChange,
  ariaLabel = '选择衣服纹样',
}: PatternPillsProps) {
  return (
    <div
      className={`mw-pattern-pills ${compact ? 'is-compact' : ''}`}
      role="radiogroup"
      aria-label={ariaLabel}
    >
      {PATTERN_OPTIONS.map((opt) => {
        const active = value === opt.id
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={active}
            className={`mw-pattern-pill ${active ? 'is-active' : ''}`}
            onClick={() => onChange(opt.id)}
          >
            <PatternMiniIcon pattern={opt.id} />
            <span>{opt.labelZh}</span>
            {active && estimated && <em className="mw-pat-est-tag">默认</em>}
          </button>
        )
      })}
    </div>
  )
}
