import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  parseMangaDocument,
  parseRecord,
  type AtlasProjectRecord,
  type MangaDocument,
} from '@gencanvas/shared'
import { AssetStore } from '../storage/assets'
import type { BackupEnvelope } from './snapshot'

export interface VerifyIssue {
  code: string
  message: string
}

export interface VerifyProjectReport {
  projectId: string
  name: string
  kind: string
  revision: number
  file: string
  assets: number
  missingAssets: number
  missingBytes: number
  links: number
  missingLinks: number
  issues: VerifyIssue[]
}

export interface VerifyReport {
  root: string
  projects: VerifyProjectReport[]
  ok: boolean
}

export interface VerifyOptions {
  dir: string
  hash?: boolean
  assetDir?: string
}

function latestBackup(dir: string): string | undefined {
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .sort()
  const file = files.at(-1)
  return file === undefined ? undefined : join(dir, file)
}

function envelope(path: string): BackupEnvelope {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as BackupEnvelope
  if (raw.format !== 'sdtoolbox-project-backup' || raw.version !== 1) {
    throw new Error('not a version-1 sdtoolbox project backup')
  }
  return raw
}

function documentHashes(kind: string, document: unknown): string[] {
  if (kind === 'atlas') {
    const record = document as AtlasProjectRecord
    const hashes = new Set<string>()
    for (const asset of record.assets) hashes.add(asset.hash)
    for (const node of record.nodes) for (const hash of node.images) hashes.add(hash)
    return [...hashes]
  }
  const manga = document as MangaDocument
  const hashes = new Set<string>()
  for (const page of manga.pages) {
    for (const panel of page.panels) {
      if (panel.imageHash) hashes.add(panel.imageHash)
      for (const layer of panel.layers ?? []) {
        if (layer.assetHash) hashes.add(layer.assetHash)
      }
    }
  }
  return [...hashes]
}

function verifyProject(
  projectId: string,
  file: string,
  options: VerifyOptions,
  allIds: Set<string>,
): VerifyProjectReport {
  const issues: VerifyIssue[] = []
  let parsed: BackupEnvelope
  try {
    parsed = envelope(file)
  } catch (error) {
    return {
      projectId,
      name: '',
      kind: '',
      revision: 0,
      file,
      assets: 0,
      missingAssets: 0,
      missingBytes: 0,
      links: 0,
      missingLinks: 0,
      issues: [{ code: 'ENVELOPE', message: error instanceof Error ? error.message : String(error) }],
    }
  }

  const kind = parsed.project.kind
  const parsedDocument =
    kind === 'atlas' ? parseRecord(parsed.project.document) : parseMangaDocument(parsed.project.document)
  if (!parsedDocument.ok) {
    issues.push({
      code: 'DOCUMENT',
      message: `${parsedDocument.code}: ${parsedDocument.message}`,
    })
  }

  const declared = new Map((parsed.assets ?? []).map((asset) => [asset.hash, asset]))
  const referenced = parsedDocument.ok ? documentHashes(kind, parsed.project.document) : []
  let missingAssets = 0
  let missingBytes = 0
  const store = new AssetStore(options.assetDir)
  for (const hash of referenced) {
    if (!declared.has(hash)) {
      missingAssets += 1
      issues.push({ code: 'ASSET_UNLINKED', message: `document references ${hash} without a project_assets entry` })
    }
  }
  for (const asset of parsed.assets ?? []) {
    const path = store.pathFor(asset.hash)
    if (!existsSync(path)) {
      missingBytes += 1
      issues.push({ code: 'ASSET_MISSING', message: `${asset.hash} has no file at ${path}` })
    } else {
      const size = statSync(path).size
      if (Number(asset.size) !== size) {
        issues.push({
          code: 'ASSET_SIZE',
          message: `${asset.hash} is ${size} bytes, snapshot says ${asset.size}`,
        })
      }
      if (options.hash) {
        const actual = createHash('sha256').update(readFileSync(path)).digest('hex')
        if (actual !== asset.hash) {
          issues.push({
            code: 'ASSET_HASH',
            message: `${asset.hash} hashes to ${actual}`,
          })
        }
      }
    }
  }

  const links = parsed.links ?? []
  let missingLinks = 0
  for (const link of links) {
    if (!allIds.has(link.targetProjectId)) {
      missingLinks += 1
      issues.push({
        code: 'LINK_MISSING',
        message: `link target ${link.targetProjectId} is not in this backup set`,
      })
    }
  }

  return {
    projectId,
    name: parsed.project.name,
    kind,
    revision: parsed.project.revision,
    file,
    assets: parsed.assets?.length ?? 0,
    missingAssets,
    missingBytes,
    links: links.length,
    missingLinks,
    issues,
  }
}

export function verifyBackups(options: VerifyOptions): VerifyReport {
  const projects: VerifyProjectReport[] = []
  const dirs = readdirSync(options.dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(options.dir, entry.name))
    .sort()
  const allIds = new Set(dirs.map((dir) => dir.split(/[\\/]/).at(-1)!))

  for (const dir of dirs) {
    const file = latestBackup(dir)
    if (file === undefined) continue
    projects.push(verifyProject(dir.split(/[\\/]/).at(-1)!, file, options, allIds))
  }

  return {
    root: options.dir,
    projects,
    ok: projects.every((project) => project.issues.length === 0),
  }
}
