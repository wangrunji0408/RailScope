import { meters } from './public/motion.js'
import { compile } from './engine.js'

function sampler(weights, random) {
  let sum = 0
  const ends = weights.map((x) => (sum += x))
  if (!(sum > 0)) throw Error('客流权重为零')
  return () => {
    const x = random() * sum
    let l = 0,
      r = ends.length - 1
    while (l < r) {
      const m = (l + r) >> 1
      if (x < ends[m]) r = m
      else l = m + 1
    }
    return l
  }
}
export function generate(stations, { count = 100000, seed = 1, events, batch = 5 } = {}) {
  if (events) return events
  if (!Number.isInteger(count) || count < 0) throw Error('客流量无效')
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const home = stations.map((s) => Math.sqrt(1 + (s.population ?? 10000)) * (s.hub ? 1.35 : 1))
  const work = stations.map((s) => (6 + (s.jobs ?? 10)) ** 0.78 * (s.hub ? 1.7 : 1))
  const origin = sampler(home, random)
  const dest = stations.map((s, i) =>
    sampler(
      stations.map((u, j) => {
        const km = meters(s.pos, u.pos) / 1000
        return i === j ? 0 : work[j] * (1 - Math.exp(-km / 2.5)) * Math.exp(-km / 19)
      }),
      random,
    ),
  )
  const hours = sampler([3, 6, 14, 15, 8, 4, 4, 5, 4, 4, 5, 8, 13, 13, 7, 5, 4, 3], random)
  const batches = []
  if (!Number.isInteger(batch) || batch < 1) throw Error('客流批量无效')
  for (let i = 0; i < count; i += batch) {
    const hr = 5 + hours(),
      time = hr * 3600 + Math.floor(random() * 3600)
    let a = origin(),
      b = dest[a]()
    if (random() < (hr <= 9 ? 0.13 : hr >= 16 ? 0.87 : 0.5)) [a, b] = [b, a]
    batches.push([time, stations[a].id, stations[b].id, Math.min(batch, count - i)])
  }
  return batches.sort((a, b) => a[0] - b[0])
}

// Static route choice between transfers. Each arc is one through ride with
// a transfer/wait penalty. Actual boarding and waiting use the timetable below.
function transfers(od) {
  const n = od.length
  const next = od.map(() => new Int32Array(n).fill(-1))
  const costs = od.map((row, a) =>
    Float64Array.from(row, (options, b) => {
      if (a === b) return 0
      if (!options.length) return Infinity
      next[a][b] = b
      return options.reduce((best, x) => Math.min(best, x.arr - x.dep), Infinity) + 240
    }),
  )
  for (let k = 0; k < n; k++)
    for (let a = 0; a < n; a++) {
      const cost = costs[a][k]
      if (!Number.isFinite(cost)) continue
      for (let b = 0; b < n; b++) {
        const distance = cost + costs[k][b]
        if (distance < costs[a][b]) {
          costs[a][b] = distance
          next[a][b] = next[a][k]
        }
      }
    }
  return next
}

