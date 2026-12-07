import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { snapshotProjectData } from '../db/repository'
import type { StyleAnnotation } from '@gencanvas/shared'

export interface BackupEnvelope {
  format: 'sdtoolbox-project-backup'
  version: 1
  exportedAt: string
  project: {
    id: string
    kind: 'atlas' | 'manga'
    name: string
    collectionPath: string[]
    savedAt: string
    revision: number
    document: unknown
  }
  annotations: StyleAnnotation[]
  links: { targetProjectId: string; label: string }[]
  assets: { hash: string; name: string; size: number; mtime: number; mime: string }[]
}

const backupRoot = process.env.BACKUP_DIR ?? resolve(import.meta.dir, '../../../../backups/projects')
const DEFAULT_RETENTION = 20

function timestampName(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-')
}

function writeAtomic(file: string, text: string): void {
  const temporary = `${file}.tmp-${crypto.randomUUID()}`
  const fd = openSync(temporary, 'w')
  try {
    writeSync(fd, text)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(temporary, file)
}

export function snapshotRetention(): number {
  const configured = Number(process.env.BACKUP_RETENTION)
  if (!Number.isInteger(configured) || configured < 1 || configured > 1000) {
    return DEFAULT_RETENTION
  }
  return configured
}

function prune(projectDir: string, keep = snapshotRetention()): { files: number; bytes: number } {
  const files = readdirSync(projectDir)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .reverse()
  let deletedFiles = 0
  let bytes = 0
  for (const file of files.slice(keep)) {
    const path = join(projectDir, file)
    try {
      const size = statSync(path).size
      unlinkSync(path)
      deletedFiles += 1
      bytes += size
    } catch {
      // Best effort; a snapshot is still useful if an old one cannot be removed.
    }
  }
  return { files: deletedFiles, bytes }
}

/** Apply the retention policy to every project directory. */
export function pruneBackups(keep = snapshotRetention()): { keep: number; deletedFiles: number; bytes: number } {
  const normalized = Math.max(1, Math.min(1000, Math.floor(keep)))
  let deletedFiles = 0
  let bytes = 0
  try {
    for (const entry of readdirSync(backupRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const result = prune(join(backupRoot, entry.name), normalized)
      deletedFiles += result.files
      bytes += result.bytes
    }
  } catch {
    // No backup directory yet is an empty result, not a failure.
  }
  return { keep: normalized, deletedFiles, bytes }
}

/**
 * Write the complete pre-mutation state for one project.
 *
 * The caller must invoke this before a save; a snapshot failure is a save failure. Project data
 * is JSON-shaped by export, so the envelope is inspectable without the server.
 */
export function snapshotProject(projectId: string): string {
  const data = snapshotProjectData(projectId)
  const envelope: BackupEnvelope = {
    format: 'sdtoolbox-project-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    project: {
      id: data.project.id,
      kind: data.project.kind,
      name: data.project.name,
      collectionPath: data.collectionPath,
      savedAt: data.project.savedAt,
      revision: data.project.revision,
      document: data.document,
    },
    annotations: data.annotations,
    links: data.links,
    assets: data.assets,
  }

  const projectDir = join(backupRoot, projectId)
  mkdirSync(projectDir, { recursive: true })
  const file = join(
    projectDir,
    `${timestampName(new Date())}-r${data.project.revision}.json`,
  )
  writeAtomic(file, `${JSON.stringify(envelope, null, 2)}\n`)
  prune(projectDir)
  return file
}

export function backupDirectory(): string {
  return backupRoot
}

export function listBackups(projectId: string): string[] {
  try {
    return readdirSync(join(backupRoot, projectId))
      .filter((file) => file.endsWith('.json'))
      .sort()
      .reverse()
  } catch {
    return []
  }
}
