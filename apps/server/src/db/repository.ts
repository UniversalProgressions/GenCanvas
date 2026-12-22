import { and, asc, count, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm'
import {
  MANGA_FORMAT,
  MANGA_VERSION,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  escapeLike,
  normalizeTag,
  normalizeTags,
  storedName,
  type AtlasAsset,
  type AtlasProjectRecord,
  type AnnotationSubject,
  type MangaDocument,
  type MangaPanel,
  type MangaPanelLayer,
  type AnnotationSummary,
  type CollectionSummary,
  type ProjectKind,
  type ProjectBacklink,
  type ProjectLinkSummary,
  type ProjectSummary,
  type StyleAnnotation,
  type StyleProjectCount,
  type StyleSearchResponse,
  type TagSuggestion,
} from '@gencanvas/shared'
import { db } from './client'
import * as schema from './schema'

export type ApiErrorCode =
  | 'NOT_FOUND'
  | 'NODE_NOT_FOUND'
  | 'ANNOTATION_EMPTY'
  | 'VALIDATION_FAILED'
  | 'PROJECT_CHANGED'
  | 'COLLECTION_NOT_EMPTY'
  | 'NAME_TAKEN'
  | 'UNSUPPORTED_ASSET'
  | 'ASSET_TOO_LARGE'
  | 'SNAPSHOT_FAILED'

export class RepoError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'RepoError'
  }
}

const now = () => new Date()
const toIso = (value: Date | null): string | null => value?.toISOString() ?? null

/** Decode the optional `panel_points` JSON; a malformed row falls back to the rectangle. */
function panelPointsFromRow(value: string | null): MangaPanel['points'] {
  if (!value) return undefined
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed)) return undefined
    const points = parsed.filter(
      (entry): entry is { x: number; y: number } =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { x?: unknown }).x === 'number' &&
        Number.isFinite((entry as { x: number }).x) &&
        typeof (entry as { y?: unknown }).y === 'number' &&
        Number.isFinite((entry as { y: number }).y),
    )
    return points.length >= 3 ? points : undefined
  } catch {
    return undefined
  }
}

/** Decode optional split metadata; malformed rows fall back to an unlinked panel. */
function panelSplitFromRow(value: string | null): MangaPanel['split'] {
  if (!value) return undefined
  try {
    const parsed = JSON.parse(value) as unknown
    if (typeof parsed !== 'object' || parsed === null) return undefined
    const row = parsed as {
      id?: unknown
      source?: { x?: unknown; y?: unknown; width?: unknown; height?: unknown }
      line?: { x1?: unknown; y1?: unknown; x2?: unknown; y2?: unknown }
      side?: unknown
    }
    if (typeof row.id !== 'string' || (row.side !== 1 && row.side !== -1)) return undefined
    const source = row.source
    const line = row.line
    if (!source || !line) return undefined
    if (
      !Number.isFinite(source.x) ||
      !Number.isFinite(source.y) ||
      !Number.isFinite(source.width) ||
      !Number.isFinite(source.height) ||
      !Number.isFinite(line.x1) ||
      !Number.isFinite(line.y1) ||
      !Number.isFinite(line.x2) ||
      !Number.isFinite(line.y2)
    ) {
      return undefined
    }
    return {
      id: row.id,
      source: {
        x: source.x as number,
        y: source.y as number,
        width: source.width as number,
        height: source.height as number,
      },
      line: {
        x1: line.x1 as number,
        y1: line.y1 as number,
        x2: line.x2 as number,
        y2: line.y2 as number,
      },
      side: row.side,
    }
  } catch {
    return undefined
  }
}

function assetCountByProject(): Map<string, number> {
  const rows = db
    .select({ projectId: schema.projectAssets.projectId, value: count() })
    .from(schema.projectAssets)
    .groupBy(schema.projectAssets.projectId)
    .all()
  return new Map(rows.map((row) => [row.projectId, Number(row.value)]))
}

function summary(
  row: typeof schema.projects.$inferSelect,
  assets?: number,
): ProjectSummary {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    collectionId: row.collectionId,
    revision: row.revision,
    savedAt: row.savedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...(assets === undefined ? {} : { assetCount: assets }),
  }
}

export function listProjects(filters: {
  kind?: ProjectKind
  collectionId?: string
} = {}): ProjectSummary[] {
  const where = [isNull(schema.projects.deletedAt)]
  if (filters.kind) where.push(eq(schema.projects.kind, filters.kind))
  if (filters.collectionId) {
    where.push(eq(schema.projects.collectionId, filters.collectionId))
  }

  const rows = db
    .select()
    .from(schema.projects)
    .where(and(...where))
    .orderBy(asc(schema.projects.name), asc(schema.projects.id))
    .all()
  const counts = assetCountByProject()
  return rows.map((row) => summary(row, counts.get(row.id) ?? 0))
}

export function getProjectRow(
  id: string,
  includeDeleted = false,
): typeof schema.projects.$inferSelect {
  const row = db
    .select()
    .from(schema.projects)
    .where(
      includeDeleted
        ? eq(schema.projects.id, id)
        : and(eq(schema.projects.id, id), isNull(schema.projects.deletedAt)),
    )
    .get()
  if (!row) throw new RepoError('NOT_FOUND', `project ${id} does not exist`)
  return row
}

export function getProjectSummary(id: string): ProjectSummary {
  const row = getProjectRow(id)
  const assets = db
    .select({ value: count() })
    .from(schema.projectAssets)
    .where(eq(schema.projectAssets.projectId, id))
    .get()
  return summary(row, Number(assets?.value ?? 0))
}

function assertCollection(id: string | undefined | null): void {
  if (!id) return
  const row = db
    .select({ id: schema.collections.id })
    .from(schema.collections)
    .where(eq(schema.collections.id, id))
    .get()
  if (!row) throw new RepoError('VALIDATION_FAILED', `collection ${id} does not exist`)
}

