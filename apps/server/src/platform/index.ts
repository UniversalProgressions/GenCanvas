import { Elysia, t } from 'elysia'
import { hashBytes } from '@gencanvas/shared'
import { AssetStore } from '../storage/assets'
import {
  RepoError,
  createCollection,
  createProject,
  deleteCollection,
  getAsset,
  getProjectSummary,
  linkProjectAsset,
  listCollections,
  listProjectBacklinks,
  listProjectLinks,
  listProjects,
  searchStyles,
  replaceProjectLinks,
  searchTags,
  softDeleteProject,
  styleProjectCounts,
  updateCollection,
  updateProject,
  upsertAsset,
} from '../db/repository'
import { pruneBackups, snapshotProject, snapshotRetention } from '../backup/snapshot'
import { withProjectLock } from '../backup/lock'
import { collectStorageGarbage, storageReport } from '../storage/inventory'

const kind = t.Union([t.Literal('atlas'), t.Literal('manga')])
const idOrNull = t.Optional(t.Union([t.String({ minLength: 1 }), t.Null()]))
const store = new AssetStore()

function isImageMime(mime: string): boolean {
  return mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp'
}

function hasImageExtension(name: string): boolean {
  return /\.(png|jpe?g|webp)$/i.test(name)
}

function isFontMime(mime: string): boolean {
  return (
    mime === 'font/ttf' ||
    mime === 'font/otf' ||
    mime === 'font/woff' ||
    mime === 'font/woff2' ||
    mime === 'application/font-woff' ||
    mime === 'application/x-font-ttf' ||
    mime === 'application/x-font-otf'
  )
}

function hasFontExtension(name: string): boolean {
  return /\.(ttf|otf|woff2?)$/i.test(name)
}

function fontMimeForName(name: string): string {
  return name.toLowerCase().endsWith('.woff2')
    ? 'font/woff2'
    : name.toLowerCase().endsWith('.woff')
      ? 'font/woff'
      : name.toLowerCase().endsWith('.otf')
        ? 'font/otf'
        : 'font/ttf'
}

