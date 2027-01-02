// Node 24+     node --test tests/kernel.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  fit,
  lookKey,
  marginal,
  compileWorldsSlice,
  compileQuestions,
  questionSlices,
  limits,
  route,
  RouteError,
  readBounded,
  trainGraph,
  officialFITB,
  warmHub,
  hit1,
  singleFlight,
  splitAudit,
  computeEnsembleClo,
  ordinalToClearance,
} from '../src/engine/types.ts'

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const measured = (lo, hi) => ({ range: [lo, hi], source: 'measured' })
const check = {
  zone: 'sleeve',
  capacity: measured(260, 280),
  demand: measured(290, 310),
  verifiedBounds: true,
  risk: null,
}
const ok = { kind: 'score', factor: 1, unknown: [] }

test('sleeveless skips sleeve only; equality, OCR, missing bounds are not hard failures', () => {
  const chest = { ...check, zone: 'chest' }
  assert.equal(fit([check, chest], false, 2).zone, 'chest')
  assert.equal(fit([check, { ...chest, capacity: measured(310, 320) }], false, 2).factor, 1)
  assert.equal(fit([{ ...check, capacity: measured(270, 290) }], true, 2).kind, 'score')
  assert.deepEqual(
    fit([{ ...check, demand: { ...check.demand, source: 'ocr' } }], true, 2).unknown,
    ['sleeve'],
  )
  close(fit([{ ...check, capacity: null, risk: 0.3 }], true, 2).factor, Math.exp(-0.6))
})

const W = new Set(['a', 'b', 'c', 'd'])
const look = (ids, quality, cell = 'cd') => ({ ids, quality, cell, recipe: 'inner', fit: ok })
const cells = [{ id: 'cd', mass: 1, k: 2 }]

test('one item cannot be assigned twice; formula aliases and changed order never multiply', () => {
  assert.throws(() => lookKey(['x', 'x']))
  assert.notEqual(lookKey(['a,b', 'c']), lookKey(['a', 'b,c']))
  const old = [look(['a', 'b'], 0.8), look(['b', 'c'], 0.5)]
  const x = look(['a', 'x'], 0.7)
  const r = marginal(cells, W, 'x', old, [
    x,
    ...Array(100).fill(x),
    { ...look(['x', 'a'], 0.9), recipe: 'outer' },
    { ...look(['x', 'b'], 1), fit: { kind: 'block', zone: 'chest' } },
  ])
  close(r.baseline, 0.65)
  close(r.delta, 0.2)
  assert.equal(r.lit.size, 1)
  assert.equal(r.witnesses[0].recipe, 'outer')
  assert.throws(() => marginal(cells, W, 'x', old, [look(['x', 'alien'], 0.9)]))
})

test('two city cells have one SVG node; contributions sum exactly to utility', () => {
  const r = marginal(
    [
      { id: 'cd', mass: 0.6, k: 1 },
      { id: 'hrb', mass: 0.4, k: 1 },
    ],
    W,
    'x',
    [],
    [look(['a', 'x'], 1), look(['a', 'x'], 0.5, 'hrb')],
  )
  close(r.delta, 0.8)
  assert.equal(r.lit.size, 1)
  close([...r.lit.values()][0], r.delta)
})

function rng(seed = 123) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
}

test('500 random instances reproduce brute force and diminishing returns with fixed W', () => {
  const rand = rng()
  for (let i = 0; i < 500; i++) {
    const k = 1 + Math.floor(5 * rand())
    const c = [{ id: 'cd', mass: 1, k }]
    const base = [...W].map((a) => look([a], rand()))
    const fresh = [...W].flatMap((a) => [look(['x', a], rand()), look([a, 'x'], rand())])
    function brute(rows) {
      const b = new Map()
      for (const r of rows) {
        const key = lookKey(r.ids)
        b.set(key, Math.max(b.get(key) ?? 0, r.quality))
      }
      return [...b.values()]
        .sort((a, b) => b - a)
        .slice(0, k)
        .reduce((a, b) => a + b, 0) / k
    }
    const r = marginal(c, W, 'x', base, fresh)
    close(r.delta, brute([...base, ...fresh]) - brute(base))
    close(r.delta, [...r.lit.values()].reduce((a, b) => a + b, 0))
    assert.ok(r.delta <= marginal(c, W, 'x', base.slice(0, 2), fresh).delta + 1e-10)
  }
})

const f = Float64Array.from.bind(Float64Array)
const w = { actions: ['NO_BUY', 'BUY'], p: f([0.5, 0.5]), reward: f([0, 1, 0, -1]) }
const card = (l, cost = 0, id = 'q') => ({ id, answers: l.length / 2, likelihood: f(l), cost })
const perfect = card([1, 0, 0, 0, 1, 0])

