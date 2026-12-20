export const catchmentMeters = 1800
export function meters([x, y], [u, v]) {
  const k = Math.PI / 180
  return (
    12742000 *
    Math.asin(
      Math.min(
        1,
        Math.hypot(
          Math.sin(((v - y) * k) / 2),
          Math.sqrt(Math.cos(y * k) * Math.cos(v * k)) * Math.sin(((u - x) * k) / 2),
        ),
      ),
    )
  )
}
export function linkCurve(stations, link) {
  const [a, b] = [link.a, link.b].map(([id, port]) => {
    const station = stations.get(id)
    const axis = station.axes.find((axis) => axis.ends.includes(port))
    return { pos: axis.pos ?? station.pos, stub: axis.stub }
  })
  return curve(a.pos, b.pos, link.controls, a.stub, b.stub)
}
export function curve(from, to, [c, d], aStub, bStub) {
  const a = aStub ?? from,
    b = bStub ?? to
  const pts = aStub ? [from] : [],
    arc = [0]
  function append(pos) {
    if (pts.length) arc.push(arc.at(-1) + meters(pts.at(-1), pos))
    pts.push(pos)
  }
  for (let i = 0; i <= 64; i++) {
    const t = i / 64,
      s = 1 - t
    append(a.map((v, j) => v * s ** 3 + 3 * c[j] * s * s * t + 3 * d[j] * s * t * t + b[j] * t ** 3))
  }
  if (bStub) append(to)
  return { pts, arc, length: arc.at(-1) }
}
export function onCurve({ arc, pts, length }, distance) {
  const x = Math.max(0, Math.min(distance, length))
  let i = 1
  while (arc[i] < x) i++
  const f = (x - arc[i - 1]) / (arc[i] - arc[i - 1] || 1)
  return pts[i - 1].map((p, j) => p + (pts[i][j] - p) * f)
}
// a = 1 m/s². A slower cruise absorbs timetable slack without exceeding vmax.
export function minimum(d, kmh) {
  const v = Math.min(kmh / 3.6, Math.sqrt(d))
  return d / v + v
}
export function motion(d, t) {
  const v = (2 * d) / (t + Math.sqrt(Math.max(0, t * t - 4 * d)))
  return {
    speed: (s) => Math.max(0, Math.min(v, s, t - s)),
    distance: (s) => (s < v ? (s * s) / 2 : s > t - v ? d - (t - s) ** 2 / 2 : v * (s - v / 2)),
    time: (x) =>
      x < (v * v) / 2
        ? Math.sqrt(2 * x)
        : x > d - (v * v) / 2
          ? t - Math.sqrt(2 * Math.max(0, d - x))
          : x / v + v / 2,
  }
}
