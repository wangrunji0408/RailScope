import { metrics } from './metrics.js'
import { platformAreas, faceLayout } from './track-layout.js'
import { createMap, live, prepare } from './map.js'
import { marey } from './marey.js'
const $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)]
const esc = (x) =>
  String(x).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const ico = (x) => '<i data-lucide="' + x + '"></i>',
  icons = () => lucide.createIcons()
const format = (n) => n.toLocaleString('en-US')
const pad = (n) => String(Math.floor(n)).padStart(2, '0')
const clock = (t) => [t / 3600, (t / 60) % 60, t % 60].map(pad).join(':')
const get = async (file) => (await fetch('./data/' + file + '.json')).json()
const map = createMap(openDetail)
let sim,
  time = 29700,
  rate = 1,
  day = 1,
  paused = false,
  last = performance.now(),
  previous = -1,
  runs = [],
  view = 'monitor',
  list = 'runs',
  detail,
  filter = '',
  destroy,
  request = 0,
  visibleSim,
  lineFilter = ''
const catalog = await get('catalog')
const lineName = (id) => esc(sim.byId.get(id).name)
const off = () => {
  detail = null
  $('#summary').hidden = false
  $('#detail').hidden = true
}
$('#scenario').innerHTML = catalog
  .map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>')
  .join('')
