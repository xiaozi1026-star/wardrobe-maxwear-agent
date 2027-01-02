let context: AudioContext | undefined
let lastSource: AudioBufferSourceNode | undefined
let gestureAt = -Infinity
if (typeof window !== 'undefined') {
  const record = (event: Event) => {
    if (event.isTrusted) gestureAt = performance.now()
  }
  window.addEventListener('click', record, true)
  window.addEventListener('keydown', record, true)
}

export async function pencilFoley() {
  if (performance.now() - gestureAt > 450 || typeof AudioContext === 'undefined') return
  try {
    const ctx = context ??= new AudioContext()
    if (ctx.state === 'suspended') await ctx.resume()
    if (ctx.state !== 'running' || performance.now() - gestureAt > 500) return
    lastSource?.stop()
    const source = lastSource = ctx.createBufferSource()
    const buffer = ctx.createBuffer(1, Math.ceil(.76 * ctx.sampleRate), ctx.sampleRate)
    const samples = buffer.getChannelData(0)
    let a = 0, b = 0, c = 0
    for (let i = 0; i < samples.length; i++) {
      const white = Math.random() * 2 - 1
      a = .99765 * a + white * .099046
      b = .963 * b + white * .2965164
      c = .57 * c + white * 1.0526913
      samples[i] = (a + b + c + .1848 * white) * .29
    }
    source.buffer = buffer
    const band = ctx.createBiquadFilter()
    band.type = 'bandpass'
    band.Q.value = .88
    const low = ctx.createBiquadFilter()
    low.type = 'lowpass'
    low.frequency.value = 3400
    const volume = ctx.createGain()
    source.connect(band).connect(low).connect(volume).connect(ctx.destination)
    const t = ctx.currentTime
    for (const [time, hz] of [[0,2350],[.1,1980],[.14,1620],[.31,1940],[.43,1480],[.74,1180]]) {
      band.frequency.linearRampToValueAtTime(hz, t + time)
    }
    for (const [time, gain] of [[0,0],[.025,.052],[.1,.009],[.16,.08],[.25,.021],[.31,.073],
      [.4,.016],[.45,.061],[.5,.012],[.56,.048],[.61,.01],[.66,.034],[.74,0]]) {
      volume.gain.linearRampToValueAtTime(gain, t + time)
    }
    source.start(t)
    source.onended = () => {
      if (lastSource === source) lastSource = undefined
      source.disconnect()
      band.disconnect()
      low.disconnect()
      volume.disconnect()
    }
  } catch { /* A blocked or interrupted audio device must never block fitting. */ }
}
