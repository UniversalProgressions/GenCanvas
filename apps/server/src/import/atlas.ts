import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  hashBytes,
  parseRecord,
  PROJECT_SUFFIX,
  type AnnotationSubject,
  type AtlasProjectRecord,
} from '@sdtoolbox/shared'
import {
  createProject,
  ensureCollectionPath,
  linkProjectAsset,
  listProjects,
  saveAnnotation,
  saveAtlasDocument,
  upsertAsset,
} from '../db/repository'
import { AssetStore } from '../storage/assets'

export interface AtlasImportOptions {
  root: string
  collectionPath?: string[]
  write?: boolean
  force?: boolean
  limit?: number
}

export interface AtlasImportProjectReport {
  folder: string
  name: string
  projectFile: string
  nodes: number
  edges: number
  assets: number
  present: number
  missing: number
  annotations: number
  duplicate: boolean
  skipped?: string
  error?: string
  projectId?: string
  importedAnnotations?: number
  skippedAnnotations?: number
}

export interface AtlasImportReport {
  root: string
  mode: 'dry-run' | 'write'
  collectionPath: string[]
  scanned: number
  imported: number
  skipped: number
  errors: number
  projects: AtlasImportProjectReport[]
}

interface LegacyAnnotation {
  nodeId: string
  note?: string
  promptExcerpt?: string
  tags?: string[]
  subjects?: AnnotationSubject[]
}

const ASSET_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])

function mimeFor(path: string): string {
  const extension = extname(path).toLowerCase()
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg'
  if (extension === '.webp') return 'image/webp'
  return 'image/png'
}

function walkProjects(root: string): {
  folders: { dir: string; files: string[] }[]
  errors: { dir: string; message: string }[]
} {
  const folders: { dir: string; files: string[] }[] = []
  const errors: { dir: string; message: string }[] = []

  function visit(dir: string, depth: number): void {
    if (depth > 8) return
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch (error) {
      errors.push({ dir, message: String(error) })
      return
    }
    const candidates = names.filter((name) => name.endsWith(PROJECT_SUFFIX)).sort()
    if (candidates.length > 1) {
      errors.push({
        dir,
        message: `more than one project file: ${candidates.join(', ')}`,
      })
      return
    }
    if (candidates.length === 1) {
      folders.push({ dir, files: candidates })
      return
    }

    for (const name of names) {
      if (name.startsWith('.')) continue
      const child = join(dir, name)
      let stat
      try {
        stat = statSync(child)
      } catch {
        continue
      }
      if (stat.isDirectory()) visit(child, depth + 1)
    }
  }

  visit(root, 0)
  return { folders, errors }
}

function assetPath(projectDir: string, path: string | undefined): string | undefined {
  if (path === undefined || path.trim().length === 0) return undefined
  const normalized = path.replaceAll('\\', '/')
  if (isAbsolute(normalized) || normalized.includes('..')) return undefined
  const full = resolve(projectDir, normalized)
  const prefix = projectDir.endsWith(sep) ? projectDir : `${projectDir}${sep}`
  return full.startsWith(prefix) ? full : undefined
}

function readAnnotations(projectDir: string): LegacyAnnotation[] {
  const file = join(projectDir, 'annotations.json')
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      format?: string
      version?: number
      annotations?: unknown[]
    }
    if (
      parsed.format !== 'prompt-atlas-annotations' ||
      parsed.version !== 1 ||
      !Array.isArray(parsed.annotations)
    ) {
      return []
    }
    return parsed.annotations.flatMap((entry) => {
      if (typeof entry !== 'object' || entry === null) return []
      const annotation = entry as LegacyAnnotation
      if (typeof annotation.nodeId !== 'string') return []
      return [annotation]
    })
  } catch {
    return []
  }
}

async function inspectProject(
  dir: string,
  file: string,
): Promise<{ record: AtlasProjectRecord; present: number; missing: number; annotations: number }> {
  const parsed = parseRecord(JSON.parse(readFileSync(join(dir, file), 'utf8')) as unknown)
  if (!parsed.ok) throw new Error(`${parsed.code}: ${parsed.message}`)
  const record = parsed.record
  let present = 0
  let missing = 0
  const seen = new Set<string>()
  for (const asset of record.assets) {
    if (seen.has(asset.hash)) continue
    seen.add(asset.hash)
    const path = assetPath(dir, asset.path)
    if (!path || !existsSync(path)) {
      missing += 1
      continue
    }
    const bytes = new Uint8Array(readFileSync(path))
    const actual = await hashBytes(bytes as Uint8Array<ArrayBuffer>)
    if (actual === asset.hash) present += 1
    else missing += 1
  }
  return { record, present, missing, annotations: readAnnotations(dir).length }
}