$('#scenario').value = catalog.at(-1).id
$('#scenario').onchange = () => load(false)
async function load(first) {
  const id = $('#scenario').value,
    token = ++request
  const data = await get(id + '.sim')
  if (token !== request) return
  sim = data
  prepare(sim)
  off()
  document.documentElement.style.setProperty('--route', sim.patterns[0].color)
  if (!sim.patterns.some((p) => p.line === lineFilter)) lineFilter = ''
  $('#routeName').innerHTML =
    '<option value="">' +
    (sim.stations[0]?.name === '苹果园' ? '北京轨道交通' : '全部线路') +
    '</option>' +
    sim.metrics.map((l) => '<option value="' + esc(l.id) + '">' + esc(l.name) + '</option>').join('')
  $('#routeName').value = lineFilter
  const s = sim.stats
  $('.grid').innerHTML = [
    ['users', '全天运力', format(s.seats), '人次'],
    ['clock-3', '平均通勤', s.commute.toFixed(2), '分钟'],
    ['user-round-check', '实际送达', format(s.completed), '人次'],
    ['timer', '平均候车', s.wait.toFixed(2), '分钟'],
  ]
    .map(
      ([icon, label, num, unit]) =>
        '<div><div class="metric">' +
        ico(icon) +
        label +
        '</div><strong>' +
        num +
        '</strong><small>' +
        unit +
        '</small></div>',
    )
    .join('')
  graph()
  selectLine(first)
  page(view)
  tick(true)
  icons()
}
$('#routeName').onchange = (e) => {
  lineFilter = e.target.value
  off()
  selectLine(false)
  tick(true)
  icons()
}
function selectLine(first) {
  const patterns = sim.patterns.filter((p) => !lineFilter || p.line === lineFilter)
  const idSet = new Set(patterns.flatMap((p) => p.path.map((r) => r.at)))
  const linkSet = new Set(patterns.flatMap((p) => p.path.map((r) => r.link)))
  const stations = Array.from(idSet, (id) => sim.byId.get(id))
  const links = sim.links.filter((l) => linkSet.has(l.id))
  const color = lineFilter ? patterns[0].color : '#2162eb'
  document.documentElement.style.setProperty('--route', color)
  visibleSim = { ...sim, stations, links, patterns, network: !lineFilter && sim.metrics.length > 1 }
  $('#badge').textContent = lineFilter || 'M'
  $('#length').textContent = (links.reduce((sum, l) => sum + l.length, 0) / 1000).toFixed(1) + ' km'
  const path = patterns[0].path
  const end = path.findIndex((r, i) => i > 0 && r.link === path[i - 1].link)
  const caption = lineFilter
    ? lineName(path[0].at) + (end < 0 ? ' · 环线' : ico('arrow-left-right') + lineName(path[end].at))
    : sim.metrics.length + ' 条线路 · ' + sim.stations.filter((s) => s.hub).length + ' 座换乘站'
  $('#ends').innerHTML = caption + '<small>' + stations.length + ' 站</small>'
  $('#legend').innerHTML =
    '<span><b class="trainpin">' +
    ico('chevron-right') +
    '</b>普通</span>' +
    (patterns.some((p) => p.kind === '特急')
      ? '<span><b class="trainpin x">' + ico('chevrons-right') + '</b>特急</span>'
      : '') +
    '<span><b class="circle"></b>车站</span><span><b class="circle hub"></b>换乘站</span><span class="detail-key"><b class="platform-key"></b>站台</span><span class="detail-key"><b class="rail-key"></b>轨道</span>'
  const mapped = lineFilter
    ? stations.map((s) => ({
        ...s,
        color,
        allAxes: s.axes,
        axes: s.axes.filter((a) => a.line === lineFilter),
      }))
    : stations
  map.show({ ...visibleSim, stations: mapped }, first)
}
function graph() {
  const v = sim.series.map((b) => b.completed),
    max = Math.max(3, Math.ceil(Math.max(...v) / 3000) * 3000)
  const x = (i) => 31 + (i * 274) / 96,
    y = (v) => 111 - (v / max) * 103
  sim.chartY = v.map(y)
  const pts = v.map((a, i) => x(i + 0.5) + ',' + y(a)).join(' ')
  $('#chart').innerHTML =
    '<svg viewBox="0 0 315 137"><defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="#347afa" stop-opacity=".27"/><stop offset="1" stop-color="#347afa" stop-opacity=".015"/></linearGradient></defs>' +
    [0, 1, 2, 3]
      .map(
        (n) =>
          '<text x="0" y="' +
          (y((n * max) / 3) + 3) +
          '">' +
          (n ? (n * max) / 3000 + 'k' : 0) +
          '</text><path d="M31 ' +
          y((n * max) / 3) +
          'H305" stroke="#dfe6f1" stroke-dasharray="3 3"/>',
      )
      .join('') +
    [0, 6, 12, 18, 24]
      .map((n) => '<text text-anchor="middle" x="' + x(n * 4) + '" y="131">' + pad(n) + ':00</text>')
      .join('') +
    '<polygon fill="url(#fade)" points="31,111 ' +
    pts +
    ' 305,111"/><polyline points="' +
    pts +
    '" stroke="#2e70ef" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2"/><g id="cursor"><path d="M0 6V112" stroke="#2e70ef" stroke-dasharray="3 3"/><circle r="4.4" fill="#2263eb" stroke="white" stroke-width="2"/></g></svg>'
  $('#chart').onmousemove = (e) => {
    const i = Math.max(
      0,
      Math.min(95, Math.floor((((e.offsetX / $('#chart').clientWidth) * 315 - 31) * 96) / 274)),
    )
    $('#chart').title = clock(i * 900).slice(0, 5) + ' 起 15 分钟 · 送达 ' + format(v[i]) + ' 人次'
  }
}
function waiting(s) {
  const history = sim.history[sim.stations.indexOf(s)]
  let i = 0,
    j = history.length
  while (i < j) {
    const m = (i + j) >> 1
    if (history[m][0] <= time) i = m + 1
    else j = m
  }
  return history[i - 1]?.[1] ?? 0
}
function setText(node, value) {
  const text = String(value)
  if (node.textContent !== text) node.textContent = text
}

