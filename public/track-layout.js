// Detail drawings are schematic in cross-section. Longitudinal positions
// follow the simulation's arc-length coordinate, including through turnouts.
import { onCurve } from './motion.js'

export const detailZoom = 14
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const add = ([x, y], [u, v], t = 1) => [x + u * t, y + v * t]
const dot = ([x, y], [u, v]) => x * u + y * v
const normal = ([x, y]) => [-y, x]
const unit = (v) => v.map((n) => n / (Math.hypot(...v) || 1))
const lerp = (a, b, t) => add(a, add(b, a, -1), t)
const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))
const direction = { E: [1, 0], W: [-1, 0], N: [0, -1], S: [0, 1] }

function section(axis, pitch) {
  const rows = [],
    decks = [],
    lanes = new Map()
  let width = 0
  function row(size, faces) {
    rows.push({ center: width + size / 2, size, faces })
    width += size
  }
  for (let i = 0; i < axis.platforms.length; i += 2) {
    const [a, b] = axis.platforms.slice(i, i + 2)
    if (axis.layout === 'side' || !b) {
      row(1.15, [a])
      row(1, a)
      if (b) {
        row(1, b)
        row(1.15, [b])
      }
    } else {
      row(1, a)
      row(1.6, [a, b])
      row(1, b)
    }
  }
  for (const { center, size, faces } of rows) {
    const y = (width / 2 - center) * pitch
    if (Array.isArray(faces)) decks.push({ y, height: size * pitch - 2, faces })
    else lanes.set(faces, y)
  }
  return { decks, lanes, radius: (width * pitch) / 2 }
}

export function trackLayout(sim, pixel, zoom) {
  const pitch = clamp(9 * 2 ** ((zoom - 14) * 0.47), 9, 38)
  const axes = [],
    ports = new Map()
  for (const s of sim.stations) {
    const center = pixel(s.pos)
    const ends = new Map()
    ports.set(s.id, ends)
    for (const [i, axis] of s.axes.entries()) {
      const track = {
        s,
        axis,
        center,
        heading: [0, 0],
        shortest: Infinity,
        index: i,
        open: new Set([-1, 1]),
        ...section(axis, pitch),
      }
      axes.push(track)
      axis.ends.forEach((port, j) => ends.set(port, { track, sign: j ? 1 : -1 }))
    }
  }
  const links = new Map()
  for (const l of sim.links) {
    const point = (t) => pixel(onCurve(l.geo, l.length * t))
    const tangent = (t) => unit(add(point(t + 0.001), point(t - 0.001), -1))
    const a = ports.get(l.a[0]).get(l.a[1]),
      b = ports.get(l.b[0]).get(l.b[1])
    // Use the local curve tangents rather than assuming that W/E means
    // horizontal. A station may also have several independent axes.
    const length =
      (l.length * 256 * 2 ** zoom) / (40030174 * Math.cos((sim.byId.get(l.a[0]).pos[1] * Math.PI) / 180))
    for (const [end, t, sign] of [
      [a, 0, 1],
      [b, 1, -1],
    ]) {
      const track = end.track
      track.open.delete(end.sign)
      track.heading = add(track.heading, tangent(t), sign * end.sign)
      track.shortest = Math.min(track.shortest, length)
    }
    links.set(l.id, { l, point, tangent, a, b, length })
  }
  for (const track of axes) {
    const { s, axis, index, heading } = track
    const fallback = direction[axis.ends[1]] ?? [
      Math.cos((index * Math.PI) / s.axes.length),
      Math.sin((index * Math.PI) / s.axes.length),
    ]
    track.heading = Math.hypot(...heading) > 0.01 ? unit(heading) : fallback
    track.side = normal(track.heading)
    track.half = Math.min(
      track.shortest * 0.235,
      clamp((90 * 256 * 2 ** zoom) / (40030174 * Math.cos((s.pos[1] * Math.PI) / 180)), 21, 360),
    )
    track.xy = (x, y) => add(add(track.center, track.heading, x), track.side, y)
  }
  for (const rail of links.values()) {
    const { a, b, l, length, point, tangent } = rail
    const middle = (k, t) => add(point(t), normal(tangent(t)), pitch * ((l.tracks - 1) / 2 - k))
    function throat(end, forward) {
      const { track, sign } = end
      const extent = Math.min(0.45, (track.half + Math.max(3 * pitch, track.half * 0.85)) / length)
      const boundary = forward === 1 ? extent : 1 - extent
      const along = forward === 1 ? tangent(boundary) : tangent(boundary).map((x) => -x)
      const nose = track.half / length
      const outgoing = track.heading.map((x) => sign * x)
      const handle = (extent - nose) * length * 0.38
      const faces = track.axis.platforms
      const primary = (k) => {
        const j = clamp(Math.floor(((k + 0.5) * faces.length) / l.tracks), 0, faces.length - 1)
        return faces[sign === forward ? j : faces.length - 1 - j]
      }
      const routes = range(l.tracks, (k) => new Set([primary(k)]))
      // Also lead to any extra platforms on a wider station throat.
      faces.forEach((face, j) => {
        const k = Math.floor(((j + 0.5) * l.tracks) / faces.length)
        routes[sign === forward ? k : l.tracks - 1 - k].add(face)
      })
      function at(k, face, t) {
        const y = track.lanes.get(face)
        if (t <= nose) return track.xy(sign * t * length, y)
        const start = track.xy(sign * track.half, y),
          finish = middle(k, boundary)
        const u = (t - nose) / (extent - nose)
        const c = add(start, outgoing, handle),
          d = add(finish, along, -handle)
        const mid = lerp(c, d, u)
        return lerp(lerp(lerp(start, c, u), mid, u), lerp(mid, lerp(d, finish, u), u), u)
      }
      return { extent, nose, routes, at }
    }
    rail.start = throat(a, 1)
    rail.end = throat(b, -1)
    rail.middle = middle
  }
  // Draw every scheduled connection, even when a train changes tracks at a stop.
  for (const p of sim.patterns)
    for (let i = 0; i < p.path.length - 1; i++) {
      const r = p.path[i],
        n = p.path[i + 1],
        rail = links.get(r.link)
      const forward = rail.l.a[0] === r.at
      rail.start.routes[r.track].add(forward ? r.p : n.p)
      rail.end.routes[r.track].add(forward ? n.p : r.p)
    }
  function position(p, i, ratio) {
    const r = p.path[i],
      n = p.path[i + 1]
    const { l, start, end, middle } = links.get(r.link)
    const forward = r.at === l.a[0]
    const t = clamp(forward ? ratio : 1 - ratio, 0, 1)
    if (t <= start.extent) return start.at(r.track, forward ? r.p : n.p, t)
    if (1 - t <= end.extent) return end.at(r.track, forward ? n.p : r.p, 1 - t)
    return middle(r.track, t)
  }
  function markers(runs, selected) {
    return runs
      .map(({ p, t, i, ratio, express, dwell }) => {
        const incoming = !p.path[i + 1] || (i > 0 && dwell < 0.5)
        const leg = incoming ? i - 1 : i
        const f = incoming ? 1 : ratio
        const [x, y] = position(p, leg, f)
        const [dx, dy] = add(position(p, leg, f + 0.0001), position(p, leg, f - 0.0001), -1)
        const scale = clamp(pitch / 18, 0.52, 1.16)
        return {
          x,
          y,
          angle: Math.atan2(dy, dx),
          id: t.id,
          active: t.id === selected,
          color: p.color,
          express,
          scale,
        }
      })
      .sort((a, b) => Number(a.active) - Number(b.active))
  }
  function stationAt(x, y) {
    return axes.findLast((track) => {
      const delta = add([x, y], track.center, -1)
      return (
        Math.abs(dot(delta, track.heading)) <= track.half + 4 &&
        Math.abs(dot(delta, track.side)) <= track.radius + 4
      )
    })?.s
  }
  return { axes, links, pitch, position, markers, stationAt }
}