export const platform = new Elysia({ name: 'platform' })
  .onError(({ error, set }) => {
    if (error instanceof RepoError) {
      const status: Record<RepoError['code'], number> = {
        NOT_FOUND: 404,
        NODE_NOT_FOUND: 404,
        ANNOTATION_EMPTY: 422,
        VALIDATION_FAILED: 422,
        PROJECT_CHANGED: 409,
        COLLECTION_NOT_EMPTY: 409,
        NAME_TAKEN: 409,
        UNSUPPORTED_ASSET: 415,
        ASSET_TOO_LARGE: 413,
        SNAPSHOT_FAILED: 503,
      }
      set.status = status[error.code]
      return { error: error.code, message: error.message }
    }
  })
  .get('/health', () => ({ ok: true }))
  .get('/collections', () => listCollections())
  .post(
    '/collections',
    ({ body }) => createCollection({ name: body.name, parentId: body.parentId ?? null }),
    { body: t.Object({ name: t.String({ minLength: 1 }), parentId: idOrNull }) },
  )
  .patch(
    '/collections/:id',
    ({ body, params }) =>
      updateCollection(params.id, {
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.parentId === undefined ? {} : { parentId: body.parentId }),
        ...(body.position === undefined ? {} : { position: body.position }),
      }),
    {
      body: t.Object({
        name: t.Optional(t.String({ minLength: 1 })),
        parentId: idOrNull,
        position: t.Optional(t.Integer({ minimum: 0 })),
      }),
    },
  )
  .delete('/collections/:id', ({ params }) => {
    deleteCollection(params.id)
    return { ok: true }
  })
  .get(
    '/projects',
    ({ query }) =>
      listProjects({
        ...(query.kind === undefined ? {} : { kind: query.kind }),
        ...(query.collectionId === undefined ? {} : { collectionId: query.collectionId }),
      }),
    {
      query: t.Object({
        kind: t.Optional(kind),
        collectionId: t.Optional(t.String({ minLength: 1 })),
      }),
    },
  )
  .get('/projects/:id', ({ params }) => getProjectSummary(params.id))
  .post(
    '/projects',
    ({ body }) =>
      createProject({
        kind: body.kind,
        name: body.name,
        collectionId: body.collectionId ?? null,
      }),
    {
      body: t.Object({
        kind,
        name: t.String({ minLength: 1 }),
        collectionId: idOrNull,
      }),
    },
  )
  .get('/projects/:id/links', ({ params }) => listProjectLinks(params.id))
  .get('/projects/:id/backlinks', ({ params }) => listProjectBacklinks(params.id))
  .put(
    '/projects/:id/links',
    ({ body, params }) => {
      const source = getProjectSummary(params.id)
      if (source.kind !== 'manga') {
        throw new RepoError('VALIDATION_FAILED', 'only Manga projects can link Atlas projects')
      }
      const links = body.links.map((link) => {
        if (link.targetProjectId === params.id) {
          throw new RepoError('VALIDATION_FAILED', 'a project cannot link itself')
        }
        const target = getProjectSummary(link.targetProjectId)
        if (target.kind !== 'atlas') {
          throw new RepoError('VALIDATION_FAILED', 'a Manga project can only link Atlas projects')
        }
        return { targetProjectId: link.targetProjectId, label: link.label?.trim() ?? '' }
      })
      replaceProjectLinks(params.id, links)
      return listProjectLinks(params.id)
    },
    {
      body: t.Object({
        links: t.Array(
          t.Object({
            targetProjectId: t.String({ minLength: 1 }),
            label: t.Optional(t.String({ maxLength: 200 })),
          }),
          { maxItems: 100 },
        ),
      }),
    },
  )
  .patch(
    '/projects/:id',
    ({ body, params }) =>
      updateProject(params.id, {
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.collectionId === undefined ? {} : { collectionId: body.collectionId }),
      }),
    {
      body: t.Object({
        name: t.Optional(t.String({ minLength: 1 })),
        collectionId: idOrNull,
      }),
    },
  )
  .delete('/projects/:id', async ({ params }) =>
    withProjectLock(params.id, () => {
      // The snapshot is the recovery story for a delete, so a failed snapshot blocks the delete.
      try {
        snapshotProject(params.id)
      } catch (error) {
        throw new RepoError('SNAPSHOT_FAILED', `could not snapshot before delete: ${String(error)}`)
      }
      softDeleteProject(params.id)
      return { ok: true }
    }),
  )
  .post(
    '/projects/:id/assets',
    async ({ body, params, set }) => {
      getProjectSummary(params.id)
      const file = body.file
      const name = file.name
      if (
        !isImageMime(file.type) &&
        !isFontMime(file.type) &&
        !hasImageExtension(name) &&
        !hasFontExtension(name)
      ) {
        throw new RepoError(
          'UNSUPPORTED_ASSET',
          'only PNG, JPEG, WebP images and TTF/OTF/WOFF/WOFF2 fonts are accepted',
        )
      }
      if (file.size > 50 * 1024 * 1024) {
        throw new RepoError('ASSET_TOO_LARGE', 'asset exceeds 50 MB')
      }

      const bytes = new Uint8Array(await file.arrayBuffer())
      const hash = await hashBytes(bytes)
      const storageKey = store.write(hash, bytes)
      const mime = hasFontExtension(name) ? fontMimeForName(name) : file.type || 'image/png'
      upsertAsset({ hash, mime, size: bytes.byteLength, storageKey })
      const mtime = Number.isFinite(file.lastModified) ? file.lastModified : Date.now()
      linkProjectAsset({
        projectId: params.id,
        hash,
        name,
        size: bytes.byteLength,
        mtime,
      })

      set.status = 201
      return { asset: { hash, name, size: bytes.byteLength, mtime, mime } }
    },
    {
      body: t.Object({ file: t.File({ maxSize: '50m' }) }),
    },
  )
  .get(
    '/tags',
    ({ query }) =>
      searchTags({
        ...(query.q === undefined ? {} : { q: query.q }),
        ...(query.source === undefined ? {} : { source: query.source }),
        ...(query.category === undefined || Number.isNaN(Number(query.category))
          ? {}
          : { category: Number(query.category) }),
        ...(query.limit === undefined || Number.isNaN(Number(query.limit))
          ? {}
          : { limit: Number(query.limit) }),
      }),
    {
      query: t.Object({
        q: t.Optional(t.String()),
        source: t.Optional(t.Union([t.Literal('danbooru'), t.Literal('e621')])),
        category: t.Optional(t.String()),
        limit: t.Optional(t.String()),
      }),
    },
  )
  .get(
    '/styles/search',
    ({ query }) =>
      searchStyles({
        ...(query.q === undefined ? {} : { q: query.q }),
        ...(query.tags === undefined
          ? {}
          : { tags: query.tags.split(',').map((tag) => tag.trim()).filter(Boolean) }),
        ...(query.projectId === undefined ? {} : { projectId: query.projectId }),
        ...(query.collectionId === undefined ? {} : { collectionId: query.collectionId }),
        ...(query.limit === undefined || Number.isNaN(Number(query.limit))
          ? {}
          : { limit: Number(query.limit) }),
        ...(query.offset === undefined || Number.isNaN(Number(query.offset))
          ? {}
          : { offset: Number(query.offset) }),
      }),
    {
      query: t.Object({
        q: t.Optional(t.String()),
        tags: t.Optional(t.String()),
        projectId: t.Optional(t.String()),
        collectionId: t.Optional(t.String()),
        limit: t.Optional(t.String()),
        offset: t.Optional(t.String()),
      }),
    },
  )
  .get('/styles/projects', () => styleProjectCounts())
  .get('/storage', () => storageReport())
  .post(
    '/storage/gc',
    ({ body }) => collectStorageGarbage(body.dryRun ?? true, body.deep ?? false),
    {
      body: t.Object({ dryRun: t.Optional(t.Boolean()), deep: t.Optional(t.Boolean()) }),
    },
  )
  .post(
    '/storage/snapshots/prune',
    ({ body }) => {
      if (storageReport().scanErrors > 0) {
        throw new RepoError('VALIDATION_FAILED', 'storage scan is incomplete; refusing to prune')
      }
      return pruneBackups(body.keep ?? snapshotRetention())
    },
    {
      body: t.Object({ keep: t.Optional(t.Integer({ minimum: 1, maximum: 1000 })) }),
    },
  )
  .get('/assets/:hash', ({ params, set }) => {
    const row = getAsset(params.hash)
    if (!row) {
      set.status = 404
      return { error: 'NOT_FOUND', message: 'asset does not exist' }
    }
    set.headers['content-type'] = row.mime
    set.headers['cache-control'] = 'public, max-age=31536000, immutable'
    return store.file(row.hash)
  })