// Reuse buttons by service/station, including their icons and click targets.
// Only rows entering or leaving the results change the list structure.
const listRows = new Map()
function renderList() {
  setText($('[data-list=runs] span'), runs.length)
  setText($('[data-list=stations] span'), visibleSim.stations.length)
  const container = $('#list')
  const entries = list === 'runs' ? runs : visibleSim.stations
  const visible = new Set()
  let added = false
  for (const entry of entries) {
    const { t, p, express, load, from, to, stopped } = entry
    const key = t || entry
    if (filter) {
      const fields = t ? [t.id, p.kind, sim.byId.get(from).name, sim.byId.get(to).name] : [entry.name]
      if (!fields.some((value) => value.toLowerCase().includes(filter))) continue
    }
    let button = listRows.get(key)
    if (!button) {
      button = document.createElement('button')
      button.className = 'row'
      if (t) {
        const x = express ? ' x' : ''
        button.dataset.trip = t.id
        button.style.setProperty('--route', p.color)
        button.innerHTML =
          '<span class="tile' +
          x +
          '">' +
          ico('train-front') +
          '</span><div><div class="pair"><b>' +
          esc(t.id) +
          '</b><span class="tag' +
          x +
          '">' +
          esc(p.kind) +
          '</span></div><small></small></div><div class="load' +
          x +
          '"><span></span><div><b></b></div></div>'
        added = true
      } else {
        button.dataset.station = entry.id
        button.innerHTML =
          '<b class="circle"></b>' + esc(entry.name) + '<small style="margin-left:auto"></small>'
      }
      listRows.set(key, button)
    }
    visible.add(key)
    if (t) {
      const percent = Math.round(load / 25)
      const status =
        entry.i === p.path.length - 1 ? ' · 终到收车' : stopped ? ' · 停靠中' : ' → ' + sim.byId.get(to).name
      setText(button.querySelector('small'), sim.byId.get(from).name + status)
      const label = button.querySelector('.load span')
      if (label.textContent !== percent + '%') {
        label.textContent = percent + '%'
        button.querySelector('.load b').style.width = percent + '%'
      }
    } else {
      setText(button.querySelector('small'), '候车 ' + waiting(entry) + ' / ' + entry.capacity)
    }
  }
  for (const [key, button] of listRows)
    if (!visible.has(key)) {
      button.remove()
      listRows.delete(key)
    }
  if (!visible.size) {
    if (!container.firstChild) container.innerHTML = '<p class="empty">暂无匹配记录</p>'
    return
  }
  container.querySelector('.empty')?.remove()
  let next = container.firstChild
  for (const key of visible) {
    const button = listRows.get(key)
    if (next !== button) container.insertBefore(button, next)
    next = button.nextSibling
  }
  if (added) icons()
}

