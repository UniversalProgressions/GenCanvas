import { resolve } from 'node:path'
import { importAtlasProjects } from './atlas'

function usage(): never {
  console.error(`Usage:
  bun run project:import --root <folder> [--collection "A/B"] [--write] [--force] [--limit N]

Default is a dry run. --write creates projects and uploads their assets. Duplicate Atlas project
names are skipped unless --force is passed.`)
  process.exit(2)
}

const args = Bun.argv.slice(2)
let root: string | undefined
let collection: string | undefined
let write = false
let force = false
let limit: number | undefined

for (let index = 0; index < args.length; index += 1) {
  const arg = args[index]
  if (arg === '--root') root = args[++index]
  else if (arg === '--collection') collection = args[++index]
  else if (arg === '--write') write = true
  else if (arg === '--force') force = true
  else if (arg === '--limit') {
    const value = Number(args[++index])
    if (!Number.isInteger(value) || value < 1) usage()
    limit = value
  } else if (arg === '--help' || arg === '-h') usage()
  else usage()
}

if (root === undefined) usage()

try {
  const report = await importAtlasProjects({
    root: resolve(root),
    collectionPath:
      collection === undefined
        ? []
        : collection.split('/').map((part) => part.trim()).filter(Boolean),
    write,
    force,
    ...(limit === undefined ? {} : { limit }),
  })
  console.log(JSON.stringify(report, null, 2))
  if (report.errors > 0) process.exitCode = 1
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
