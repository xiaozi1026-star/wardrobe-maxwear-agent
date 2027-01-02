import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { FiveDimGarment } from '../engine/types.ts'
import { buildXhsLink } from '../engine/xhsLinkBuilder.ts'
import { pencilFoley } from '../services/pencilFoley.ts'
import {
  firstSketch, outfitSignature, saveSketchOption, sketchEnabled, type SketchOption,
} from '../services/sketchPreferences.ts'

export function useSketchStage(items: readonly FiveDimGarment[]) {
  const signature = outfitSignature(items)
  const [options, setOptions] = useState(() => ({ anim: sketchEnabled('anim'), sound: sketchEnabled('sound') }))
  const [run, setRun] = useState<{ signature: string; id: number }>()
  const serial = useRef(0)
  const play = () => {
    setRun({ signature, id: ++serial.current })
    if (options.sound) void pencilFoley()
  }
  useLayoutEffect(() => {
    if (firstSketch(signature, options.anim)) play()
  }, [signature])
  useEffect(() => {
    if (!run) return
    if (run.signature !== signature) {
      setRun(undefined)
      return
    }
    const timer = setTimeout(() => setRun(undefined), 820)
    return () => clearTimeout(timer)
  }, [run, signature])
  function toggle(key: SketchOption) {
    saveSketchOption(key, !options[key])
    setOptions({ ...options, [key]: !options[key] })
    if (key === 'anim') setRun(undefined)
  }
  return { run: run?.signature === signature ? run.id : undefined, options, toggle, play }
}

export function SketchSettings({ stage }: { stage: ReturnType<typeof useSketchStage> }) {
  const [open, setOpen] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    function outside(event: Event) {
      if (!panel.current?.contains(event.target as Node)) setOpen(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return (
    <div className="mw-sketch-controls" ref={panel}>
      <button type="button" className="mw-sketch-gear" ref={trigger} aria-label="画报与声音设置"
        aria-expanded={open} onClick={() => setOpen(!open)}>⚙</button>
      {open && <div className="mw-sketch-options">
        <label>新搭配首次手绘过渡<input type="checkbox" checked={stage.options.anim} onChange={() => stage.toggle('anim')} /></label>
        <label>彩铅纸面轻音<input type="checkbox" checked={stage.options.sound} onChange={() => stage.toggle('sound')} /></label>
        <button type="button" onClick={() => { setOpen(false); stage.play() }}>重温当前落笔</button>
      </div>}
    </div>
  )
}

export function SketchReveal({ run, children }: { run?: number; children: ReactNode }) {
  const id = 'sketch-' + useId().replace(/:/g, '')
  return <>
    {run && <defs key={run}>
      <filter id={id + '-edge'} x="-20%" y="-20%" width="140%" height="140%">
        <feTurbulence type="fractalNoise" baseFrequency=".135 .39" numOctaves="2" result="tooth" />
        <feDisplacementMap in="SourceGraphic" in2="tooth" scale="13" xChannelSelector="R" yChannelSelector="G" />
      </filter>
      <mask id={id} maskUnits="userSpaceOnUse" x="-10" y="-10" width="220" height="320">
        <g stroke="white" fill="none" strokeLinecap="round" filter={`url(#${id}-edge)`}>
          <path className="mw-stroke act1" pathLength="1" strokeWidth="65" d="M-48 50 L128 36 L186 62" />
          <path className="mw-stroke act2" pathLength="1" strokeWidth="86" d="M245 43 L24 79 L179 95 L21 134 L183 144 L35 180" />
          {[32,100,168].map((x,i) => <path key={x} className="mw-stroke act3" pathLength="1"
            strokeWidth="156" style={{ animationDelay: (.31 + i*.055) + 's' }}
            d={`M${x+20} -85 Q${x-24} 173 ${x} 333`} />)}
        </g>
        <rect className="mask-seal" x="-10" y="-10" width="220" height="320" fill="white" />
      </mask>
    </defs>}
    <g className="mw-sketch-layers" mask={run ? `url(#${id})` : undefined}>{children}</g>
  </>
}

export function XhsReference({ items }: { items: readonly FiveDimGarment[] }) {
  const link = buildXhsLink(items)
  if (!link) return null
  return <div className="mw-xhs-reference">
    <a href={link.href} target="_blank" rel="noopener noreferrer">去小红书看「{link.keyword}」真人参考 ↗</a>
    <small>按近似色系与核心单品实时检索真人参考，非固定单篇；小众撞色结果可能较少</small>
  </div>
}
