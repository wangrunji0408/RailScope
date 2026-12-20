// Population tiles use the same Web Mercator grid as the map. Their native
// resolution is independent of the visible routes and the simulation clock.
export function populationLayer(redraw, status) {
  const cache = new Map()
  let index, loading, frame
  function refresh() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        redraw()
      })
  }
  function failure() {
    status.textContent = '人口数据加载失败'
  }
  function tile(key) {
    if (!index.has(key)) return
    const cached = cache.get(key)
    if (cached) {
      cache.delete(key)
      cache.set(key, cached)
      return cached
    }
    const img = new Image()
    cache.set(key, img)
    if (cache.size > 24) cache.delete(cache.keys().next().value)
    img.onload = refresh
    img.onerror = failure
    img.src = './data/population/' + key + '.png'
    return img
  }
  return (ctx, origin, world, w, h) => {
    if (!index) {
      if (!loading) {
        status.textContent = '正在加载人口数据…'
        loading = fetch('./data/population/index.json')
          .then((r) => r.json())
          .then((data) => {
            index = new Set(data)
            status.textContent = ''
            refresh()
          })
          .catch(failure)
      }
      return
    }
    const z = world >= 32768 ? 5 : world >= 8192 ? 3 : 1
    const n = 2 ** z,
      size = world / n
    for (let y = Math.max(0, Math.floor(origin.y / size)); y < Math.min(n, (origin.y + h) / size); y++) {
      for (let x = Math.floor(origin.x / size); x < (origin.x + w) / size; x++) {
        const img = tile([z, ((x % n) + n) % n, y].join('-'))
        if (!img?.naturalWidth) continue
        const left = x * size - origin.x,
          top = y * size - origin.y
        ctx.drawImage(img, left, top, size, size)
      }
    }
  }
}