export function createProject(input: {
  kind: ProjectKind
  name: string
  collectionId?: string | null
}): ProjectSummary {
  if (input.name.trim().length === 0) {
    throw new RepoError('VALIDATION_FAILED', 'project name is empty')
  }
  assertCollection(input.collectionId)

  const timestamp = now()
  const row: typeof schema.projects.$inferInsert = {
    id: crypto.randomUUID(),
    collectionId: input.collectionId ?? null,
    kind: input.kind,
    name: input.name.trim(),
    revision: 1,
    savedAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  db.insert(schema.projects).values(row).run()
  return summary(getProjectRow(row.id))
}

export function createProjectAtId(input: {
  id: string
  kind: ProjectKind
  name: string
  collectionId?: string | null
}): ProjectSummary {
  if (input.name.trim().length === 0) {
    throw new RepoError('VALIDATION_FAILED', 'project name is empty')
  }
  assertCollection(input.collectionId)
  const timestamp = now()
  db.insert(schema.projects)
    .values({
      id: input.id,
      collectionId: input.collectionId ?? null,
      kind: input.kind,
      name: input.name.trim(),
      revision: 1,
      savedAt: timestamp,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .run()
  return summary(getProjectRow(input.id, true))
}

export function findProject(id: string): typeof schema.projects.$inferSelect | undefined {
  return db.select().from(schema.projects).where(eq(schema.projects.id, id)).get()
}

export function ensureCollectionPath(names: string[]): string | null {
  let parentId: string | null = null
  for (const raw of names) {
    const name = raw.trim()
    if (name.length === 0) continue
    const row = db
      .select({ id: schema.collections.id })
      .from(schema.collections)
      .where(
        and(
          parentId === null
            ? isNull(schema.collections.parentId)
            : eq(schema.collections.parentId, parentId),
          sql`lower(${schema.collections.name}) = lower(${name})`,
        ),
      )
      .get()
    if (row) {
      parentId = row.id
    } else {
      parentId = createCollection({ name, parentId }).id
    }
  }
  return parentId
}

export function updateProject(
  id: string,
  patch: { name?: string; collectionId?: string | null },
): ProjectSummary {
  const current = getProjectRow(id)
  if (patch.name !== undefined && patch.name.trim().length === 0) {
    throw new RepoError('VALIDATION_FAILED', 'project name is empty')
  }
  if (patch.collectionId !== undefined) assertCollection(patch.collectionId)

  db.update(schema.projects)
    .set({
      ...(patch.name === undefined ? {} : { name: patch.name.trim() }),
      ...(patch.collectionId === undefined ? {} : { collectionId: patch.collectionId }),
      updatedAt: now(),
    })
    .where(eq(schema.projects.id, current.id))
    .run()
  return getProjectSummary(id)
}

export function softDeleteProject(id: string): void {
  getProjectRow(id)
  const timestamp = now()
  db.update(schema.projects)
    .set({ deletedAt: timestamp, updatedAt: timestamp })
    .where(eq(schema.projects.id, id))
    .run()
}

export function listCollections(): CollectionSummary[] {
  return db
    .select()
    .from(schema.collections)
    .orderBy(asc(schema.collections.position), asc(schema.collections.name))
    .all()
    .map((row) => ({
      id: row.id,
      parentId: row.parentId,
      name: row.name,
      position: row.position,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }))
}

export function collectionPath(collectionId: string | null): string[] {
  const path: string[] = []
  let current = collectionId
  let guard = 0

  while (current !== null && guard < 100) {
    const row = db
      .select({ id: schema.collections.id, parentId: schema.collections.parentId, name: schema.collections.name })
      .from(schema.collections)
      .where(eq(schema.collections.id, current))
      .get()
    if (!row) break
    path.unshift(row.name)
    current = row.parentId
    guard += 1
  }
  return path
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message)
}

export function createCollection(input: {
  name: string
  parentId?: string | null
}): CollectionSummary {
  if (input.name.trim().length === 0) {
    throw new RepoError('VALIDATION_FAILED', 'collection name is empty')
  }
  if (input.parentId) {
    const parent = db
      .select({ id: schema.collections.id })
      .from(schema.collections)
      .where(eq(schema.collections.id, input.parentId))
      .get()
    if (!parent) throw new RepoError('VALIDATION_FAILED', 'parent collection does not exist')
  }

  const timestamp = now()
  const id = crypto.randomUUID()
  try {
    db.insert(schema.collections)
      .values({
        id,
        parentId: input.parentId ?? null,
        name: input.name.trim(),
        position: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run()
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new RepoError('NAME_TAKEN', 'a collection with this name already exists here')
    }
    throw error
  }
  return listCollections().find((row) => row.id === id)!
}

function assertNoCycle(id: string, parentId: string | null): void {
  let current = parentId
  let guard = 0
  while (current !== null && guard < 100) {
    if (current === id) {
      throw new RepoError('VALIDATION_FAILED', 'a collection cannot be its own ancestor')
    }
    const row = db
      .select({ parentId: schema.collections.parentId })
      .from(schema.collections)
      .where(eq(schema.collections.id, current))
      .get()
    if (!row) break
    current = row.parentId
    guard += 1
  }
}

export function updateCollection(
  id: string,
  patch: { name?: string; parentId?: string | null; position?: number },
): CollectionSummary {
  const current = db
    .select()
    .from(schema.collections)
    .where(eq(schema.collections.id, id))
    .get()
  if (!current) throw new RepoError('NOT_FOUND', `collection ${id} does not exist`)
  if (patch.name !== undefined && patch.name.trim().length === 0) {
    throw new RepoError('VALIDATION_FAILED', 'collection name is empty')
  }
  if (patch.parentId !== undefined) {
    assertCollection(patch.parentId)
    assertNoCycle(id, patch.parentId)
  }

  try {
    db.update(schema.collections)
      .set({
        ...(patch.name === undefined ? {} : { name: patch.name.trim() }),
        ...(patch.parentId === undefined ? {} : { parentId: patch.parentId }),
        ...(patch.position === undefined ? {} : { position: patch.position }),
        updatedAt: now(),
      })
      .where(eq(schema.collections.id, id))
      .run()
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new RepoError('NAME_TAKEN', 'a collection with this name already exists here')
    }
    throw error
  }
  return listCollections().find((row) => row.id === id)!
}

export function deleteCollection(id: string): void {
  const row = db
    .select({ id: schema.collections.id })
    .from(schema.collections)
    .where(eq(schema.collections.id, id))
    .get()
  if (!row) throw new RepoError('NOT_FOUND', `collection ${id} does not exist`)

  const children = db
    .select({ value: count() })
    .from(schema.collections)
    .where(eq(schema.collections.parentId, id))
    .get()
  const projects = db
    .select({ value: count() })
    .from(schema.projects)
    .where(and(eq(schema.projects.collectionId, id), isNull(schema.projects.deletedAt)))
    .get()
  if (Number(children?.value ?? 0) > 0 || Number(projects?.value ?? 0) > 0) {
    throw new RepoError('COLLECTION_NOT_EMPTY', 'collection still has children or projects')
  }
  db.delete(schema.collections).where(eq(schema.collections.id, id)).run()
}

export function upsertAsset(input: {
  hash: string
  mime: string
  size: number
  storageKey: string
}): void {
  db.insert(schema.assets)
    .values({ ...input, createdAt: now() })
    .onConflictDoNothing({ target: schema.assets.hash })
    .run()
}

export function listAssetRows(): (typeof schema.assets.$inferSelect)[] {
  return db.select().from(schema.assets).orderBy(desc(schema.assets.size)).all()
}

export function listProjectAssetLinks(): {
  projectId: string
  hash: string
  name: string
}[] {
  return db
    .select({
      projectId: schema.projectAssets.projectId,
      hash: schema.projectAssets.hash,
      name: schema.projectAssets.name,
    })
    .from(schema.projectAssets)
    .all()
}

export function deleteProjectAssetLinks(hash: string): number {
  const count = db
    .select({ hash: schema.projectAssets.hash })
    .from(schema.projectAssets)
    .where(eq(schema.projectAssets.hash, hash))
    .all().length
  db.delete(schema.projectAssets).where(eq(schema.projectAssets.hash, hash)).run()
  return count
}

export function deleteAssetRow(hash: string): void {
  db.delete(schema.assets).where(eq(schema.assets.hash, hash)).run()
}

export function getAsset(hash: string): typeof schema.assets.$inferSelect | undefined {
  return db.select().from(schema.assets).where(eq(schema.assets.hash, hash)).get()
}

export function linkProjectAsset(input: {
  projectId: string
  hash: string
  name: string
  size: number
  mtime: number
}): void {
  getProjectRow(input.projectId)
  db.insert(schema.projectAssets)
    .values(input)
    .onConflictDoUpdate({
      target: [schema.projectAssets.projectId, schema.projectAssets.hash],
      set: { name: input.name, size: input.size, mtime: input.mtime },
    })
    .run()
}

export function replaceProjectAssets(
  projectId: string,
  assets: { hash: string; name: string; size: number; mtime: number; mime: string }[],
): void {
  getProjectRow(projectId)
  db.transaction((tx) => {
    tx.delete(schema.projectAssets)
      .where(eq(schema.projectAssets.projectId, projectId))
      .run()
    for (const asset of assets) {
      if (!getAsset(asset.hash)) {
        upsertAsset({
          hash: asset.hash,
          mime: asset.mime,
          size: asset.size,
          storageKey: `${asset.hash.slice(0, 2)}/${asset.hash}`,
        })
      }
      linkProjectAsset({
        projectId,
        hash: asset.hash,
        name: asset.name,
        size: asset.size,
        mtime: Math.trunc(asset.mtime),
      })
    }
  })
}

export function getAtlasDocument(projectId: string): {
  document: AtlasProjectRecord
  revision: number
} {
  const project = getProjectRow(projectId)
  if (project.kind !== 'atlas') {
    throw new RepoError('NOT_FOUND', `project ${projectId} is not an Atlas project`)
  }

  const nodeRows = db
    .select()
    .from(schema.atlasNodes)
    .where(eq(schema.atlasNodes.projectId, projectId))
    .orderBy(asc(schema.atlasNodes.nodeId))
    .all()
  const imageRows = db
    .select()
    .from(schema.atlasNodeImages)
    .where(eq(schema.atlasNodeImages.projectId, projectId))
    .orderBy(asc(schema.atlasNodeImages.nodeId), asc(schema.atlasNodeImages.ord))
    .all()
  const edgeRows = db
    .select()
    .from(schema.atlasEdges)
    .where(eq(schema.atlasEdges.projectId, projectId))
    .orderBy(asc(schema.atlasEdges.edgeId))
    .all()
  const assetRows = db
    .select()
    .from(schema.projectAssets)
    .where(eq(schema.projectAssets.projectId, projectId))
    .orderBy(asc(schema.projectAssets.name), asc(schema.projectAssets.hash))
    .all()

  const imagesByNode = new Map<string, string[]>()
  for (const image of imageRows) {
    const list = imagesByNode.get(image.nodeId) ?? []
    list.push(image.hash)
    imagesByNode.set(image.nodeId, list)
  }

  const document: AtlasProjectRecord = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    root: project.name,
    name: project.name,
    savedAt: project.savedAt.toISOString(),
    assets: assetRows.map((asset) => ({
      hash: asset.hash,
      name: asset.name,
      size: asset.size,
      mtime: asset.mtime,
    })),
    nodes: nodeRows.map((node) => ({
      id: node.nodeId,
      x: node.x,
      y: node.y,
      note: node.note.length === 0 ? undefined : node.note,
      pivot: node.pivot ? true : undefined,
      cover: node.cover ?? undefined,
      images: imagesByNode.get(node.nodeId) ?? [],
    })),
    edges: edgeRows.map((edge) => ({
      id: edge.edgeId,
      source: edge.sourceId,
      target: edge.targetId,
      note: edge.note.length === 0 ? undefined : edge.note,
    })),
    viewport: {
      x: project.viewportX,
      y: project.viewportY,
      zoom: project.viewportZoom,
    },
  }

  return { document, revision: project.revision }
}

function assetForDocument(asset: AtlasAsset): AtlasAsset {
  return {
    hash: asset.hash,
    name: asset.name,
    size: asset.size,
    ...(asset.mtime === undefined ? {} : { mtime: asset.mtime }),
  }
}

export function saveAtlasDocument(
  projectId: string,
  document: AtlasProjectRecord,
  baseRevision: number,
): { document: AtlasProjectRecord; revision: number } {
  const project = getProjectRow(projectId)
  if (project.kind !== 'atlas') {
    throw new RepoError('NOT_FOUND', `project ${projectId} is not an Atlas project`)
  }

  const nodeIds = new Set<string>()
  for (const node of document.nodes) {
    if (nodeIds.has(node.id)) {
      throw new RepoError('VALIDATION_FAILED', `duplicate node id ${node.id}`)
    }
    nodeIds.add(node.id)
  }
  const edgeIds = new Set<string>()
  for (const edge of document.edges) {
    if (edgeIds.has(edge.id)) {
      throw new RepoError('VALIDATION_FAILED', `duplicate edge id ${edge.id}`)
    }
    edgeIds.add(edge.id)
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
      throw new RepoError(
        'VALIDATION_FAILED',
        `edge ${edge.id} references a node that is not in the document`,
      )
    }
  }

  const timestamp = now()
  const revision = db.transaction((tx) => {
    const updated = tx
      .update(schema.projects)
      .set({
        name: document.name,
        viewportX: document.viewport.x,
        viewportY: document.viewport.y,
        viewportZoom: document.viewport.zoom,
        revision: sql`${schema.projects.revision} + 1`,
        savedAt: timestamp,
        updatedAt: timestamp,
      })
      .where(
        and(
          eq(schema.projects.id, projectId),
          eq(schema.projects.revision, baseRevision),
          isNull(schema.projects.deletedAt),
        ),
      )
      .returning({ revision: schema.projects.revision })
      .all()

    const current = updated[0]
    if (!current) {
      throw new RepoError(
        'PROJECT_CHANGED',
        `project ${projectId} changed since revision ${baseRevision}`,
      )
    }

    tx.delete(schema.atlasEdges).where(eq(schema.atlasEdges.projectId, projectId)).run()
    tx.delete(schema.atlasNodeImages)
      .where(eq(schema.atlasNodeImages.projectId, projectId))
      .run()
    tx.delete(schema.atlasNodes).where(eq(schema.atlasNodes.projectId, projectId)).run()

    if (document.nodes.length > 0) {
      tx.insert(schema.atlasNodes)
        .values(
          document.nodes.map((node) => ({
            projectId,
            nodeId: node.id,
            x: node.x,
            y: node.y,
            note: node.note ?? '',
            pivot: node.pivot === true,
            cover: node.cover ?? null,
          })),
        )
        .run()
    }

    const imageRows = document.nodes.flatMap((node) =>
      [...new Set(node.images)].map((hash, ord) => ({
        projectId,
        nodeId: node.id,
        hash,
        ord,
      })),
    )
    if (imageRows.length > 0) {
      tx.insert(schema.atlasNodeImages).values(imageRows).run()
    }

    if (document.edges.length > 0) {
      tx.insert(schema.atlasEdges)
        .values(
          document.edges.map((edge) => ({
            projectId,
            edgeId: edge.id,
            sourceId: edge.source,
            targetId: edge.target,
            note: edge.note ?? '',
          })),
        )
        .run()
    }

    // Detach annotations whose node disappeared; reattach those whose id came back.
    const ids = [...nodeIds]
    if (ids.length > 0) {
      tx.update(schema.nodeStyleAnnotations)
        .set({ detachedAt: timestamp, updatedAt: timestamp })
        .where(
          and(
            eq(schema.nodeStyleAnnotations.projectId, projectId),
            notInArray(schema.nodeStyleAnnotations.nodeId, ids),
            isNull(schema.nodeStyleAnnotations.detachedAt),
          ),
        )
        .run()
      tx.update(schema.nodeStyleAnnotations)
        .set({ detachedAt: null, updatedAt: timestamp })
        .where(
          and(
            eq(schema.nodeStyleAnnotations.projectId, projectId),
            inArray(schema.nodeStyleAnnotations.nodeId, ids),
          ),
        )
        .run()
    } else {
      tx.update(schema.nodeStyleAnnotations)
        .set({ detachedAt: timestamp, updatedAt: timestamp })
        .where(
          and(
            eq(schema.nodeStyleAnnotations.projectId, projectId),
            isNull(schema.nodeStyleAnnotations.detachedAt),
          ),
        )
        .run()
    }

    const existingAssets = tx
      .select({ hash: schema.projectAssets.hash })
      .from(schema.projectAssets)
      .where(eq(schema.projectAssets.projectId, projectId))
      .all()
    const desired = new Map(
      document.assets.map((asset) => [asset.hash, assetForDocument(asset)]),
    )
    for (const existing of existingAssets) {
      if (!desired.has(existing.hash)) {
        tx.delete(schema.projectAssets)
          .where(
            and(
              eq(schema.projectAssets.projectId, projectId),
              eq(schema.projectAssets.hash, existing.hash),
            ),
          )
          .run()
      }
    }
    for (const asset of desired.values()) {
      tx.insert(schema.projectAssets)
        .values({
          projectId,
          hash: asset.hash,
          name: asset.name,
          size: asset.size,
          mtime: asset.mtime ?? 0,
        })
        .onConflictDoUpdate({
          target: [schema.projectAssets.projectId, schema.projectAssets.hash],
          set: {
            name: asset.name,
            size: asset.size,
            mtime: asset.mtime ?? 0,
          },
        })
        .run()
    }

    return current.revision
  })

  return { ...getAtlasDocument(projectId), revision }
}