test('1 bit, EVSI .5; skip only gives zero; reject negative net value', () => {
  const evaluate = compileQuestions(w, [perfect, card([0, 1, 0, 1], 0, 'skip')])
  close(evaluate(0).bits, 1)
  close(evaluate(0).evsi, 0.5)
  close(evaluate(1).bits, 0)
  close(evaluate(1).evsi, 0)
  const next = questionSlices({}, w, [{ ...perfect, cost: 0.6 }])
  assert.equal(next(0).state, 'partial')
  assert.equal(next(Infinity).best, null)
  assert.throws(() => compileQuestions(w, [card([1, 1, 0, 1])]))
})

test('information about the optimal action may still be worthless at the margin', () => {
  const r = compileQuestions({ ...w, reward: f([0, 1, 0, -0.1]) }, [card([0.8, 0.2, 0.2, 0.8])])(0)
  assert.ok(r.bits > 0.27)
  close(r.evsi, 0)
})

test('joint posterior includes pivot; no averaging of per-world maxima before answering', () => {
  const r = compileQuestions(
    { ...w, actions: [...w.actions, 'PIVOT:b'], reward: f([0, 0.8, 0, 0, 0, 0.6]) },
    [perfect],
  )(0)
  close(r.evsi, 0.3)
  close(r.bits, 1)
})

const ctrl = new AbortController()
const flight = () => ({
  signal: ctrl.signal,
  deadline: performance.now() + 18000,
  needImage: true,
  allowed: new Set(['zhipu', 'siliconflow-cn']),
})
const a = {
  model: 'mock',
  provider: 'zhipu',
  vision: true,
  zeroSpendEnforced: true,
  verifiedUntilEpochMs: Date.now() + 60000,
}
const b = { ...a, provider: 'siliconflow-cn' }

test('only one serial fallback; previous attempt is aborted before backup starts', async () => {
  let prior
  let calls = 0
  const result = await route(flight(), a, b, async (r, signal) => {
    calls++
    if (r === a) {
      prior = signal
      throw new RouteError('rate')
    }
    assert.ok(prior.aborted)
    return 1
  })
  assert.equal(calls, 2)
  assert.equal(result.provider, b.provider)
})

test('client/policy errors fail closed in 1 call; unavailable vision and expired flights fail closed', async () => {
  // P0-2 upgrade: only client/flight-scoped errors abort immediately; provider-scoped auth/billing/schema failover to backup.
  for (const code of ['invalid', 'policy', 'oversize']) {
    let calls = 0
    await assert.rejects(
      route(flight(), a, b, async () => {
        calls++
        throw new RouteError(code)
      }),
      { code },
    )
    assert.equal(calls, 1)
  }
  await assert.rejects(
    route(flight(), { ...a, vision: false }, { ...b, zeroSpendEnforced: false }, async () => 1),
    { code: 'unavailable' },
  )
  await assert.rejects(route({ ...flight(), deadline: 0 }, a, b, async () => 1), {
    code: 'deadline',
  })
})

test('last subscriber cancels while provider returns success; no commit or fallback', async () => {
  let calls = 0
  const ac = new AbortController()
  await assert.rejects(
    route({ ...flight(), signal: ac.signal }, a, b, async () => {
      calls++
      ac.abort()
      return 1
    }),
    { code: 'cancel' },
  )
  assert.equal(calls, 1)
})

test('bound stream regardless of content length; cancel on overflow', async () => {
  let canceled = false
  const res = new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(limits.outputBytes + 1))
      },
      cancel() {
        canceled = true
      },
    }),
  )
  await assert.rejects(readBounded(res, ctrl.signal), { code: 'oversize' })
  assert.ok(canceled)
  assert.equal(await readBounded(new Response('ok'), ctrl.signal), 'ok')
})

const m = (id, n) => ({ id, family: id, attributes: [n], category: 'shirt' })

test('one client leaving cannot kill the other subscriber', async () => {
  const commits = []
  const group = singleFlight((_k, v) => commits.push(v))
  const ac1 = new AbortController()
  const ac2 = new AbortController()
  let resolve
  let signal
  const first = group.join('k', ac1.signal, (s) => {
    signal = s
    return new Promise((r) => (resolve = r))
  })
  const second = group.join('k', ac2.signal, () => assert.fail('duplicated upstream'))
  ac1.abort()
  await assert.rejects(first, { code: 'cancel' })
  assert.ok(!signal.aborted)
  resolve(7)
  assert.equal(await second, 7)
  assert.deepEqual(commits, [7])
  assert.equal(group.size(), 0)
})

