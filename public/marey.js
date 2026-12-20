import { motion } from './motion.js'

export function marey(root, sim, time, { esc, clock, openDetail, lineFilter }) {
  const lines = [...new Set(sim.patterns.map((p) => p.line))]
  const $ = (s) => root.querySelector(s)
  root.innerHTML =
    '<div class="title"><h1>时刻表</h1><div class="pair"><select aria-label="线路">' +
    lines
      .map(
        (id, i) =>
          '<option value="' + i + '">' + esc(sim.patterns.find((p) => p.line === id).name) + '</option>',
      )
      .join('') +
    '</select>' +
    [30, 60, 120, 240, 1440]
      .map(
        (m) =>
          '<button data-window="' +
          m +
          '">' +
          (m === 1440 ? '全天' : m < 60 ? m + ' 分钟' : m / 60 + ' 小时') +
          '</button>',
      )
      .join('') +
    '</div></div>' +
    '<div class="dispatch"><div class="sheet marey"><div class="spaced"><div class="pair"><b style="color:var(--route)">━ 普通</b><b style="color:var(--route)">┅ 特急</b><span class="muted">点选车次查看逐站时刻</span></div><div id="chosen"></div></div><canvas></canvas><div class="tip" hidden></div><div class="timebar"><small>00:00</small><input aria-label="平移时间轴" type="range" min="0" step="1"><small>24:00</small></div></div><div class="sheet timetable"></div></div>'
  const canvas = $('canvas'),
    ctx = canvas.getContext('2d'),
    slider = $('input'),
    tip = $('.tip')
  canvas.before($('.timebar'))
  let width,
    height,
    left,
    top = 38,
    bottom,
    span = 3600,
    start = time - span / 2,
    line,
    labels,
    dist,
    max,
    segments,
    selected
  const X = (t) => left + ((t - start) / span) * (width - left - 23)
  const Y = (d) => top + (d / max) * (bottom - top)
  let trips, ring
  function choose(t) {
    selected = t
    tip.hidden = true
    const panel = $('.timetable')
    if (!t) {
      panel.innerHTML =
        '<h2>全天时刻表 <small>' +
        trips.length +
        ' 班</small></h2><table><thead><tr><th>车次</th><th>始发站</th><th>发车</th></tr></thead><tbody>' +
        trips
          .map((trip, i) => {
            const p = sim.patterns[trip.pattern]
            return (
              '<tr class="trow" data-index="' +
              i +
              '"><td><button>' +
              esc(trip.id) +
              '</button> <span class="tag ' +
              (p.kind === '特急' ? 'x' : '') +
              '">' +
              esc(p.kind) +
              '</span></td><td>' +
              esc(sim.byId.get(p.path[0].at).name) +
              '</td><td>' +
              clock(trip.clock[0][1]) +
              '</td></tr>'
            )
          })
          .join('') +
        '</tbody></table>'
      panel.onclick = (e) => {
        const row = e.target.closest('[data-index]')
        if (!row) return
        const trip = trips[+row.dataset.index]
        start = trip.clock[0][1] - span * 0.1
        choose(trip)
      }
    } else {
      const p = sim.patterns[t.pattern]
      panel.onclick = null
      panel.innerHTML =
        '<h2><button class="return">‹ 全部班次</button>' +
        esc(t.id) +
        ' · ' +
        esc(p.kind) +
        '<button class="loc">地图 ↗</button></h2><table><thead><tr><th>站名</th><th>月台</th><th>到达</th><th>发车</th></tr></thead><tbody>' +
        p.path
          .map(
            (r, i) =>
              '<tr class="' +
              (r.pass ? 'muted' : '') +
              '"><td>' +
              esc(sim.byId.get(r.at).name) +
              '</td><td>' +
              esc(r.p) +
              '</td><td>' +
              clock(t.clock[i][0]) +
              '</td><td>' +
              (r.pass ? '通过' : clock(t.clock[i][1])) +
              '</td></tr>',
          )
          .join('') +
        '</tbody></table>'
      $('.return').onclick = () => choose(null)
      $('.loc').onclick = () => openDetail('train', t.id)
    }
    panel.scrollTop = 0
    draw()
  }
  function axis() {
    line = lines[+$('select').value]
    const patterns = sim.patterns.filter((p) => p.line === line)
    root.style.setProperty('--route', patterns[0].color)
    const path = patterns.reduce((a, p) => (p.path.length > a.length ? p.path : a), [])
    dist = new Map()
    labels = []
    max = 0
    for (const [i, r] of path.entries()) {
      if (dist.has(r.at)) break
      if (i) max += sim.rail.get(path[i - 1].link).length
      labels.push({ id: r.at, d: max, name: sim.byId.get(r.at).name })
      dist.set(r.at, max)
    }
    ring = path.at(-2).link !== path[0].link && path.at(-1).at === path[0].at
    if (ring) {
      max += sim.rail.get(path.at(-2).link).length
      labels.push({ ...labels[0], d: max })
    }
    $('.marey .pair b:nth-child(2)').hidden = !patterns.some((p) => p.kind === '特急')
    trips = sim.trips
      .filter((t) => sim.patterns[t.pattern].line === line)
      .sort((a, b) => a.clock[0][1] - b.clock[0][1])
    choose(null)
  }
  function draw() {
    span = Math.min(86400, Math.max(900, span))
    start = Math.round(Math.max(0, Math.min(86400 - span, start)))
    slider.max = 86400 - span
    slider.value = start
    for (const b of root.querySelectorAll('[data-window]'))
      b.classList.toggle('active', Number(b.dataset.window) * 60 === span)
    width = canvas.clientWidth
    height = Math.max(innerHeight - 302, labels.length * 15 + 52)
    canvas.style.height = height + 'px'
    const dpi = window.devicePixelRatio || 1
    canvas.width = width * dpi
    canvas.height = height * dpi
    ctx.scale(dpi, dpi)
    left = width > 600 ? 126 : 82
    bottom = height - 20
    ctx.font = '11px system-ui'
    ctx.textBaseline = 'middle'
    function stroke(x, y, u, v, color) {
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(u, v)
      ctx.strokeStyle = color
      ctx.stroke()
    }
    // Keep the metric axis exact and fan labels out around closely spaced stops.
    const ys = labels.map(({ d }) => Y(d))
    for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + 14)
    ys[ys.length - 1] = bottom
    for (let i = ys.length - 2; i >= 0; i--) ys[i] = Math.min(ys[i], ys[i + 1] - 14)
    for (const [j, { d, name }] of labels.entries()) {
      const y = Y(d)
      ctx.textAlign = 'right'
      ctx.fillStyle = '#304463'
      ctx.fillText(name, left - 17, ys[j])
      stroke(left - 14, ys[j], left, y, '#bac7d8')
      if (left > 100) {
        ctx.textAlign = 'left'
        ctx.fillStyle = '#8291a8'
        ctx.fillText((d / 1000).toFixed(1), 5, ys[j])
      }
      stroke(left, y, width - 23, y, '#e5eaf1')
    }
    ctx.textAlign = 'center'
    ctx.fillStyle = '#637894'
    if (left > 100) ctx.fillText('km', 14, 16)
    const interval =
      [60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600].find(
        (i) => (i * (width - left)) / span >= 55,
      ) ?? 21600
    for (let t = Math.ceil(start / interval) * interval; t <= start + span; t += interval) {
      ctx.fillText(clock(t).slice(0, 5), X(t), 16)
      stroke(X(t), top - 5, X(t), bottom + 5, '#d7e0ec')
    }
    ctx.save()
    ctx.beginPath()
    ctx.rect(left, top - 4, width - left - 23, bottom - top + 8)
    ctx.clip()
    segments = []
    const runs = trips.filter(
      (t) =>
        sim.patterns[t.pattern].line === line && t.clock[0][0] <= start + span && t.clock.at(-1)[1] >= start,
    )
    runs.sort((a, b) => Number(a === selected) - Number(b === selected))
    for (const t of runs) {
      const p = sim.patterns[t.pattern],
        color = p.color,
        express = p.kind === '特急'
      ctx.strokeStyle = color
      ctx.fillStyle = color
      const pointY = (i) =>
        Y(
          ring &&
            ((i === 0 && dist.get(p.path[1].at) > max / 2) ||
              (i === p.path.length - 1 && dist.get(p.path[i - 1].at) > max / 2))
            ? max
            : dist.get(p.path[i].at),
        )
      ctx.setLineDash(express ? [6, 3] : [])
      ctx.lineWidth = selected === t ? 2.8 : span > 14400 ? 0.85 : express ? 2.1 : 1.25
      ctx.globalAlpha = selected && t !== selected ? 0.19 : span > 14400 ? 0.59 : express ? 1 : 0.65
      ctx.beginPath()
      let started = false
      for (let i = 0; i < p.path.length; i++) {
        const r = p.path[i],
          next = p.path[i + 1],
          y = pointY(i),
          [arr, dep] = t.clock[i]
        if (!Number.isFinite(y) || arr > start + span || t.clock[i + 1]?.[0] < start) continue
        const add = (x, y, u, v) => {
          if (!started) {
            ctx.moveTo(x, y)
            started = true
          }
          ctx.lineTo(u, v)
          segments.push({ x, y, u, v, t, i })
        }
        add(X(arr), y, X(dep), y)
        if (!next) continue
        const end = pointY(i + 1),
          endTime = t.clock[i + 1][0]
        if (!Number.isFinite(end)) continue
        if (span > 7200) {
          add(X(dep), y, X(endTime), end)
          continue
        }
        const leg = p.legs.find((l) => l.start <= i && l.end > i)
        const origin = t.clock[leg.start][1]
        const profile = motion(leg.d, t.clock[leg.end][0] - origin)
        let a = X(dep),
          b = y
        for (let j = 1; j <= 8; j++) {
          const s = dep + ((endTime - dep) * j) / 8,
            x = X(s)
          const v = y + ((end - y) * (profile.distance(s - origin) - r.before)) / sim.rail.get(r.link).length
          add(a, b, x, v)
          a = x
          b = v
        }
      }
      ctx.stroke()
      if (t === selected)
        for (const [i, [a, d]] of t.clock.entries()) {
          const y = pointY(i)
          ctx.beginPath()
          ctx.arc(X((a + d) / 2), y, 2.8, 0, 7)
          ctx.fill()
        }
    }
    ctx.restore()
  }
  function pick(e) {
    const x = e.offsetX,
      y = e.offsetY
    if (x < left || x > width - 23) return
    let best = 8,
      found
    for (const s of segments) {
      const dx = s.u - s.x,
        dy = s.v - s.y
      const f = Math.max(0, Math.min(1, ((x - s.x) * dx + (y - s.y) * dy) / (dx * dx + dy * dy || 1)))
      const d = Math.hypot(s.x + f * dx - x, s.y + f * dy - y)
      if (d < best) {
        best = d
        found = s
      }
    }
    return found
  }
  function hover(e) {
    const s = pick(e)
    tip.hidden = !s
    if (!s) return
    const p = sim.patterns[s.t.pattern]
    let i = s.i
    if (
      p.path[i + 1] &&
      Math.abs(e.offsetY - Y(dist.get(p.path[i + 1].at))) < Math.abs(e.offsetY - Y(dist.get(p.path[i].at)))
    )
      i++
    const r = p.path[i],
      [a, d] = s.t.clock[i]
    tip.innerHTML =
      '<b>' +
      esc(s.t.id) +
      ' · ' +
      esc(p.kind) +
      '</b><br>' +
      esc(sim.byId.get(r.at).name) +
      ' · ' +
      esc(r.p) +
      ' 号月台<br>' +
      clock(a) +
      (r.pass ? ' 通过' : ' – ' + clock(d))
    tip.style.left = Math.max(5, Math.min(width - 170, e.offsetX + 30)) + 'px'
    tip.style.top = canvas.offsetTop + e.offsetY + (e.offsetY > height - 100 ? -85 : 15) + 'px'
  }
  canvas.onmousemove = hover
  canvas.onmouseleave = () => (tip.hidden = true)
  canvas.onclick = (e) => {
    const s = pick(e)
    choose(selected === s?.t ? null : s?.t)
  }
  canvas.onwheel = (e) => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const old = span
    span = Math.min(86400, Math.max(900, Math.round(span * (e.deltaY > 0 ? 1.25 : 0.8))))
    start += ((old - span) * (e.offsetX - left)) / (width - left - 23)
    tip.hidden = true
    draw()
  }
  slider.oninput = () => {
    start = +slider.value
    draw()
  }
  for (const b of root.querySelectorAll('[data-window]'))
    b.onclick = () => {
      const center = span === 86400 ? time : start + span / 2
      span = +b.dataset.window * 60
      start = center - span / 2
      draw()
    }
  $('select').selectedIndex = Math.max(0, lines.indexOf(lineFilter))
  $('select').onchange = axis
  axis()
  const ro = new ResizeObserver(() => {
    if (canvas.clientWidth !== width) draw()
  })
  ro.observe(canvas)
  return () => ro.disconnect()
}
