import { Elysia, t } from 'elysia'
import { hashBytes, parseMangaDocument } from '@gencanvas/shared'
import {
  RepoError,
  findMangaPanel,
  getMangaDocument,
  linkProjectAsset,
  saveMangaDocument,
  upsertAsset,
} from '../db/repository'
import { snapshotProject } from '../backup/snapshot'
import { withProjectLock } from '../backup/lock'
import { AssetStore } from '../storage/assets'
import { ForgeError, forgeListLoras, forgeListModels } from '../forge/client'
import { paintProviderFromEnv } from '../paint/provider'
import { attachFontSubsets } from './fonts'

const store = new AssetStore()

function base64Size(value: string): number {
  const raw = value.replace(/^data:[^;]+;base64,/, '')
  return Math.floor((raw.length * 3) / 4)
}

function extension(mime: string): string {
  return mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png'
}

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
    if (error instanceof ForgeError) {
      set.status = error.code === 'FORGE_TIMEOUT' ? 504 : 502
      return { error: error.code, message: error.message }
    }
  })
  .get('/manga/projects/:id', ({ params }) => getMangaDocument(params.id))
  .get('/manga/forge/models', () => forgeListModels())
  .get('/manga/forge/loras', () => forgeListLoras())
  .post(
    '/manga/projects/:id/panels/:panelId/paint',
    async ({ body, params, set }) => {
      findMangaPanel(params.id, params.panelId)
      if (base64Size(body.image) > 20 * 1024 * 1024) {
        throw new RepoError('ASSET_TOO_LARGE', 'panel image exceeds 20 MB')
      }
      if (base64Size(body.mask) > 8 * 1024 * 1024) {
        throw new RepoError('ASSET_TOO_LARGE', 'mask exceeds 8 MB')
      }

      const provider = paintProviderFromEnv()
      const result = await provider.paint({
        image: body.image,
        mask: body.mask,
        prompt: body.prompt,
        ...(body.negativePrompt === undefined ? {} : { negativePrompt: body.negativePrompt }),
        width: body.width,
        height: body.height,
        denoisingStrength: body.denoisingStrength,
        ...(body.steps === undefined ? {} : { steps: body.steps }),
        ...(body.cfgScale === undefined ? {} : { cfgScale: body.cfgScale }),
        ...(body.samplerName === undefined ? {} : { samplerName: body.samplerName }),
        ...(body.maskBlur === undefined ? {} : { maskBlur: body.maskBlur }),
        ...(body.inpaintingFill === undefined
          ? {}
          : { inpaintingFill: body.inpaintingFill as 0 | 1 | 2 | 3 }),
        ...(body.inpaintFullRes === undefined ? {} : { inpaintFullRes: body.inpaintFullRes }),
        ...(body.inpaintFullResPadding === undefined
          ? {}
          : { inpaintFullResPadding: body.inpaintFullResPadding }),
        ...(body.seed === undefined ? {} : { seed: body.seed }),
        ...(body.modelCheckpoint === undefined ? {} : { modelCheckpoint: body.modelCheckpoint }),
        ...(body.loras === undefined ? {} : { loras: body.loras }),
      })

      const hash = await hashBytes(result.bytes as Uint8Array<ArrayBuffer>)
      const storageKey = store.write(hash, result.bytes as Uint8Array<ArrayBuffer>)
      const size = result.bytes.byteLength
      const mtime = Date.now()
      upsertAsset({ hash, mime: result.mime, size, storageKey })
      linkProjectAsset({
        projectId: params.id,
        hash,
        name: `${params.panelId}-paint-${mtime}.${extension(result.mime)}`,
        size,
        mtime,
      })
      set.status = 201
      return { asset: { hash, mime: result.mime, size } }
    },
    {
      body: t.Object({
        image: t.String({ minLength: 1 }),
        mask: t.String({ minLength: 1 }),
        prompt: t.String({ maxLength: 4000 }),
        negativePrompt: t.Optional(t.String({ maxLength: 4000 })),
        width: t.Integer({ minimum: 1, maximum: 8192 }),
        height: t.Integer({ minimum: 1, maximum: 8192 }),
        denoisingStrength: t.Number({ minimum: 0, maximum: 1 }),
        steps: t.Optional(t.Integer({ minimum: 1, maximum: 150 })),
        cfgScale: t.Optional(t.Number({ minimum: 0, maximum: 30 })),
        samplerName: t.Optional(t.String({ maxLength: 100 })),
        maskBlur: t.Optional(t.Integer({ minimum: 0, maximum: 64 })),
        inpaintingFill: t.Optional(t.Integer({ minimum: 0, maximum: 3 })),
        inpaintFullRes: t.Optional(t.Boolean()),
        inpaintFullResPadding: t.Optional(t.Integer({ minimum: 0, maximum: 512 })),
        seed: t.Optional(t.Integer({ minimum: -1 })),
        modelCheckpoint: t.Optional(t.String({ maxLength: 500 })),
        loras: t.Optional(
          t.Array(
            t.Object({
              name: t.String({ minLength: 1, maxLength: 300 }),
              weight: t.Number({ minimum: -2, maximum: 2 }),
            }),
            { maxItems: 20 },
          ),
        ),
      }),
    },
  )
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
