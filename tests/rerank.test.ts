import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { OutfitRecommendationGallery } from '../src/components/OutfitRecommendationGallery.tsx'
import { createGatewayApp } from '../server/index.ts'
import { fiveChinaScenarios } from '../eval/v09_fixtures.ts'
import { rankAnchoredOutfits } from '../src/engine/index.ts'
import {
  requestOutfitAestheticRerank,
  toRerankCandidate,
  type OutfitRerankPayload,
  type RerankSlotKey,
} from '../src/services/aiClient.ts'

const top = {
  role: 'inner',
  standardCategory: '建筑感翻领衬衫',
  colorLabel: '纯白',
  pattern: 'solid',
  texture: 'smooth',
  length: 'regular',
  fit: 'regular',
} as const
const bottom = {
  role: 'bottom',
  standardCategory: '松弛垂感阔腿裤',
  colorLabel: '炭墨黑',
  pattern: 'solid',
  texture: 'smooth',
  length: 'long',
  fit: 'relaxed',
} as const
const keys: RerankSlotKey[] = ['c0', 'c1', 'c2']
const payload: OutfitRerankPayload = {
  climateZone: 'southwest_mild',
  season: 'winter',
  temperatureC: 9,
  isHeatedIndoor: false,
  heightBand: '160_167',
  shapeFocus: 'unset',
  stylePreference: '极简职场静奢',
  candidates: keys.map((outfitKey, i) => ({
    outfitKey,
    localScore: [0.8, 0.9, 0.7][i],
    items: [
      top,
      {
        ...bottom,
        colorLabel: (['炭墨黑', '深海藏青', '高级灰'] as const)[i],
      },
    ],
  })),
}
const rankedKeys: RerankSlotKey[] = ['c2', 'c1', 'c0']
const note = '白衬衫配深色阔腿裤，腰线清晰利落'
const success = { ok: true, available: true, rankedKeys, stylistNote: note }
const fallback = { available: false, rankedKeys: keys }
const networkFallback = { ...fallback, reason: 'NETWORK_ERROR' }
const tinyPngDataUrl =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const envelope = (content: string) => Response.json({ choices: [{ message: { content } }] })
const reply = (ranking: readonly string[] = rankedKeys, stylistNote = note) =>
  envelope(JSON.stringify({ rankedKeys: ranking, stylistNote }))
const gateway = (fetchImpl: typeof fetch, zhipuApiKey = 'primary', siliconflowApiKey = 'backup') =>
  createGatewayApp({
    zhipuApiKey,
    siliconflowApiKey,
    fetchImpl,
    verifiedUntilEpochMs: Number.MAX_SAFE_INTEGER,
  })
type App = ReturnType<typeof gateway>
const post = (app: App, data: unknown = payload, signal?: AbortSignal) =>
  app.request('/api/rerank', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof data === 'string' ? data : JSON.stringify(data),
    signal,
  })
