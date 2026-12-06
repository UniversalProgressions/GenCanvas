import { restoreAll, restoreEnvelope } from './restore'

function usage(): never {
  console.error(`Usage:
  bun run project:restore --file <snapshot.json> [--dry-run] [--new-id] [--force]
  bun run project:restore --dir <backups/projects> [--dry-run] [--force]`)
  process.exit(2)
}

const args = Bun.argv.slice(2)
let file: string | undefined
let dir: string | undefined
let dryRun = false
let newId = false
let force = false

for (let index = 0; index < args.length; index += 1) {
  const arg = args[index]
  if (arg === '--file') file = args[++index]
  else if (arg === '--dir') dir = args[++index]
  else if (arg === '--dry-run') dryRun = true
  else if (arg === '--new-id') newId = true
  else if (arg === '--force') force = true
  else usage()
}

if ((file === undefined) === (dir === undefined)) usage()

const options = { dryRun, newId, force }

try {
  if (dir !== undefined) {
    const results = restoreAll(dir, options)
    console.log(JSON.stringify({ restored: results.length, results }, null, 2))
  } else {
    const result = restoreEnvelope(file!, options)
    console.log(JSON.stringify(result, null, 2))
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
