import { linkCurve, onCurve, motion } from './motion.js'
import { detailZoom, trackLayout, drawTracks } from './track-layout.js'
const $ = (id) => document.getElementById(id)
const fallback = '#526582'
const ll = ([x, y]) => [y, x]
const places = [
  ['石景山区', 116.208, 39.947],
  ['海淀区', 116.296, 39.984],
  ['西城区', 116.35, 39.876],
  ['东城区', 116.413, 39.945],
  ['朝阳区', 116.505, 39.962],
  ['丰台区', 116.277, 39.841],
  ['通州区', 116.661, 39.93],
  ['颐和园', 116.275, 39.995],
  ['奥林匹克公园', 116.39, 40.008],
  ['北京西站', 116.32, 39.89],
  ['北京南站', 116.372, 39.861],
  ['天坛公园', 116.406, 39.879],
  ['故宫博物院', 116.391, 39.918],
  ['朝阳公园', 116.478, 39.94],
  ['北京站', 116.427, 39.9],
  ['欢乐谷', 116.49, 39.863],
  ['北京环球度假区', 116.669, 39.855],
  ['首钢园', 116.147, 39.91],
  ['圆明园', 116.295, 40.01],
  ['大兴区', 116.335, 39.746],
  ['亦庄', 116.5, 39.803],
  ['三里屯', 116.45, 39.935],
  ['后海', 116.378, 39.943],
  ['北海公园', 116.382, 39.926],
  ['玉渊潭公园', 116.31, 39.916],
  ['望京', 116.47, 39.997],
  ['宋庄', 116.72, 39.948],
  ['黄村', 116.33, 39.738],
  ['八大处公园', 116.18, 39.963],
  ['大运河森林公园', 116.746, 39.88],
  ['五环路', 116.52, 39.83],
  ['六环路', 116.7, 39.802],
]
export function live(sim, time) {
  const result = []
  for (const t of sim.trips) {
    const c = t.clock
    if (time < c[0][0] || time >= c.at(-1)[1]) continue
    const p = sim.patterns[t.pattern],
      path = p.path
    let i = 0
    while (i + 1 < c.length && c[i + 1][0] <= time) i++
    const at = path[i],
      next = path[i + 1],
      stopped = (!at.pass && time <= c[i][1]) || !next
    let speed = 0,
      pos = at.pos ?? sim.byId.get(at.at).pos
    const leg = p.legs.find((l) => l.start <= i && l.end > i)
    const to = leg?.end ?? i
    let ratio = 0
    if (!stopped) {
      const start = c[leg.start][1],
        run = motion(leg.d, c[to][0] - start)
      const link = sim.rail.get(at.link)
      const x = run.distance(time - start) - at.before
      pos = onCurve(link.geo, link.a[0] === at.at ? x : link.length - x)
      speed = run.speed(time - start) * 3.6
      ratio = x / link.length
    }
    const from = path[leg?.start ?? i].at
    result.push({
      t,
      p,
      i,
      pos,
      stopped,
      speed,
      ratio,
      dwell: stopped ? (time - c[i][0]) / (c[i][1] - c[i][0] || 1) : 1,
      from,
      to: path[to].at,
      load: next ? t.load[stopped ? Math.max(0, i - 1) : i] : 0,
      express: p.kind === '特急',
    })
  }
  return result
}

function markerScale(z) {
  return Math.max(0.48, Math.min(1, 2 ** ((z - 11.1) * 0.62)))
}

