import { readFileSync } from 'node:fs'
import { network } from './engine.js'
import { minimum, motion, meters, catchmentMeters } from './public/motion.js'

const routes = JSON.parse(readFileSync('plans/routes.json'))
const { cells, pois } = JSON.parse(readFileSync('plans/geography.json'))
// Beijing track diagram v2.8.0: outer line, inner line. Both are ordered
// in the same direction in routes.json. Each pair below shares one island.
const crossPlatform = {
  国家图书馆: ['4', '9'],
  北京西站: ['9', '7'],
  郭公庄: ['房山', '9'],
  朱辛庄: ['昌平', '8'],
  阎村东: ['燕房', '房山'],
  东坝北: ['3', '12'],
}
// Fast service: passing loop and passenger stops in running order.
const fastPlans = {
  4: [
    '菜市口',
    '安河桥北 西苑 北京大学东门 海淀黄庄 人民大学 国家图书馆 西直门 平安里 西单 宣武门 北京南站 角门西 公益西桥 新宫 西红门 高米店南 黄村西大街 黄村火车站 天宫院',
  ],
  5: [
    '灯市口',
    '天通苑北 天通苑 立水桥 大屯路东 惠新西街南口 和平西桥 雍和宫 北新桥 东四 东单 崇文门 磁器口 蒲黄榆 宋家庄',
  ],
  6: [
    '十里堡',
    '金安桥 苹果园 海淀五路居 慈寿寺 白石桥南 二里沟 车公庄 平安里 南锣鼓巷 东四 朝阳门 东大桥 呼家楼 金台路 青年路 常营 草房 通州北关 北运河西 郝家府 潞城 潞阳',
  ],
  7: [
    '化工',
    '北京西站 达官营 菜市口 珠市口 磁器口 广渠门外 双井 九龙山 百子湾 欢乐谷景区 焦化厂 郎辛庄 万盛西 群芳 花庄 环球度假区',
  ],
  8: [
    '什刹海',
    '朱辛庄 回龙观东大街 霍营 育新 奥林匹克公园 奥体中心 北土城 安华桥 鼓楼大街 南锣鼓巷 王府井 前门 珠市口 永定门外 木樨园 大红门 和义 火箭万源 德茂 瀛海',
  ],
}

export function expand(plan, mixed) {
  const byName = new Map(plan.stations.map((s) => [s.name, s]))
  const items = []
  for (const [id, data] of Object.entries(routes)) {
    const name = id === '4' ? '4 号线 · 大兴线' : Number(id) ? id + ' 号线' : id + '线'
    const kmh =
      { 大兴机场: 160, 首都机场: 110, 亦庄T1: 60, 西郊: 60, S1: 80, 6: 100, 17: 100, 19: 100, 昌平: 100 }[
        id
      ] ?? 80
    const line = { name, id, kmh, patterns: [] }
    plan.lines.push(line)
    const seq = [],
      links = []
    let prev = -1
    for (const [index, [raw, x, y]] of data.stops.entries()) {
      if (id === '14' && raw === '红庙') continue
      const title = raw.replace('未来科技城', '未来科学城').replace('首都机场', '')
      if (!byName.has(title)) {
        const pos = [x, y],
          w = (p) => Math.max(0, 1 - meters(pos, p) / catchmentMeters)
        const population = Math.round(cells.reduce((sum, p) => sum + p[2] * w(p), 0))
        const jobs = Math.round(pois.reduce((sum, p) => sum + w(p), 0))
        const station = { name: title, id: 'S' + (plan.stations.length + 1), pos, axes: [], population, jobs }
        plan.stations.push(station)
        byName.set(title, station)
      }
      const s = byName.get(title)
      let entry = seq.find((a) => a.s === s)
      if (!entry) {
        const count = s.axes.reduce((sum, a) => sum + a.platforms.length, 0)
        const platforms = (fastPlans[id]?.[0] === title ? [1, 3, 4, 2] : [1, 2]).map((i) => String(i + count))
        const axis = {
          pos: [x, y],
          ends: [id + 'A', id + 'B'],
          platforms,
          layout: ['西郊', '亦庄T1'].includes(id) ? 'side' : 'island',
        }
        s.axes.push(axis)
        // The T3 island is a dead end. Both services reverse on the same
        // platform and use the same pair of rails up to the southern turnout.
        if (id === '首都机场' && title === '3号航站楼') axis.stub = [116.610023, 40.04955]
        entry = { s, axis }
      }
      if (seq.length) {
        const a = seq.at(-1).s,
          b = s
        const lerp = (t) => seq.at(-1).axis.pos.map((v, j) => +(v + t * (entry.axis.pos[j] - v)).toFixed(6))
        const controls = (prev === index - 1 && data.controls[prev]) || [lerp(0.333), lerp(0.667)]
        const link = { id: id + '-' + index, a: [a.id, id + 'B'], b: [b.id, id + 'A'], tracks: 2, controls }
        if (entry.axis.stub) link.controls = [controls[0], [116.6115, 40.0397]]
        if (seq.at(-1).axis.stub) {
          link.a[1] = id + 'A'
          link.controls = [[116.6149, 40.01705], controls[1]]
        }
        plan.links.push(link)
        links.push(link)
      }
      seq.push(entry)
      prev = index
    }
    items.push({ line, seq, links })
  }
  for (const s of plan.stations) {
    s.hub = s.axes.length > 1
    alignPlatforms(s)
    const pair = crossPlatform[s.name]
    if (!pair) continue
    const [outer, inner] = pair.map((id) => s.axes.find((a) => a.ends[0] === id + 'A'))
    const [a, b] = outer.platforms,
      [c, d] = inner.platforms
    s.islands = [
      [a, c],
      [d, b],
    ]
    const center = outer.pos.map((v, i) => (v + inner.pos[i]) / 2)
    outer.pos = inner.pos = center
  }
  network(plan)
  for (const item of items) schedule(item, mixed && fastPlans[item.line.id])
  plan.demand = { seed: 20260714, count: 8000000, batch: 25 }
}

