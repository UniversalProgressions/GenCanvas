import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { normalizeTag } from '@gencanvas/shared'
import { sqlite } from '../db/client'
import { parseCsv } from './csv'

const DANBOORU = new Set([0, 1, 3, 4, 5])
const E621 = new Set([7, 8, 9, 10, 11, 12, 14, 15])

type Source = 'danbooru' | 'e621'

interface Canonical {
  name: string
  source: Source
  category: number
  postCount: number
}

interface AliasCandidate {
  alias: string
  tag: string
}

export interface VocabularyImportOptions {
  sourceUrl?: string
  commitSha?: string | null
  license?: string
}

export interface VocabularyImportSummary {
  importId: string
  file: string
  tags: number
  aliases: number
  danbooru: number
  e621: number
  skipped: number
}

function sourceFor(category: number): Source | undefined {
  if (DANBOORU.has(category)) return 'danbooru'
  if (E621.has(category)) return 'e621'
  return undefined
}

function better(
  candidate: Canonical,
  current: Canonical | undefined,
): boolean {
  if (!current) return true
  if (candidate.postCount !== current.postCount) return candidate.postCount > current.postCount
  if (candidate.source !== current.source) return candidate.source === 'danbooru'
  return candidate.name < current.name
}

function ensureSchema(): void {
  const table = sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'vocabulary_tags'")
    .get()
  if (!table) {
    throw new Error('vocabulary tables are missing; run `bun run db:migrate` first')
  }
}

/**
 * Import the merged Danbooru+e621 autocomplete file.
 *
 * Canonical tags are collected first, then aliases are chosen by the documented priority:
 * exact canonical wins; higher post count; Danbooru before e621; lexicographic. Alias rows are
 * replaced atomically; tags absent from the new snapshot are marked inactive, never deleted.
 */
export function importVocabulary(
  file: string,
  options: VocabularyImportOptions = {},
): VocabularyImportSummary {
  ensureSchema()
  const text = readFileSync(file, 'utf8')
  const canonical = new Map<string, Canonical>()
  const aliasCandidates: AliasCandidate[] = []
  let skipped = 0

  parseCsv(text, (row) => {
    if (row.length !== 4) {
      skipped += 1
      return
    }
    const [rawTag, rawCategory, rawPostCount, rawAliases] = row as [
      string,
      string,
      string,
      string,
    ]
    const category = Number(rawCategory)
    const source = sourceFor(category)
    if (source === undefined) {
      skipped += 1
      return
    }
    const tag = normalizeTag(rawTag)
    if (tag.length === 0) {
      skipped += 1
      return
    }
    const postCount = Number.isFinite(Number(rawPostCount)) ? Number(rawPostCount) : 0
    const candidate: Canonical = { name: tag, source, category, postCount }
    if (better(candidate, canonical.get(tag))) canonical.set(tag, candidate)

    for (const aliasText of rawAliases.split(',')) {
      const alias = normalizeTag(aliasText)
      if (alias.length > 0) aliasCandidates.push({ alias, tag })
    }
  })

  const aliasBest = new Map<string, Canonical>()
  for (const candidate of aliasCandidates) {
    if (candidate.alias === candidate.tag) continue
    const target = canonical.get(candidate.tag)
    if (!target) continue
    if (better(target, aliasBest.get(candidate.alias))) {
      aliasBest.set(candidate.alias, target)
    }
  }

  // An alias that is itself a canonical tag is not an alias: the exact tag wins.
  for (const alias of [...aliasBest.keys()]) {
    if (canonical.has(alias)) aliasBest.delete(alias)
  }

  const importId = crypto.randomUUID()
  const tags = [...canonical.values()]
  const aliases = [...aliasBest.entries()]
  const danbooru = tags.filter((tag) => tag.source === 'danbooru').length
  const e621 = tags.length - danbooru
  const sourceUrl =
    options.sourceUrl ??
    'https://github.com/DraconicDragon/dbr-e621-lists-archive/tree/main/tag-lists/danbooru_e621_merged'
  const license = options.license ?? 'Unlicense'

  const insertImport = sqlite.prepare(`
    INSERT INTO vocabulary_imports
      (id, source_url, file, commit_sha, license, imported_at, tag_count, alias_count, danbooru_count, e621_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const resetActive = sqlite.prepare('UPDATE vocabulary_tags SET active = 0')
  const upsertTag = sqlite.prepare(`
    INSERT INTO vocabulary_tags (name, source, category, post_count, active, import_id)
    VALUES (?, ?, ?, ?, 1, ?)
    ON CONFLICT(name) DO UPDATE SET
      source = excluded.source,
      category = excluded.category,
      post_count = excluded.post_count,
      active = 1,
      import_id = excluded.import_id
  `)
  const clearAliases = sqlite.prepare('DELETE FROM tag_aliases')
  const insertAlias = sqlite.prepare(
    'INSERT INTO tag_aliases (alias, tag, import_id) VALUES (?, ?, ?)',
  )

  sqlite.transaction(() => {
    insertImport.run(
      importId,
      sourceUrl,
      basename(file),
      options.commitSha ?? null,
      license,
      Date.now(),
      tags.length,
      aliases.length,
      danbooru,
      e621,
    )
    resetActive.run()
    clearAliases.run()
    for (const tag of tags) {
      upsertTag.run(tag.name, tag.source, tag.category, tag.postCount, importId)
    }
    for (const [alias, target] of aliases) {
      insertAlias.run(alias, target.name, importId)
    }
  })()

  return {
    importId,
    file,
    tags: tags.length,
    aliases: aliases.length,
    danbooru,
    e621,
    skipped,
  }
}
