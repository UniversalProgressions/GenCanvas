import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve, sep } from 'node:path'

interface SizeSummary {
  files: number
  bytes: number
}

function usage(): never {
  console.error(`Usage:
  bun run backup:external --to <destination-folder> [--no-verify]

Copies a consistent SQLite snapshot plus data/assets/ and backups/projects/ into
<destination>/sdtoolbox-<timestamp>/. The SQLite copy uses VACUUM INTO, so WAL
and uncheckpointed writes are included. Verification is on by default.`)
  process.exit(2)
}

function walkSummary(dir: string): SizeSummary {
  if (!existsSync(dir)) return { files: 0, bytes: 0 }
  let files = 0
  let bytes = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      const child = walkSummary(path)
      files += child.files
      bytes += child.bytes
    } else if (entry.isFile()) {
      files += 1
      bytes += statSync(path).size
    }
  }
  return { files, bytes }
}

function safeDestination(destination: string, sources: string[]): void {
  for (const source of sources) {
    const from = resolve(source)
    const to = resolve(destination)
    if (to === from || to.startsWith(`${from}${sep}`)) {
      throw new Error(`destination must not be inside source ${from}`)
    }
  }
}

const args = Bun.argv.slice(2)
let target: string | undefined
let verify = true
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index]
  if (arg === '--to') target = args[++index]
  else if (arg === '--no-verify') verify = false
  else if (arg === '--help' || arg === '-h') usage()
  else usage()
}
if (target === undefined) usage()

const root = resolve(import.meta.dir, '..')
const dbPath = resolve(process.env.DATABASE_PATH ?? join(root, 'data/sdtoolbox.sqlite'))
const assetDir = resolve(process.env.ASSET_DIR ?? join(root, 'data/assets'))
const backupDir = resolve(process.env.BACKUP_DIR ?? join(root, 'backups/projects'))
if (!existsSync(dbPath)) throw new Error(`database does not exist: ${dbPath}`)

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const destination = resolve(target, `sdtoolbox-${stamp}`)
if (existsSync(destination)) throw new Error(`destination already exists: ${destination}`)
safeDestination(destination, [assetDir, backupDir, join(root, 'data'), join(root, 'backups')])
mkdirSync(destination, { recursive: true })

const copiedDb = join(destination, 'sdtoolbox.sqlite')
const source = new Database(dbPath)
try {
  source.exec(`PRAGMA busy_timeout = 5000; VACUUM INTO '${copiedDb.replaceAll("'", "''")}'`)
} finally {
  source.close()
}

const copiedAssets = join(destination, 'assets')
const copiedProjects = join(destination, 'projects')
if (existsSync(assetDir)) cpSync(assetDir, copiedAssets, { recursive: true })
else mkdirSync(copiedAssets, { recursive: true })
if (existsSync(backupDir)) cpSync(backupDir, copiedProjects, { recursive: true })
else mkdirSync(copiedProjects, { recursive: true })

const dbBytes = readFileSync(copiedDb)
const manifest = {
  format: 'sdtoolbox-external-backup',
  version: 1,
  createdAt: new Date().toISOString(),
  source: { root, dbPath, assetDir, backupDir },
  destination,
  database: {
    file: 'sdtoolbox.sqlite',
    sha256: createHash('sha256').update(dbBytes).digest('hex'),
    bytes: dbBytes.byteLength,
  },
  assets: walkSummary(copiedAssets),
  projects: walkSummary(copiedProjects),
  verify,
}
writeFileSync(join(destination, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)

if (verify) {
  const result = Bun.spawnSync(
    [
      process.execPath,
      'run',
      'src/backup/verify-cli.ts',
      '--dir',
      copiedProjects,
      '--assets',
      copiedAssets,
      '--hash',
    ],
    {
      cwd: join(root, 'apps/server'),
      env: {
        ...process.env,
        DATABASE_PATH: copiedDb,
        ASSET_DIR: copiedAssets,
        BACKUP_DIR: copiedProjects,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  if (result.exitCode !== 0) {
    console.error(result.stderr.toString())
    console.error(result.stdout.toString())
    throw new Error(`backup verification failed with exit code ${result.exitCode}`)
  }
  console.log(result.stdout.toString())
}

console.log(JSON.stringify({
  destination,
  database: manifest.database,
  assets: manifest.assets,
  projects: manifest.projects,
  verified: verify,
}, null, 2))
