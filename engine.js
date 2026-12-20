import { linkCurve, meters, minimum, motion } from './public/motion.js'
import { lineColor } from './public/colors.js'

function check(ok, msg) {
  if (!ok) throw Error(msg)
}
function index(items) {
  const map = new Map()
  for (const x of items) {
    check(typeof x.id === 'string' && x.id && !map.has(x.id), 'ID 缺失或重复: ' + x.id)
    map.set(x.id, x)
  }
  return map
}
const point = (p) => p?.length === 2 && p.every((x, i) => Number.isFinite(x) && Math.abs(x) <= [180, 85][i])
export function network(plan) {
  const stations = index(plan.stations),
    links = index(plan.links)
  for (const s of stations.values()) {
    check(point(s.pos), s.id + ' 坐标无效')
    const ports = new Set(),
      platforms = new Set()
    for (const a of s.axes) {
      if (a.pos) check(point(a.pos), s.id + ' 站台坐标无效')
      if (a.stub) check(point(a.stub) && meters(a.pos ?? s.pos, a.stub) > 0, s.id + ' 尽头站道岔坐标错误')
      check(
        a.ends.length === 2 && a.platforms.length && ['island', 'side'].includes(a.layout),
        s.id + ' 月台配置错误',
      )
      for (const [set, ids] of [
        [ports, a.ends],
        [platforms, a.platforms],
      ])
        for (const id of ids) {
          check(typeof id === 'string' && id && !set.has(id), s.id + ' 端点或月台重复')
          set.add(id)
        }
    }
    check(platforms.size, s.id + ' 缺少月台')
    if (s.islands) {
      const faces = s.islands.flat()
      check(
        s.islands.length === 2 &&
          s.islands.every((pair) => pair.length === 2) &&
          new Set(faces).size === 4 &&
          faces.every((p) => platforms.has(p)),
        s.id + ' 同台换乘月台错误',
      )
      const [a, b, c, d] = faces
      for (const [u, v] of [
        [a, d],
        [b, c],
      ]) {
        check(
          s.axes.some(
            (axis) =>
              axis.layout === 'island' &&
              axis.platforms.length === 2 &&
              axis.platforms[0] === u &&
              axis.platforms[1] === v,
          ),
          s.id + ' 同台换乘方向错误',
        )
      }
    }
    s.capacity = platforms.size * 1000
  }
  for (const l of links.values()) {
    for (const [s, p] of [l.a, l.b]) {
      const axis = stations.get(s)?.axes.find((a) => a.ends.includes(p))
      check(axis, l.id + ' 接入点不存在')
      if (axis.stub) check(axis.ends[0] === p, s + ' 尽头站止挡端不可接入')
    }
    check(
      l.controls.length === 2 && l.controls.every(point) && Number.isInteger(l.tracks) && l.tracks > 0,
      l.id + ' 曲线或轨道错误',
    )
    l.length = linkCurve(stations, l).length
    check(l.length > 0, l.id + ' 长度为零')
  }
  return { stations, links }
}

// Each row names the platform and outgoing track. A pass has no scheduled stop.
export function route(net, rows) {
  const { stations, links } = net,
    legs = []
  const first = rows[0],
    last = rows.at(-1)
  check(
    rows.length >= 3 && first.at === last.at && first.p === last.p && !first.pass && !last.pass,
    '交路须闭合到同一月台',
  )
  let start = 0,
    d = 0
  for (let i = 0; i < rows.length - 1; i++) {
    const r = rows[i],
      n = rows[i + 1],
      l = links.get(r.link)
    check(l && Number.isInteger(r.track) && r.track >= 0 && r.track < l.tracks, '轨道错误 ' + r.link)
    const [a, b] = l.a[0] === r.at ? [l.a, l.b] : [l.b, l.a]
    for (const [row, [id, port]] of [
      [r, a],
      [n, b],
    ]) {
      check(
        row.at === id &&
          stations.get(id).axes.some((x) => x.ends.includes(port) && x.platforms.includes(row.p)),
        r.link + ' 月台与端点不连通: ' + row.at,
      )
    }
    if (r.pass) {
      const prev = links.get(rows[i - 1].link)
      check((prev.a[0] === r.at ? prev.a : prev.b)[1] !== a[1], '通过站不能折返 ' + r.at)
    }
    d += l.length
    if (!n.pass) {
      legs.push({ start, end: i + 1, d })
      start = i + 1
      d = 0
    }
  }
  return legs
}

