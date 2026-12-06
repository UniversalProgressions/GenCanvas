import {
  parseRecord,
  type AtlasProjectRecord,
  type AnnotationSubject,
} from '@sdtoolbox/shared'
import type { ApiClient } from '@sdtoolbox/web-common'
import { locateIn } from './legacy-locate'

export interface LegacyImportResult {
  projectId: string
  name: string
  uploaded: number
  missing: number
  annotations: number
  skippedAnnotations: number
}

interface PickerWindow {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>
}

async function picker(): Promise<FileSystemDirectoryHandle | undefined> {
  const show = (window as unknown as PickerWindow).showDirectoryPicker
  if (show === undefined) throw new Error('this browser has no folder picker')
  try {
    return await show.call(window, { mode: 'read' })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return undefined
    throw error
  }
}

function segments(path: string): string[] | undefined {
  if (path.startsWith('/') || path.includes('\\')) return undefined
  const parts = path.split('/').filter((part) => part.length > 0 && part !== '.')
  if (parts.some((part) => part === '..')) return undefined
  return parts
}

async function readRelative(
  root: FileSystemDirectoryHandle,
  path: string,
): Promise<File | undefined> {
  const parts = segments(path)
  if (parts === undefined || parts.length === 0) return undefined
  let directory = root
  try {
    for (const part of parts.slice(0, -1)) {
      directory = await directory.getDirectoryHandle(part)
    }
    const file = await directory.getFileHandle(parts.at(-1)!)
    return await file.getFile()
  } catch {
    return undefined
  }
}

async function readOptionalText(
  root: FileSystemDirectoryHandle,
  name: string,
): Promise<string | undefined> {
  try {
    const file = await root.getFileHandle(name)
    return await (await file.getFile()).text()
  } catch {
    return undefined
  }
}

interface LegacyAnnotation {
  nodeId: string
  note?: string
  promptExcerpt?: string
  tags?: string[]
  subjects?: AnnotationSubject[]
}

export async function importLegacyProject(api: ApiClient): Promise<LegacyImportResult | undefined> {
  const root = await picker()
  if (root === undefined) return undefined

  const names: string[] = []
  for await (const [name] of root.entries()) names.push(name)
  const located = locateIn(names, root.name)
  if (!located.ok) throw new Error(located.message)

  const projectFile = await root.getFileHandle(located.file)
  const text = await (await projectFile.getFile()).text()
  const parsed = parseRecord(JSON.parse(text) as unknown)
  if (!parsed.ok) throw new Error(`${parsed.code}: ${parsed.message}`)
  const record: AtlasProjectRecord = parsed.record

  const project = await api.createProject({
    kind: 'atlas',
    name: record.name.trim() || root.name,
  })

  let uploaded = 0
  let missing = 0
  for (const asset of record.assets) {
    if (asset.path === undefined) {
      missing += 1
      continue
    }
    const file = await readRelative(root, asset.path)
    if (file === undefined) {
      missing += 1
      continue
    }
    const result = await api.uploadAsset(project.id, file)
    if (result.asset.hash !== asset.hash) {
      missing += 1
      continue
    }
    uploaded += 1
  }

  const saved = await api.saveAtlasProject(project.id, record, project.revision)

  const annotationText = await readOptionalText(root, 'annotations.json')
  let annotations = 0
  let skippedAnnotations = 0
  if (annotationText !== undefined) {
    const parsedAnnotations = JSON.parse(annotationText) as {
      format?: string
      version?: number
      annotations?: LegacyAnnotation[]
    }
    if (
      parsedAnnotations.format === 'prompt-atlas-annotations' &&
      parsedAnnotations.version === 1 &&
      Array.isArray(parsedAnnotations.annotations)
    ) {
      for (const annotation of parsedAnnotations.annotations) {
        if (typeof annotation.nodeId !== 'string') {
          skippedAnnotations += 1
          continue
        }
        try {
          await api.saveAnnotation(project.id, annotation.nodeId, {
            note: annotation.note ?? '',
            promptExcerpt: annotation.promptExcerpt ?? '',
            tags: annotation.tags ?? [],
            subjects: annotation.subjects ?? [],
          })
          annotations += 1
        } catch {
          skippedAnnotations += 1
        }
      }
    }
  }

  return {
    projectId: project.id,
    name: saved.document.name,
    uploaded,
    missing,
    annotations,
    skippedAnnotations,
  }
}
