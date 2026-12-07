import { Elysia, t } from 'elysia'
import { parseRecord, storedName } from '@gencanvas/shared'
import { zipSync } from 'fflate'
import {
  RepoError,
  annotationSummaries,
  deleteAnnotation,
  getAnnotation,
  getAtlasDocument,
  listProjectAnnotations,
  restoreDetachedAnnotation,
  saveAnnotation,
  saveAtlasDocument,
} from '../db/repository'
import { snapshotProject } from '../backup/snapshot'
import { withProjectLock } from '../backup/lock'
import { AssetStore } from '../storage/assets'

export const atlas = new Elysia({ name: 'atlas' })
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
  .get('/atlas/projects/:id', ({ params }) => ({
    ...getAtlasDocument(params.id),
    annotations: annotationSummaries(params.id),
  }))
  .put(
    '/atlas/projects/:id',
    async ({ body, params }) => {
      const read = parseRecord(body.document)
      if (!read.ok) {
        throw new RepoError('VALIDATION_FAILED', `${read.code}: ${read.message}`)
      }
      if (read.record.name.trim().length === 0) {
        throw new RepoError('VALIDATION_FAILED', 'project name is empty')
      }

      return withProjectLock(params.id, () => {
        try {
          snapshotProject(params.id)
        } catch (error) {
          throw new RepoError(
            'SNAPSHOT_FAILED',
            `could not snapshot before save: ${String(error)}`,
          )
        }
        const saved = saveAtlasDocument(params.id, read.record, body.revision)
        return { ...saved, annotations: annotationSummaries(params.id) }
      })
    },
    {
      body: t.Object({
        document: t.Unknown(),
        revision: t.Integer({ minimum: 1 }),
      }),
    },
  )
  .get('/atlas/projects/:id/annotations/detached', ({ params }) =>
    listProjectAnnotations(params.id, true).filter((annotation) => annotation.detachedAt !== null),
  )
  .post(
    '/atlas/projects/:id/annotations/:nodeId/restore',
    async ({ body, params }) => {
      return withProjectLock(params.id, () => {
        try {
          snapshotProject(params.id)
        } catch (error) {
          throw new RepoError(
            'SNAPSHOT_FAILED',
            `could not snapshot before restoring annotation: ${String(error)}`,
          )
        }
        return restoreDetachedAnnotation(params.id, params.nodeId, body.targetNodeId)
      })
    },
    { body: t.Object({ targetNodeId: t.String({ minLength: 1 }) }) },
  )
  .get('/atlas/projects/:id/annotations', ({ params }) =>
    listProjectAnnotations(params.id),
  )
  .get('/atlas/projects/:id/nodes/:nodeId/annotation', ({ params }) =>
    getAnnotation(params.id, params.nodeId),
  )
  .put(
    '/atlas/projects/:id/nodes/:nodeId/annotation',
    async ({ body, params }) => {
      const payload = {
        ...(body.note === undefined ? {} : { note: body.note }),
        ...(body.promptExcerpt === undefined ? {} : { promptExcerpt: body.promptExcerpt }),
        ...(body.tags === undefined ? {} : { tags: body.tags }),
        ...(body.subjects === undefined
          ? {}
          : {
              subjects: body.subjects.map((subject) => ({
                kind: subject.kind,
                name: subject.name,
                artistTag: subject.artistTag ?? '',
                note: subject.note ?? '',
              })),
            }),
      }
      return withProjectLock(params.id, () => {
        try {
          snapshotProject(params.id)
        } catch (error) {
          throw new RepoError(
            'SNAPSHOT_FAILED',
            `could not snapshot before annotation: ${String(error)}`,
          )
        }
        return saveAnnotation(params.id, params.nodeId, payload)
      })
    },
    {
      body: t.Object({
        note: t.Optional(t.String()),
        promptExcerpt: t.Optional(t.String()),
        tags: t.Optional(t.Array(t.String())),
        subjects: t.Optional(
          t.Array(
            t.Object({
              kind: t.Union([t.Literal('artist'), t.Literal('material'), t.Literal('other')]),
              name: t.String(),
              artistTag: t.Optional(t.String()),
              note: t.Optional(t.String()),
            }),
          ),
        ),
      }),
    },
  )
  .delete('/atlas/projects/:id/nodes/:nodeId/annotation', async ({ params }) =>
    withProjectLock(params.id, () => {
      try {
        snapshotProject(params.id)
      } catch (error) {
        throw new RepoError(
          'SNAPSHOT_FAILED',
          `could not snapshot before annotation delete: ${String(error)}`,
        )
      }
      deleteAnnotation(params.id, params.nodeId)
      return { ok: true }
    }),
  )
  .get('/atlas/projects/:id/export', async ({ params }) => {
    const { document } = getAtlasDocument(params.id)
    const annotations = listProjectAnnotations(params.id)
    const projectName = document.name.replace(/[\\/]/g, '_') || 'project'
    const files: Record<string, Uint8Array> = {}

    const exportedDocument = {
      ...document,
      assets: document.assets.map((asset) => ({
        ...asset,
        path: `assets/${storedName(asset.name, asset.hash)}`,
      })),
    }
    files[`${projectName}/${projectName}.atlas.json`] = new TextEncoder().encode(
      `${JSON.stringify(exportedDocument, null, 2)}\n`,
    )
    files[`${projectName}/annotations.json`] = new TextEncoder().encode(
      `${JSON.stringify(
        {
          format: 'prompt-atlas-annotations',
          version: 1,
          annotations: annotations.map((annotation) => ({
            nodeId: annotation.nodeId,
            note: annotation.note,
            promptExcerpt: annotation.promptExcerpt,
            tags: annotation.tags,
            subjects: annotation.subjects,
            updatedAt: annotation.updatedAt,
          })),
        },
        null,
        2,
      )}\n`,
    )

    const store = new AssetStore()
    for (const asset of document.assets) {
      if (!store.has(asset.hash)) continue
      const bytes = new Uint8Array(await store.file(asset.hash).arrayBuffer())
      files[`${projectName}/assets/${storedName(asset.name, asset.hash)}`] = bytes
    }

    const zip = zipSync(files, { level: 0 })
    return new Response(zip, {
      headers: {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="${projectName}.zip"`,
      },
    })
  })
