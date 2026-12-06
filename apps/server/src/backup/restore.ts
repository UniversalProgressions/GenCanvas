import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  parseMangaDocument,
  parseRecord,
  type AtlasProjectRecord,
  type MangaDocument,
} from '@gencanvas/shared'
import {
  createProjectAtId,
  ensureCollectionPath,
  findProject,
  getProjectRow,
  replaceAnnotations,
  replaceProjectAssets,
  replaceProjectLinks,
  saveAtlasDocument,
  saveMangaDocument,
  updateProject,
} from '../db/repository'
import { snapshotProject } from './snapshot'
import type { BackupEnvelope } from './snapshot'

export interface RestoreOptions {
  dryRun?: boolean
  newId?: boolean
  force?: boolean
  skipLinks?: boolean
}

export interface RestoreResult {
  projectId: string
  created: boolean
  revision: number
  snapshot?: string
}

function parseEnvelope(path: string): BackupEnvelope {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('snapshot is not a JSON object')
  }
  const envelope = raw as BackupEnvelope
  if (envelope.format !== 'sdtoolbox-project-backup') {
    throw new Error(`unexpected snapshot format: ${String(envelope.format)}`)
  }
  if (envelope.version !== 1) {
    throw new Error(`unsupported snapshot version: ${String(envelope.version)}`)
  }
  if (envelope.project?.kind !== 'atlas' && envelope.project?.kind !== 'manga') {
    throw new Error(`unsupported project kind: ${String(envelope.project?.kind)}`)
  }
  const document =
    envelope.project.kind === 'atlas'
      ? parseRecord(envelope.project.document)
      : parseMangaDocument(envelope.project.document)
  if (!document.ok) {
    throw new Error(`snapshot document is invalid: ${document.code}: ${document.message}`)
  }
  if (!Array.isArray(envelope.annotations)) envelope.annotations = []
  if (!Array.isArray(envelope.links)) envelope.links = []
  if (!Array.isArray(envelope.assets)) envelope.assets = []
  return envelope
}

type ParsedDocument =
  | { kind: 'atlas'; document: AtlasProjectRecord }
  | { kind: 'manga'; document: MangaDocument }

function parseDocument(envelope: BackupEnvelope): ParsedDocument {
  if (envelope.project.kind === 'atlas') {
    const parsed = parseRecord(envelope.project.document)
    if (!parsed.ok) throw new Error(`snapshot document is invalid: ${parsed.code}: ${parsed.message}`)
    return { kind: 'atlas', document: parsed.record }
  }
  const parsed = parseMangaDocument(envelope.project.document)
  if (!parsed.ok) throw new Error(`snapshot document is invalid: ${parsed.code}: ${parsed.message}`)
  return { kind: 'manga', document: parsed.document }
}

export function restoreEnvelope(path: string, options: RestoreOptions = {}): RestoreResult {
  const envelope = parseEnvelope(path)
  const parsed = parseDocument(envelope)

  const existing = findProject(envelope.project.id)
  if (existing && !options.force && existing.revision > envelope.project.revision) {
    throw new Error(
      `project is at revision ${existing.revision}, snapshot is ${envelope.project.revision}; pass --force to restore`,
    )
  }

  if (options.dryRun) {
    return {
      projectId: options.newId ? '(new)' : envelope.project.id,
      created: existing === undefined,
      revision: existing?.revision ?? envelope.project.revision,
    }
  }

  const collectionId = ensureCollectionPath(envelope.project.collectionPath ?? [])
  const id = options.newId ? crypto.randomUUID() : envelope.project.id
  const created = existing === undefined || options.newId === true

  const save = (projectId: string, revision: number) =>
    parsed.kind === 'atlas'
      ? saveAtlasDocument(projectId, parsed.document, revision)
      : saveMangaDocument(projectId, parsed.document, revision)

  if (!created) {
    const current = getProjectRow(id)
    if (current.kind !== envelope.project.kind) {
      throw new Error('existing project has a different kind')
    }
    snapshotProject(id)
    const saved = save(id, current.revision)
    if (parsed.kind === 'atlas') replaceAnnotations(id, envelope.annotations)
    replaceProjectAssets(id, envelope.assets)
    if (!options.skipLinks) replaceProjectLinks(id, envelope.links)
    updateProject(id, { name: envelope.project.name, collectionId })
    return { projectId: id, created: false, revision: saved.revision }
  }

  createProjectAtId({
    id,
    kind: envelope.project.kind,
    name: envelope.project.name,
    collectionId,
  })
  const saved = save(id, 1)
  if (parsed.kind === 'atlas') replaceAnnotations(id, envelope.annotations)
  replaceProjectAssets(id, envelope.assets)
  if (!options.skipLinks) replaceProjectLinks(id, envelope.links)
  return { projectId: id, created: true, revision: saved.revision }
}

export function latestBackup(dir: string): string | undefined {
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .sort()
  const file = files.at(-1)
  return file === undefined ? undefined : join(dir, file)
}

export function restoreAll(dir: string, options: RestoreOptions = {}): RestoreResult[] {
  const projectDirs = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(dir, entry.name))
    .sort()

  const results: RestoreResult[] = []
  const pending: { projectId: string; file: string }[] = []
  for (const projectDir of projectDirs) {
    const file = latestBackup(projectDir)
    if (file === undefined) continue
    const result = restoreEnvelope(file, { ...options, skipLinks: true })
    results.push(result)
    pending.push({ projectId: result.projectId, file })
  }

  // Links are restored after every project exists, so a link to a project later in the directory
  // resolves instead of being skipped.
  if (!options.newId) {
    for (const entry of pending) {
      const envelope = JSON.parse(readFileSync(entry.file, 'utf8')) as BackupEnvelope
      replaceProjectLinks(entry.projectId, envelope.links ?? [])
    }
  }
  return results
}
