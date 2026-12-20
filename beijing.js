import { expand } from './network.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { network, route, compile } from './engine.js'
import { minimum, meters, catchmentMeters } from './public/motion.js'
const { cells, pois } = JSON.parse(readFileSync('plans/geography.json'))
const stops = JSON.parse(readFileSync('plans/stops.json'))
const express =
  '苹果园 古城 五棵松 公主坟 军事博物馆 复兴门 西单 天安门东 王府井 东单 建国门 国贸 大望路 四惠 传媒大学 通州北苑 梨园 土桥 花庄 环球度假区'.split(
    ' ',
  )
const hubs =
  '苹果园 公主坟 军事博物馆 木樨地 复兴门 西单 王府井 东单 建国门 国贸 大望路 花庄 环球度假区'.split(' ')
const stations = stops.map(([name, x, y], i) => {
  const pos = [x, y]
  const influence = (p) => Math.max(0, 1 - meters(pos, p) / catchmentMeters)
  const population = Math.round(cells.reduce((n, p) => n + p[2] * influence(p), 0))
  const jobs = Math.round(pois.reduce((n, p) => n + influence(p), 0))
  return { id: 'S' + String(i + 1).padStart(2, '0'), name, pos, population, jobs, hub: hubs.includes(name) }
})
const links = stations.slice(1).map((b, i) => {
  const a = stations[i],
    at = (t) => a.pos.map((v, j) => +(v + t * (b.pos[j] - v)).toFixed(6))
  const bends = {
    苹果园: [
      [116.188, 39.911],
      [116.175, 39.906],
    ],
    通州北苑: [
      [116.636, 39.897],
      [116.637, 39.893],
    ],
    土桥: [
      [116.691, 39.869],
      [116.695, 39.864],
    ],
    花庄: [
      [116.686, 39.849],
      [116.685, 39.848],
    ],
  }
  return {
    id: 'R' + (i + 1),
    a: [a.id, 'E'],
    b: [b.id, 'W'],
    controls: bends[a.name] ?? [at(0.333), at(0.667)],
  }
})
// Each slot starts at both ends on alternating cycles. The return leg
// fills the opposite phase. Offsets and extra dwell times are in seconds.
const passing = new Set(['木樨地', '四惠东', '管庄'])
const sides = new Set(['四惠', '八角游乐园', '双桥', '梨园'])
const n = stations.length - 1

function make(key, name, period, slots) {
  const line = { id: '1', name: '1 号线 · 八通线', kmh: 80, patterns: [] }
  const plan = {
    name,
    stations: stations.map((s, i) => ({
      ...s,
      axes: [
        {
          ends: ['W', 'E'],
          platforms: i === n ? ['1', '2', '3', '4'] : passing.has(s.name) ? ['1', '3', '4', '2'] : ['1', '2'],
          layout: sides.has(s.name) ? 'side' : 'island',
        },
      ],
    })),
    links: links.map((l) => ({ ...l, tracks: 2 })),
    lines: [line],
    demand: { seed: 20260714, count: 900000 },
  }
  const net = network(plan),
    services = []
  for (const { phase, cycles, hold = [{}, {}], fast = false, limit = Infinity } of slots) {
    for (const dir of [0, 1]) {
      const path = Array.from({ length: 2 * n + 1 }, (_, j) => {
        const i = dir ? Math.abs(j - n) : n - Math.abs(j - n),
          forward = j < n !== !!dir
        const s = stations[i],
          track = forward ? 0 : 1
        const row = { at: s.id, p: String(track + 1 + (fast && passing.has(s.name) ? 2 : 0)) }
        if (fast && !express.includes(s.name)) row.pass = true
        if (j < 2 * n) Object.assign(row, { link: links[forward ? i : i - 1].id, track })
        return row
      })
      path[2 * n].p = path[0].p
      const base = path.map(() => null)
      base[0] = [-30, 0]
      for (const { start, end, d } of route(net, path)) {
        const arr = base[start][1] + Math.ceil(minimum(d, line.kmh)) + 2
        const s = net.stations.get(path[end].at)
        const tripDir = end <= n ? dir : 1 - dir
        const dep =
          end === n
            ? cycles * period + phase[1 - dir] - phase[dir]
            : arr + (end === 2 * n ? 30 : (s.hub ? 40 : 28) + (hold[tripDir][s.name] ?? 0))
        if (end === n && dep - arr < 50) throw Error('折返时间不足 ' + (dep - arr))
        base[end] = [arr, dep]
      }
      let offset = phase[dir] + (dir && cycles % 2 === 0 ? period : 0)
      for (let t = 18120 + offset, i = 0; t + base.at(-1)[1] < 86400 && i < limit; t += 2 * period, i++) {
        services.push({ fast, dir, t, path, times: base.map((pair) => pair?.map((x) => x + t) ?? null) })
      }
    }
  }
  // Choose a free terminal face for each turn and the same face for
  // both ends of a complete cycle. Compile checks every assignment again.
  const counters = { L: 0, X: 0 },
    busy = new Map()
  function assign(station, blocks) {
    const s = net.stations.get(station)
    const faces = s.axes[0].platforms
    for (const p of faces) {
      const k = station + ':' + p,
        usage = busy.get(k) ?? []
      if (blocks.some(([a, b]) => usage.some(([c, d]) => a < d + 4 && b + 4 > c))) continue
      busy.set(k, usage.concat(blocks))
      return p
    }
    throw Error(s.name + ' 折返月台不足 ' + JSON.stringify(blocks))
  }
  const groups = new Map()
  for (const { fast, dir, path, times } of services.sort((a, b) => a.t - b.t)) {
    const prefix = fast ? 'X' : 'L',
      id = '1' + prefix + String(++counters[prefix]).padStart(3, '0')
    const a = assign(path[0].at, [times[0], times[2 * n]])
    const b = assign(path[n].at, [times[n]])
    const group = prefix + (dir ? 'W' : 'E') + a + b
    if (!groups.has(group)) {
      const rows = structuredClone(path)
      rows[0].p = rows[2 * n].p = a
      rows[n].p = b
      groups.set(group, { id: group, kind: fast ? '特急' : '普通', path: rows, trips: [] })
    }
    groups.get(group).trips.push({ id, times })
  }
  line.patterns = [...groups.values()]
  expand(plan, key === 'mixed')
  compile(plan)
  console.log(key, counters)
  writeFileSync('plans/' + key + '.json', JSON.stringify(plan))
}
make('base', '全站停车', 240, [{ phase: [0, 0], cycles: 19 }])
make('mixed', '普通 + 特急', 900, [
  { phase: [0, 0], cycles: 4, fast: true },
  { phase: [203, 244], cycles: 5, hold: [{ 管庄: 144 }, { 木樨地: 92 }] },
  { phase: [359, 452], cycles: 5, hold: [{ 四惠东: 132 }, { 四惠东: 132 }] },
  { phase: [607, 596], cycles: 5, hold: [{ 木樨地: 92 }, { 管庄: 144 }] },
])