const health = async (app: App) => (await app.request('/api/health')).json()
const fakeTime = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
const stalled = () => new Promise<Response>(() => {})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('POST /api/rerank', () => {
  it('answers with the original order and no HTTP error when both keys are absent', async () => {
    const fetchImpl = vi.fn()
    const app = gateway(fetchImpl, ' ', '')
    const res = await post(app)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, reason: 'NO_API_KEY', ...fallback })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects bad JSON, custom free-text names, persistent IDs, city names, photos, and oversized bodies before provider use', async () => {
    const fetchImpl = vi.fn()
    const app = gateway(fetchImpl)
    const c = payload.candidates[0]
    for (const invalid of [
      '{',
      { ...payload, candidates: [c] },
      { ...payload, candidates: [c, c] },
      {
        ...payload,
        candidates: Array.from({ length: 7 }, (_, i) => ({ ...c, outfitKey: `c${i}` })),
      },
      // Privacy guard: reject persistent IDs, city names, anchorId, and free-text names!
      { ...payload, anchorId: 'personal_123' },
      { ...payload, city: '上海' },
      { ...payload, stylePreference: '我自定义的隐私风格' },
      { ...payload, imageDataUrl: 'data:image/jpeg;base64,abc' },
      { ...payload, isHeatedIndoor: 'yes' },
      {
        ...payload,
        candidates: [{ ...c, outfitKey: '["personal_1","sh01"]' }, payload.candidates[1]],
      },
      ...[
        { ...top, name: '妈妈织的红毛衣' },
        { ...top, family: 'sweater' },
        { ...top, imageThumb: 'abc' },
        { ...top, standardCategory: '妈妈织的红毛衣' },
        { ...top, colorLabel: '自定义怪色' },
        { ...top, pattern: 'invalid' },
        { ...top, role: undefined },
      ].map((item) => ({
        ...payload,
        candidates: [{ ...c, items: [item, bottom] }, payload.candidates[1]],
      })),
    ]) {
      expect((await post(app, invalid)).status).toBe(400)
    }
    expect((await post(app, '衣'.repeat(1000))).status).toBe(413)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('pins the primary free text model and strict JSON response, then cleans Markdown and marketing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      reply(rankedKeys, '**白衬衫配深色阔腿裤，**\n#腰线清晰利落'),
    )
    const res = await post(gateway(fetchImpl))
    expect(await res.json()).toEqual(success)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toContain('open.bigmodel.cn')
    expect(init?.redirect).toBe('error')
    expect(init?.headers).toMatchObject({ authorization: 'Bearer primary' })
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'glm-4.7-flash',
      thinking: { type: 'disabled' },
      response_format: { type: 'json_object' },
    })

    for (const badNote of ['必**买', '90％准确率', '必 \n入']) {
      const marketingApp = gateway(async () => reply(rankedKeys, badNote))
      expect(await (await post(marketingApp)).json()).toEqual({ ...success, stylistNote: '' })
    }
    const longNoteApp = gateway(async () => reply(rankedKeys, '搭'.repeat(60)))
    expect(await (await post(longNoteApp)).json()).toEqual({
      ...success,
      stylistNote: '搭'.repeat(42),
    })
  })

  it('accepts one fenced JSON object and keeps strict validation and anonymous diagnostics', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const output = JSON.stringify({ rankedKeys, stylistNote: note })
    const fenced = (json: string) => envelope('```json\n' + json + '\n```')
    expect(await (await post(gateway(async () => fenced(output)))).json()).toEqual(success)
    expect(warn).not.toHaveBeenCalled()
    for (const invalid of [
      '[]', '[' + output + ']', output + output,
      ...[[], ['c1'], ['c1', 'c1', 'c2'], ['c0', 'c1', 'ghost']].map(
        rankedKeys => JSON.stringify({ rankedKeys, stylistNote: note }),
      ),
    ]) {
      const res = await post(gateway(async () => fenced(invalid)))
      expect(await res.json()).toEqual({ ok: true, ...fallback, reason: 'UPSTREAM_FALLBACK' })
      expect(warn.mock.calls).toEqual([
        ['[rerank] fallback provider=zhipu model=glm-4.7-flash code=schema'],
        ['[rerank] fallback provider=siliconflow-cn model=Qwen/Qwen2.5-7B-Instruct code=schema'],
      ])
      warn.mockClear()
    }
  })

  it.each([400, 422])('logs only the HTTP rejection code for %i and switches to backup', async status => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const app = gateway(async url => String(url).includes('open.bigmodel.cn')
      ? new Response('private upstream details', { status })
      : reply())
    expect(await (await post(app)).json()).toEqual(success)
    expect(warn.mock.calls).toEqual([[`[rerank] fallback provider=zhipu model=glm-4.7-flash code=http_${status}`]])
  })

  it('honors expired free-tier policy without trying either provider', async () => {
    const fetchImpl = vi.fn()
    const app = createGatewayApp({
      zhipuApiKey: 'a',
      siliconflowApiKey: 'b',
      verifiedUntilEpochMs: 0,
      fetchImpl,
    })
    expect(await (await post(app)).json()).toEqual({
      ok: true,
      reason: 'UPSTREAM_FALLBACK',
      ...fallback,
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it.each([
    ...[401, 403, 500, 503].map((code) => [
      String(code),
      () => new Response(null, { status: code }),
    ] as const),
    ['network', () => { throw new TypeError('offline') }],
    ['invalid UTF-8', () => new Response(new Uint8Array([0xc3, 0x28]))],
    ['bad envelope', () => new Response('{')],
    ['bad JSON', () => envelope('Oops!')],
    ['extra fields', () => envelope(JSON.stringify({ rankedKeys, stylistNote: note, extra: 1 }))],
    ['schema', () => envelope('{"rankedKeys":[2]}')],
    ['oversize', () => new Response('x'.repeat(65537))],
    // Strict Gate 1 bijection checks: empty, partial, duplicate, or unknown keys MUST trigger failover!
    ['empty rankedKeys', () => reply([])],
    ['partial rankedKeys', () => reply(['c0', 'c1'])],
    ['duplicate rankedKeys', () => reply(['c0', 'c0', 'c2'])],
    ['hallucinated rankedKeys', () => reply(['ghost', 'c1', 'c2'])],
  ] as const)('fails over sequentially on %s', async (_, fail) => {
    const models: string[] = []
    const res = await post(
      gateway(async (_, init) => {
        models.push(JSON.parse(String(init?.body)).model)
        return models.length === 1 ? fail() : reply()
      }),
    )
    expect(models).toEqual(['glm-4.7-flash', 'Qwen/Qwen2.5-7B-Instruct'])
    expect(await res.json()).toEqual(success)
  })

  it('refuses to disguise empty or partial rankedKeys as available:true when both providers fail bijection', async () => {
    for (const badRanking of [[], ['c0'], ['c0', 'c1'], ['c0', 'c0', 'c2'], ['ghost', 'c1', 'c2']]) {
      const fetchImpl = vi.fn(async () => reply(badRanking, '看似正常的点评'))
      const app = gateway(fetchImpl)
      const res = await post(app)
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        ok: true,
        available: false,
        reason: 'UPSTREAM_FALLBACK',
        rankedKeys: keys,
      })
      expect(fetchImpl).toHaveBeenCalledTimes(2)
      expect((await health(app)).cache.size).toBe(0)
    }
  })

  it('aborts a stalled primary at 5000ms before starting the backup', async () => {
    fakeTime()
    const signals: AbortSignal[] = []
    const result = post(
      gateway(async (_, init) => {
        signals.push(init!.signal!)
        return signals.length === 1 ? stalled() : reply()
      }),
    )
    await vi.advanceTimersByTimeAsync(4999)
    expect(signals).toHaveLength(1)
    expect(signals[0].aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signals[0].aborted).toBe(true)
    expect(signals).toHaveLength(2)
    expect(await (await result).json()).toEqual(success)
  })

  it('bounds both stalled body reads and never caches a double failure', async () => {
    fakeTime()
    const fetchImpl = vi.fn(async () => new Response(new ReadableStream()))
    const app = gateway(fetchImpl)
    const result = post(app)
    await vi.advanceTimersByTimeAsync(10000)
    const res = await result
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, reason: 'UPSTREAM_FALLBACK', ...fallback })
    expect((await health(app)).cache.size).toBe(0)
  })

  it('reports RATE_LIMITED with local order when both providers return 429 and skips unconfigured providers', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 429 }))
    const app = gateway(fetchImpl)
    const res = await post(app)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, reason: 'RATE_LIMITED', ...fallback })
    expect(fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).model)).toEqual([
      'glm-4.7-flash', 'glm-4-flash-250414', 'Qwen/Qwen2.5-7B-Instruct',
    ])
    expect((await health(app)).cache.size).toBe(0)
    expect(await (await post(gateway(async () => reply(), ''))).json()).toEqual(success)
  })

  it('prefers SiliconFlow for 25 seconds after Zhipu exhausts both text models, then restores Zhipu', async () => {
    let now = 1000
    const models: string[] = []
    const app = createGatewayApp({
      nowMs: () => now, zhipuApiKey: 'primary', siliconflowApiKey: 'backup',
      verifiedUntilEpochMs: Number.MAX_SAFE_INTEGER,
      fetchImpl: async (_, init) => {
        models.push(JSON.parse(String(init?.body)).model)
        return models.length <= 2 ? new Response(null, { status: 429 }) : reply()
      },
    })
    expect(await (await post(app)).json()).toEqual(success)
    now += 24_999
    expect(await (await post(app, { ...payload, temperatureC: 10 })).json()).toEqual(success)
    now++
    expect(await (await post(app, { ...payload, temperatureC: 11 })).json()).toEqual(success)
    expect(models).toEqual([
      'glm-4.7-flash', 'glm-4-flash-250414', 'Qwen/Qwen2.5-7B-Instruct',
      'Qwen/Qwen2.5-7B-Instruct', 'glm-4.7-flash',
    ])
  })

  it('skips a late same-provider retry when only 1800ms remain in the rerank attempt', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
    const models: string[] = []
    const pending = post(gateway(async (_, init) => {
      models.push(JSON.parse(String(init?.body)).model)
      if (models.length > 1) return reply()
      await new Promise(resolve => setTimeout(resolve, 3200))
      return new Response(null, { status: 429 })
    }))
    await vi.advanceTimersByTimeAsync(3200)
    expect(await (await pending).json()).toEqual(success)
    expect(models).toEqual(['glm-4.7-flash', 'Qwen/Qwen2.5-7B-Instruct'])
  })

  it('shares a vision 429 cooldown with rerank without sending photos to a text model', async () => {
    const models: string[] = []
    const app = gateway(async (_, init) => {
      models.push(JSON.parse(String(init?.body)).model)
      if (models.length === 1) return new Response(null, { status: 429 })
      if (models.length === 2) return new Response(null, { status: 503 })
      return reply()
    })
    const vision = await app.request('/api/ai', {
      method: 'POST', body: JSON.stringify({ task: 'extract_garment', imageDataUrl: tinyPngDataUrl }),
    })
    expect(vision.status).toBe(503)
    expect(await (await post(app)).json()).toEqual(success)
    expect(models).toEqual(['glm-4.6v-flash', 'Qwen/Qwen2.5-VL-7B-Instruct', 'Qwen/Qwen2.5-7B-Instruct'])
  })

  it('separates CDN visitors behind one proxy and never cools a provider for local IP limits', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => reply())
    const app = gateway(fetchImpl)
    const visit = (ip: string, temperatureC: number, clientIp = '') => app.request('/api/rerank', {
      method: 'POST',
      headers: { 'ali-cdn-real-ip': ip, 'x-client-ip': clientIp, 'x-forwarded-for': '192.0.2.1' },
      body: JSON.stringify({ ...payload, temperatureC }),
    })
    for (const temp of [9, 10, 11]) {
      expect(await (await visit(' 203.0.113.4 ', temp)).json()).toEqual(success)
    }
    const limited = { ok: true, reason: 'RATE_LIMITED', ...fallback }
    expect(await (await visit('203.0.113.4', 12)).json()).toEqual(limited)
    expect(await (await visit('invalid', 12, '203.0.113.4')).json()).toEqual(limited)
    expect(await (await visit('2001:db8::5', 12)).json()).toEqual(success)
    expect(fetchImpl).toHaveBeenCalledTimes(4)
    expect(fetchImpl.mock.calls.every(([url]) => String(url).includes('open.bigmodel.cn'))).toBe(true)
  })

  it('coalesces normalized requests, survives one subscriber cancellation and bills only successful LRU entries', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const fetchImpl = vi.fn(async () => {
      await gate
      return reply()
    })
    const app = gateway(fetchImpl)
    const controller = new AbortController()
    const first = post(app, payload, controller.signal)
    const second = post(app, Object.fromEntries(Object.entries(payload).reverse()))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect((await health(app)).inFlight).toBe(1)
    controller.abort()
    release()
    await first
    expect(await (await second).json()).toEqual(success)
    expect(await (await post(app)).json()).toEqual(success)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const { cache, inFlight } = await health(app)
    expect(inFlight).toBe(0)
    expect(cache).toMatchObject({ size: 1, maxBytes: 16 * 1024 ** 2 })
    expect(cache.calculatedSize).toBeGreaterThan(64)
    await post(app, { ...payload, temperatureC: 10 })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('enforces the Zhipu free-model whitelist, disables thinking for glm-4.7/4.6v, and reports /api/health accurately', async () => {
    // 1. Default /api/health with Zhipu configured vs unconfigured
    const configuredHealth = await health(gateway(vi.fn(), 'primary', ''))
    expect(configuredHealth).toMatchObject({
      ok: true,
      zeroSpendEnforced: true,
      providersConfigured: { zhipu: true, siliconflow: false },
      freeModels: {
        zhipu: { text: 'glm-4.7-flash', vision: 'glm-4.6v-flash' },
      },
    })
    const unconfiguredHealth = await health(gateway(vi.fn(), '', ''))
    expect(unconfiguredHealth).toMatchObject({
      providersConfigured: { zhipu: false, siliconflow: false },
      freeModels: {
        zhipu: { text: 'glm-4.7-flash', vision: 'glm-4.6v-flash' },
      },
    })

    // 2. Paid model overrides (e.g., glm-4-plus / glm-4v-plus) are strictly rejected and fall back to free defaults
    const paidFetch = vi.fn<typeof fetch>(async () => reply())
    const paidApp = createGatewayApp({
      zhipuApiKey: 'primary',
      zhipuTextModel: 'glm-4-plus',
      zhipuVisionModel: 'glm-4v-plus',
      verifiedUntilEpochMs: Number.MAX_SAFE_INTEGER,
      fetchImpl: paidFetch,
    })
    expect((await health(paidApp)).freeModels.zhipu).toEqual({
      text: 'glm-4.7-flash',
      vision: 'glm-4.6v-flash',
    })
    expect(await (await post(paidApp)).json()).toEqual(success)
    const paidReqBody = JSON.parse(String(paidFetch.mock.calls[0]?.[1]?.body))
    expect(paidReqBody).toMatchObject({
      model: 'glm-4.7-flash',
      thinking: { type: 'disabled' },
    })

    // 3. Whitelisted alternate free models (glm-4-flash-250414 / glm-4v-flash) are accepted without thinking override
    const altFetch = vi.fn<typeof fetch>(async () => reply())
    const altApp = createGatewayApp({
      zhipuApiKey: 'primary',
      zhipuTextModel: 'glm-4-flash-250414',
      zhipuVisionModel: 'glm-4v-flash',
      verifiedUntilEpochMs: Number.MAX_SAFE_INTEGER,
      fetchImpl: altFetch,
    })
    expect((await health(altApp)).freeModels.zhipu).toEqual({
      text: 'glm-4-flash-250414',
      vision: 'glm-4v-flash',
    })
    expect(await (await post(altApp)).json()).toEqual(success)
    const altReqBody = JSON.parse(String(altFetch.mock.calls[0]?.[1]?.body))
    expect(altReqBody.model).toBe('glm-4-flash-250414')
    expect(altReqBody).not.toHaveProperty('thinking')

    // 4. Vision requests via /api/ai default to glm-4.6v-flash and also disable thinking
    const visionFetch = vi.fn<typeof fetch>(async () =>
      envelope(
        JSON.stringify({
          name: '白色衬衫',
          family: 'shirt',
          roles: ['inner'],
          color: 'white',
          length: 'regular',
          fit: 'regular',
          texture: 'smooth',
          thickness: 'thin',
          confidence: { color: 0.9, length: 0.9, fit: 0.9, texture: 0.9, thickness: 0.9 },
        }),
      ),
    )
    const visionApp = gateway(visionFetch, 'primary', '')
    const visionRes = await visionApp.request('/api/ai', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ task: 'extract_garment', imageDataUrl: tinyPngDataUrl }),
    })
    expect(visionRes.status).toBe(200)
    const visionBody = JSON.parse(String(visionFetch.mock.calls[0]?.[1]?.body))
    expect(visionBody).toMatchObject({
      model: 'glm-4.6v-flash',
      thinking: { type: 'disabled' },
    })
  })
})

