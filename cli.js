import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { simulate } from './demand.js'
import { compile } from './engine.js'
const args = process.argv.slice(2)
const files = args.filter((x) => !x.startsWith('--'))
const catalog = []
for (const file of files.length ? files : ['plans/base.json', 'plans/mixed.json']) {
  const id = basename(file, '.json')
  if (!/^[\w-]+$/.test(id)) throw Error('Use a filename with letters, numbers, _ or -')
  const plan = JSON.parse(readFileSync(file))
  if (args.includes('--check')) {
    compile(plan)
    console.log(id, 'OK')
    continue
  }
  const sim = simulate(plan)
  const { name, stats } = sim
  console.log(JSON.stringify({ id, name, ...stats }))
  if (!args.includes('--score')) {
    writeFileSync('public/data/' + id + '.sim.json', JSON.stringify(sim))
    catalog.push({
      id,
      name,
      stats,
      tracks: Math.max(...sim.links.map((l) => l.tracks)),
      trips: sim.trips.length,
      lines: plan.lines.map((l) => l.name),
    })
  }
}
if (catalog.length) writeFileSync('public/data/catalog.json', JSON.stringify(catalog, null, 2))
