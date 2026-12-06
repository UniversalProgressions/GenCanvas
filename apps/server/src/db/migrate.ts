import { Database } from 'bun:sqlite'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/**
 * Apply the generated Drizzle SQL with Bun's own SQLite driver.
 *
 * Drizzle Kit can generate the migrations without a database driver, but its `migrate` command
 * insists on better-sqlite3/libsql. The runtime is `bun:sqlite`, so this small runner keeps one
 * driver and no native addon. It records applied files in `_sdtoolbox_migrations`.
 */
const path =
  process.env.DATABASE_PATH ??
  resolve(import.meta.dir, '../../../../data/sdtoolbox.sqlite')
mkdirSync(dirname(path), { recursive: true })

const sqlite = new Database(path)
sqlite.exec('PRAGMA journal_mode = WAL;')
sqlite.exec('PRAGMA foreign_keys = ON;')
sqlite.exec('PRAGMA busy_timeout = 5000;')
sqlite.exec('PRAGMA synchronous = NORMAL;')

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS _sdtoolbox_migrations (
    name TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  ) STRICT;
`)

// A real database gets a project snapshot before the schema moves. The first migration has no
// projects table yet, so it is skipped; the CLI itself is the failure boundary.
const existingProjects = sqlite
  .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'projects'")
  .get()
if (existingProjects && process.env.SKIP_PRE_EXPORT !== '1') {
  await import('../backup/export-cli')
}

const dir = resolve(import.meta.dir, '../../drizzle')
const files = readdirSync(dir)
  .filter((file) => file.endsWith('.sql'))
  .sort()

const applied = new Set(
  sqlite
    .query('SELECT name FROM _sdtoolbox_migrations')
    .all()
    .map((row) => (row as { name: string }).name),
)

for (const file of files) {
  if (applied.has(file)) continue

  const sql = readFileSync(join(dir, file), 'utf8')
  const statements = sql
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter(Boolean)

  sqlite.transaction(() => {
    for (const statement of statements) sqlite.exec(statement)
    sqlite
      .query('INSERT INTO _sdtoolbox_migrations (name, applied_at) VALUES (?, ?)')
      .run(file, Date.now())
  })()

  console.log(`applied ${file}`)
}

sqlite.close()
console.log(`database ready: ${path}`)