export function findMangaPanel(
  projectId: string,
  panelId: string,
): typeof schema.mangaPanels.$inferSelect {
  const project = getProjectRow(projectId)
  if (project.kind !== 'manga') {
    throw new RepoError('NOT_FOUND', `project ${projectId} is not a Manga project`)
  }
  const found = db
    .select({ panel: schema.mangaPanels })
    .from(schema.mangaPanels)
    .innerJoin(schema.mangaPages, eq(schema.mangaPages.id, schema.mangaPanels.pageId))
    .where(and(eq(schema.mangaPages.projectId, projectId), eq(schema.mangaPanels.id, panelId)))
    .get()
  if (!found) throw new RepoError('NOT_FOUND', `panel ${panelId} was not found`)
  return found.panel
}

export function getMangaDocument(projectId: string): {
  document: MangaDocument
  revision: number
} {
  const project = getProjectRow(projectId)
  if (project.kind !== 'manga') {
    throw new RepoError('NOT_FOUND', `project ${projectId} is not a Manga project`)
  }

  const pages = db
    .select()
    .from(schema.mangaPages)
    .where(eq(schema.mangaPages.projectId, projectId))
    .orderBy(asc(schema.mangaPages.position))
    .all()
  const panels = pages.length === 0
    ? []
    : db
        .select()
        .from(schema.mangaPanels)
        .where(inArray(schema.mangaPanels.pageId, pages.map((page) => page.id)))
        .orderBy(asc(schema.mangaPanels.pageId), asc(schema.mangaPanels.position))
        .all()
  const panelsByPage = new Map<string, typeof schema.mangaPanels.$inferSelect[]>()
  for (const panel of panels) {
    const list = panelsByPage.get(panel.pageId) ?? []
    list.push(panel)
    panelsByPage.set(panel.pageId, list)
  }

  const layers = panels.length === 0
    ? []
    : db
        .select()
        .from(schema.mangaPanelLayers)
        .where(inArray(schema.mangaPanelLayers.panelId, panels.map((panel) => panel.id)))
        .orderBy(asc(schema.mangaPanelLayers.panelId), asc(schema.mangaPanelLayers.position))
        .all()
  const layersByPanel = new Map<string, MangaPanelLayer[]>()
  for (const layer of layers) {
    const list = layersByPanel.get(layer.panelId) ?? []
    list.push({
      id: layer.id,
      kind: layer.kind as MangaPanelLayer['kind'],
      name: layer.name,
      visible: layer.visible,
      locked: layer.locked,
      includeInModel: layer.includeInModel,
      opacity: layer.opacity,
      blendMode: layer.blendMode as MangaPanelLayer['blendMode'],
      groupId: layer.groupId ?? null,
      assetHash: layer.assetHash,
      maskHash: layer.maskHash ?? null,
      maskFeather: layer.maskFeather ?? 0,
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
      text: layer.content ?? undefined,
      fontHash: layer.fontHash ?? undefined,
      fontSubsetHash: layer.fontSubsetHash ?? undefined,
      fontName: layer.fontName ?? undefined,
      fontFamily: layer.fontFamily ?? undefined,
      fontSize: layer.fontSize ?? undefined,
      fontWeight: layer.fontWeight ?? undefined,
      lineHeight: layer.lineHeight ?? undefined,
      letterSpacing: layer.letterSpacing ?? undefined,
      autoFit: layer.autoFit,
      minFontSize: layer.minFontSize ?? 8,
      color: layer.color ?? undefined,
      align: (layer.align as MangaPanelLayer['align']) ?? undefined,
      writingMode: layer.writingMode as MangaPanelLayer['writingMode'],
      bubbleStyle: layer.bubbleStyle as MangaPanelLayer['bubbleStyle'],
      tailStyle: layer.tailStyle as MangaPanelLayer['tailStyle'],
      bubblePoints: layer.bubblePoints
        ? (JSON.parse(layer.bubblePoints) as MangaPanelLayer['bubblePoints'])
        : undefined,
      background: layer.background ?? undefined,
      borderColor: layer.borderColor ?? undefined,
      borderWidth: layer.borderWidth ?? undefined,
      cornerRadius: layer.cornerRadius ?? undefined,
      strokeColor: layer.strokeColor ?? undefined,
      strokeWidth: layer.strokeWidth ?? undefined,
      shadowColor: layer.shadowColor ?? undefined,
      shadowBlur: layer.shadowBlur ?? 0,
      shadowOffsetX: layer.shadowOffsetX ?? 0,
      shadowOffsetY: layer.shadowOffsetY ?? 0,
      textDecor:
        layer.textDecor === 'plain' ||
        layer.textDecor === 'standard' ||
        layer.textDecor === 'inverse' ||
        layer.textDecor === 'comic' ||
        layer.textDecor === 'neon' ||
        layer.textDecor === 'band' ||
        layer.textDecor === 'glitch'
          ? layer.textDecor
          : undefined,
      tailX: layer.tailX ?? undefined,
      tailY: layer.tailY ?? undefined,
    })
    layersByPanel.set(layer.panelId, list)
  }

  const document: MangaDocument = {
    format: MANGA_FORMAT,
    version: MANGA_VERSION,
    pages: pages.map((page) => ({
      id: page.id,
      width: page.width,
      height: page.height,
      background: page.background,
      dpi: page.dpi ?? 300,
      panels: (panelsByPage.get(page.id) ?? []).map((panel) => ({
        id: panel.id,
        x: panel.x,
        y: panel.y,
        width: panel.width,
        height: panel.height,
        imageHash: panel.imageHash,
        imageX: panel.imageX,
        imageY: panel.imageY,
        imageScale: panel.imageScale,
        imageRotation: panel.imageRotation,
        imageFlipX: panel.imageFlipX,
        imageFlipY: panel.imageFlipY,
        imageCropX: panel.imageCropX,
        imageCropY: panel.imageCropY,
        imageCropWidth: panel.imageCropWidth,
        imageCropHeight: panel.imageCropHeight,
        imageFilter: panel.imageFilter as MangaPanel['imageFilter'],
        points: panelPointsFromRow(panel.panelPoints),
        split: panelSplitFromRow(panel.panelSplit),
        rasterWidth: panel.rasterWidth ?? undefined,
        rasterHeight: panel.rasterHeight ?? undefined,
        rasterFit:
          panel.rasterFit === 'contain' ||
          panel.rasterFit === 'cover' ||
          panel.rasterFit === 'stretch'
            ? panel.rasterFit
            : undefined,
        layers: layersByPanel.get(panel.id) ?? [],
      })),
    })),
  }

  return { document, revision: project.revision }
}

