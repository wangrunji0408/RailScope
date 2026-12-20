import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compile } from '../engine.js'
import { minimum, motion } from '../public/motion.js'
import { simulate } from '../demand.js'
import { live, prepare, trainMarkers } from '../public/map.js'
const read = (k) => JSON.parse(readFileSync('plans/' + k + '.json'))
function example() {
  const stations = ['A', 'B', 'C'].map((id, i) => ({
    id,
    name: id,
    pos: [i * 0.01, 0],
    axes: [{ ends: ['W', 'E'], platforms: ['1', '2', '3', '4'], layout: 'island' }],
  }))
  const links = ['A', 'B'].map((id, i) => ({
    id,
    tracks: 4,
    a: [id, 'E'],
    b: [stations[i + 1].id, 'W'],
    controls: [
      [i * 0.01 + 0.003, 0],
      [i * 0.01 + 0.007, 0],
    ],
  }))
  // Local holds at B from 02:00 to 04:00, X passes B at 03:00.
  const patterns = [false, true].map((fast, k) => {
    const id = fast ? 'X' : 'L',
      p = String(1 + 2 * k),
      q = String(2 + 2 * k)
    const path = [
      { at: 'A', p, link: 'A', track: k * 2 },
      { at: 'B', p, link: 'B', track: k * 2, pass: fast },
      { at: 'C', p: q, link: 'B', track: k * 2 + 1 },
      { at: 'B', p: q, link: 'A', track: k * 2 + 1, pass: fast },
      { at: 'A', p },
    ]
    const times = fast
      ? [[80, 90], null, [270, 280], null, [460, 470]]
      : [
          [10, 20],
          [120, 240],
          [340, 370],
          [470, 490],
          [590, 620],
        ]
    return { id, path, kind: fast ? '特急' : '普通', trips: [{ id, times }] }
  })
  return { stations, links, lines: [{ id: '1', kmh: 80, patterns }], demand: { events: [] } }
}
test('同月台越行被拒，改用独立月台后无冲突', () => {
  const plan = example(),
    pass = plan.lines[0].patterns[1].path[1]
  pass.p = '1'
  assert.throws(() => compile(plan), /冲突.*月台.*B/)
  pass.p = '3'
  const sim = compile(plan)
  assert.ok(Math.abs(sim.trips[1].clock[1][0] - 180) < 1e-5)
})
test('越行允许车标重叠，折返、会车保留两车，终到才退出', () => {
  const sim = simulate(example())
  prepare(sim)
  const project = ([lon]) => [lon * 3000, 0]
  const passing = live(sim, sim.trips[1].clock[1][0])
  assert.ok(passing[0].stopped && passing[1].speed > 0)
  for (const network of [true, false]) {
    const markers = trainMarkers({ ...sim, network }, passing, project, 13, 'X')
    assert.equal(markers[0].y, markers[1].y)
    assert.ok(Math.abs(markers[0].x - markers[1].x) < 0.001)
    assert.equal(markers.at(-1).id, 'X')
  }
  for (const zoom of [9, 11, 15]) {
    for (let t = 175; t < 470; t++) {
      const markers = trainMarkers(sim, live(sim, t), project, zoom, 'L')
      assert.deepEqual(markers.map((m) => m.id).sort(), ['L', 'X'])
      assert.equal(markers.at(-1).id, 'L')
    }
  }
  assert.deepEqual(
    live(sim, 470).map((r) => r.t.id),
    ['L'],
  )
  assert.equal(live(sim, 620).length, 0)
})
test('同轨对向、同向冲突与不可达时刻均被拒绝', () => {
  let plan = example()
  plan.lines[0].patterns[1].path[0].track = 0
  assert.throws(() => compile(plan), /冲突.*轨道/)
  plan = example()
  plan.lines[0].patterns[1].path[2].track = 0
  assert.throws(() => compile(plan), /冲突.*轨道/)
  plan = example()
  plan.lines[0].patterns[0].trips[0].times[1][0] = 30
  assert.throws(() => compile(plan), /运行时间不足/)
})
test('短距三角速度、长距巡航、富余运行时间的距离反演', () => {
  assert.equal(minimum(100, 80), 20)
  assert.equal(minimum(2000, 72), 120)
  for (const duration of [120, 130]) {
    const run = motion(2000, duration)
    for (let s = 0; s <= duration; s++) {
      assert.ok(Math.abs(run.time(run.distance(s)) - s) < 1e-6)
      assert.ok(run.speed(s) <= 20)
    }
  }
})
test('容量、余客与后发先至选择', () => {
  const plan = example()
  plan.demand.events = [[0, 'A', 'C', 4500]]
  const sim = simulate(plan)
  assert.equal(sim.stats.blocked, 500)
  assert.equal(sim.stats.completed, 2500)
  assert.equal(sim.trips[1].load[1], 2500)
  assert.equal(sim.stats.unserved, 2000)
  assert.equal(sim.stats.commute, 4.5)
})
test('十字站的方向、月台和闭环', () => {
  const plan = example()
  plan.stations[1].axes.push({ ends: ['N', 'S'], platforms: ['5', '6'], layout: 'side' })
  assert.equal(compile(plan).stations[1].capacity, 6000)
  plan.lines[0].patterns[0].path[1].p = '5'
  assert.throws(() => compile(plan), /不连通/)
  plan.lines[0].patterns[0].path[1].p = '1'
  plan.lines[0].patterns[0].path[4].p = '2'
  assert.throws(() => compile(plan), /闭合/)
})
let replay
function mixedScenario() {
  return (replay ??= simulate(read('mixed')))
}
test('北京全网两套方案共用同一批 OD；仅六条线路增开特急', () => {
  const base = simulate(read('base'))
  const mixed = mixedScenario()
  assert.ok(base.patterns.every((p) => p.kind === '普通' && p.path.every((r) => !r.pass)))
  assert.deepEqual(
    mixed.metrics.filter((m) => m.fast > 0).map((m) => m.id),
    ['1', '4', '5', '6', '7', '8'],
  )
  for (const s of [base, mixed]) {
    assert.equal(s.metrics.length, 28)
    assert.equal(s.stations.length, 424)
    assert.equal(
      s.metrics.reduce((n, m) => n + m.departures, 0),
      s.stats.departures,
    )
    assert.equal(
      s.metrics.reduce((n, m) => n + m.boarded, 0),
      s.series.reduce((n, b) => n + b.boarded, 0),
    )
    assert.ok(s.stats.transfers > 0)
    assert.ok(s.stats.completed > s.stats.requested * 0.8)
    for (const { id } of s.metrics.filter((m) => m.fast > 0)) {
      const trips = s.trips.filter((t) => s.patterns[t.pattern].line === id)
      const locals = trips.filter((t) => s.patterns[t.pattern].kind === '普通')
      const overtakes = new Set()
      for (const t of trips) {
        const p = s.patterns[t.pattern]
        if (p.kind !== '特急') continue
        assert.ok(p.path.some((r) => r.pass))
        for (const [i, row] of p.path.entries()) {
          if (!row.pass || overtakes.has(row.track)) continue
          const passed = locals.some((u) =>
            s.patterns[u.pattern].path.some(
              (r, j) =>
                row.at === r.at &&
                r.link === row.link &&
                r.track === row.track &&
                r.p !== row.p &&
                u.clock[j][0] < t.clock[i][0] &&
                u.clock[j][1] > t.clock[i][1],
            ),
          )
          if (passed) overtakes.add(row.track)
        }
      }
      assert.equal(overtakes.size, 2, id + '号线上下行都应有快车占用独立月台越行')
    }
    assert.equal(s.stats.completed + s.stats.unserved, 8000000)
    assert.deepEqual(
      s.series.map((b) => b.demand),
      base.series.map((b) => b.demand),
    )
    assert.ok(s.trips.every((t) => t.load.every((v) => v >= 0 && v <= 2500)))
    assert.ok(s.history.every((h, i) => h.every(([, n]) => n >= 0 && n <= s.stations[i].capacity)))
  }
})
import { lineColor, palette } from '../public/colors.js'
test('线路色接受繁简体、短码与模板', () => {
  assert.equal(Object.keys(palette).length, 35)
  for (const key of [1, '1號線', '八通线', '{{北京地鐵顏色|八}}']) assert.equal(lineColor(key), '#A4343A')
  assert.equal(lineColor('大興機場線'), '#0049A5')
  assert.equal(lineColor('亦莊T1線'), '#D22630')
  assert.equal(lineColor('M101线'), '#666666')
})
import { trackLayout } from '../public/track-layout.js'

