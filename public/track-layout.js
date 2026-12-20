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
    if (faceLayout(axis, a) === 'side' || !b) {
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
    if (Array.isArray(faces)) decks.push({ y, height: (size - 0.1) * pitch, faces })
    else lanes.set(faces, y)
  }
  return { decks, lanes, radius: (width * pitch) / 2 }
}

export function faceLayout(axis, face) {
  return axis.parallel ? axis.shared.find((a) => a.platforms.includes(face)).layout : axis.layout
}

// Each line keeps its own ports, routes and track numbers. Only the physical
// platform cross-section is shared, including when filtering to a single line.
export function platformAreas(s) {
  if (s.parallel) {
    const { bearing, platforms } = s.parallel
    const shared = s.axes.filter((a) => platforms.includes(a.platforms[0]))
    if (!shared.length) return s.axes
    const center = [0, 1].map(
      (i) => shared.reduce((total, a) => total + (a.pos ?? s.pos)[i], 0) / shared.length,
    )
    const ordered = shared
      .slice()
      .sort((a, b) => platforms.indexOf(a.platforms[0]) - platforms.indexOf(b.platforms[0]))
    return [
      {
        ...shared[0],
        pos: center,
        bearing,
        shared,
        parallel: true,
        platforms: platforms.filter((id) => shared.some((a) => a.platforms.includes(id))),
        lineName: ordered.map((a) => a.lineName).join(' / '),
      },
      ...s.axes.filter((a) => !shared.includes(a)),
    ]
  }
  const faces = s.islands?.flat() ?? []
  const shared = s.axes.filter((a) => faces.includes(a.platforms[0]))
  if (!shared.length) return s.axes
  const lines = (s.allAxes ?? s.axes).filter((a) => faces.includes(a.platforms[0]))
  const names = lines.map((a) => (/^[0-9]+$/.test(a.line) ? a.line + '号线' : a.lineName))
  return [
    {
      ...shared[0],
      platforms: faces,
      shared,
      lineName: names.join(' / ') + ' 同台换乘',
    },
    ...s.axes.filter((a) => !shared.includes(a)),
  ]
}
export function trackLayout(sim, pixel, zoom) {
  // One geographic scale for all dimensions, including fractional zoom.
  const pitch = 16 * 2 ** (zoom - 17)
  const axes = [],
    ports = new Map()
  for (const s of sim.stations) {
    const ends = new Map()
    ports.set(s.id, ends)
    for (const [i, axis] of platformAreas(s).entries()) {
      const track = {
        s,
        axis,
        center: pixel(axis.pos ?? s.pos),
        heading: [0, 0],
        shortest: Infinity,
        index: i,
        open: new Set(),
        ...section(axis, pitch),
      }
      axes.push(track)
      for (const part of axis.shared ?? [axis]) {
        const reverse =
          axis.parallel &&
          axis.platforms.indexOf(part.platforms[0]) > axis.platforms.indexOf(part.platforms[1])
        part.ends.forEach((port, j) => {
          const end = { track, sign: (j ? 1 : -1) * (reverse ? -1 : 1), part }
          track.open.add(end)
          ends.set(port, end)
        })
      }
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
    const length = (l.length * 256 * 2 ** zoom) / (40030174 * Math.cos((l.geo.pts[0][1] * Math.PI) / 180))
    for (const [end, t, sign] of [
      [a, 0, 1],
      [b, 1, -1],
    ]) {
      const track = end.track
      track.open.delete(end)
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
    if (axis.parallel) {
      const theta = (axis.bearing * Math.PI) / 180
      track.heading = [Math.sin(theta), -Math.cos(theta)]
    }
    track.side = normal(track.heading)
    track.half = Math.min(
      axis.stub ? Math.hypot(...add(pixel(axis.stub), track.center, -1)) * 0.6 : Infinity,
      track.shortest * 0.235,
      (90 * 256 * 2 ** zoom) / (40030174 * Math.cos(((axis.pos ?? s.pos)[1] * Math.PI) / 180)),
    )
    track.xy = (x, y) => add(add(track.center, track.heading, x), track.side, y)
  }
  for (const rail of links.values()) {
    const { a, b, l, length, point, tangent } = rail
    const middle = (k, t) => add(point(t), normal(tangent(t)), pitch * ((l.tracks - 1) / 2 - k))
    function throat(end, forward) {
      const { track, sign } = end
      // A platform bisects the two incoming bearings. Give sharp bends enough
      // room to leave the platform straight before joining the surveyed curve.
      const outgoing = track.heading.map((x) => sign * x)
      const approach = tangent(forward === 1 ? 0 : 1)
      const bend = Math.acos(clamp(forward * dot(outgoing, approach), -1, 1))
      const spread = track.axis.parallel
        ? 3 * Math.max(track.radius, Math.hypot(...add(pixel(end.part.pos ?? track.s.pos), track.center, -1)))
        : 0
      const run =
        Math.max(spread, (track.axis.shared ? 7 : 3) * pitch, track.half * 0.85) + 8 * track.half * bend
      const stub = track.axis.stub
      const extent = stub
        ? Math.hypot(...add(pixel(stub), track.center, -1)) / length
        : Math.min(0.45, (track.half + run) / length)
      const boundary = forward === 1 ? extent : 1 - extent
      const along = forward === 1 ? tangent(boundary) : tangent(boundary).map((x) => -x)
      const nose = track.half / length
      const start = track.xy(sign * track.half, 0)
      const finish = stub ? pixel(stub) : point(boundary)
      const handle = Math.hypot(...add(finish, start, -1)) / 3
      const c = add(start, outgoing, handle)
      const d = add(finish, stub ? outgoing : along, -handle)
      const faces = end.part.platforms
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
        const u = (t - nose) / (extent - nose)
        const mid = lerp(c, d, u)
        const left = lerp(lerp(start, c, u), mid, u)
        const right = lerp(mid, lerp(d, finish, u), u)
        // Both rails share one spine, so their spacing survives the bend.
        // Ease only the change in spacing needed for platforms and turnouts.
        const side = normal(unit(add(right, left, -1)))
        const offset = forward * pitch * ((l.tracks - 1) / 2 - k)
        const lane = sign * y
        return add(lerp(left, right, u), side, lane + (offset - lane) * u * u * (3 - 2 * u))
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
        const scale = pitch / 18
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
  function axisAt(x, y) {
    return axes.findLast((track) => {
      const delta = add([x, y], track.center, -1)
      return (
        Math.abs(dot(delta, track.heading)) <= track.half + 4 &&
        Math.abs(dot(delta, track.side)) <= track.radius + 4
      )
    })
  }
  return { axes, links, pitch, position, markers, axisAt, stationAt: (x, y) => axisAt(x, y)?.s }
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
  for (const track of axes)
    for (const { sign, part } of track.open) {
      const color = part.color ?? '#526582'
      if (!routes.has(color)) routes.set(color, new Path2D())
      const path = routes.get(color)
      for (const face of part.platforms) {
        const y = track.lanes.get(face)
        const x = sign * (track.half + pitch * 0.45)
        path.moveTo(...track.xy(0, y))
        path.lineTo(...track.xy(x, y))
        buffers.moveTo(...track.xy(x, y - pitch * 0.3))
        buffers.lineTo(...track.xy(x, y + pitch * 0.3))
      }
    }
  g.save()
  const width = pitch * 0.32
  const stroke = (path, color, width) => {
    g.strokeStyle = color
    g.lineWidth = width
    g.stroke(path)
  }
  for (const [color, path] of routes) {
    stroke(path, '#ffffffea', pitch * 0.56)
    if (pitch > 14) {
      g.lineCap = 'butt'
      g.setLineDash([pitch * 0.1, pitch * 0.25])
      stroke(path, '#99a0ab', pitch * 0.52)
      g.setLineDash([])
      g.lineCap = 'round'
    }
    stroke(path, color, width)
    if (pitch >= 13) stroke(path, '#f9f8f6', pitch * 0.16)
  }
  stroke(buffers, '#26374b', pitch * 0.17)
  const labelCenters = new Map()
  for (const { s, center, heading, half, radius, axis, decks, lanes } of axes) {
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
      g.roundRect(-half, -height / 2, half * 2, height, height * 0.15)
      g.fillStyle = '#e0e5eb'
      g.fill()
      g.lineWidth = pitch * 0.06
      g.strokeStyle = '#718195'
      g.stroke()
      if (half > 45 && height > 17) {
        g.fillStyle = '#9ba8b7'
        for (let i = -4; i <= 4; i++)
          g.fillRect(((3 * i - 1) * pitch) / 18, -height * 0.2, pitch / 9, height * 0.4)
      }
      for (const [i, id] of faces.entries()) {
        const faceColor = axis.shared
          ? (axis.shared.find((a) => a.platforms.includes(id))?.color ?? '#a8b2bf')
          : color
        const sign = Math.sign(lanes.get(id) - dy)
        g.fillStyle = '#eaa826'
        const inset = pitch / 6
        g.fillRect(-half + inset, sign * (height / 2 - inset) - pitch / 18, 2 * (half - inset), pitch / 9)
        if (height < 15 || half < 19) continue
        g.save()
        const cx = faces.length === 2 ? (i ? 1 : -1) * half * 0.56 : -half * 0.55
        const text = String(id)
        g.translate(cx, 0)
        if (heading[0] < 0) g.rotate(Math.PI)
        const size = Math.min(16, height - 5)
        g.font = 'bold ' + Math.round(size * 0.83) + 'px system-ui'
        const bw = Math.max(size, g.measureText(text).width + 6)
        g.fillStyle = faceColor
        g.beginPath()
        g.roundRect(-bw / 2, -size / 2, bw, size, 4)
        g.fill()
        g.fillStyle = 'white'
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        g.fillText(text, 0, 0.5)
        if (faces.length > 1 && half > 34) {
          const dir = heading[0] < 0 ? -sign : sign
          g.fillStyle = faceColor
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
    if (!labels) continue
    const centers = labelCenters.get(s) ?? []
    if (centers.some(([cx, cy]) => Math.abs(x - cx) < 215 && Math.abs(y - cy) < 155)) continue
    centers.push(center)
    labelCenters.set(s, centers)
    const title = s.name
    const sub = axis.layout === 'island' ? '岛式' : '侧式'
    const label =
      pitch >= 16
        ? (s.hub && axis.lineName ? axis.lineName : sub) + ' · ' + axis.platforms.length + ' 月台'
        : ''
    g.font = '600 15px "PingFang SC",system-ui'
    const titleWidth = g.measureText(title).width
    g.font = '12px "PingFang SC",system-ui'
    const bw = titleWidth + (label ? g.measureText(label).width + 36 : 22)
    const edge = Math.abs(heading[0]) > 0.65 ? radius + 23 : radius / Math.abs(heading[1]) + 32
    const tx = Math.abs(heading[0]) > 0.65 ? x : x + bw / 2 + edge
    const ty = Math.abs(heading[0]) > 0.65 ? y - edge / Math.abs(heading[0]) : y
    g.fillStyle = '#fffffffa'
    g.beginPath()
    g.roundRect(tx - bw / 2, ty - 14, bw, 28, 8)
    g.fill()
    g.lineWidth = 1
    g.strokeStyle = '#cfd4db'
    g.stroke()
    g.fillStyle = axis.shared ? '#283548' : color
    g.font = '600 15px "PingFang SC",system-ui'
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