export function saveMangaDocument(
  projectId: string,
  document: MangaDocument,
  baseRevision: number,
): { document: MangaDocument; revision: number } {
  const project = getProjectRow(projectId)
  if (project.kind !== 'manga') {
    throw new RepoError('NOT_FOUND', `project ${projectId} is not a Manga project`)
  }

  const pageIds = new Set<string>()
  const panelIds = new Set<string>()
  const layerIds = new Set<string>()
  for (const page of document.pages) {
    if (pageIds.has(page.id)) {
      throw new RepoError('VALIDATION_FAILED', `duplicate page id ${page.id}`)
    }
    pageIds.add(page.id)
    for (const panel of page.panels) {
      if (panelIds.has(panel.id)) {
        throw new RepoError('VALIDATION_FAILED', `duplicate panel id ${panel.id}`)
      }
      panelIds.add(panel.id)
      for (const layer of panel.layers ?? []) {
        if (layerIds.has(layer.id)) {
          throw new RepoError('VALIDATION_FAILED', `duplicate layer id ${layer.id}`)
        }
        layerIds.add(layer.id)
      }
    }
  }

  const timestamp = now()
  const revision = db.transaction((tx) => {
    const updated = tx
      .update(schema.projects)
      .set({
        revision: sql`${schema.projects.revision} + 1`,
        savedAt: timestamp,
        updatedAt: timestamp,
      })
      .where(
        and(
          eq(schema.projects.id, projectId),
          eq(schema.projects.revision, baseRevision),
          isNull(schema.projects.deletedAt),
        ),
      )
      .returning({ revision: schema.projects.revision })
      .all()

    const current = updated[0]
    if (!current) {
      throw new RepoError(
        'PROJECT_CHANGED',
        `project ${projectId} changed since revision ${baseRevision}`,
      )
    }

    tx.delete(schema.mangaPages).where(eq(schema.mangaPages.projectId, projectId)).run()
    for (const [pagePosition, page] of document.pages.entries()) {
      tx.insert(schema.mangaPages)
        .values({
          id: page.id,
          projectId,
          position: pagePosition,
          width: page.width,
          height: page.height,
          background: page.background,
          dpi: page.dpi ?? 300,
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        .run()
      for (const [panelPosition, panel] of page.panels.entries()) {
        tx.insert(schema.mangaPanels)
          .values({
            id: panel.id,
            pageId: page.id,
            position: panelPosition,
            x: panel.x,
            y: panel.y,
            width: panel.width,
            height: panel.height,
            imageHash: panel.imageHash ?? null,
            imageX: panel.imageX,
            imageY: panel.imageY,
            imageScale: panel.imageScale,
            imageRotation: panel.imageRotation ?? 0,
            imageFlipX: panel.imageFlipX ?? false,
            imageFlipY: panel.imageFlipY ?? false,
            imageCropX: panel.imageCropX ?? 0,
            imageCropY: panel.imageCropY ?? 0,
            imageCropWidth: panel.imageCropWidth ?? 1,
            imageCropHeight: panel.imageCropHeight ?? 1,
            imageFilter: panel.imageFilter ?? 'none',
            panelPoints: panel.points ? JSON.stringify(panel.points) : null,
            panelSplit: panel.split ? JSON.stringify(panel.split) : null,
            rasterWidth: panel.rasterWidth ?? null,
            rasterHeight: panel.rasterHeight ?? null,
            rasterFit: panel.rasterFit ?? null,
            createdAt: timestamp,
            updatedAt: timestamp,
          })
          .run()
        for (const [layerPosition, layer] of (panel.layers ?? []).entries()) {
          tx.insert(schema.mangaPanelLayers)
            .values({
              id: layer.id,
              panelId: panel.id,
              position: layerPosition,
              kind: layer.kind,
              name: layer.name,
              visible: layer.visible,
              locked: layer.locked,
              includeInModel: layer.includeInModel,
              opacity: layer.opacity,
              blendMode: layer.blendMode ?? 'source-over',
              groupId: layer.groupId ?? null,
              assetHash: layer.assetHash ?? null,
              maskHash: layer.maskHash ?? null,
              maskFeather: layer.maskFeather ?? 0,
              x: layer.x,
              y: layer.y,
              width: layer.width,
              height: layer.height,
              content: layer.text ?? null,
              fontHash: layer.fontHash ?? null,
              fontSubsetHash: layer.fontSubsetHash ?? null,
              fontName: layer.fontName ?? null,
              fontFamily: layer.fontFamily ?? null,
              fontSize: layer.fontSize ?? null,
              fontWeight: layer.fontWeight ?? null,
              lineHeight: layer.lineHeight ?? null,
              letterSpacing: layer.letterSpacing ?? null,
              autoFit: layer.autoFit ?? false,
              minFontSize: layer.minFontSize ?? 8,
              color: layer.color ?? null,
              align: layer.align ?? null,
              writingMode: layer.writingMode ?? 'horizontal',
              bubbleStyle: layer.bubbleStyle ?? 'rounded',
              tailStyle: layer.tailStyle ?? 'triangle',
              bubblePoints: layer.bubblePoints ? JSON.stringify(layer.bubblePoints) : null,
              background: layer.background ?? null,
              borderColor: layer.borderColor ?? null,
              borderWidth: layer.borderWidth ?? null,
              cornerRadius: layer.cornerRadius ?? null,
              strokeColor: layer.strokeColor ?? null,
              strokeWidth: layer.strokeWidth ?? null,
              shadowColor: layer.shadowColor ?? null,
              shadowBlur: layer.shadowBlur ?? 0,
              shadowOffsetX: layer.shadowOffsetX ?? 0,
              shadowOffsetY: layer.shadowOffsetY ?? 0,
              textDecor: layer.textDecor ?? null,
              tailX: layer.tailX ?? null,
              tailY: layer.tailY ?? null,
              createdAt: timestamp,
              updatedAt: timestamp,
            })
            .run()
        }
      }
    }

    return current.revision
  })

  return { ...getMangaDocument(projectId), revision }
}

export function snapshotProjectData(projectId: string): {
  project: ProjectSummary
  document: AtlasProjectRecord | MangaDocument
  collectionPath: string[]
  annotations: StyleAnnotation[]
  links: { targetProjectId: string; label: string }[]
  assets: { hash: string; name: string; size: number; mtime: number; mime: string }[]
} {
  const project = getProjectRow(projectId)
  const document =
    project.kind === 'atlas'
      ? getAtlasDocument(projectId).document
      : getMangaDocument(projectId).document
  const links = db
    .select({
      targetProjectId: schema.projectLinks.targetId,
      label: schema.projectLinks.label,
    })
    .from(schema.projectLinks)
    .where(eq(schema.projectLinks.sourceId, projectId))
    .all()
  const assets = db
    .select({
      hash: schema.projectAssets.hash,
      name: schema.projectAssets.name,
      size: schema.projectAssets.size,
      mtime: schema.projectAssets.mtime,
      mime: schema.assets.mime,
    })
    .from(schema.projectAssets)
    .innerJoin(schema.assets, eq(schema.assets.hash, schema.projectAssets.hash))
    .where(eq(schema.projectAssets.projectId, projectId))
    .orderBy(asc(schema.projectAssets.name), asc(schema.projectAssets.hash))
    .all()

  return {
    project: summary(project),
    document,
    collectionPath: collectionPath(project.collectionId),
    annotations: project.kind === 'atlas' ? listProjectAnnotations(projectId, true) : [],
    links,
    assets,
  }
}


// ---------------------------------------------------------------------------
// Annotations and Styles
// ---------------------------------------------------------------------------

function tagsFor(ids: string[]): Map<string, string[]> {
  const result = new Map<string, string[]>()
  if (ids.length === 0) return result
  const rows = db
    .select()
    .from(schema.annotationTags)
    .where(inArray(schema.annotationTags.annotationId, ids))
    .orderBy(asc(schema.annotationTags.tag))
    .all()
  for (const row of rows) {
    const list = result.get(row.annotationId) ?? []
    list.push(row.tag)
    result.set(row.annotationId, list)
  }
  return result
}

function subjectsFor(ids: string[]): Map<string, AnnotationSubject[]> {
  const result = new Map<string, AnnotationSubject[]>()
  if (ids.length === 0) return result
  const rows = db
    .select()
    .from(schema.annotationSubjects)
    .where(inArray(schema.annotationSubjects.annotationId, ids))
    .orderBy(asc(schema.annotationSubjects.annotationId), asc(schema.annotationSubjects.position))
    .all()
  for (const row of rows) {
    const list = result.get(row.annotationId) ?? []
    list.push({
      kind: row.kind,
      name: row.name,
      artistTag: row.artistTag,
      note: row.note,
    })
    result.set(row.annotationId, list)
  }
  return result
}

function annotationDto(
  row: typeof schema.nodeStyleAnnotations.$inferSelect,
  tags: string[],
  subjects: AnnotationSubject[],
): StyleAnnotation {
  return {
    id: row.id,
    projectId: row.projectId,
    nodeId: row.nodeId,
    note: row.note,
    promptExcerpt: row.promptExcerpt,
    tags,
    subjects,
    detachedAt: row.detachedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function listProjectAnnotations(
  projectId: string,
  includeDetached = false,
): StyleAnnotation[] {
  getProjectRow(projectId)
  const rows = db
    .select()
    .from(schema.nodeStyleAnnotations)
    .where(
      includeDetached
        ? eq(schema.nodeStyleAnnotations.projectId, projectId)
        : and(
            eq(schema.nodeStyleAnnotations.projectId, projectId),
            isNull(schema.nodeStyleAnnotations.detachedAt),
          ),
    )
    .orderBy(asc(schema.nodeStyleAnnotations.nodeId))
    .all()
  const tags = tagsFor(rows.map((row) => row.id))
  const subjects = subjectsFor(rows.map((row) => row.id))
  return rows.map((row) =>
    annotationDto(row, tags.get(row.id) ?? [], subjects.get(row.id) ?? []),
  )
}

export function annotationSummaries(projectId: string): AnnotationSummary[] {
  const rows = listProjectAnnotations(projectId)
  return rows.map((row) => ({
    annotationId: row.id,
    nodeId: row.nodeId,
    tagsCount: row.tags.length,
    subjectsCount: row.subjects.length,
    updatedAt: row.updatedAt,
  }))
}

function canonicalizeTags(tags: string[]): string[] {
  if (tags.length === 0) return []
  const exact = new Set(
    db
      .select({ name: schema.vocabularyTags.name })
      .from(schema.vocabularyTags)
      .where(inArray(schema.vocabularyTags.name, tags))
      .all()
      .map((row) => row.name),
  )
  const aliases = db
    .select({ alias: schema.tagAliases.alias, tag: schema.tagAliases.tag })
    .from(schema.tagAliases)
    .where(inArray(schema.tagAliases.alias, tags))
    .all()
  const aliasMap = new Map(aliases.map((row) => [row.alias, row.tag]))
  const result: string[] = []
  const seen = new Set<string>()
  for (const tag of tags) {
    const canonical = exact.has(tag) ? tag : aliasMap.get(tag) ?? tag
    if (seen.has(canonical)) continue
    seen.add(canonical)
    result.push(canonical)
  }
  return result
}

export function getAnnotation(
  projectId: string,
  nodeId: string,
  includeDetached = false,
): StyleAnnotation {
  const row = db
    .select()
    .from(schema.nodeStyleAnnotations)
    .where(
      and(
        eq(schema.nodeStyleAnnotations.projectId, projectId),
        eq(schema.nodeStyleAnnotations.nodeId, nodeId),
        ...(includeDetached ? [] : [isNull(schema.nodeStyleAnnotations.detachedAt)]),
      ),
    )
    .get()
  if (!row) throw new RepoError('NOT_FOUND', `annotation ${nodeId} does not exist`)
  return annotationDto(
    row,
    tagsFor([row.id]).get(row.id) ?? [],
    subjectsFor([row.id]).get(row.id) ?? [],
  )
}

export function saveAnnotation(
  projectId: string,
  nodeId: string,
  input: {
    note?: string
    promptExcerpt?: string
    tags?: string[]
    subjects?: AnnotationSubject[]
  },
): StyleAnnotation {
  const project = getProjectRow(projectId)
  if (project.kind !== 'atlas') {
    throw new RepoError('NOT_FOUND', `project ${projectId} is not an Atlas project`)
  }
  const node = db
    .select({ nodeId: schema.atlasNodes.nodeId })
    .from(schema.atlasNodes)
    .where(and(eq(schema.atlasNodes.projectId, projectId), eq(schema.atlasNodes.nodeId, nodeId)))
    .get()
  if (!node) {
    throw new RepoError('NODE_NOT_FOUND', `node ${nodeId} is not in the saved project`)
  }

  const note = input.note?.trim() ?? ''
  const promptExcerpt = input.promptExcerpt?.trim() ?? ''
  const tags = canonicalizeTags(normalizeTags(input.tags ?? []))
  const subjects: AnnotationSubject[] = []
  for (const subject of input.subjects ?? []) {
    const name = subject.name.trim()
    if (name.length === 0) continue
    subjects.push({
      kind: subject.kind,
      name,
      artistTag: canonicalizeTags(normalizeTags([subject.artistTag ?? '']))[0] ?? '',
      note: subject.note?.trim() ?? '',
    })
  }

  if (note.length === 0 && promptExcerpt.length === 0 && tags.length === 0 && subjects.length === 0) {
    throw new RepoError('ANNOTATION_EMPTY', 'an annotation needs a note, prompt, tag or subject')
  }

  const timestamp = now()
  const existing = db
    .select()
    .from(schema.nodeStyleAnnotations)
    .where(
      and(
        eq(schema.nodeStyleAnnotations.projectId, projectId),
        eq(schema.nodeStyleAnnotations.nodeId, nodeId),
      ),
    )
    .get()

  const id = existing?.id ?? crypto.randomUUID()
  db.transaction((tx) => {
    if (existing) {
      tx.update(schema.nodeStyleAnnotations)
        .set({
          note,
          promptExcerpt,
          detachedAt: null,
          updatedAt: timestamp,
        })
        .where(eq(schema.nodeStyleAnnotations.id, existing.id))
        .run()
    } else {
      tx.insert(schema.nodeStyleAnnotations)
        .values({
          id,
          projectId,
          nodeId,
          note,
          promptExcerpt,
          detachedAt: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        .run()
    }

    tx.delete(schema.annotationTags).where(eq(schema.annotationTags.annotationId, id)).run()
    if (tags.length > 0) {
      tx.insert(schema.annotationTags)
        .values(tags.map((tag) => ({ annotationId: id, tag })))
        .run()
    }

    tx.delete(schema.annotationSubjects)
      .where(eq(schema.annotationSubjects.annotationId, id))
      .run()
    if (subjects.length > 0) {
      tx.insert(schema.annotationSubjects)
        .values(
          subjects.map((subject, position) => ({
            annotationId: id,
            position,
            kind: subject.kind,
            name: subject.name,
            artistTag: subject.artistTag,
            note: subject.note,
          })),
        )
        .run()
    }
  })

  return getAnnotation(projectId, nodeId)
}

/**
 * Move a detached annotation onto an existing node and clear its detached marker.
 *
 * Reattachment is explicit here because the original node may be gone. The annotation id (and its
 * tags/subjects) is preserved; a target that already has an annotation is rejected.
 */
export function restoreDetachedAnnotation(
  projectId: string,
  nodeId: string,
  targetNodeId: string,
): StyleAnnotation {
  const project = getProjectRow(projectId)
  if (project.kind !== 'atlas') {
    throw new RepoError('NOT_FOUND', `project ${projectId} is not an Atlas project`)
  }
  const source = db
    .select()
    .from(schema.nodeStyleAnnotations)
    .where(
      and(
        eq(schema.nodeStyleAnnotations.projectId, projectId),
        eq(schema.nodeStyleAnnotations.nodeId, nodeId),
      ),
    )
    .get()
  if (!source) throw new RepoError('NOT_FOUND', `annotation ${nodeId} does not exist`)
  if (source.detachedAt === null) {
    throw new RepoError('VALIDATION_FAILED', `annotation ${nodeId} is not detached`)
  }
  const targetNode = db
    .select({ nodeId: schema.atlasNodes.nodeId })
    .from(schema.atlasNodes)
    .where(
      and(
        eq(schema.atlasNodes.projectId, projectId),
        eq(schema.atlasNodes.nodeId, targetNodeId),
      ),
    )
    .get()
  if (!targetNode) {
    throw new RepoError('NODE_NOT_FOUND', `node ${targetNodeId} is not in the saved project`)
  }
  const occupied = db
    .select({ id: schema.nodeStyleAnnotations.id })
    .from(schema.nodeStyleAnnotations)
    .where(
      and(
        eq(schema.nodeStyleAnnotations.projectId, projectId),
        eq(schema.nodeStyleAnnotations.nodeId, targetNodeId),
      ),
    )
    .get()
  if (occupied && occupied.id !== source.id) {
    throw new RepoError('VALIDATION_FAILED', `node ${targetNodeId} already has an annotation`)
  }
  db.update(schema.nodeStyleAnnotations)
    .set({ nodeId: targetNodeId, detachedAt: null, updatedAt: now() })
    .where(eq(schema.nodeStyleAnnotations.id, source.id))
    .run()
  return getAnnotation(projectId, targetNodeId)
}

export function deleteAnnotation(projectId: string, nodeId: string): void {
  const row = db
    .select({ id: schema.nodeStyleAnnotations.id })
    .from(schema.nodeStyleAnnotations)
    .where(
      and(
        eq(schema.nodeStyleAnnotations.projectId, projectId),
        eq(schema.nodeStyleAnnotations.nodeId, nodeId),
      ),
    )
    .get()
  if (!row) throw new RepoError('NOT_FOUND', `annotation ${nodeId} does not exist`)
  db.delete(schema.nodeStyleAnnotations).where(eq(schema.nodeStyleAnnotations.id, row.id)).run()
}

function collectionSubtreeIds(id: string): string[] {
  const ids = [id]
  for (let index = 0; index < ids.length && index < 100; index += 1) {
    const current = ids[index]
    if (current === undefined) continue
    const children = db
      .select({ id: schema.collections.id })
      .from(schema.collections)
      .where(eq(schema.collections.parentId, current))
      .all()
    for (const child of children) ids.push(child.id)
  }
  return ids
}

export function searchStyles(input: {
  q?: string
  tags?: string[]
  projectId?: string
  collectionId?: string
  limit?: number
  offset?: number
}): StyleSearchResponse {
  const conditions = [
    eq(schema.projects.kind, 'atlas'),
    isNull(schema.projects.deletedAt),
    isNull(schema.nodeStyleAnnotations.detachedAt),
  ]

  if (input.projectId) {
    conditions.push(eq(schema.nodeStyleAnnotations.projectId, input.projectId))
  }
  if (input.collectionId) {
    const ids = collectionSubtreeIds(input.collectionId)
    if (ids.length === 0) {
      return {
        counts: { nodes: 0, projects: 0 },
        projects: [],
        facets: { tags: [], subjects: [] },
        nodes: [],
      }
    }
    conditions.push(inArray(schema.projects.collectionId, ids))
  }

  const exactTags = normalizeTags(input.tags ?? [])
  for (const tag of exactTags) {
    conditions.push(
      sql`exists (select 1 from annotation_tags at where at.annotation_id = ${schema.nodeStyleAnnotations.id} and at.tag = ${tag})`,
    )
  }

  const terms = (input.q ?? '').split(/\s+/).filter(Boolean)
  for (const term of terms) {
    const pattern = `%${escapeLike(term)}%`
    const tagPattern = `%${escapeLike(normalizeTag(term))}%`
    conditions.push(
      sql`(
        ${schema.nodeStyleAnnotations.note} like ${pattern} escape '\\'
        or ${schema.nodeStyleAnnotations.promptExcerpt} like ${pattern} escape '\\'
        or exists (
          select 1 from annotation_subjects s
          where s.annotation_id = ${schema.nodeStyleAnnotations.id}
            and (s.name like ${pattern} escape '\\' or s.artist_tag like ${pattern} escape '\\')
        )
        or exists (
          select 1 from annotation_tags t
          where t.annotation_id = ${schema.nodeStyleAnnotations.id}
            and (
              t.tag like ${tagPattern} escape '\\'
              or exists (
                select 1 from tag_aliases a
                where a.tag = t.tag and a.alias like ${tagPattern} escape '\\'
              )
            )
        )
      )`,
    )
  }

  const rows = db
    .select({
      id: schema.nodeStyleAnnotations.id,
      projectId: schema.nodeStyleAnnotations.projectId,
      nodeId: schema.nodeStyleAnnotations.nodeId,
      note: schema.nodeStyleAnnotations.note,
      promptExcerpt: schema.nodeStyleAnnotations.promptExcerpt,
      updatedAt: schema.nodeStyleAnnotations.updatedAt,
      projectName: schema.projects.name,
      coverHash: schema.atlasNodes.cover,
    })
    .from(schema.nodeStyleAnnotations)
    .innerJoin(
      schema.projects,
      eq(schema.projects.id, schema.nodeStyleAnnotations.projectId),
    )
    .leftJoin(
      schema.atlasNodes,
      and(
        eq(schema.atlasNodes.projectId, schema.nodeStyleAnnotations.projectId),
        eq(schema.atlasNodes.nodeId, schema.nodeStyleAnnotations.nodeId),
      ),
    )
    .where(and(...conditions))
    .orderBy(
      desc(schema.nodeStyleAnnotations.updatedAt),
      asc(schema.projects.name),
      asc(schema.nodeStyleAnnotations.nodeId),
    )
    .all()

  const ids = rows.map((row) => row.id)
  const tags = tagsFor(ids)
  const subjects = subjectsFor(ids)

  const projectCounts = new Map<string, { id: string; name: string; count: number }>()
  const tagCounts = new Map<string, number>()
  const subjectCounts = new Map<string, number>()
  for (const row of rows) {
    const project = projectCounts.get(row.projectId) ?? {
      id: row.projectId,
      name: row.projectName,
      count: 0,
    }
    project.count += 1
    projectCounts.set(row.projectId, project)

    for (const tag of tags.get(row.id) ?? []) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
    }
    for (const subject of subjects.get(row.id) ?? []) {
      const key = `${subject.name}\u0000${subject.artistTag}`
      subjectCounts.set(key, (subjectCounts.get(key) ?? 0) + 1)
    }
  }

  const tagNames = [...tagCounts.keys()]
  const vocabulary =
    tagNames.length === 0
      ? []
      : db
          .select({
            name: schema.vocabularyTags.name,
            source: schema.vocabularyTags.source,
            category: schema.vocabularyTags.category,
          })
          .from(schema.vocabularyTags)
          .where(inArray(schema.vocabularyTags.name, tagNames))
          .all()
  const vocabularyMap = new Map(vocabulary.map((row) => [row.name, row]))

  const tagFacets = [...tagCounts.entries()]
    .map(([tag, count]) => {
      const row = vocabularyMap.get(tag)
      return {
        tag,
        count,
        source: row?.source ?? null,
        category: row?.category ?? null,
      }
    })
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))

  const subjectFacets = [...subjectCounts.entries()]
    .map(([key, count]) => {
      const [name = '', artistTag = ''] = key.split('\u0000')
      return { name, artistTag, count }
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

  const limit = Math.min(200, Math.max(1, input.limit ?? 50))
  const offset = Math.max(0, input.offset ?? 0)
  const nodes = rows.slice(offset, offset + limit).map((row) => ({
    annotationId: row.id,
    projectId: row.projectId,
    projectName: row.projectName,
    nodeId: row.nodeId,
    coverHash: row.coverHash,
    note: row.note,
    promptExcerpt: row.promptExcerpt,
    tags: tags.get(row.id) ?? [],
    subjects: subjects.get(row.id) ?? [],
    updatedAt: row.updatedAt.toISOString(),
  }))

  return {
    counts: { nodes: rows.length, projects: projectCounts.size },
    projects: [...projectCounts.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name),
    ),
    facets: { tags: tagFacets, subjects: subjectFacets },
    nodes,
  }
}

export function styleProjectCounts(): StyleProjectCount[] {
  const projects = db
    .select({ id: schema.projects.id, name: schema.projects.name })
    .from(schema.projects)
    .where(and(eq(schema.projects.kind, 'atlas'), isNull(schema.projects.deletedAt)))
    .orderBy(asc(schema.projects.name))
    .all()

  const nodeCounts = new Map(
    db
      .select({ projectId: schema.atlasNodes.projectId, value: count() })
      .from(schema.atlasNodes)
      .groupBy(schema.atlasNodes.projectId)
      .all()
      .map((row) => [row.projectId, Number(row.value)]),
  )
  const annotationRows = db
    .select({
      projectId: schema.nodeStyleAnnotations.projectId,
      updatedAt: schema.nodeStyleAnnotations.updatedAt,
    })
    .from(schema.nodeStyleAnnotations)
    .where(isNull(schema.nodeStyleAnnotations.detachedAt))
    .all()
  const annotated = new Map<string, { count: number; last: Date }>()
  for (const row of annotationRows) {
    const entry = annotated.get(row.projectId) ?? { count: 0, last: row.updatedAt }
    entry.count += 1
    if (row.updatedAt > entry.last) entry.last = row.updatedAt
    annotated.set(row.projectId, entry)
  }

  return projects.map((project) => {
    const entry = annotated.get(project.id)
    return {
      id: project.id,
      name: project.name,
      annotated: entry?.count ?? 0,
      total: nodeCounts.get(project.id) ?? 0,
      lastAnnotationAt: entry?.last.toISOString() ?? null,
    }
  })
}

export function searchTags(input: {
  q?: string
  source?: 'danbooru' | 'e621'
  category?: number
  limit?: number
}): TagSuggestion[] {
  const conditions = [eq(schema.vocabularyTags.active, true)]
  if (input.source) conditions.push(eq(schema.vocabularyTags.source, input.source))
  if (input.category !== undefined) {
    conditions.push(eq(schema.vocabularyTags.category, input.category))
  }
  if (input.q && input.q.trim().length > 0) {
    const pattern = `${escapeLike(normalizeTag(input.q))}%`
    conditions.push(
      sql`${schema.vocabularyTags.name} like ${pattern} escape '\\'`,
    )
  }

  return db
    .select({
      name: schema.vocabularyTags.name,
      source: schema.vocabularyTags.source,
      category: schema.vocabularyTags.category,
      postCount: schema.vocabularyTags.postCount,
    })
    .from(schema.vocabularyTags)
    .where(and(...conditions))
    .orderBy(desc(schema.vocabularyTags.postCount), asc(schema.vocabularyTags.name))
    .limit(Math.min(50, Math.max(1, input.limit ?? 20)))
    .all()
}

export function replaceAnnotations(projectId: string, annotations: StyleAnnotation[]): void {
  const timestamp = now()
  db.transaction((tx) => {
    tx.delete(schema.nodeStyleAnnotations)
      .where(eq(schema.nodeStyleAnnotations.projectId, projectId))
      .run()
    for (const annotation of annotations) {
      const id = crypto.randomUUID()
      tx.insert(schema.nodeStyleAnnotations)
        .values({
          id,
          projectId,
          nodeId: annotation.nodeId,
          note: annotation.note,
          promptExcerpt: annotation.promptExcerpt,
          detachedAt: annotation.detachedAt === null ? null : new Date(annotation.detachedAt),
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        .run()
      if (annotation.tags.length > 0) {
        tx.insert(schema.annotationTags)
          .values(annotation.tags.map((tag) => ({ annotationId: id, tag })))
          .run()
      }
      if (annotation.subjects.length > 0) {
        tx.insert(schema.annotationSubjects)
          .values(
            annotation.subjects.map((subject, position) => ({
              annotationId: id,
              position,
              kind: subject.kind,
              name: subject.name,
              artistTag: subject.artistTag,
              note: subject.note,
            })),
          )
          .run()
      }
    }
  })
}

export function replaceProjectLinks(
  projectId: string,
  links: { targetProjectId: string; label: string }[],
): number {
  let restored = 0
  db.transaction((tx) => {
    tx.delete(schema.projectLinks)
      .where(eq(schema.projectLinks.sourceId, projectId))
      .run()
    for (const link of links) {
      if (link.targetProjectId === projectId) continue
      const target = tx
        .select({ id: schema.projects.id })
        .from(schema.projects)
        .where(eq(schema.projects.id, link.targetProjectId))
        .get()
      if (!target) continue
      tx.insert(schema.projectLinks)
        .values({
          sourceId: projectId,
          targetId: link.targetProjectId,
          label: link.label,
          createdAt: now(),
        })
        .onConflictDoNothing()
        .run()
      restored += 1
    }
  })
  return restored
}

export function listProjectBacklinks(projectId: string): ProjectBacklink[] {
  getProjectRow(projectId)
  return db
    .select({
      sourceProjectId: schema.projectLinks.sourceId,
      label: schema.projectLinks.label,
      name: schema.projects.name,
      kind: schema.projects.kind,
      revision: schema.projects.revision,
    })
    .from(schema.projectLinks)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.projectLinks.sourceId))
    .where(eq(schema.projectLinks.targetId, projectId))
    .orderBy(asc(schema.projects.name))
    .all() as ProjectBacklink[]
}

export function listProjectLinks(projectId: string): ProjectLinkSummary[] {
  getProjectRow(projectId)
  return db
    .select({
      targetProjectId: schema.projectLinks.targetId,
      label: schema.projectLinks.label,
      name: schema.projects.name,
      kind: schema.projects.kind,
      revision: schema.projects.revision,
    })
    .from(schema.projectLinks)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.projectLinks.targetId))
    .where(eq(schema.projectLinks.sourceId, projectId))
    .orderBy(asc(schema.projects.name))
    .all() as ProjectLinkSummary[]
}

export function storedNameFor(asset: AtlasAsset): string {
  return storedName(asset.name, asset.hash)
}