// Positions on the railway stay exact. Separate only the screen-space symbols.
export function trainMarkers(sim, runs, pixel, zoom, selected) {
  const scale = sim.network ? Math.min(1, Math.max(0.32, (zoom - 8) * 0.17)) : markerScale(zoom)
  const markers = runs.map(({ t, p, i, pos, express, dwell, ratio }) => {
    const path = p.path
    const heading = (j, progress) => {
      const link = sim.rail.get(path[j].link)
      const sign = link.a[0] === path[j].at ? 1 : -1
      const d = link.length * (sign === 1 ? progress : 1 - progress)
      const [x, y] = pixel(onCurve(link.geo, d - sign))
      const [u, v] = pixel(onCurve(link.geo, d + sign))
      return Math.atan2(v - y, u - x)
    }
    // Face the tangent of the actual curve in travel order, including reverse runs.
    const blend = (a, b, f) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * f
    const incoming = i > 0 ? heading(i - 1, 1) : heading(0, 0)
    const outgoing = path[i + 1] ? heading(i, ratio) : incoming
    const angle = dwell < 0.5 ? incoming : outgoing
    const normal = blend(incoming, outgoing, dwell)
    const offset = (sim.network ? 2 : 5) + scale * (express ? 24 : 7)
    const [x, y] = pixel(pos)
    const active = t.id === selected
    return {
      id: t.id,
      color: p.color,
      express,
      active,
      angle,
      scale: active ? Math.max(1, scale * 1.25) : scale,
      x: x - Math.sin(normal) * offset,
      y: y + Math.cos(normal) * offset,
    }
  })

  // Curves, terminals and small screens can still bring two symbols together.
  // Share the displacement instead of dropping either train from the hit list.
  for (let pass = 0; pass < (sim.network ? 3 : 6); pass++) {
    let moved = false
    for (let i = 0; i < markers.length; i++) {
      const a = markers[i]
      for (let j = i + 1; j < markers.length; j++) {
        const b = markers[j]
        const dx = a.x - b.x,
          dy = a.y - b.y
        const limit = (a.scale + b.scale) * 10.5
        if (Math.abs(dx) >= limit || Math.abs(dy) >= limit) continue
        const d = Math.hypot(dx, dy)
        if (d >= limit - 0.05) continue
        const push = (limit - d) / 2
        const sx = d ? (push * dx) / d : push,
          sy = d ? (push * dy) / d : 0
        a.x += sx
        a.y += sy
        b.x -= sx
        b.y -= sy
        moved = true
      }
    }
    if (!moved) break
  }
  return markers.sort((a, b) => Number(a.active) - Number(b.active))
}

