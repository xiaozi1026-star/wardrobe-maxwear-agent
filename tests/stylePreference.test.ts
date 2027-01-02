import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGatewayApp } from '../server/index.ts'
import { AiGatewayRequestSchema, COLOR_FAMILY_VALUES, ExtractedTrendPackSchema } from '../server/schemas.ts'
import { compileTrendWithFallback } from '../src/services/aiClient.ts'
import { compileTrendTextToPack, evaluateCandidate, rankAnchoredOutfits } from '../src/engine/index.ts'
import { trendAffinity } from '../src/engine/compatibility.ts'
import { fiveChinaScenarios } from '../eval/v09_fixtures.ts'

const text = '想穿得像日杂里那种松弛老钱风、别太亮、适合秋冬通勤'
const request = { task: 'compile_trend', text, region: '全国', season: '四季' }
const pack = {
  region: '全国', season: '四季', summary: '多穿宽松驼棕色，避开亮色点缀。',
  colorBoosts: { camel_brown: .45, bright_accent: -.35 },
  fitBoosts: { relaxed: .3 }, textureBoosts: { balanced: .22 }, lengthBoosts: { mid_long: .15 },
  styleTags: ['日杂', '静奢'],
}
const reply = (data: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] })

function connect(fetchImpl: typeof fetch, withKeys = true) {
  const app = createGatewayApp({
    fetchImpl, verifiedUntilEpochMs: Number.MAX_SAFE_INTEGER,
    zhipuApiKey: withKeys ? 'primary' : '', siliconflowApiKey: withKeys ? 'backup' : '',
    zhipuTextModel: 'paid', siliconflowTextModel: 'paid',
  })
  const client = vi.fn((url: string, init: RequestInit) => app.request(url, init))
  vi.stubGlobal('fetch', client)
  return client
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('一句话风格偏好 · 网关和客户端', () => {
  it('只接收 4–200 字和通用标签，拒绝照片、衣物编号、精确城市和额外字段', () => {
    for (const n of [4, 200]) {
      expect(AiGatewayRequestSchema.safeParse({ task: request.task, text: '衣'.repeat(n) }).success).toBe(true)
    }
    for (const patch of [{ text: ' 静奢 ' }, { text: '衣'.repeat(201) }, { imageDataUrl: 'data:image/png' },
      { garmentId: 'id' }, { region: '上海' }, { model: 'other' }]) {
      expect(AiGatewayRequestSchema.safeParse({ ...request, ...patch }).success).toBe(false)
    }
  })

  it('校验闭集、上下边界、非空信号和中文文案', () => {
    expect(ExtractedTrendPackSchema.parse(pack)).toEqual(pack)
    for (const patch of [{ fitBoosts: { slim: -2.001 } }, { fitBoosts: { slim: Infinity } },
      { textureBoosts: { smooth: 2.001 } }, { lengthBoosts: { cropped: '0.2' } }, { styleTags: [] },
      { colorBoosts: { neon: .1 }, fitBoosts: {}, textureBoosts: {}, lengthBoosts: { long: .0001 } },
      { summary: 'Workwear' }, { summary: '工装<script>' }, { summary: '美式工装\n' },
      { styleTags: ['美式\u0000工装'] }, { blacklistColors: ['white'] }]) {
      expect(ExtractedTrendPackSchema.safeParse({ ...pack, ...patch }).success).toBe(false)
    }
  })

  it('美式工装跨网关夹紧权重、过滤未知键、补齐缺项，地区和季节沿用请求', async () => {
    const upstream = vi.fn(async () => reply({
      region: '中国', summary: '90s 美式 Workwear - 宽松、挺括。', styleTags: ['美式 Workwear', 'Workwear'],
      fitBoosts: { relaxed: .5, slim: -.4, oversized: '宽松' },
      colorBoosts: { navy: .23456, neon: .6 },
    }))
    const client = connect(upstream)
    const result = await compileTrendWithFallback('美式工装风', '华东', '秋冬')
    expect(result).toMatchObject({ source: 'cloud', provider: 'zhipu', pack: {
      region: '华东', season: '秋冬', styleTags: ['美式 Workwear', '工装 Workwear'],
    } })
    expect(result.pack.fitBoosts).toEqual({ relaxed: .45, slim: -.35 })
    expect(result.pack.colorBoosts).toEqual({ navy: .235 })
    expect(result.pack.lengthBoosts).toEqual({})
    expect(result.pack.textureBoosts).toEqual({})
    const cached = await client('/api/ai', { method: 'POST', body: JSON.stringify({
      ...request, text: '美式工装风', region: '华东', season: '秋冬',
    }) })
    expect(await cached.json()).toMatchObject({ cached: true, data: { region: '华东', season: '秋冬' } })
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it('客户端也接受缺失地区和不同季节的有效回复', async () => {
    vi.stubGlobal('fetch', async () => Response.json({
      ok: true, task: request.task, zeroSpendEnforced: true, provider: 'zhipu', model: 'glm-4.7-flash',
      data: { season: '春夏', summary: '清爽 Clean Fit 风格', styleTags: ['学院 Ivy'], textureBoosts: { balanced: 2 } },
    }))
    const result = await compileTrendWithFallback('美式工装风', '华北', '秋冬')
    expect(result).toMatchObject({ source: 'cloud', pack: {
      region: '华北', season: '秋冬', textureBoosts: { balanced: .45 }, colorBoosts: {}, fitBoosts: {},
    } })
  })

  it('通过真实网关传递智谱返回值，提示词覆盖所有色系，关闭思考且只发送偏好', async () => {
    const upstream = vi.fn(async (_url, _init) => reply(pack))
    const client = connect(upstream)
    const result = await compileTrendWithFallback(' ' + text + ' ')
    expect(result).toMatchObject({ source: 'cloud', provider: 'zhipu', model: 'glm-4.7-flash', pack })
    expect(client.mock.calls[0][0]).toBe('/api/ai')
    expect(JSON.parse(String(client.mock.calls[0][1].body))).toEqual(request)
    const body = JSON.parse(upstream.mock.calls[0][1].body)
    expect(body).toMatchObject({ thinking: { type: 'disabled' }, response_format: { type: 'json_object' } })
    const [system, user] = body.messages
    expect(JSON.parse(user.content)).toEqual({ text, region: '全国', season: '四季' })
    for (const keyword of [...COLOR_FAMILY_VALUES, 'fuzzy', 'slim', 'cropped', '-0.35', '0.45', '负权']) {
      expect(system.content).toContain(keyword)
    }
    await compileTrendWithFallback(text)
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it('只配智谱时，429 后在同一时限内改用经典免费模型，响应和缓存都标明实际型号', async () => {
    const upstream = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(reply(pack))
    const app = createGatewayApp({
      fetchImpl: upstream, verifiedUntilEpochMs: Number.MAX_SAFE_INTEGER,
      zhipuApiKey: 'primary', siliconflowApiKey: '',
    })
    for (const cached of [false, true]) {
      const res = await app.request('/api/ai', { method: 'POST', body: JSON.stringify(request) })
      expect(await res.json()).toMatchObject({
        cached, zeroSpendEnforced: true, provider: 'zhipu', model: 'glm-4-flash-250414', data: pack,
      })
    }
    expect(upstream).toHaveBeenCalledTimes(2)
    const [first, retry] = upstream.mock.calls.map(([, init]) => init!)
    expect(first.signal).toBe(retry.signal)
    expect(JSON.parse(String(first.body)).model).toBe('glm-4.7-flash')
    const body = JSON.parse(String(retry.body))
    expect(body).toMatchObject({ model: 'glm-4-flash-250414', response_format: { type: 'json_object' } })
    expect(body).not.toHaveProperty('thinking')
  })

  it('智谱输出越界时只切换到免费热备', async () => {
    const upstream = vi.fn().mockResolvedValueOnce(reply({ ...pack, fitBoosts: { regular: 2.1 } }))
      .mockResolvedValueOnce(reply(pack))
    connect(upstream)
    expect(await compileTrendWithFallback(text)).toMatchObject({
      source: 'cloud', provider: 'siliconflow-cn', model: 'Qwen/Qwen2.5-7B-Instruct', pack,
    })
    expect(upstream).toHaveBeenCalledTimes(2)
  })

  it('无密钥时网关返回 503，客户端明确原因且不调用供应商', async () => {
    const upstream = vi.fn()
    const client = connect(upstream, false)
    const response = await client('/api/ai', { method: 'POST', body: JSON.stringify(request) })
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ code: 'AI_UNAVAILABLE', reason: 'NO_API_KEY', zeroSpendEnforced: true })
    const result = await compileTrendWithFallback(text)
    expect(result).toMatchObject({ source: 'local', fallbackReason: '云端未配置密钥，已改用本地词典识别' })
    expect(result.pack.colorBoosts.bright_accent).toBeLessThan(0)
    expect(result.pack).toEqual((await compileTrendWithFallback(text)).pack)
    expect(upstream).not.toHaveBeenCalled()
  })

  it('断网、限流、无效或越界回复都改用本地结果', async () => {
    for (const fetchImpl of [
      () => Promise.reject(new TypeError('offline')),
      () => Response.json({}, { status: 429 }),
      () => new Response('bad body'),
      () => Response.json({ ok: true, task: request.task, zeroSpendEnforced: true, provider: 'zhipu',
        model: 'glm-4.7-flash', data: { ...pack, colorBoosts: { gray: 3 } } }),
    ]) {
      vi.stubGlobal('fetch', fetchImpl)
      expect(await compileTrendWithFallback(text)).toMatchObject({ source: 'local', fallbackReason: expect.stringContaining('已改用本地词典识别') })
    }
  })

  it('响应体卡住时按时中止，主动取消也可立即结束', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const fetchImpl = vi.fn(async (_url, _init) => ({ ok: true, json: () => new Promise(() => {}) }))
    vi.stubGlobal('fetch', fetchImpl)
    const pending = compileTrendWithFallback(text, '全国', '四季', { timeoutMs: 20 })
    await vi.advanceTimersByTimeAsync(21)
    expect(await pending).toMatchObject({ source: 'local', fallbackReason: '云端响应超时，已改用本地词典识别' })
    expect(fetchImpl.mock.calls[0][1].signal.aborted).toBe(true)
    const controller = new AbortController()
    const next = compileTrendWithFallback(text, '全国', '四季', { signal: controller.signal })
    controller.abort()
    expect(await next).toMatchObject({ source: 'local', fallbackReason: '已取消云端请求' })
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('本地词典与软排序', () => {
  it.each([
    ['schema', '云端返回格式异常，已改用本地词典识别'],
    ['rate', '云端免费通道繁忙，已改用本地词典识别'],
  ])('美式工装风在 %s 时优先采用工装偏好，并说明已用本地词典', async (reason, message) => {
    vi.stubGlobal('fetch', async () => Response.json({ reason }, { status: 503 }))
    const result = await compileTrendWithFallback('美式工装风')
    expect(result).toMatchObject({ source: 'local', fallbackReason: message })
    const { pack } = result
    expect(pack.styleTags).toEqual(expect.arrayContaining(['美式', '工装']))
    expect(pack.fitBoosts.relaxed).toBeGreaterThan(0)
    expect(pack.fitBoosts.slim).toBeLessThan(0)
    expect(pack.fitBoosts.regular).toBeUndefined()
    expect(pack.textureBoosts.balanced).toBeGreaterThan(0)
    expect(pack.textureBoosts.smooth).toBeUndefined()
    expect(pack.colorBoosts.burgundy_red).toBeUndefined()
    for (const key of ['olive_khaki', 'camel_brown', 'denim_blue', 'navy'] as const) {
      expect(pack.colorBoosts[key]).toBeGreaterThan(0)
    }
  })

  it('多风格时明确的合身、酒红偏好优先于工装联想', () => {
    const pack = compileTrendTextToPack('美式工装通勤，喜欢合身、酒红')
    expect(pack.fitBoosts.regular).toBeGreaterThan(0)
    expect(pack.fitBoosts.relaxed).toBeUndefined()
    expect(pack.colorBoosts.burgundy_red).toBeGreaterThan(0)
  })

  it.each(['美式风格', '美式复古', '美式休闲', '常春藤', 'Ivy'])('%s 离线解析为标准色系、版型和肌理', async phrase => {
    connect(vi.fn(), false)
    const { source, pack } = await compileTrendWithFallback(phrase)
    expect(source).toBe('local')
    expect(pack.styleTags).toContain('美式')
    for (const color of ['denim_blue', 'navy', 'olive_khaki', 'burgundy_red'] as const) {
      expect(pack.colorBoosts[color]).toBeGreaterThan(0)
      expect(pack.colorBoosts[color]).toBeLessThan(.4)
    }
    expect(pack.fitBoosts.relaxed).toBeGreaterThan(0)
    expect(pack.fitBoosts.regular).toBeGreaterThan(0)
    expect(pack.fitBoosts.slim).toBeLessThan(0)
    expect(pack.textureBoosts.balanced).toBeGreaterThan(0)
  })

  it.each([
    ['法式', '法式 慵懒法式', 'beige_oat'],
    ['港风', '港风 复古港风', 'denim_blue'],
    ['山系', '山系 户外 轻户外 露营 Gorpcore', 'olive_khaki'],
    ['街头', '街头 嘻哈 潮流 潮酷', 'bright_accent'],
    ['工装', '工装 巴恩风 阿美咔叽', 'camel_brown'],
    ['运动', '运动 休闲运动 Athleisure', 'gray'],
  ] as const)('%s 及其别名都可离线解析', (tag, phrases, color) => {
    for (const phrase of phrases.split(' ')) {
      const pack = compileTrendTextToPack(phrase)
      expect(pack.styleTags).toContain(tag)
      expect(pack.colorBoosts[color]).toBeGreaterThan(0)
    }
  })

  it('明确喜恶覆盖美式联想', () => {
    const pack = compileTrendTextToPack('美式复古，不要藏青，喜欢修身')
    expect(pack.colorBoosts.navy).toBeLessThan(0)
    expect(pack.fitBoosts.slim).toBeGreaterThan(0)
    expect(compileTrendTextToPack('不喜欢美式').colorBoosts.denim_blue).toBeUndefined()
  })

  it('保留具体喜恶，否定词优先于风格联想', () => {
    const a = compileTrendTextToPack(text)
    expect(a.styleTags).toEqual(expect.arrayContaining(['日杂', '松弛', '老钱', '通勤']))
    expect(a.colorBoosts.camel_brown).toBeGreaterThan(0)
    expect(a.colorBoosts.bright_accent).toBeLessThan(0)
    expect(a.fitBoosts.relaxed).toBeGreaterThan(0)
    const b = compileTrendTextToPack('酷一点但不要太紧身、耐脏显高')
    expect(b.fitBoosts.slim).toBeLessThan(0)
    expect(b.colorBoosts.black).toBeGreaterThan(0)
    expect(b.colorBoosts.white).toBeLessThan(0)
    expect(b.lengthBoosts.cropped).toBeGreaterThan(0)
    const c = compileTrendTextToPack('温柔知性、有点针织毛茸茸的质感')
    expect(c.textureBoosts.fuzzy).toBeGreaterThan(0)
    expect(c.colorBoosts.pastel_soft).toBeGreaterThan(0)
    expect(compileTrendTextToPack('学院风，不要藏青').colorBoosts.navy).toBeLessThan(0)
    expect(compileTrendTextToPack('静奢，别太艳').colorBoosts.bright_accent).toBeLessThan(0)
    expect(compileTrendTextToPack('韩系松弛，软糯').fitBoosts.relaxed).toBeGreaterThan(0)
    expect(compileTrendTextToPack('利落通勤，秋冬好脱穿').textureBoosts.balanced).toBeGreaterThan(0)
  })

  it('纯负偏好也降低排序，短语仅在本机解析', async () => {
    const fetchImpl = vi.fn()
    vi.stubGlobal('fetch', fetchImpl)
    const { pack } = await compileTrendWithFallback('别太亮')
    expect(fetchImpl).not.toHaveBeenCalled()
    const g = fiveChinaScenarios[0].candidate
    expect(trendAffinity({ ...g, color: 'bright_accent' }, pack)).toBeLessThan(trendAffinity({ ...g, color: 'gray' }, pack))
  })

  it('五城云端和本地偏好只重排，所有合格搭配与账本保持一致', async () => {
    connect(async () => reply(pack))
    const cloud = await compileTrendWithFallback(text)
    connect(vi.fn(), false)
    const local = await compileTrendWithFallback('温柔显高，有点针织质感')
    const american = await compileTrendWithFallback('喜欢美式复古，不要藏青')
    for (const preference of [cloud.pack, local.pack, american.pack]) {
      let changed = false
      for (const { wardrobe, candidate, constraints } of fiveChinaScenarios) {
        const ledger = evaluateCandidate(wardrobe, candidate, constraints).incrementLedger
        expect(evaluateCandidate(wardrobe, candidate, constraints, preference).incrementLedger).toEqual(ledger)
        const before = rankAnchoredOutfits(candidate, wardrobe, { constraints }).outfits.map(o => o.key)
        const after = rankAnchoredOutfits(candidate, wardrobe, { constraints, trendPack: preference }).outfits.map(o => o.key)
        if (before.some((key, i) => after[i] !== key)) changed = true
        expect(after.sort()).toEqual(before.sort())
      }
      expect(changed).toBe(true)
    }
  })
})