test('北京双轨快慢车只在待避站越行，地图与月台号一致', () => {
  const sim = mixedScenario()
  prepare(sim)
  const pixel = ([x, y]) => [(x - 116) * 93000, (40 - y) * 121000]
  const detail = trackLayout(sim, pixel, 17)
  assert.ok(sim.links.every((l) => l.tracks === 2))
  assert.deepEqual(
    sim.stations
      .slice(0, 36)
      .filter((s) => s.axes[0].platforms.length === 4)
      .map((s) => s.name),
    ['木樨地', '四惠东', '管庄', '环球度假区'],
  )
  assert.equal(sim.stations.slice(0, 36).filter((s) => s.axes[0].platforms.length === 2).length, 32)
  const yard = detail.axes.find((a) => a.s.name === '木樨地')
  assert.equal(yard.decks.length, 2)
  const side = detail.axes.find((a) => a.s.name === '四惠')
  assert.equal(side.decks.length, 2)
  assert.ok(side.decks.every((d) => Math.abs(d.y) > Math.abs(side.lanes.get(d.faces[0]))))
  const express = sim.trips.find((t) => t.id === '1X008')
  const idx = sim.patterns[express.pattern].path.findIndex((r) => r.at === yard.s.id)
  const runs = live(sim, express.clock[idx][0])
  const positions = detail.markers(runs)
  const atStation = runs.filter(
    (r) => r.p.line === '1' && r.p.path[r.i].at === yard.s.id && (r.stopped || r.t === express),
  )
  assert.ok(atStation.some((r) => !r.express && r.p.path[r.i].p === '1'))
  for (const r of atStation) {
    const marker = positions.find((m) => m.id === r.t.id)
    const [x, y] = yard.xy(0, yard.lanes.get(r.p.path[r.i].p))
    assert.ok(Math.hypot(marker.x - x, marker.y - y) < 0.001)
    assert.equal(detail.stationAt(x, y).id, yard.s.id)
  }
  for (const p of sim.patterns)
    for (let i = 1; i < p.path.length - 1; i++) {
      const [x, y] = detail.position(p, i - 1, 1),
        [u, v] = detail.position(p, i, 0)
      assert.ok(Math.hypot(x - u, y - v) < 0.001, p.id + ' 月台不连续 ' + i)
    }
})