test('late completion cannot delete or cache over a newer job with identical key', async () => {
  const commits = []
  const group = singleFlight((_k, v) => commits.push(v))
  const ac1 = new AbortController()
  const ac2 = new AbortController()
  let old
  let fresh
  let signal
  const first = group.join('k', ac1.signal, (s) => {
    signal = s
    return new Promise((r) => (old = r))
  })
  ac1.abort()
  await assert.rejects(first, { code: 'cancel' })
  assert.ok(signal.aborted)
  const second = group.join('k', ac2.signal, () => new Promise((r) => (fresh = r)))
  old(1)
  await Promise.resolve()
  assert.equal(group.size(), 1)
  fresh(2)
  assert.equal(await second, 2)
  assert.deepEqual(commits, [2])
})

test('audit warm/cold, duplicate, near-duplicate and family leakage', () => {
  const row = (x, y, nearGroup) => ({ items: [m(x, 1), m(y, 2)], nearGroup })
  const warm = splitAudit(false)
  const cold = splitAudit(true)
  for (const fn of [warm, cold]) fn('train', [row('a', 'b', 'cluster1')])
  warm('test', [row('a', 'c')])
  assert.throws(() => cold('test', [row('a', 'c')]))
  assert.throws(() => warm('test', [row('b', 'a')]))
  assert.throws(() => warm('test', [row('d', 'f', 'cluster1')]))
})

test('no outfit references reach scorer, and predictions follow permutation', () => {
  const row = { items: ['111_1'], candidates: ['111_2', '222_2', '333_2'], label: '0' }
  const mapping = new Map([
    ['111_1', m('ctx', 0)],
    ['111_2', m('truth', 3)],
    ['222_2', m('b', 1)],
    ['333_2', m('c', 2)],
  ])
  const positions = new Set()
  for (const u of [0, 0.4, 0.9]) {
    const q = officialFITB(row, mapping, () => u)
    positions.add(q.gold)
    assert.ok(!JSON.stringify(q.input).includes('111'))
    assert.equal(hit1(q.input.candidates.map((v) => v[0]), q.gold), 1)
  }
  assert.ok(positions.size > 1)
  close(hit1([0, 0, 0], 0), 1 / 3)
  assert.throws(() => officialFITB(row, new Map(), rng()))
})

test('training positives deduplicated; known completion, low degree, alternate SKU excluded', () => {
  const t = trainGraph([
    ['a', 'b'],
    ['b', 'a'],
    ['a', 'c'],
    ['d', 'b'],
    ['d', 'c'],
    ['e', 'b'],
    ['e', 'ctx'],
    ['l', 'b'],
  ])
  assert.equal(t.stats.get('a').degree, 2)
  const pool = [m('e', 3), m('d', 2), m('l', 0), { ...m('a', 1), family: 'a' }]
  const q = warmHub([m('ctx', 0)], m('a', 1), pool, t, 2, 2, rng())
  assert.deepEqual(new Set(q.ids), new Set(['a', 'd']))
  assert.equal(warmHub([m('ctx', 0)], m('a', 1), pool, t, 2, 3, rng()), null)
  assert.throws(() => warmHub([m('b', 0)], m('a', 1), pool, t, 2, 2, rng()))
})

test('microbenchmark, cached worlds only; no browser or network latency', () => {
  const n = 128
  const A = 8
  const Q = 16
  const B = 4
  const rand = rng()
  const worlds = {
    actions: ['NO_BUY', 'BUY', ...Array.from({ length: A - 2 }, (_, i) => 'PIVOT:' + i)],
    p: new Float64Array(n).fill(1 / n),
    reward: Float64Array.from({ length: n * A }, (_, i) => (i % A ? rand() - 0.5 : 0)),
  }
  const cards = Array.from({ length: Q }, (_, i) => ({
    id: '' + i,
    cost: 0,
    answers: B,
    likelihood: Float64Array.from({ length: n * B }, (_, j) =>
      j % B === (Math.floor(j / B) + i) % B ? 0.7 : 0.1,
    ),
  }))
  const times = []
  for (let i = 0; i < 550; i++) {
    const start = performance.now()
    const out = questionSlices({}, worlds, cards)(Infinity)
    assert.equal(out.evaluated, Q)
    if (i >= 50) times.push(performance.now() - start)
  }
  times.sort((x, y) => x - y)
  console.log({ p50ms: times[249], p95ms: times[474], p99ms: times[494] })
})

// ---------------------------------------------------------------------------
// New P0 / P1 Regression Tests
// ---------------------------------------------------------------------------