function openDetail(type, id, clickedPos) {
  if (view !== 'monitor') {
    location.hash = 'monitor'
    page('monitor')
  }
  if (
    lineFilter &&
    type === 'train' &&
    sim.patterns[sim.trips.find((t) => t.id === id).pattern].line !== lineFilter
  ) {
    lineFilter = $('#routeName').value = ''
    selectLine(false)
  }
  detail = { type, id }
  $('#summary').hidden = true
  const root = $('#detail')
  root.hidden = false
  root.scrollTop = 0
  let coord = clickedPos
  if (type === 'station' && !coord) {
    const s = sim.byId.get(id)
    const axes = s.axes.filter((a) => !lineFilter || a.line === lineFilter)
    coord = [0, 1].map((j) => axes.reduce((sum, a) => sum + (a.pos ?? s.pos)[j], 0) / axes.length)
  } else if (type === 'train') coord = runs.find((r) => r.t.id === id)?.pos
  if (coord) map.focus(coord, type === 'station')
  const header =
    '<h2><button id="back">' + ico('arrow-left') + (type === 'station' ? lineName(id) : esc(id)) + '</button>'
  if (type === 'train') {
    const t = sim.trips.find((t) => t.id === id),
      p = sim.patterns[t.pattern]
    root.innerHTML =
      header +
      '<span class="tag ' +
      (p.kind === '特急' ? 'x' : '') +
      '">' +
      esc(p.kind) +
      '</span></h2>' +
      '<section><div class="spaced"></div></section><section><h3>班次时刻</h3><div class="stop muted"><span>车站</span><span>月台</span><span>到达</span><span>发车</span></div>' +
      p.path
        .map(
          (a, i) =>
            '<div class="stop ' +
            (a.pass ? 'pass' : '') +
            '"><span>' +
            lineName(a.at) +
            '</span><span>' +
            esc(a.p) +
            '</span><span>' +
            clock(t.clock[i][0]) +
            '</span><span>' +
            (a.pass ? '通过' : clock(t.clock[i][1])) +
            '</span></div>',
        )
        .join('') +
      '</section>'
    const rows = root.querySelectorAll('.stop:not(.muted)')
    const status = root.querySelector('.spaced')
    let current, previousStatus
    detail.update = () => {
      const r = runs.find((r) => r.t === t)
      if (current !== r?.i) {
        rows[current]?.classList.remove('current')
        current = r?.i
        rows[current]?.classList.add('current')
      }
      const html = r
        ? r.i === p.path.length - 1
          ? lineName(r.from) + ' · 终到收车，' + clock(t.clock.at(-1)[1]) + ' 结束'
          : '<b>' + Math.round(r.speed) + ' km/h</b><span>' + format(r.load) + ' / 2,500 人</span>'
        : time < t.clock[0][0]
          ? '尚未发车'
          : '已结束'
      if (previousStatus !== html) {
        status.innerHTML = html
        previousStatus = html
      }
    }
  } else {
    const s = sim.byId.get(id)
    const calls = []
    for (const t of sim.trips) {
      const p = sim.patterns[t.pattern]
      p.path.forEach((a, i) => {
        if (a.at === s.id) calls.push({ t, a, c: t.clock[i], kind: p.kind })
      })
    }
    calls.sort((a, b) => a.c[0] - b.c[0])
    let html = header + '<small></small></h2><section><h3>月台占用</h3>'
    for (const axis of platformAreas(s)) {
      html +=
        '<div class="platform"><p class="muted">' +
        esc(axis.lineName || axis.ends.join(' ↔ ')) +
        ' · ' +
        (axis.parallel
          ? axis.platforms.length === 6
            ? '三岛六线'
            : axis.shared.every((a) => a.layout === 'side')
              ? '侧式四线'
              : '平行四线'
          : axis.shared
            ? '双岛四线'
            : axis.layout === 'side'
              ? '侧式'
              : '岛式') +
        '</p>'
      const isle = '<div class="isle">' + (axis.shared && !axis.parallel ? '同台换乘' : '站台') + '</div>'
      axis.platforms.forEach((p, j) => {
        const side = faceLayout(axis, p) === 'side'
        if (side && j % 2 === 0) html += isle
        const owner = axis.shared?.find((a) => a.platforms.includes(p))
        const prefix = owner ? esc(owner.lineName) + ' · ' : ''
        html +=
          '<div class="track" style="border-color:' +
          esc(owner?.color ?? axis.color) +
          '" data-face="' +
          esc(p) +
          '">' +
          prefix +
          esc(p) +
          ' 号月台 <b></b></div>'
        if (side ? j % 2 === 1 : j % 2 === 0) html += isle
      })
      html += '</div>'
    }
    root.innerHTML = html + '</section><section><h3>后续列车</h3><div class="calls"></div></section>'
    const faces = root.querySelectorAll('.track'),
      queue = root.querySelector('h2 small'),
      upcoming = root.querySelector('.calls')
    let previousCalls
    detail.update = () => {
      setText(queue, waiting(s) + ' / ' + s.capacity + ' 人候车')
      const pending = calls.filter(({ c }) => c[1] + 5 >= time)
      for (const face of faces) {
        const train = pending.find(
          ({ a, c }) =>
            a.p === face.dataset.face && c[0] - (a.pass ? 5 : 2) <= time && c[1] + (a.pass ? 5 : 2) >= time,
        )
        setText(face.querySelector('b'), train ? train.t.id + (train.a.pass ? ' 通过' : ' 停靠') : '空闲')
      }
      const next = pending.slice(0, 14)
      if (
        previousCalls &&
        previousCalls.length === next.length &&
        next.every((c, i) => c === previousCalls[i])
      )
        return
      previousCalls = next
      upcoming.innerHTML = next
        .map(
          ({ t, a, c, kind }) =>
            '<button class="row" style="--route:' +
            sim.patterns[t.pattern].color +
            '" data-trip="' +
            esc(t.id) +
            '">' +
            esc(t.id) +
            '<span class="tag ' +
            (kind === '特急' ? 'x' : '') +
            '">' +
            (a.pass ? '通过' : esc(kind)) +
            '</span>' +
            esc(a.p) +
            ' 台 <small>' +
            clock(c[0]) +
            '</small></button>',
        )
        .join('')
    }
  }
  icons()
  tick(true)
  if (innerWidth <= 780) root.scrollIntoView({ behavior: 'smooth' })
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('button')
  if (!el) return
  if (el.id === 'back') {
    off()
    tick(true)
  }
  if (el.dataset.trip) openDetail('train', el.dataset.trip)
  if (el.dataset.station) openDetail('station', el.dataset.station)
  if (el.dataset.view) {
    location.hash = el.dataset.view
    page(el.dataset.view)
  }
  if (el.dataset.list) {
    list = el.dataset.list
    filter = ''
    $('#filter').value = ''
    all('[data-list]').forEach((b) => b.classList.toggle('active', b === el))
    renderList()
  }
})
$('#search').onclick = () => {
  const f = $('#filter')
  f.hidden = !f.hidden
  if (!f.hidden) f.focus()
  else {
    f.value = filter = ''
    renderList()
  }
}
$('#filter').oninput = (e) => {
  filter = e.target.value.toLowerCase()
  renderList()
}
$('#rates').innerHTML = [1, 10, 100, 1000]
  .map((n) => '<button class="' + (n === 1 ? 'active' : '') + '">' + n + '×</button>')
  .join('')
