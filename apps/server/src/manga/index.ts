import { Elysia, t } from 'elysia'
import { parseMangaDocument } from '@gencanvas/shared'
import { RepoError, getMangaDocument, saveMangaDocument } from '../db/repository'
import { snapshotProject } from '../backup/snapshot'
import { withProjectLock } from '../backup/lock'
import { attachFontSubsets } from './fonts'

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

export const manga = new Elysia({ name: 'manga' })
  .onError(({ error, set }) => {
    if (error instanceof RepoError) {
      set.status = status[error.code]
      return { error: error.code, message: error.message }
    }
  })
  .get('/manga/projects/:id', ({ params }) => getMangaDocument(params.id))
  .put(
    '/manga/projects/:id',
    async ({ body, params }) => {
      const parsed = parseMangaDocument(body.document)
      if (!parsed.ok) {
        throw new RepoError('VALIDATION_FAILED', `${parsed.code}: ${parsed.message}`)
      }
      return withProjectLock(params.id, async () => {
        await attachFontSubsets(params.id, parsed.document)
        if (!body.autosave) {
          try {
            snapshotProject(params.id)
          } catch (error) {
            throw new RepoError(
              'SNAPSHOT_FAILED',
              `could not snapshot before Manga save: ${String(error)}`,
            )
          }
        }
        return saveMangaDocument(params.id, parsed.document, body.revision)
      })
    },
    {
      body: t.Object({
        document: t.Unknown(),
        revision: t.Integer({ minimum: 1 }),
        autosave: t.Optional(t.Boolean()),
      }),
    },
  )