export function simulate(plan) {
  const sim = compile(plan)
  const { stations, trips, patterns } = sim
  const idx = new Map(stations.map((s, i) => [s.id, i]))
  const n = stations.length
  const demand = generate(stations, plan.demand)
  const metrics = new Map(
    plan.lines.map((l) => [l.id, { id: l.id, name: l.name, departures: 0, fast: 0, boarded: 0, peak: 0 }]),
  )
  const events = [],
    od = Array.from({ length: n }, () => Array.from({ length: n }, () => []))
  let seats = 0,
    departures = 0
  for (const t of trips) {
    const { path, line, kind } = patterns[t.pattern]
    t.load = path.map(() => 0)
    const stops = path.map((r, i) => (r.pass ? null : i)).filter((i) => i !== null)
    const turns = stops.filter(
      (i) => i === 0 || i === path.length - 1 || path[i].turn || path[i - 1].link === path[i].link,
    )
    for (let k = 1; k < turns.length; k++) {
      departures++
      metrics.get(line).departures++
      if (kind === '特急') metrics.get(line).fast++
      seats += 2500
      const run = stops.filter((i) => turns[k - 1] <= i && i <= turns[k])
      for (const i of run) {
        const a = idx.get(path[i].at)
        if (i !== run[0]) events.push({ time: t.clock[i][0], type: 0, t, i, a })
        if (i === run.at(-1)) continue
        const dest = new Map()
        for (const j of run)
          if (j > i) {
            const b = idx.get(path[j].at)
            if (dest.has(b)) continue
            dest.set(b, j)
            od[a][b].push({ dep: t.clock[i][1], arr: t.clock[j][0] })
          }
        events.push({ time: t.clock[i][1], type: 2, t, i, a, dest })
      }
    }
  }
  // Suffix minima allow a later, faster direct train to be preferred over a local.
  for (const row of od)
    for (const list of row) {
      list.sort((x, y) => x.dep - y.dep)
      let min = Infinity
      for (let i = list.length - 1; i >= 0; i--) list[i].best = min = Math.min(min, list[i].arr)
    }
  function earliest(a, b, time) {
    const list = od[a][b]
    let l = 0,
      r = list.length
    while (l < r) {
      const m = (l + r) >> 1
      if (list[m].dep < time) l = m + 1
      else r = m
    }
    return list[l]?.best ?? Infinity
  }
  const next = plan.lines.length > 1 ? transfers(od) : null
  const stats = {
    seats,
    departures,
    requested: 0,
    completed: 0,
    blocked: 0,
    wait: 0,
    commute: 0,
    transfers: 0,
  }
  const series = Array.from({ length: 96 }, () => ({ demand: 0, completed: 0, boarded: 0 }))
  for (const [time, from, to, size] of demand) {
    const a = idx.get(from),
      b = idx.get(to)
    if (
      a == null ||
      b == null ||
      a === b ||
      !Number.isInteger(size) ||
      size <= 0 ||
      !Number.isInteger(time) ||
      time < 0 ||
      time >= 86400
    )
      throw Error('OD 输入错误')
    stats.requested += size
    series[Math.floor(time / 900)].demand += size
    events.push({ time, type: 1, a, b, size })
  }
  const queues = stations.map(() => []),
    waiting = stations.map(() => 0)
  const onboard = new Map(),
    history = stations.map(() => [])
  let elapsed = 0,
    wait = 0
  const record = (a, time) => {
    const list = history[a],
      sec = Math.floor(time)
    if (list.at(-1)?.[0] === sec) list.at(-1)[1] = waiting[a]
    else list.push([sec, waiting[a]])
  }
  for (const e of events.sort((x, y) => x.time - y.time || x.type - y.type)) {
    const { type, time, a, b, t, i, dest } = e,
      bin = series[Math.min(95, Math.floor(time / 900))]
    if (type === 1) {
      const size = Math.min(e.size, stations[a].capacity - waiting[a])
      stats.blocked += e.size - size
      if (size) queues[a].push({ b, size, time, ready: time, wait: 0 })
      waiting[a] += size
      record(a, time)
      continue
    }
    if (!onboard.has(t)) onboard.set(t, { load: 0, drop: [] })
    const train = onboard.get(t)
    if (type === 0) {
      for (const p of train.drop[i] ?? []) {
        train.load -= p.size
        if (p.b === a) {
          elapsed += p.size * (time - p.time)
          wait += p.size * p.wait
          stats.completed += p.size
          bin.completed += p.size
        } else {
          const size = Math.min(p.size, stations[a].capacity - waiting[a])
          stats.blocked += p.size - size
          stats.transfers += size
          const face = patterns[t.pattern].path[i].p
          const across = stations[a].islands?.find((pair) => pair.includes(face))?.find((id) => id !== face)
          if (size) queues[a].push({ ...p, size, ready: time + 90, across })
          waiting[a] += size
          record(a, time)
        }
      }
      train.drop[i] = null
      continue
    }
    for (const p of queues[a]) {
      if (train.load >= 2500) break
      // Allow a shorter walk only between the two faces of the same island.
      const ready = p.across === patterns[t.pattern].path[i].p ? p.ready - 70 : p.ready
      if (time < ready) continue
      const target = next ? next[a][p.b] : p.b
      const j = dest.get(target)
      if (j == null || earliest(a, target, time) < t.clock[j][0]) continue
      const size = Math.min(p.size, 2500 - train.load)
      ;(train.drop[j] ??= []).push({ ...p, size, wait: p.wait + time - ready })
      train.load += size
      p.size -= size
      waiting[a] -= size
      bin.boarded += size
      const metric = metrics.get(patterns[t.pattern].line)
      metric.boarded += size
      metric.peak = Math.max(metric.peak, train.load)
    }
    queues[a] = queues[a].filter((p) => p.size)
    record(a, time)
    t.load[i] = train.load
    for (let h = i + 1; patterns[t.pattern].path[h]?.pass; h++) t.load[h] = train.load
  }
  stats.commute = elapsed / (stats.completed || 1) / 60
  stats.wait = wait / (stats.completed || 1) / 60
  stats.unserved = stats.requested - stats.completed
  return { ...sim, stats, series, history, metrics: [...metrics.values()] }
}