all('#rates button').forEach(
  (b) =>
    (b.onclick = () => {
      rate = parseInt(b.textContent)
      all('#rates button').forEach((x) => x.classList.toggle('active', b === x))
      if (paused) $('#pause').click()
    }),
)
$('#ticks').innerHTML = Array.from({ length: 9 }, (_, i) => '<span>' + pad(i * 3) + ':00</span>').join('')
$('#pause').onclick = () => {
  last = performance.now()
  paused = !paused
  document.body.classList.toggle('paused', paused)
  $('#pause').innerHTML = ico(paused ? 'play' : 'pause')
  icons()
  $('.status span').textContent = paused ? '模拟已暂停' : '模拟运行中'
}
$('#seek').oninput = (e) => {
  time = +e.target.value
  tick(true)
}
function tick(force) {
  if (!sim || view !== 'monitor') return
  runs = live(sim, time)
    .filter((r) => !lineFilter || r.p.line === lineFilter)
    .sort((a, b) => Number(b.express) - Number(a.express) || a.t.id.localeCompare(b.t.id))
  map.draw(runs, detail?.type === 'train' ? detail.id : undefined)
  if (!force && previous === Math.floor(time)) return
  previous = Math.floor(time)
  setText($('#day'), '第 ' + day + ' 天')
  $('#clock').textContent = clock(time)
  $('#seek').value = Math.floor(time)
  $('#seek').style.setProperty('--pc', time / 864 + '%')
  const c = $('#cursor')
  c.setAttribute('transform', 'translate(' + (31 + (274 * time) / 86400) + ' 0)')
  c.querySelector('circle').setAttribute('cy', sim.chartY[Math.floor(time / 900)])
  if (detail) detail.update()
  else renderList()
}
function frame(now) {
  // Advance by elapsed wall time, not a fixed step. Never skip a display
  // refresh just because the previous frame was slightly early.
  const elapsed = Math.max(0, now - last)
  last = now
  if (!paused) {
    time += (rate * elapsed) / 1000
    day += Math.floor(time / 86400)
    time %= 86400
    tick()
  }
  requestAnimationFrame(frame)
}
function page(v) {
  destroy?.()
  destroy = null
  view = v
  all('nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === v))
  const root = $('#page')
  root.hidden = v === 'monitor'
  root.scrollTop = 0
  if (root.hidden) {
    tick(true)
    return
  }
  if (v === 'marey') {
    destroy = marey(root, sim, time, { esc, clock, openDetail, lineFilter })
    return
  }
  if (v === 'metrics') metrics(root, sim, { esc, format })
}
function fromHash() {
  const hash = location.hash.slice(1)
  const key = hash === 'schedule' ? 'marey' : hash === 'compare' ? 'metrics' : hash
  return all('[data-view]').some((b) => b.dataset.view === key) ? key : 'monitor'
}
view = fromHash()
await load(true)
window.addEventListener('hashchange', () => {
  if (view !== fromHash()) page(fromHash())
})
last = performance.now()
requestAnimationFrame(frame)
