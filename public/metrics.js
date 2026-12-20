export function metrics(root, sim, { esc, format }) {
  const { stats, series } = sim
  const cards = [
    ['全天运力', format(stats.seats), '人次'],
    ['实际送达', format(stats.completed), '人次'],
    ['平均通勤', stats.commute.toFixed(2), '分钟'],
    ['平均候车', stats.wait.toFixed(2), '分钟'],
    ['单程班次', format(stats.departures), '班'],
    ['换乘次数', format(stats.transfers), '次'],
    ['未送达', format(stats.unserved), '人次'],
    ['站满拒入', format(stats.blocked), '人次'],
  ]
  const bins = Array.from({ length: 24 }, (_, i) =>
    series.slice(i * 4, i * 4 + 4).reduce((n, b) => n + b.completed, 0),
  )
  const max = Math.max(1, ...bins)
  const peakFlow = Math.max(1, ...sim.metrics.map((m) => m.boarded))
  const rows = sim.metrics
    .map((m) => {
      const color = sim.patterns.find((p) => p.line === m.id).color
      return (
        '<tr><td><span class="line-dot" style="background:' +
        color +
        '"></span>' +
        esc(m.name) +
        '</td>' +
        [m.departures - m.fast, m.fast, m.departures, format(m.departures * 2500), format(m.boarded)]
          .map((v) => '<td>' + v + '</td>')
          .join('') +
        '<td class="flow-cell"><div class="flow-bar" aria-hidden="true"><i style="width:' +
        (100 * m.boarded) / peakFlow +
        '%;background:' +
        color +
        '"></i></div></td><td>' +
        (m.peak / 25).toFixed(1) +
        '%</td></tr>'
      )
    })
    .join('')
  root.innerHTML =
    '<div class="title"><h1>指标统计</h1><span>' +
    esc(sim.name) +
    ' · 全日模拟</span></div>' +
    '<div class="sheet totals">' +
    cards
      .map(
        ([label, num, unit]) =>
          '<div><span>' + label + '</span><strong>' + num + '</strong> <small>' + unit + '</small></div>',
      )
      .join('') +
    '</div>' +
    '<div class="sheet"><h2>每小时送达 <small>人次 / 小时</small></h2><svg viewBox="0 0 1040 172" style="width:100%">' +
    [0, 0.25, 0.5, 0.75, 1]
      .map(
        (r) =>
          '<text x="0" y="' +
          (145 - 130 * r) +
          '" fill="#8493a7" font-size="12">' +
          format(Math.round(max * r)) +
          '</text><path d="M60 ' +
          (141 - 130 * r) +
          'h970" stroke="#e7edf5"/>',
      )
      .join('') +
    bins
      .map(
        (value, i) =>
          '<rect x="' +
          (70 + i * 40) +
          '" y="' +
          (141 - (130 * value) / max) +
          '" width="26" height="' +
          (130 * value) / max +
          '" rx="3" fill="#2866ed"><title>' +
          i +
          ' 时 · ' +
          format(value) +
          ' 人次</title></rect><text text-anchor="middle" x="' +
          (83 + i * 40) +
          '" y="164" font-size="12" fill="#677b94">' +
          String(i).padStart(2, '0') +
          '</text>',
      )
      .join('') +
    '</svg></div>' +
    '<div class="sheet"><h2>分线路统计 <small>' +
    sim.metrics.length +
    ' 条线路 · ' +
    sim.stations.length +
    ' 站</small></h2><table><thead><tr>' +
    ['线路', '普通', '特急', '单程班次', '全天运力', '实际客流', '实际客流对比', '最高满载率']
      .map((s) => '<th>' + s + '</th>')
      .join('') +
    '</tr></thead><tbody>' +
    rows +
    '</tbody></table><p class="note">全天运力 = 单程班次 × 2,500 人。实际客流按各线乘车人次统计，换乘后再次计入，送达只统计一次。平均通勤按已送达乘客计算，包含候车、换乘与车内时间。客流为合成需求，非实测数据。</p></div>'
}