// The cached track layer and live train positions use the same branch functions.
export function drawTracks(g, layout, labels, w, h) {
  const { axes, links, pitch } = layout
  const routes = new Map()
  for (const { l, start, end, middle, point } of links.values()) {
    const samples = [0, 0.25, 0.5, 0.75, 1].map(point)
    const margin = pitch * 9
    if (
      samples.every(([x]) => x < -margin) ||
      samples.every(([x]) => x > w + margin) ||
      samples.every(([, y]) => y < -margin) ||
      samples.every(([, y]) => y > h + margin)
    )
      continue
    const color = l.color ?? '#526582'
    if (!routes.has(color)) routes.set(color, new Path2D())
    const path = routes.get(color)
    for (let k = 0; k < l.tracks; k++) {
      path.moveTo(...middle(k, start.extent))
      for (let j = 1; j <= 64; j++)
        path.lineTo(...middle(k, start.extent + ((1 - start.extent - end.extent) * j) / 64))
      for (const side of [start, end])
        for (const face of side.routes[k]) {
          path.moveTo(...side.at(k, face, 0))
          path.lineTo(...side.at(k, face, side.nose))
          for (let j = 1; j <= 24; j++)
            path.lineTo(...side.at(k, face, side.nose + ((side.extent - side.nose) * j) / 24))
        }
    }
  }
  const buffers = new Path2D()
  for (const track of axes) {
    const color = track.axis.color ?? '#526582'
    if (!routes.has(color)) routes.set(color, new Path2D())
    const path = routes.get(color)
    for (const sign of track.open)
      for (const y of track.lanes.values()) {
        const x = sign * (track.half + pitch * 0.45)
        path.moveTo(...track.xy(0, y))
        path.lineTo(...track.xy(x, y))
        buffers.moveTo(...track.xy(x, y - pitch * 0.3))
        buffers.lineTo(...track.xy(x, y + pitch * 0.3))
      }
  }
  g.save()
  const width = clamp(pitch * 0.29, 2.5, 8)
  const stroke = (path, color, width) => {
    g.strokeStyle = color
    g.lineWidth = width
    g.stroke(path)
  }
  for (const [color, path] of routes) {
    stroke(path, '#ffffffea', width + 5)
    if (pitch > 14) {
      g.lineCap = 'butt'
      g.setLineDash([2, Math.max(4, pitch * 0.25)])
      stroke(path, '#99a0ab', width + 4)
      g.setLineDash([])
      g.lineCap = 'round'
    }
    stroke(path, color, width)
    if (pitch >= 13) stroke(path, '#f9f8f6', Math.max(1, width - 3))
  }
  stroke(buffers, '#26374b', 3)
  for (const { s, center, heading, half, radius, axis, decks, lanes, index } of axes) {
    const [x, y] = center
    if (
      x + half + radius < 0 ||
      x - half - radius > w ||
      y + half + radius + 50 < 0 ||
      y - half - radius - 50 > h
    )
      continue
    const angle = Math.atan2(heading[1], heading[0])
    const color = axis.color ?? '#526582'
    g.save()
    g.translate(x, y)
    g.rotate(angle)
    for (const deck of decks) {
      const { y: dy, height, faces } = deck
      if (height <= 1) continue
      g.save()
      g.translate(0, dy)
      g.beginPath()
      g.roundRect(-half, -height / 2, half * 2, height, Math.min(5, height / 3))
      g.fillStyle = '#e0e5eb'
      g.fill()
      g.lineWidth = 1
      g.strokeStyle = '#718195'
      g.stroke()
      if (half > 45 && height > 17) {
        g.fillStyle = '#9ba8b7'
        for (let i = -4; i <= 4; i++) g.fillRect(3 * i - 1, -height * 0.2, 2, height * 0.4)
      }
      for (const [i, id] of faces.entries()) {
        const sign = Math.sign(lanes.get(id) - dy)
        g.fillStyle = '#eaa826'
        g.fillRect(-half + 3, sign * (height / 2 - 3) - 1, 2 * half - 6, 2)
        if (height < 15 || half < 19) continue
        g.save()
        const cx = faces.length === 2 ? (i ? 1 : -1) * half * 0.56 : -half * 0.55
        const text = String(id)
        g.translate(cx, 0)
        if (heading[0] < 0) g.rotate(Math.PI)
        const size = Math.min(16, height - 5)
        g.font = 'bold ' + Math.round(size * 0.83) + 'px system-ui'
        const bw = Math.max(size, g.measureText(text).width + 6)
        g.fillStyle = color
        g.beginPath()
        g.roundRect(-bw / 2, -size / 2, bw, size, 4)
        g.fill()
        g.fillStyle = 'white'
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        g.fillText(text, 0, 0.5)
        if (faces.length > 1 && half > 34) {
          const dir = heading[0] < 0 ? -sign : sign
          g.fillStyle = color
          g.beginPath()
          g.moveTo(bw / 2 + 3, -dir * 2)
          g.lineTo(bw / 2 + 11, -dir * 2)
          g.lineTo(bw / 2 + 7, dir * 3)
          g.fill()
        }
        g.restore()
      }
      g.restore()
    }
    g.restore()
    if (!labels || index !== 0) continue
    const title = s.name
    const sub = axis.layout === 'island' ? '岛式' : '侧式'
    const label = pitch >= 16 ? sub + ' · ' + axis.platforms.length + ' 月台' : ''
    g.font = '600 15px "PingFang SC",system-ui'
    const bw = g.measureText(title).width + (label ? 116 : 22)
    const edge = Math.abs(heading[0]) > 0.65 ? radius + 23 : radius + 32
    const tx = Math.abs(heading[0]) > 0.65 ? x : x + bw / 2 + edge
    const ty = Math.abs(heading[0]) > 0.65 ? y - edge / Math.abs(heading[0]) : y
    g.fillStyle = '#fffffffa'
    g.beginPath()
    g.roundRect(tx - bw / 2, ty - 14, bw, 28, 8)
    g.fill()
    g.lineWidth = 1
    g.strokeStyle = '#cfd4db'
    g.stroke()
    g.fillStyle = color
    g.textBaseline = 'middle'
    g.textAlign = 'left'
    g.fillText(title, tx - bw / 2 + 10, ty)
    if (label) {
      g.font = '12px "PingFang SC",system-ui'
      g.textAlign = 'right'
      g.fillStyle = '#56647a'
      g.fillText(label, tx + bw / 2 - 9, ty)
    }
  }
  g.restore()
}
