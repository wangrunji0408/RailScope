import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname } from 'node:path'
if (!existsSync('public/data/catalog.json')) await import('./cli.js')
const vendors = {
  '/leaflet.css': 'node_modules/leaflet/dist/leaflet.css',
  '/leaflet.js': 'node_modules/leaflet/dist/leaflet.js',
  '/icons.js': 'node_modules/lucide/dist/umd/lucide.min.js',
}
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}
const port = Number(process.env.PORT || 5173)
http
  .createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname
      const path = pathname === '/' ? '/index.html' : pathname
      if (!/^\/[\w./-]+$/.test(path) || path.includes('..') || !mime[extname(path)]) throw Error()
      const bytes = await readFile(vendors[path] ?? 'public' + path)
      res.writeHead(200, {
        'Content-Type': mime[extname(path)] + '; charset=UTF-8',
        'Cache-Control': 'no-cache',
      })
      res.end(bytes)
    } catch {
      res.writeHead(404)
      res.end('Not found')
    }
  })
  .listen(port, '127.0.0.1', () => console.log('RailScope http://127.0.0.1:' + port))