test('P0-1 regression: OCR colliding garment cannot outscore measured fitting garment; ISO 9920 Clo & GB/T 1335 mapper', () => {
  const ocrCollision = {
    zone: 'chest',
    capacity: { range: [260, 280], source: 'ocr' },
    demand: { range: [290, 310], source: 'ocr' },
    verifiedBounds: false,
    risk: null,
  }
  const measuredTight = {
    zone: 'chest',
    capacity: measured(290, 320),
    demand: measured(280, 300),
    verifiedBounds: true,
    risk: 0.15,
  }
  const ocrResult = fit([ocrCollision], true, 2)
  const measuredResult = fit([measuredTight], true, 2)
  assert.equal(ocrResult.kind, 'score')
  assert.equal(measuredResult.kind, 'score')
  assert.ok(ocrResult.factor < measuredResult.factor, `${ocrResult.factor} should be < ${measuredResult.factor}`)
  close(ocrResult.factor, Math.exp(-2 * 0.85))

  // GB/T 1335 ordinal mapper: thick relaxed inner inside slim outer should yield collision
  const slimOverThick = ordinalToClearance(
    'slim',
    'medium',
    [{ fit: 'relaxed', thickness: 'thick' }],
    'chest',
    true,
    'confirmed',
  )
  assert.equal(fit([slimOverThick], true, 2).kind, 'block')

  // ISO 9920 Clo linear ensemble check
  assert.equal(computeEnsembleClo([]), 0)
  close(computeEnsembleClo([0.14, 0.38, 0.85]), 0.835 * (0.14 + 0.38 + 0.85) + 0.161)
})

test('P0-2 regression: primary auth/billing/schema failure automatically fails over to healthy backup', async () => {
  for (const code of ['auth', 'billing', 'schema']) {
    let calls = 0
    const res = await route(flight(), a, b, async (r) => {
      calls++
      if (r === a) throw new RouteError(code)
      return { ok: true, code }
    })
    assert.equal(calls, 2)
    assert.equal(res.provider, 'siliconflow-cn')
    assert.deepEqual(res.data, { ok: true, code })

    // If BOTH providers fail with provider-scoped fault, fail closed with last error.
    let bothCalls = 0
    await assert.rejects(
      route(flight(), a, b, async () => {
        bothCalls++
        throw new RouteError(code)
      }),
      { code },
    )
    assert.equal(bothCalls, 2)
  }
})

test('P0-3 regression: itemGains strictly conserve delta across existing wardrobe nodes and identify rescuedOrphans', () => {
  const base = [look(['a', 'b'], 0.8), look(['b', 'c'], 0.5)]
  // 'd' is an orphan absent from baseline Top-2; both 0.95 and 0.85 displace baseline [0.8, 0.5].
  const fresh = [look(['d', 'a', 'x'], 0.95), look(['c', 'x'], 0.85)]
  const r = marginal(cells, W, 'x', base, fresh)

  const sumItemGains = [...r.itemGains.values()].reduce((s, v) => s + v, 0)
  close(sumItemGains, r.delta)
  assert.deepEqual(r.rescuedOrphans, ['d'])
  assert.ok((r.itemGains.get('d') ?? 0) > 0)
  assert.ok((r.itemGains.get('a') ?? 0) > 0)
  assert.ok((r.itemGains.get('c') ?? 0) > 0)
})

test('P1-1 regression: compileWorldsSlice yields partial progress under tight deadline and completes exact Worlds buffer', () => {
  const rev = {
    requestId: 1,
    wardrobeRev: 1,
    posteriorRev: 1,
    contextRev: 1,
    rulesRev: 1,
    actionsRev: 1,
  }
  const actions = ['NO_BUY', 'BUY', 'PIVOT:1']
  const probs = f([0.25, 0.25, 0.25, 0.25])
  const builder = compileWorldsSlice(rev, 4, actions, probs, (wi, ai) => (wi * 0.1 + ai * 0.2) - 0.1)

  const partial = builder(0)
  assert.equal(partial.state, 'partial')
  assert.equal(partial.completedCells, 0)
  assert.equal(partial.worlds, null)

  const complete = builder(Infinity)
  assert.equal(complete.state, 'complete')
  assert.equal(complete.completedCells, 12)
  assert.ok(complete.worlds !== null)
  assert.equal(complete.worlds.reward[0], 0) // NO_BUY fixed to 0
  close(complete.worlds.reward[1], 0.1) // w=0, a=1
  close(complete.worlds.reward[3 * 3 + 2], 0.6) // w=3, a=2

  // Seamless handoff into questionSlices
  const qRes = questionSlices(rev, complete.worlds, [
    { id: 'q1', answers: 2, likelihood: f([1, 0, 1, 0, 0, 1, 0, 1]), cost: 0 },
  ])(Infinity)
  assert.equal(qRes.state, 'complete')
  assert.equal(qRes.evaluated, 1)
})