async function uploadAssets(
  projectId: string,
  projectDir: string,
  record: AtlasProjectRecord,
): Promise<{ uploaded: number; missing: number }> {
  const store = new AssetStore()
  let uploaded = 0
  let missing = 0
  const seen = new Set<string>()
  for (const asset of record.assets) {
    if (seen.has(asset.hash)) continue
    seen.add(asset.hash)
    const path = assetPath(projectDir, asset.path)
    if (!path || !existsSync(path)) {
      missing += 1
      continue
    }
    const bytes = new Uint8Array(readFileSync(path))
    const actual = await hashBytes(bytes as Uint8Array<ArrayBuffer>)
    if (actual !== asset.hash) {
      missing += 1
      continue
    }
    const storageKey = store.write(asset.hash, bytes as Uint8Array<ArrayBuffer>)
    upsertAsset({
      hash: asset.hash,
      mime: mimeFor(path),
      size: bytes.byteLength,
      storageKey,
    })
    linkProjectAsset({
      projectId,
      hash: asset.hash,
      name: asset.name,
      size: bytes.byteLength,
      mtime: Math.floor(statSync(path).mtimeMs),
    })
    uploaded += 1
  }
  return { uploaded, missing }
}

export async function importAtlasProjects(
  options: AtlasImportOptions,
): Promise<AtlasImportReport> {
  const root = resolve(options.root)
  const mode = options.write ? 'write' : 'dry-run'
  const collectionPath = (options.collectionPath ?? []).filter((part) => part.trim().length > 0)
  const found = walkProjects(root)
  const existing = new Set(
    listProjects({ kind: 'atlas' }).map((project) => project.name.trim().toLowerCase()),
  )
  const seenNames = new Set<string>()
  const projects: AtlasImportProjectReport[] = []
  let imported = 0
  let skipped = 0
  let errors = found.errors.length
  let collectionId: string | null = null
  if (mode === 'write' && collectionPath.length > 0) {
    collectionId = ensureCollectionPath(collectionPath)
  }

  for (const folder of found.folders) {
    if (options.limit !== undefined && projects.length >= options.limit) break
    const projectFile = folder.files[0]!
    const base: AtlasImportProjectReport = {
      folder: relative(root, folder.dir) || '.',
      name: basename(folder.dir),
      projectFile: join(relative(root, folder.dir), projectFile) || projectFile,
      nodes: 0,
      edges: 0,
      assets: 0,
      present: 0,
      missing: 0,
      annotations: 0,
      duplicate: false,
    }

    try {
      const inspected = await inspectProject(folder.dir, projectFile)
      base.name = inspected.record.name.trim() || basename(folder.dir)
      base.nodes = inspected.record.nodes.length
      base.edges = inspected.record.edges.length
      base.assets = inspected.record.assets.length
      base.present = inspected.present
      base.missing = inspected.missing
      base.annotations = inspected.annotations
      base.duplicate =
        existing.has(base.name.toLowerCase()) || seenNames.has(base.name.toLowerCase())
      seenNames.add(base.name.toLowerCase())

      if (base.duplicate && options.force !== true) {
        base.skipped = 'a project with this name already exists; pass --force to import anyway'
        projects.push(base)
        skipped += 1
        continue
      }

      if (mode === 'dry-run') {
        projects.push(base)
        continue
      }

      const project = createProject({
        kind: 'atlas',
        name: base.name,
        collectionId,
      })
      const upload = await uploadAssets(project.id, folder.dir, inspected.record)
      saveAtlasDocument(project.id, inspected.record, project.revision)
      let importedAnnotations = 0
      let skippedAnnotations = 0
      for (const annotation of readAnnotations(folder.dir)) {
        try {
          saveAnnotation(project.id, annotation.nodeId, {
            note: annotation.note ?? '',
            promptExcerpt: annotation.promptExcerpt ?? '',
            tags: annotation.tags ?? [],
            subjects: annotation.subjects ?? [],
          })
          importedAnnotations += 1
        } catch {
          skippedAnnotations += 1
        }
      }
      base.projectId = project.id
      base.present = upload.uploaded
      base.missing = upload.missing
      base.importedAnnotations = importedAnnotations
      base.skippedAnnotations = skippedAnnotations
      projects.push(base)
      imported += 1
    } catch (error) {
      base.error = error instanceof Error ? error.message : String(error)
      projects.push(base)
      errors += 1
    }
  }

  for (const error of found.errors) {
    projects.push({
      folder: relative(root, error.dir) || '.',
      name: basename(error.dir),
      projectFile: '',
      nodes: 0,
      edges: 0,
      assets: 0,
      present: 0,
      missing: 0,
      annotations: 0,
      duplicate: false,
      error: error.message,
    })
  }

  return {
    root,
    mode,
    collectionPath,
    scanned: found.folders.length,
    imported,
    skipped,
    errors,
    projects,
  }
}


/** Exported for tests and future tooling: inspect without creating anything. */
export async function inspectAtlasProject(dir: string): Promise<AtlasImportProjectReport> {
  const files = readdirSync(dir).filter((name) => name.endsWith(PROJECT_SUFFIX)).sort()
  if (files.length !== 1) throw new Error(`expected one project file in ${dir}`)
  const inspected = await inspectProject(dir, files[0]!)
  return {
    folder: dir,
    name: inspected.record.name,
    projectFile: join(dir, files[0]!),
    nodes: inspected.record.nodes.length,
    edges: inspected.record.edges.length,
    assets: inspected.record.assets.length,
    present: inspected.present,
    missing: inspected.missing,
    annotations: inspected.annotations,
    duplicate: false,
  }
}