describe('requestOutfitAestheticRerank', () => {
  it('sends a privacy-sanitized Top-6 with ephemeral c0..c5 keys and strips custom names, persistent IDs, photos, and prices', async () => {
    const { candidate, wardrobe, constraints } = fiveChinaScenarios[3]
    const anchor = {
      ...candidate,
      id: 'personal_85f6d173-2574-4edd-a457-6d3b8ab78ce0',
      name: '妈妈织的红毛衣',
      imageThumb: 'data:image/jpeg;base64,PRIVATE',
      priceCny: 123,
    }
    const local = rankAnchoredOutfits(anchor, wardrobe, { constraints })
    const candidates = local.outfits.slice(0, 6).map((o, idx) => toRerankCandidate(o, idx))
    const order = candidates.map((c) => c.outfitKey).reverse()
    const app = gateway(async () => reply(order))
    let body = ''
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      body = String(init.body)
      return app.request(url, init)
    })
    const result = await requestOutfitAestheticRerank({
      climateZone: 'southwest_mild',
      season: 'winter',
      temperatureC: 9,
      isHeatedIndoor: false,
      heightBand: '160_167',
      shapeFocus: 'unset',
      stylePreference: '极简职场静奢',
      candidates,
    })
    expect(order).toEqual(['c5', 'c4', 'c3', 'c2', 'c1', 'c0'])
    expect(Buffer.byteLength(body)).toBeLessThan(3000)
    expect(body).not.toMatch(/妈妈织的红毛衣|personal_85f6|PRIVATE|priceCny|imageThumb|anchorId|成都/)
    expect(result).toEqual({ ...success, rankedKeys: order })
  })

  it('preserves gateway reasons and local order on fallback', async () => {
    for (const reason of ['NO_API_KEY', 'RATE_LIMITED', 'UPSTREAM_FALLBACK']) {
      vi.stubGlobal('fetch', async () => Response.json({ ok: true, available: false, rankedKeys, reason }))
      expect(await requestOutfitAestheticRerank(payload)).toEqual({ ...fallback, reason })
    }
    for (const f of [() => Promise.reject(new Error('offline')), () => new Response('invalid')]) {
      vi.stubGlobal('fetch', f)
      expect(await requestOutfitAestheticRerank(payload)).toEqual(networkFallback)
    }
  })

  it('shows a distinct busy-channel message in the gallery on rate limiting', () => {
    const html = renderToStaticMarkup(createElement(OutfitRecommendationGallery, {
      title: '试衣', outfits: [], activeEquippedIds: [], anchorId: 'a', onSelectOutfit: () => {},
      cloudRerankEnabled: true, cloudRerankStatus: 'unavailable', cloudFallbackReason: 'RATE_LIMITED',
    }))
    expect(html).toContain('云端免费通道当前繁忙，先按本地模型排序')
  })

  it('falls back on bad response, tampered keys and incomplete responses', async () => {
    for (const f of [
      () => Response.json({ ...success, rankedKeys: [] }),
      () => Response.json({ ...success, rankedKeys: ['c0', 'c1'] }),
      () => Response.json({ ...success, rankedKeys: ['c0', 'c1', 'c1'] }),
      () => Response.json({ ...success, rankedKeys: ['c0', 'c1', 'ghost'] }),
      () => Response.json({ ...fallback, ok: false, reason: 'NO_API_KEY' }),
      () => new Response(null, { status: 503 }),
    ]) {
      vi.stubGlobal('fetch', f)
      expect(await requestOutfitAestheticRerank(payload)).toEqual({ ...fallback, reason: 'UPSTREAM_FALLBACK' })
    }
  })

  it('allows a slow backup to finish after a primary timeout', async () => {
    fakeTime()
    let attempts = 0
    const app = gateway(async () => {
      if (++attempts === 1) return stalled()
      await new Promise(resolve => setTimeout(resolve, 4500))
      return reply()
    })
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => app.request(url, init))
    const result = requestOutfitAestheticRerank(payload)
    await vi.advanceTimersByTimeAsync(9500)
    expect(await result).toEqual(success)
    expect(attempts).toBe(2)
  })

  it('resolves on external abort or at 12000ms even for an abort-ignoring transport', async () => {
    fakeTime()
    const signals: AbortSignal[] = []
    vi.stubGlobal('fetch', (_: string, init: RequestInit) => {
      signals.push(init.signal!)
      return stalled()
    })
    const ac = new AbortController()
    const first = requestOutfitAestheticRerank(payload, ac.signal)
    ac.abort()
    expect(await first).toEqual(networkFallback)
    expect(signals[0].aborted).toBe(true)
    expect(await requestOutfitAestheticRerank(payload, ac.signal)).toEqual(networkFallback)
    const second = requestOutfitAestheticRerank(payload)
    await vi.advanceTimersByTimeAsync(11999)
    expect(signals[1].aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await second).toEqual(networkFallback)
    expect(signals[1].aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
})