function schedule({ line, seq, links }, fast) {
  const n = links.length,
    ring = seq[0] === seq[n]
  const loop = fast ? seq.findIndex((v) => v.s.name === fast[0]) : -1
  const calls = new Set(fast ? fast[1].split(' ') : [])
  if (fast && (loop < 1 || [...calls].some((title) => !seq.some((a) => a.s.name === title))))
    throw Error('停站错误 ' + line.name)
  const physical = links.map((l) => Math.ceil(minimum(l.length, line.kmh)) + 3)
  // The first and last rows of each half are its terminal faces.
  function build(dir, express) {
    const stops = dir ? [...seq].reverse() : seq,
      rail = dir ? [...links].reverse() : links
    const path = stops.map(({ s, axis }, i) => {
      const p =
        axis.platforms[express && axis.platforms.length === 4 ? 1 + dir : dir ? axis.platforms.length - 1 : 0]
      const row = { at: s.id, p }
      if (i < n) {
        const link = rail[i]
        const reverse = link.a[1] === line.id + 'A'
        Object.assign(row, { link: link.id, track: reverse ? 1 - dir : dir })
      }
      if (express && !calls.has(s.name)) row.pass = true
      return row
    })
    const times = [[0, 0]]
    for (let i = 0; i < n; ) {
      let j = i,
        d = 0
      do {
        d += rail[j++].length
      } while (path[j].pass)
      const travel = Math.ceil(minimum(d, line.kmh)) + 3,
        depart = times[i][1]
      const run = motion(d, travel)
      let x = 0
      for (let k = i + 1; k < j; k++) {
        x += rail[k - 1].length
        const t = depart + run.time(x)
        times.push([t, t])
      }
      const arrive = depart + travel
      times.push([arrive, arrive + (j === n ? 0 : stops[j].s.hub ? 40 : 28)])
      i = j
    }
    return { path, times, phase: 0 }
  }
  const local = [build(0, false), build(1, false)]
  const services = [local]
  let period = Math.max(300, Math.max(...physical) + 10)
  if (fast) {
    const express = [build(0, true), build(1, true)]
    services.push(express)
    period = 600
    for (const d of [0, 1]) {
      const k = d ? n - loop : loop
      const a = local[d].times,
        b = express[d].times
      // Keep each block clear until the leader has reached the next station.
      // For the first half L leads; at the loop L waits for X to clear the exit block.
      let lead = 0,
        lag = -Infinity
      for (let i = 0; i < n; i++) {
        if (i < k) lead = Math.max(lead, Math.ceil(a[i + 1][0] - b[i][1]) + 8)
        else lag = Math.max(lag, Math.ceil(b[i + 1][0] - a[i][1]) + 8)
      }
      const extra = Math.max(0, lead + lag)
      a[k][1] += extra
      for (let i = k + 1; i <= n; i++) {
        a[i][0] += extra
        a[i][1] += extra
      }
      express[d].phase = lead
      for (let i = 0; i < n; i++) {
        const gap = i < k ? lead + b[i + 1][0] - a[i][1] : a[i + 1][0] - lead - b[i][1]
        period = Math.max(period, Math.ceil(gap + 8), Math.ceil(a[i][1] - a[i][0]) + 8)
      }
    }
  }
  const start = 5 * 3600 + 120
  const code =
    {
      昌平: 'CP',
      大兴机场: 'DX',
      房山: 'FS',
      首都机场: 'CA',
      西郊: 'XJ',
      燕房: 'YF',
      亦庄: 'YZ',
      亦庄T1: 'T1',
    }[line.id] ?? line.id
  if (ring) {
    for (const [d, { path, times }] of local.entries()) {
      const trips = []
      const duration = times[n][0]
      const headway = Math.ceil((duration + 60) / Math.floor(duration / period))
      for (let t = start; t + duration + 25 < 86400; t += headway) {
        trips.push({
          id: code + (d ? 'O' : 'I') + String(trips.length + 1).padStart(3, '0'),
          times: times.map(([a, b], i) => [t + a - (i === 0 ? 25 : 0), t + b + (i === n ? 25 : 0)]),
        })
      }
      line.patterns.push({ id: d ? '外环' : '内环', kind: '普通', path, trips })
    }
    return
  }

  // Pair the two directions into cycles. Choose a phase that permits a
  // turnaround at both ends; stagger the originating trips by one period if needed.
  const minimumPeriod = period
  for (; period < minimumPeriod + 450; period += 10)
    for (let shift = 0; shift < period; shift += 5) {
      const candidates = []
      let feasible = true
      for (const [kind, service] of services.entries()) {
        const phase = [service[0].phase, service[1].phase + shift]
        const turns = service.map(({ times }, d) =>
          Math.ceil((times[n][0] + 60 + phase[d] - phase[1 - d]) / period),
        )
        if ((turns[0] + turns[1]) % 2) {
          feasible = false
          break
        }
        for (const d of [0, 1]) {
          const a = service[d],
            b = service[1 - d]
          const offset = turns[d] * period + phase[1 - d] - phase[d]
          const path = [...a.path.slice(0, n), ...b.path]
          const times = [...a.times.slice(0, n), ...b.times.map(([u, v]) => [u + offset, v + offset])]
          times[0] = [-25, 0]
          times[n][0] = a.times[n][0]
          times[2 * n][1] += 25
          for (
            let t = start + phase[d] + (d && turns[0] % 2 === 0 ? period : 0);
            t + times[2 * n][1] < 86400;
            t += 2 * period
          ) {
            candidates.push({
              t,
              path,
              kind,
              d,
              times: times.map(([u, v], i) => (path[i].pass ? null : [u + t, v + t])),
            })
          }
        }
      }
      if (!feasible) continue
      const busy = new Map(),
        patterns = new Map(),
        count = [0, 0]
      function reserve(index, blocks, dir) {
        const { s, axis } = seq[index]
        // Alternate originating and turning duties between the two islands.
        // Keep a complete cycle on its assigned terminal face.
        const order = dir && s.islands ? [...axis.platforms].reverse() : axis.platforms
        for (const p of order) {
          const key = index + ':' + p,
            used = busy.get(key) ?? []
          if (blocks.some(([a, b]) => used.some(([u, v]) => a < v + 4 && b + 4 > u))) continue
          busy.set(key, used.concat(blocks))
          return p
        }
      }
      for (const { d, kind, times, path } of candidates.sort((a, b) => a.t - b.t)) {
        const first = reserve(d ? n : 0, [times[0], times[2 * n]], d)
        const turn = reserve(d ? 0 : n, [times[n]], d)
        if (!first || !turn) {
          feasible = false
          break
        }
        const prefix = kind ? 'X' : 'L',
          id = prefix + d + '-' + first + '-' + turn
        if (!patterns.has(id)) {
          const rows = structuredClone(path)
          rows[0].p = rows[2 * n].p = first
          rows[n].p = turn
          patterns.set(id, { id, kind: kind ? '特急' : '普通', path: rows, trips: [] })
        }
        patterns.get(id).trips.push({ id: code + prefix + String(++count[kind]).padStart(3, '0'), times })
      }
      if (feasible) {
        line.patterns = [...patterns.values()]
        line.period = period
        if (fast) console.log(line.name, period, count, '越行站', fast[0])
        return
      }
    }
  throw Error('无法安排折返 ' + line.name + ' ' + period)
}