test('花庄弯道两方向的车头都沿实际行驶方向', () => {
  const sim = mixedScenario()
  prepare(sim)
  const pixel = ([x, y]) => [(x - 116) * 93000, (40 - y) * 121000]
  const detail = trackLayout(sim, pixel, 17)
  const t = sim.trips[0],
    p = sim.patterns[t.pattern]
  const segments = p.path.flatMap((r, i) => (r.link === 'R35' ? [i] : []))
  assert.equal(segments.length, 2)
  for (const i of segments) {
    const time = t.clock[i][1] * 0.45 + t.clock[i + 1][0] * 0.55
    const marker = (dt, close) => {
      const runs = live(sim, time + dt).filter((r) => r.t === t)
      return (close ? detail.markers(runs) : trainMarkers(sim, runs, pixel, 12))[0]
    }
    for (const close of [false, true]) {
      const a = marker(-0.25, close),
        b = marker(0.25, close),
        m = marker(0, close)
      const dx = b.x - a.x,
        dy = b.y - a.y
      assert.ok((Math.cos(m.angle) * dx + Math.sin(m.angle) * dy) / Math.hypot(dx, dy) > 0.995)
    }
  }
})

test('双岛换乘只允许同一岛的乘客赶上 30 秒后的发车', () => {
  const plan = example(),
    hub = plan.stations[1]
  hub.axes = [
    { ends: ['W', 'E'], platforms: ['1', '2'], layout: 'island' },
    { ends: ['west', 'east'], platforms: ['3', '4'], layout: 'island' },
  ]
  hub.islands = [
    ['1', '3'],
    ['4', '2'],
  ]
  plan.links[1].a[1] = 'east'
  plan.lines = ['A', 'B'].map((id, i) => {
    const next = i ? 'C' : 'B',
      p = i ? '3' : '1'
    return {
      id,
      kmh: 80,
      patterns: [
        {
          id,
          kind: '普通',
          path: [
            { at: id, p, link: id, track: 0 },
            { at: next, p: '1', link: id, track: 1 },
            { at: id, p },
          ],
          trips: [
            {
              id,
              times: [
                [0, 10],
                [110, 130],
                [230, 240],
              ].map((row) => row.map((t) => t + 130 * i)),
            },
          ],
        },
      ],
    }
  })
  plan.demand.events = [[0, 'A', 'C', 10]]
  assert.equal(simulate(plan).stats.completed, 10)
  const path = plan.lines[1].patterns[0].path
  path[0].p = path[2].p = '4'
  assert.equal(simulate(plan).stats.completed, 0)
})

