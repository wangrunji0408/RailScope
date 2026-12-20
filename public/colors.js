// Beijing Metro palette. The short key can be used as a line ID or colorKey.
export const palette = {
  1: '#A4343A',
  八: '#A4343A',
  2: '#004B87',
  3: '#D90627',
  4: '#008C95',
  大: '#008C95',
  5: '#AA0061',
  6: '#B58500',
  7: '#FFC56E',
  8: '#009B77',
  9: '#97D700',
  10: '#0092BC',
  11: '#FF8674',
  12: '#9C4F01',
  13: '#F4DA40',
  14: '#CA9A8E',
  15: '#653279',
  16: '#6BA539',
  17: '#00ABAB',
  18: '#685BC7',
  19: '#D3A3C9',
  20: '#666666',
  22: '#F4C1CA',
  亦: '#D0006F',
  25: '#D86018',
  房: '#D86018',
  燕: '#D86018',
  S1: '#A45A2A',
  昌: '#D986BA',
  28: '#476205',
  西: '#D22630',
  首机: '#A192B2',
  大机: '#0049A5',
  101: '#666666',
  亦庄T1: '#D22630',
}
const aliases = {
  八通: '八',
  大兴: '大',
  亦庄: '亦',
  房山: '房',
  燕房: '燕',
  昌平: '昌',
  西郊: '西',
  首都机场: '首机',
  大兴机场: '大机',
  M101: '101',
}
const chars = { 鐵: '铁', 號: '号', 線: '线', 興: '兴', 莊: '庄', 機: '机', 場: '场', 顏: '颜' }
export function lineColor(key) {
  const token = String(key)
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[鐵號線興莊機場顏]/g, (c) => chars[c])
    .replace(/\s/g, '')
    .replace(/^\{\{北京地铁颜色\|/, '')
    .replace(/\}\}$/, '')
    .replace(/^北京地铁/, '')
    .split(/[·/]/)[0]
    .replace(/号?线$/, '')
  return palette[aliases[token] ?? token] ?? '#526582'
}
