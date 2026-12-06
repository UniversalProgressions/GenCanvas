import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import * as schema from './schema'

const path =
  process.env.DATABASE_PATH ??
  resolve(import.meta.dir, '../../../../data/sdtoolbox.sqlite')

mkdirSync(dirname(path), { recursive: true })

export const sqlite = new Database(path)
sqlite.exec('PRAGMA journal_mode = WAL;')
sqlite.exec('PRAGMA foreign_keys = ON;')
sqlite.exec('PRAGMA busy_timeout = 5000;')
sqlite.exec('PRAGMA synchronous = NORMAL;')

export const db = drizzle(sqlite, { schema })
export { schema }
export type Db = typeof db