test('六座双岛换乘站使用两座共用岛，平安里三线各自定位', () => {
  const sim = mixedScenario()
  prepare(sim)
  const project = ([x, y]) => [x * 93206, -y * 121660]
  const layout = trackLayout(sim, project, 17)
  const syq = layout.axes.filter((a) => a.s.name === '三元桥')
  assert.equal(syq.length, 1)
  assert.equal(syq[0].lanes.size, 6)
  assert.deepEqual(
    syq[0].decks.map((deck) => deck.faces),
    [
      ['3', '4'],
      ['2', '1'],
      ['5', '6'],
    ],
  )
  assert.equal(syq[0].s.islands, undefined)
  const xi = layout.axes.find((a) => a.s.name === '西二旗')
  assert.equal(xi.lanes.size, 4)
  assert.equal(xi.decks.length, 4)
  assert.ok(xi.decks.every((d) => d.faces.length === 1))
  assert.ok(xi.xy(0, xi.lanes.get('3'))[0] < xi.xy(0, xi.lanes.get('1'))[0])
  assert.equal(xi.s.islands, undefined)
  const jin = layout.axes.filter((a) => a.s.name === '金安桥')
  assert.equal(jin.length, 2)
  assert.deepEqual(
    jin[0].decks.map((d) => d.faces.length),
    [2, 1, 1],
  )
  assert.equal(jin[1].axis.line, '11')
  const shared = layout.axes.filter((a) => a.axis.shared && !a.axis.parallel)
  assert.equal(shared.length, 6)
  for (const { s, decks } of shared) {
    assert.equal(decks.length, 2)
    const calls = new Set(sim.patterns.flatMap((p) => p.path.filter((r) => r.at === s.id).map((r) => r.p)))
    for (const { faces } of decks) {
      assert.ok(faces.every((face) => calls.has(face)))
      assert.equal(new Set(faces.map((f) => s.axes.find((a) => a.platforms.includes(f)).line)).size, 2)
    }
  }
  const library = layout.axes.filter((a) => a.s.name === '国家图书馆')
  assert.equal(library.length, 2)
  assert.deepEqual(
    library[0].axis.platforms.map((p) => library[0].s.axes.find((a) => a.platforms.includes(p)).line),
    ['4', '9', '9', '4'],
  )
  assert.equal(library[1].axis.line, '16')
  const areas = layout.axes.filter((a) => a.s.name === '平安里')
  const west = areas.find((a) => a.axis.line === '19')
  assert.ok(areas.filter((a) => a !== west).every((a) => a.center[0] - west.center[0] > 300))
  assert.equal(layout.axisAt(...west.center).axis.line, '19')
  const p = sim.patterns.find((p) => p.line === '19'),
    i = p.path.findIndex((r) => r.at === west.s.id)
  const trip = sim.trips.find((t) => t.pattern === sim.patterns.indexOf(p))
  assert.deepEqual(live(sim, trip.clock[i][0]).find((r) => r.t === trip).pos, west.axis.pos)
})

test('3号航站楼经原股道驶出，颐和园西门两侧平行股道等距', () => {
  const sim = mixedScenario()
  prepare(sim)
  const layout = trackLayout(sim, ([x, y]) => [x * 93206, -y * 121660], 17)
  const t3 = layout.axes.find((a) => a.s.name === '3号航站楼')
  assert.equal(t3.open.size, 1)
  for (const p of sim.patterns.filter((p) => p.line === '首都机场')) {
    for (const [i, row] of p.path.entries())
      if (row.at === t3.s.id) {
        const a = sim.rail.get(p.path[i - 1].link),
          b = sim.rail.get(row.link)
        for (const dist of [30, 120, 210]) {
          const [x, y] = layout.position(p, i - 1, 1 - dist / a.length),
            [u, v] = layout.position(p, i, dist / b.length)
          assert.ok(Math.hypot(x - u, y - v) < 1)
        }
      }
  }
  for (const { a, b, start, end } of layout.links.values()) {
    for (const [port, side] of [
      [a, start],
      [b, end],
    ])
      if (port.track.s.name === '颐和园西门') {
        for (let step = 0; step <= 20; step++) {
          const t = side.nose + ((side.extent - side.nose) * step) / 20
          const [x, y] = side.at(0, '1', t),
            [u, v] = side.at(1, '2', t)
          assert.ok(Math.abs(Math.hypot(x - u, y - v) - layout.pitch) < 1e-4)
        }
      }
  }
})

test('三元桥站台、轨距、进站曲线与列车在各级缩放下保持比例', () => {
  const sim = mixedScenario()
  prepare(sim)
  const station = sim.stations.find((s) => s.name === '三元桥')
  const p = sim.patterns.find((p) => p.line === '10')
  const i = p.path.findIndex((r) => r.at === station.id)
  function dimensions(z) {
    const k = 2 ** (z - 17)
    const layout = trackLayout(
      sim,
      ([x, y]) => [(x - station.pos[0]) * 93206 * k, (station.pos[1] - y) * 121660 * k],
      z,
    )
    const a = layout.axes.find((a) => a.s === station)
    const [m] = layout.markers([{ p, i, ratio: 0.12, t: { id: 'test' }, dwell: 1 }])
    return [a.half, a.radius, a.decks[0].height, ...a.lanes.values(), m.x, m.y, m.scale].map((v) => v / k)
  }
  const ref = dimensions(17)
  for (const z of [14, 15, 16.35, 18, 19])
    dimensions(z).forEach((v, j) => assert.ok(Math.abs(v - ref[j]) < 1e-5))
})
