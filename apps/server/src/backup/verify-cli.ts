import { backupDirectory } from './snapshot'
import { verifyBackups } from './verify'

function usage(): never {
  console.error(`Usage:
  bun run project:verify [--dir <backups/projects>] [--assets <assets-dir>] [--hash]

Checks the latest snapshot of each project: envelope/document shape, referenced
project assets, asset bytes, sizes, and link targets within the backup set.`)
  process.exit(2)
}

const args = Bun.argv.slice(2)
let dir = backupDirectory()
let assetDir: string | undefined
let hash = false

for (let index = 0; index < args.length; index += 1) {
  const arg = args[index]
  if (arg === '--dir') {
    const value = args[++index]
    if (value === undefined) usage()
    dir = value
  } else if (arg === '--assets') {
    const value = args[++index]
    if (value === undefined) usage()
    assetDir = value
  } else if (arg === '--hash') {
    hash = true
  } else if (arg === '--help' || arg === '-h') {
    usage()
  } else {
    usage()
  }
}

try {
  const report = verifyBackups({ dir, hash, ...(assetDir === undefined ? {} : { assetDir }) })
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exitCode = 1
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