export function compile(plan) {
  const net = network(plan),
    trips = [],
    resources = new Map(),
    patterns = []
  function reserve(key, a, b, id) {
    const k = JSON.stringify(key)
    if (!resources.has(k)) resources.set(k, [])
    resources.get(k).push({ a, b, id })
  }
  index(plan.lines)
  for (const line of plan.lines) {
    check(Number.isFinite(line.kmh) && line.kmh > 0, line.id + ' 速度上限无效')
    index(line.patterns)
    for (const sub of line.patterns) {
      const path = sub.path,
        legs = route(net, path)
      const color = lineColor(line.colorKey ?? line.id)
      const pattern =
        patterns.push({
          line: line.id,
          color,
          name: line.name,
          kmh: line.kmh,
          id: sub.id,
          kind: sub.kind,
          path,
          legs,
        }) - 1
      for (const { id, times } of sub.trips) {
        check(times.length === path.length, id + ' 时刻数量错误')
        const clock = times.slice()
        path.forEach((r, i) => {
          const pair = times[i]
          if (r.pass) return check(pair === null, id + ' 通过站应为 null')
          check(
            pair?.length === 2 &&
              pair.every(Number.isFinite) &&
              pair[0] >= 0 &&
              pair[1] >= pair[0] &&
              pair[1] <= 86400,
            id + ' 到发时间无效: ' + r.at,
          )
        })
        for (const { start, end, d } of legs) {
          const dep = clock[start][1],
            duration = clock[end][0] - dep
          check(
            duration + 1e-7 >= minimum(d, line.kmh),
            id +
              ' ' +
              path[start].at +
              ' → ' +
              path[end].at +
              ' 运行时间不足，至少 ' +
              Math.ceil(minimum(d, line.kmh)) +
              ' 秒',
          )
          const run = motion(d, duration)
          let x = 0
          for (let i = start; i < end; i++) {
            const r = path[i],
              l = net.links.get(r.link)
            // Different links can share the same physical stub. Reserve its
            // rail in station order, even when the link is oriented backwards.
            for (const [side, [station, port]] of [l.a, l.b].entries()) {
              const s = net.stations.get(station)
              const axis = s.axes.find((a) => a.ends.includes(port))
              if (!axis.stub) continue
              const length = meters(axis.pos ?? s.pos, axis.stub)
              const first = station === r.at ? x : x + l.length - length
              const lane = side ? r.track : l.tracks - 1 - r.track
              reserve(
                ['尽头线', station, port, lane],
                dep + run.time(Math.max(0, first)),
                dep + run.time(Math.min(d, first + length)),
                id,
              )
            }
            x += l.length
            if (i + 1 < end) {
              const t = dep + run.time(x)
              clock[i + 1] = [t, t]
            }
            reserve(['轨道', r.link, r.track], clock[i][1], clock[i + 1][0], id)
          }
        }
        path.forEach((r, i) =>
          reserve(['月台', r.at, r.p], clock[i][0] - (r.pass ? 5 : 2), clock[i][1] + (r.pass ? 5 : 2), id),
        )
        trips.push({ id, pattern, clock })
      }
    }
  }
  check(trips.length, '缺少班次')
  index(trips)
  for (const [key, list] of resources) {
    list.sort((x, y) => x.a - y.a)
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1],
        b = list[i]
      check(a.b <= b.a + 1e-7, '冲突 ' + key + ' ' + a.id + ' / ' + b.id + ' @' + Math.floor(b.a) + 's')
    }
  }
  return { stations: plan.stations, links: plan.links, patterns, trips, name: plan.name }
}
