import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { snapshotProjectData } from '../db/repository'
import type { StyleAnnotation } from '@sdtoolbox/shared'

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
const RETENTION = 20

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

function prune(projectDir: string): void {
  const files = readdirSync(projectDir)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .reverse()
  for (const file of files.slice(RETENTION)) {
    try {
      unlinkSync(join(projectDir, file))
    } catch {
      // Best effort; a snapshot is still useful if an old one cannot be removed.
    }
  }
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