export function prepare(sim) {
  sim.byId = new Map(sim.stations.map((s) => [s.id, s]))
  sim.rail = new Map(
    sim.links.map((l) => {
      l.geo = linkCurve(sim.byId, l)
      return [l.id, l]
    }),
  )
  for (const p of sim.patterns)
    for (const r of p.path) {
      if (r.link) sim.rail.get(r.link).color ??= p.color
      const station = sim.byId.get(r.at)
      station.color ??= p.color
      const axis = station.axes.find((a) => a.platforms.includes(r.p))
      r.pos = axis.pos ?? station.pos
      axis.color = p.color
      axis.lineName = p.name
      axis.line = p.line
    }
  for (const p of sim.patterns)
    for (const leg of p.legs) {
      let before = 0
      for (let i = leg.start; i < leg.end; i++) {
        p.path[i].before = before
        before += sim.rail.get(p.path[i].link).length
      }
    }
}
export function createMap(select) {
  const map = L.map('map', {
    zoomControl: false,
    attributionControl: false,
    zoomSnap: 0,
    zoomDelta: 1,
    wheelPxPerZoomLevel: 36,
    zoomAnimation: false,
    minZoom: 2,
    maxZoom: 19,
  }).setView([39.906, 116.42], 11)
  const tiles = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png', { maxZoom: 20 })
  const canvas = $('overlay'),
    ctx = canvas.getContext('2d')
  const base = $('basemap'),
    g = base.getContext('2d')
  let sim,
    detail,
    runs = [],
    selected,
    geography,
    w,
    h,
    pos = [],
    tr = [],
    local = true,
    used = false
  // The view transform only changes when the map moves or resizes.
  let origin
  const pixel = (p) => {
    const { x, y } = map.project(ll(p))
    return [x - origin.x, y - origin.y]
  }
  function fit() {
    map.invalidateSize()
    if (!sim) return
    const b = L.latLngBounds(sim.stations.flatMap((s) => s.axes.map((a) => ll(a.pos ?? s.pos))))
    map.fitBounds(b, {
      paddingTopLeft: [55, 115],
      paddingBottomRight: [w < 600 ? 75 : 104, 205],
      maxZoom: 15,
      animate: false,
    })
    $('city').querySelector('span').textContent = sim.byId.get('S01')?.name === '苹果园' ? '北京' : '线路'
    $('notice').hidden = true
    redraw()
  }
  function size() {
    w = canvas.clientWidth
    h = canvas.clientHeight
    const d = window.devicePixelRatio || 1
    for (const c of [canvas, base]) {
      c.width = w * d
      c.height = h * d
      c.getContext('2d').scale(d, d)
    }
    map.invalidateSize()
    redraw()
  }
  fetch('./data/beijing.json')
    .then((r) => r.json())
    .then((data) => {
      geography = {}
      for (const [key, paths] of Object.entries(data)) {
        geography[key] = paths.map((seq) => {
          const path = new Path2D()
          let left = Infinity,
            right = -Infinity,
            top = Infinity,
            bottom = -Infinity
          for (let i = 0; i < seq.length; i += 2) {
            const { x, y } = map.project([39 + seq[i + 1] / 1e5, 116 + seq[i] / 1e5], 14)
            left = Math.min(left, x)
            right = Math.max(right, x)
            top = Math.min(top, y)
            bottom = Math.max(bottom, y)
            if (i) path.lineTo(x, y)
            else path.moveTo(x, y)
          }
          return { path, left, right, top, bottom }
        })
      }
      redraw()
    })
  function outline(text, x, y, font, color, bg = '#ffffffee') {
    g.font = font + ' "PingFang SC",system-ui,sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.lineWidth = 3.5
    g.strokeStyle = bg
    g.strokeText(text, x, y)
    g.fillStyle = color
    g.fillText(text, x, y)
  }
  function drawCity(z) {
    g.fillStyle = '#f2f3f3'
    g.fillRect(0, 0, w, h)
    if (!geography) return
    const scale = 2 ** (z - 14),
      { x, y } = map.project(map.containerPointToLatLng([0, 0]), 14)
    const factor = Math.min(4, Math.max(0.7, 2 ** ((z - 11) * 0.48)))
    g.save()
    g.scale(scale, scale)
    g.translate(-x, -y)
    function layer(key, color, width = 0) {
      g.fillStyle = g.strokeStyle = color
      g.lineWidth = (width * factor) / scale
      for (const r of geography[key]) {
        if (r.right < x || r.bottom < y || r.left > x + w / scale || r.top > y + h / scale) continue
        if (!width) g.fill(r.path)
        else g.stroke(r.path)
      }
    }
    layer('park', '#d4e9d6')
    layer('water', '#b6dbf3')
    layer('river', '#b6dbf3', 1.65)
    if (z > 10) layer('street', '#fff', 0.95)
    layer('major', '#dee1e3', 2.7)
    layer('ring', '#d4d9df', 4.8)
    layer('major', '#ffffff', 1.9)
    layer('ring', '#fff', 3.4)
    g.restore()
    for (const [name, x, y] of places) {
      const [a, b] = pixel([x, y]),
        large = name.endsWith('区') && !name.includes('度假')
      if (!large && z < 11.6 && Math.abs(y - 39.906) < 0.028) continue
      if (z < 10.4) continue
      outline(
        large ? [...name].join(' ') : name,
        a,
        b,
        large ? '500 16px' : '400 11px',
        large ? '#929ca6' : '#99a3aa',
        '#f9fcfbd0',
      )
    }
  }
  function redraw() {
    if (!sim || !w) return
    const z = map.getZoom(),
      c = map.getCenter()
    origin = map.getPixelOrigin().subtract(map.layerPointToContainerPoint([0, 0]))
    local = z >= 9 && c.lat > 39.42 && c.lat < 40.37 && c.lng > 115.85 && c.lng < 117
    if (local && map.hasLayer(tiles)) map.removeLayer(tiles)
    if (!local && !map.hasLayer(tiles)) tiles.addTo(map)
    $('carto').textContent = local ? '' : ' · © CARTO'
    g.clearRect(0, 0, w, h)
    g.lineCap = g.lineJoin = 'round'
    if (local) drawCity(z)
    pos = sim.stations.map((s) => ({ s, xy: pixel(s.axes[0]?.pos ?? s.pos) }))
    if ($('population').checked)
      for (const {
        s,
        xy: [x, y],
      } of pos) {
        const r = Math.max(1, Math.sqrt(s.population || 0) * 0.2)
        const heat = g.createRadialGradient(x, y, 0, x, y, r)
        heat.addColorStop(0, '#f6593790')
        heat.addColorStop(1, '#f5a23c00')
        g.fillStyle = heat
        g.fillRect(x - r, y - r, 2 * r, 2 * r)
      }
    detail = z >= detailZoom ? trackLayout(sim, pixel, z) : null
    $('legend').classList.toggle('tracks', !!detail)
    if (detail) {
      drawTracks(g, detail, $('labels').checked, w, h)
      draw(runs, selected)
      return
    }
    const paths = new Map()
    for (const l of sim.links) {
      const color = l.color ?? fallback
      if (!paths.has(color)) paths.set(color, new Path2D())
      const path = paths.get(color)
      path.moveTo(...pixel(l.geo.pts[0]))
      for (let i = 1; i < l.geo.pts.length; i++) path.lineTo(...pixel(l.geo.pts[i]))
    }
    const thick = sim.network ? Math.max(2, z - 8) : z > 12 ? 7 : z < 9 ? 3 : 5
    for (const [color, path] of paths) {
      g.lineWidth = thick + (sim.network ? 1.5 : 4)
      g.strokeStyle = 'white'
      g.stroke(path)
      g.lineWidth = thick
      g.strokeStyle = color
      g.stroke(path)
    }
    const boxes = []
    const priorities = pos.map((o, i) => ({
      ...o,
      i,
      terminal: !sim.network && (i === 0 || i === pos.length - 1),
    }))
    priorities.sort((a, b) => Number(b.terminal) - Number(a.terminal) || Number(b.s.hub) - Number(a.s.hub))
    for (const {
      s,
      xy: [x, y],
      i,
      terminal,
    } of priorities) {
      if (x < -70 || x > w + 70 || y < 0 || y > h) continue
      const big = terminal || s.hub,
        color = s.color ?? fallback
      const r = sim.network
        ? (big ? 3.5 : 2) * Math.min(1.6, z / 10)
        : z < 10
          ? terminal
            ? 4.5
            : 2.8
          : terminal
            ? 7
            : big
              ? 5.7
              : 4.4
      g.beginPath()
      g.arc(x, y, r, 0, Math.PI * 2)
      g.fillStyle = '#fff'
      g.fill()
      g.strokeStyle = color
      g.lineWidth = sim.network ? 1.3 : terminal ? 3.5 : 2.3
      g.stroke()
      if (terminal || (s.hub && z >= 10)) {
        g.fillStyle = color
        g.beginPath()
        g.arc(x, y, terminal ? 2.5 : 2, 0, 7)
        g.fill()
      }
      if (!$('labels').checked || z < 8.5) continue
      if (sim.network && (z < 10.5 || (!big && z < 12))) continue
      const half = s.name.length * 6.4 + 4
      const sign = i % 2 ? 1 : -1
      const gap = sim.patterns.some((p) => p.kind === '特急') ? 23 + 26 * markerScale(z) : 36
      for (const dy of [sign * gap, -sign * gap, sign * (gap + 21), -sign * (gap + 21)]) {
        const cy = y + dy
        if (terminal && i && w < 600) {
          outline(s.name, x - 23, y + 36, '700 13px', color)
          boxes.push([x - 23, y + 36, half])
          break
        }
        if (w < 600 && x > w - 95 && cy > h - 295) continue
        if (boxes.some(([a, b, d]) => Math.abs(a - x) < half + d && Math.abs(b - cy) < 19)) continue
        if (pos.some(({ xy: [a, b] }) => Math.abs(a - x) < half && Math.abs(b - cy) < 24)) continue
        boxes.push([x, cy, half])
        outline(
          s.name,
          x,
          cy,
          terminal ? '700 14px' : big ? '650 13px' : '500 12px',
          terminal ? color : '#283548',
        )
        break
      }
    }
    draw(runs, selected)
  }
  function draw(list, focus) {
    runs = list
    selected = focus
    tr = []
    if (!w || !sim) return
    ctx.clearRect(0, 0, w, h)
    if (!$('trains').checked) return
    tr = detail ? detail.markers(runs, selected) : trainMarkers(sim, runs, pixel, map.getZoom(), selected)
    for (const { x, y, angle, active, scale, express, color } of tr) {
      if (x < -50 || y < -50 || x > w + 50 || y > h + 50) continue
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(angle)
      ctx.scale(scale, scale)
      if (active) {
        ctx.shadowColor = '#0c255888'
        ctx.shadowBlur = 9
      }
      ctx.fillStyle = express ? '#fff' : color
      ctx.strokeStyle = 'white'
      ctx.lineWidth = express ? 4 : 1.7
      const length = detail ? Math.min(80, detail.pitch * 2.1) : 20
      ctx.beginPath()
      ctx.roundRect(-length / 2, -6.5, length, 13, 5)
      ctx.fill()
      ctx.stroke()
      if (express) {
        ctx.strokeStyle = color
        ctx.lineWidth = 2
        ctx.stroke()
      }
      if (detail && length > 32) {
        ctx.fillStyle = ctx.strokeStyle
        for (let i = 8; i < length / 2 - 4; i += 5) {
          ctx.fillRect(i, -3.5, 3, 7)
          ctx.fillRect(-i - 3, -3.5, 3, 7)
        }
      }
      ctx.beginPath()
      for (const dx of express ? [-2.5, 2.5] : [0]) {
        ctx.moveTo(dx - 1.8, -3)
        ctx.lineTo(dx + 2, 0)
        ctx.lineTo(dx - 1.8, 3)
      }
      ctx.lineCap = ctx.lineJoin = 'round'
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.restore()
    }
  }
  function hit(ev) {
    const { x, y } = ev.containerPoint
    const track = detail?.axisAt(x, y)
    const station = detail ? track?.s : pos.find((o) => Math.hypot(o.xy[0] - x, o.xy[1] - y) < 8)?.s
    const train = tr.findLast((o) => {
      const dx = x - o.x,
        dy = y - o.y
      const c = Math.cos(o.angle),
        s = Math.sin(o.angle)
      const half = detail ? Math.min(40, detail.pitch * 1.05) : 10
      return Math.abs(dx * c + dy * s) <= (half + 1) * o.scale && Math.abs(dy * c - dx * s) <= 7.5 * o.scale
    })
    return train
      ? ['train', train.id]
      : station
        ? ['station', station.id, track?.axis.pos ?? (track ? station.pos : undefined)]
        : null
  }
  map.on('click', (e) => {
    const found = hit(e)
    if (found) select(...found)
  })
  map.on('mousemove', (e) => ($('map').style.cursor = hit(e) ? 'pointer' : ''))
  map.on('move', redraw)
  map.on('dragstart', () => (used = true))
  $('plus').onclick = () => map.zoomIn()
  $('minus').onclick = () => map.zoomOut()
  $('fit').onclick = $('city').onclick = () => {
    used = true
    fit()
  }
  $('layers').querySelector('button').onclick = () => ($('choices').hidden = !$('choices').hidden)
  $('choices').onchange = redraw
  function locate(auto) {
    const fail = () => {
      if (!auto) {
        $('notice').textContent = '无法定位，请检查浏览器定位权限'
        $('notice').hidden = false
        setTimeout(() => ($('notice').hidden = true), 3500)
      }
    }
    if (!navigator.geolocation) return fail()
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (auto && used) return
        const point = L.latLng(coords.latitude, coords.longitude)
        if (auto && map.getBounds().contains(point)) return
        map.setView(point, 12)
        $('notice').innerHTML = '当前位置 · <button>回到模拟线路</button>'
        $('notice').hidden = false
        $('notice').querySelector('button').onclick = fit
      },
      fail,
      { timeout: 6000, maximumAge: 600000 },
    )
  }
  $('locate').onclick = () => locate(false)
  new ResizeObserver(size).observe($('scene'))
  return {
    draw,
    fit,
    show(data, first) {
      sim = data
      runs = []
      size()
      fit()
      if (data.network && data.stations[0]?.name === '苹果园')
        map.setView([39.887, 116.405], w < 600 ? 10.5 : 11.25, { animate: false })
      if (first) locate(true)
    },
    focus(coord, station) {
      used = true
      map.setView(ll(coord), Math.max(station ? 17 : 14.5, map.getZoom()), { animate: false })
    },
  }
}