// Bearing clockwise from north, then line groups from right to left looking
// along that bearing. A minus sign reverses the line's native port order.
// These are independent platforms, not cross-platform transfers.
const parallelGroups = {
  三元桥: [32, '12', '-10', '首都机场'],
  西二旗: [-30, '13', '-昌平'],
  清河站: [-30, '-昌平', '13'],
  花庄: [-158, '7', '1'],
  环球度假区: [-90, '7', '1'],
  西苑: [120, '4', '16'],
  丰台南路: [172, '9', '16'],
  宋家庄: [90, '5', '-10'],
  草桥: [-170, '大兴机场', '19'],
  金安桥: [94, '6', '-S1'],
  苹果园: [65, '-S1', '6'],
  望京西: [-150, '13', '17'],
  十里河: [45, '-10', '14'],
}
function alignPlatforms(s) {
  const group = parallelGroups[s.name]
  if (!group) return
  const [bearing, ...lines] = group
  const platforms = lines.flatMap((code) => {
    const id = code.replace(/^-/, '')
    const axis = s.axes.find((a) => a.ends[0] === (id === '1' ? 'W' : id + 'A'))
    if (s.name === '西二旗' || id === 'S1' || (id === '13' && s.name === '望京西')) axis.layout = 'side'
    return code.startsWith('-') ? [...axis.platforms].reverse() : axis.platforms
  })
  s.parallel = { bearing, platforms }
}
