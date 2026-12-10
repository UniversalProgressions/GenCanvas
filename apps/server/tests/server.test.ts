import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { hashBytes, type AtlasProjectRecord, type MangaDocument } from '@gencanvas/shared'
import { unzipSync } from 'fflate'

let app: { handle: (request: Request) => Promise<Response> }
let backupDir: string
let work: string
let projectId: string
let assetHash: string
let assetSize: number

const json = (body: unknown, method = 'POST'): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), 'sdtoolbox-server-'))
  process.env.DATABASE_PATH = join(work, 'test.sqlite')
  process.env.ASSET_DIR = join(work, 'assets')
  process.env.BACKUP_DIR = join(work, 'backups')
  backupDir = process.env.BACKUP_DIR

  await import('../src/db/migrate')
  const module = await import('../src/app')
  app = module.app
})

afterAll(() => {
  rmSync(work, { recursive: true, force: true })
})

async function call(path: string, init?: RequestInit): Promise<Response> {
  return app.handle(new Request(`http://localhost${path}`, init))
}

describe('platform + atlas', () => {
  test('health', async () => {
    const response = await call('/api/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
  })

  test('creates a collection and project, uploads an asset, and round-trips a document', async () => {
    const collectionResponse = await call(
      '/api/collections',
      json({ name: 'Studies' }),
    )
    expect(collectionResponse.status).toBe(200)
    const collection = (await collectionResponse.json()) as { id: string }

    const projectResponse = await call(
      '/api/projects',
      json({ kind: 'atlas', name: 'Oil study', collectionId: collection.id }),
    )
    expect(projectResponse.status).toBe(200)
    const project = (await projectResponse.json()) as { id: string }
    projectId = project.id

    const bytes = new Uint8Array(
      readFileSync(resolve(import.meta.dir, '../../atlas/test-fixtures/heavy/1.png')),
    )
    const form = new FormData()
    form.append('file', new File([bytes], 'one.png', { type: 'image/png' }))
    const uploadResponse = await call(`/api/projects/${projectId}/assets`, {
      method: 'POST',
      body: form,
    })
    expect(uploadResponse.status).toBe(201)
    const uploaded = (await uploadResponse.json()) as {
      asset: { hash: string; size: number }
    }
    assetHash = uploaded.asset.hash
    assetSize = uploaded.asset.size

    const assetResponse = await call(`/api/assets/${assetHash}`)
    expect(assetResponse.status).toBe(200)
    expect(assetResponse.headers.get('cache-control')).toContain('immutable')
    expect((await assetResponse.arrayBuffer()).byteLength).toBe(assetSize)

    const document: AtlasProjectRecord = {
      format: 'prompt-atlas',
      version: 1,
      root: 'Oil study',
      name: 'Oil study',
      savedAt: '',
      assets: [{ hash: assetHash, name: 'one.png', size: assetSize }],
      nodes: [
        {
          id: 'node-1',
          x: 120,
          y: 80,
          note: 'oil, plump',
          pivot: true,
          cover: assetHash,
          images: [assetHash],
        },
      ],
      edges: [],
      viewport: { x: 12, y: 24, zoom: 1.25 },
    }

    const saveResponse = await call(
      `/api/atlas/projects/${projectId}`,
      json({ document, revision: 1 }, 'PUT'),
    )
    expect(saveResponse.status).toBe(200)
    const saved = (await saveResponse.json()) as {
      revision: number
      document: AtlasProjectRecord
    }
    expect(saved.revision).toBe(2)
    expect(saved.document.nodes[0]?.note).toBe('oil, plump')
    expect(saved.document.nodes[0]?.cover).toBe(assetHash)
    expect(saved.document.assets[0]?.hash).toBe(assetHash)
    expect(saved.document.viewport).toEqual({ x: 12, y: 24, zoom: 1.25 })

    const stale = await call(
      `/api/atlas/projects/${projectId}`,
      json({ document, revision: 1 }, 'PUT'),
    )
    expect(stale.status).toBe(409)

    const opened = await call(`/api/atlas/projects/${projectId}`)
    expect(opened.status).toBe(200)
    const openedBody = (await opened.json()) as {
      revision: number
      document: AtlasProjectRecord
    }
    expect(openedBody.revision).toBe(2)
    expect(openedBody.document.nodes[0]?.images).toEqual([assetHash])

    const backups = join(backupDir, projectId)
    expect(existsSync(backups)).toBe(true)
    const files = readFileSync(
      join(backups, (await import('node:fs')).readdirSync(backups)[0]!),
      'utf8',
    )
    expect(files).toContain('sdtoolbox-project-backup')
  })

  test('saves an annotation and searches Styles', async () => {
    const response = await call(
      `/api/atlas/projects/${projectId}/nodes/node-1/annotation`,
      json(
        {
          note: '欧美画师，人体写实，油画质感',
          promptExcerpt: 'oil painting, realistic',
          tags: ['oil_painting', 'plump', 'not_in_vocab'],
          subjects: [
            { kind: 'artist', name: 'Some Artist', artistTag: 'some_artist', note: '' },
          ],
        },
        'PUT',
      ),
    )
    expect(response.status).toBe(200)
    const annotation = (await response.json()) as {
      id: string
      tags: string[]
      subjects: { name: string }[]
    }
    expect([...annotation.tags].sort()).toEqual(
      ['not_in_vocab', 'oil_painting', 'plump'].sort(),
    )
    expect(annotation.subjects[0]?.name).toBe('Some Artist')

    const project = await call(`/api/atlas/projects/${projectId}`)
    const projectBody = (await project.json()) as {
      annotations: { nodeId: string; tagsCount: number }[]
    }
    expect(projectBody.annotations[0]?.nodeId).toBe('node-1')
    expect(projectBody.annotations[0]?.tagsCount).toBe(3)

    const annotations = await call(`/api/atlas/projects/${projectId}/annotations`)
    expect(annotations.status).toBe(200)
    expect(((await annotations.json()) as unknown[]).length).toBe(1)

    const search = await call('/api/styles/search?q=paint')
    expect(search.status).toBe(200)
    const found = (await search.json()) as {
      counts: { nodes: number; projects: number }
      projects: { id: string; count: number }[]
      facets: { tags: { tag: string; count: number }[] }
      nodes: { nodeId: string; tags: string[] }[]
    }
    expect(found.counts).toEqual({ nodes: 1, projects: 1 })
    expect(found.projects[0]?.id).toBe(projectId)
    expect(found.facets.tags.some((tag) => tag.tag === 'oil_painting')).toBe(true)
    expect(found.nodes[0]?.nodeId).toBe('node-1')

    const exact = await call('/api/styles/search?tags=oil_painting,plump')
    expect(((await exact.json()) as { counts: { nodes: number } }).counts.nodes).toBe(1)

    const projects = await call('/api/styles/projects')
    const counts = (await projects.json()) as {
      id: string
      annotated: number
      total: number
    }[]
    expect(counts.find((row) => row.id === projectId)).toMatchObject({
      annotated: 1,
      total: 1,
    })

    const missing = await call(
      `/api/atlas/projects/${projectId}/nodes/nope/annotation`,
      json({ note: 'x' }, 'PUT'),
    )
    expect(missing.status).toBe(404)

    const empty = await call(
      `/api/atlas/projects/${projectId}/nodes/node-1/annotation`,
      json({}, 'PUT'),
    )
    expect(empty.status).toBe(422)
  })

  test('imports vocabulary and canonicalizes annotations', async () => {
    const { importVocabulary } = await import('../src/import/vocabulary')
    const fixture = join(work, 'vocabulary.csv')
    writeFileSync(
      fixture,
      [
        'oil_painting,5,100,"oil,oily"',
        'artist_name,1,50,"artist_alias"',
        'canine,12,80,"dog"',
      ].join('\n'),
    )
    const summary = importVocabulary(fixture, { license: 'test' })
    expect(summary.tags).toBe(3)
    expect(summary.aliases).toBe(4)
    expect(summary.danbooru).toBe(2)
    expect(summary.e621).toBe(1)

    const update = await call(
      `/api/atlas/projects/${projectId}/nodes/node-1/annotation`,
      json(
        {
          note: 'oil study',
          tags: ['oil'],
          subjects: [
            { kind: 'artist', name: 'Some Artist', artistTag: 'artist_alias', note: '' },
          ],
        },
        'PUT',
      ),
    )
    expect(update.status).toBe(200)
    const annotation = (await update.json()) as {
      tags: string[]
      subjects: { artistTag: string }[]
    }
    expect(annotation.tags).toEqual(['oil_painting'])
    expect(annotation.subjects[0]?.artistTag).toBe('artist_name')

    const tags = await call('/api/tags?q=oil')
    const suggestions = (await tags.json()) as { name: string; source: string }[]
    expect(suggestions.some((tag) => tag.name === 'oil_painting' && tag.source === 'danbooru')).toBe(true)

    const e621 = await call('/api/tags?source=e621&q=can')
    expect(((await e621.json()) as { name: string }[])[0]?.name).toBe('canine')

    const search = await call('/api/styles/search?q=oil')
    expect(((await search.json()) as { counts: { nodes: number } }).counts.nodes).toBe(1)
  })

  test('detaches, lists and restores an annotation onto a new node', async () => {
    const current = (await (await call(`/api/atlas/projects/${projectId}`)).json()) as {
      document: AtlasProjectRecord
      revision: number
    }
    const annotatedNode = current.document.nodes[0]!
    const withoutNode: AtlasProjectRecord = {
      ...current.document,
      nodes: [],
      edges: [],
    }
    expect(
      (
        await call(
          `/api/atlas/projects/${projectId}`,
          json({ document: withoutNode, revision: current.revision }, 'PUT'),
        )
      ).status,
    ).toBe(200)

    const detached = await call(`/api/atlas/projects/${projectId}/annotations`)
    expect(((await detached.json()) as unknown[]).length).toBe(0)
    const detachedSearch = await call('/api/styles/search?q=oil')
    expect(((await detachedSearch.json()) as { counts: { nodes: number } }).counts.nodes).toBe(0)

    const afterDetach = (await (await call(`/api/atlas/projects/${projectId}`)).json()) as {
      document: AtlasProjectRecord
      revision: number
    }
    const targetNode = { ...annotatedNode, id: 'restored-target-node' }
    const restoredDoc: AtlasProjectRecord = {
      ...afterDetach.document,
      nodes: [targetNode],
      edges: [],
    }
    expect(
      (
        await call(
          `/api/atlas/projects/${projectId}`,
          json({ document: restoredDoc, revision: afterDetach.revision }, 'PUT'),
        )
      ).status,
    ).toBe(200)

    const detachedList = await call(`/api/atlas/projects/${projectId}/annotations/detached`)
    expect(detachedList.status).toBe(200)
    const detachedRows = (await detachedList.json()) as {
      nodeId: string
      detachedAt: string | null
    }[]
    expect(detachedRows).toHaveLength(1)
    expect(detachedRows[0]?.nodeId).toBe(annotatedNode.id)
    expect(detachedRows[0]?.detachedAt).not.toBeNull()

    const restored = await call(
      `/api/atlas/projects/${projectId}/annotations/${encodeURIComponent(annotatedNode.id)}/restore`,
      json({ targetNodeId: targetNode.id }),
    )
    expect(restored.status).toBe(200)
    const restoredAnnotation = (await restored.json()) as { nodeId: string }
    expect(restoredAnnotation.nodeId).toBe(targetNode.id)

    const reattached = await call(`/api/atlas/projects/${projectId}/annotations`)
    const liveRows = (await reattached.json()) as { nodeId: string }[]
    expect(liveRows).toHaveLength(1)
    expect(liveRows[0]?.nodeId).toBe(targetNode.id)
  })

  test('exports a usable zip', async () => {
    const response = await call(`/api/atlas/projects/${projectId}/export`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/zip')
    const zip = unzipSync(new Uint8Array(await response.arrayBuffer()))
    const names = Object.keys(zip)
    expect(names).toContain('Oil study/Oil study.atlas.json')
    expect(names).toContain('Oil study/annotations.json')
    expect(names.some((name) => name.startsWith('Oil study/assets/'))).toBe(true)
  })

  test('round-trips a Manga page and restores its snapshot', async () => {
    const created = await call(
      '/api/projects',
      json({ kind: 'manga', name: 'Manga smoke' }),
    )
    expect(created.status).toBe(200)
    const project = (await created.json()) as { id: string; revision: number }

    const linked = await call(
      `/api/projects/${project.id}/links`,
      json({ links: [{ targetProjectId: projectId, label: 'Style source' }] }, 'PUT'),
    )
    expect(linked.status).toBe(200)
    expect(((await linked.json()) as { name: string }[])[0]?.name).toBe('Oil study')
    const links = await call(`/api/projects/${project.id}/links`)
    expect(((await links.json()) as { label: string }[])[0]?.label).toBe('Style source')
    const backlinks = await call(`/api/projects/${projectId}/backlinks`)
    expect(((await backlinks.json()) as { name: string }[])[0]?.name).toBe('Manga smoke')

    const document: MangaDocument = {
      format: 'sdtoolbox-manga',
      version: 2,
      pages: [
        {
          id: 'page-1',
          width: 1200,
          height: 1800,
          background: '#ffffff',
          panels: [
            {
              id: 'panel-1',
              x: 80,
              y: 100,
              width: 500,
              height: 400,
              imageHash: assetHash,
              imageX: 0,
              imageY: 0,
              imageScale: 1,
              imageRotation: 15,
              imageFlipX: true,
              imageFlipY: false,
              imageCropX: 0.1,
              imageCropY: 0.2,
              imageCropWidth: 0.7,
              imageCropHeight: 0.6,
              imageFilter: 'mono',
              rasterWidth: 1024,
              rasterHeight: 768,
              rasterFit: 'cover',
              split: {
                id: 'split-1',
                source: { x: 80, y: 100, width: 500, height: 400 },
                line: { x1: 80, y1: 180, x2: 580, y2: 320 },
                side: 1,
              },
              layers: [
                {
                  id: 'layer-group-1',
                  kind: 'group',
                  name: 'Group 1',
                  visible: true,
                  locked: false,
                  includeInModel: false,
                  opacity: 0.8,
                  x: 0,
                  y: 0,
                  width: 500,
                  height: 400,
                },
                {
                  id: 'layer-paint-1',
                  kind: 'paint',
                  name: 'Paint 1',
                  visible: true,
                  locked: false,
                  includeInModel: true,
                  opacity: 1,
                  groupId: 'layer-group-1',
                  assetHash,
                  maskHash: assetHash,
                  maskFeather: 8,
                  x: 0,
                  y: 0,
                  width: 500,
                  height: 400,
                },
                {
                  id: 'layer-text-1',
                  kind: 'text',
                  name: 'Caption',
                  visible: true,
                  locked: false,
                  includeInModel: false,
                  opacity: 1,
                  blendMode: 'multiply',
                  groupId: 'layer-group-1',
                  x: 24,
                  y: 24,
                  width: 300,
                  height: 100,
                  text: 'Hello panel',
                  fontFamily: 'sans-serif',
                  fontSize: 32,
                  fontWeight: 700,
                  lineHeight: 1.5,
                  letterSpacing: 2,
                  autoFit: true,
                  minFontSize: 12,
                  color: '#111111',
                  align: 'left',
                  writingMode: 'vertical',
                  strokeColor: '#ffffff',
                  strokeWidth: 2,
                  shadowColor: '#ff0000',
                  shadowBlur: 3,
                  shadowOffsetX: 4,
                  shadowOffsetY: 5,
                },
                {
                  id: 'layer-reference-1',
                  kind: 'reference',
                  name: 'Reference',
                  visible: true,
                  locked: false,
                  includeInModel: false,
                  opacity: 0.4,
                  assetHash,
                  x: 0,
                  y: 0,
                  width: 500,
                  height: 400,
                },
              ],
            },
          ],
        },
      ],
    }

    const saved = await call(
      `/api/manga/projects/${project.id}`,
      json({ document, revision: 1 }, 'PUT'),
    )
    expect(saved.status).toBe(200)
    const savedBody = (await saved.json()) as {
      revision: number
      document: MangaDocument
    }
    expect(savedBody.revision).toBe(2)
    expect(savedBody.document.pages[0]?.panels[0]?.imageHash).toBe(assetHash)
    expect(savedBody.document.pages[0]?.panels[0]?.imageRotation).toBe(15)
    expect(savedBody.document.pages[0]?.panels[0]?.imageFlipX).toBe(true)
    expect(savedBody.document.pages[0]?.panels[0]?.imageCropX).toBe(0.1)
    expect(savedBody.document.pages[0]?.panels[0]?.imageCropWidth).toBe(0.7)
    expect(savedBody.document.pages[0]?.panels[0]?.imageFilter).toBe('mono')
    expect(savedBody.document.pages[0]?.panels[0]?.points).toBeUndefined()
    expect(savedBody.document.pages[0]?.panels[0]?.layers).toHaveLength(4)
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[2]?.includeInModel).toBe(false)
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[2]?.fontWeight).toBe(700)
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[2]?.lineHeight).toBe(1.5)
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[2]?.writingMode).toBe('vertical')
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[2]?.autoFit).toBe(true)
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[2]?.minFontSize).toBe(12)
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[2]?.shadowColor).toBe('#ff0000')
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[2]?.shadowBlur).toBe(3)
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[2]?.shadowOffsetX).toBe(4)
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[2]?.shadowOffsetY).toBe(5)
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[2]?.blendMode).toBe('multiply')
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[2]?.groupId).toBe('layer-group-1')
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[1]?.maskHash).toBe(assetHash)
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[1]?.maskFeather).toBe(8)
    expect(savedBody.document.pages[0]?.panels[0]?.layers?.[3]?.kind).toBe('reference')
    expect(savedBody.document.pages[0]?.panels[0]?.rasterWidth).toBe(1024)
    expect(savedBody.document.pages[0]?.panels[0]?.rasterHeight).toBe(768)
    expect(savedBody.document.pages[0]?.panels[0]?.rasterFit).toBe('cover')
    expect(savedBody.document.pages[0]?.panels[0]?.split?.id).toBe('split-1')
    expect(savedBody.document.pages[0]?.panels[0]?.split?.line).toEqual({
      x1: 80,
      y1: 180,
      x2: 580,
      y2: 320,
    })

    const opened = await call(`/api/manga/projects/${project.id}`)
    expect(opened.status).toBe(200)
    expect(((await opened.json()) as { document: MangaDocument }).document.pages).toHaveLength(1)

    const changed: MangaDocument = {
      ...document,
      pages: [{ ...document.pages[0]!, background: '#f0f0f0' }],
    }
    expect(
      (
        await call(
          `/api/manga/projects/${project.id}`,
          json({ document: changed, revision: 2 }, 'PUT'),
        )
      ).status,
    ).toBe(200)

    const { listBackups } = await import('../src/backup/snapshot')
    const { restoreEnvelope } = await import('../src/backup/restore')
    const latest = listBackups(project.id)[0]
    expect(latest).toBeDefined()
    restoreEnvelope(join(backupDir, project.id, latest!), { force: true })
    const restored = (await (await call(`/api/manga/projects/${project.id}`)).json()) as {
      document: MangaDocument
    }
    expect(restored.document.pages[0]?.background).toBe('#ffffff')

    const received: { auth: string | null; body: Record<string, unknown> }[] = []
    const mock = Bun.serve({
      port: 0,
      fetch: async (request) => {
        received.push({
          auth: request.headers.get('authorization'),
          body: (await request.json()) as Record<string, unknown>,
        })
        const png = readFileSync(resolve(import.meta.dir, '../../atlas/test-fixtures/heavy/1.png'))
        return Response.json({ images: [png.toString('base64')] })
      },
    })
    const oldUrl = process.env.FORGE_API_URL
    const oldAuth = process.env.FORGE_API_AUTH
    process.env.FORGE_API_URL = `http://127.0.0.1:${mock.port}`
    process.env.FORGE_API_AUTH = 'user:pass'
    try {
      const bytes = readFileSync(resolve(import.meta.dir, '../../atlas/test-fixtures/heavy/1.png'))
      const image = bytes.toString('base64')
      const painted = await call(
        `/api/manga/projects/${project.id}/panels/panel-1/paint`,
        json({
          image,
          mask: image,
          prompt: 'repaint the sky',
          negativePrompt: 'text',
          width: 500,
          height: 400,
          denoisingStrength: 0.55,
          steps: 20,
          cfgScale: 6,
          samplerName: 'Euler',
        }),
      )
      expect(painted.status).toBe(201)
      const paintResult = (await painted.json()) as {
        asset: { hash: string; mime: string; size: number }
      }
      expect(paintResult.asset.mime).toBe('image/png')
      expect(paintResult.asset.size).toBe(bytes.byteLength)
      expect(received).toHaveLength(1)
      expect(received[0]?.auth).toBe('Basic dXNlcjpwYXNz')
      expect(received[0]?.body.init_images).toEqual([image])
      expect(received[0]?.body.mask).toBe(image)
      expect(received[0]?.body.inpainting_mask_invert).toBe(0)
      expect(received[0]?.body.inpaint_full_res).toBe(true)
      expect(received[0]?.body.include_init_images).toBe(false)

      const stored = await call(`/api/assets/${paintResult.asset.hash}`)
      expect(stored.status).toBe(200)
      expect((await stored.arrayBuffer()).byteLength).toBe(bytes.byteLength)
      const unchanged = (await (await call(`/api/manga/projects/${project.id}`)).json()) as {
        document: MangaDocument
      }
      expect(unchanged.document.pages[0]?.panels[0]?.layers).toHaveLength(4)
    } finally {
      mock.stop(true)
      if (oldUrl === undefined) delete process.env.FORGE_API_URL
      else process.env.FORGE_API_URL = oldUrl
      if (oldAuth === undefined) delete process.env.FORGE_API_AUTH
      else process.env.FORGE_API_AUTH = oldAuth
    }
  })

  test('round-trips polygon panel points and rejects malformed outlines', async () => {
    const created = await call('/api/projects', json({ kind: 'manga', name: 'Polygon smoke' }))
    expect(created.status).toBe(200)
    const project = (await created.json()) as { id: string; revision: number }

    const document: MangaDocument = {
      format: 'sdtoolbox-manga',
      version: 2,
      pages: [
        {
          id: 'page-polygon',
          width: 1200,
          height: 1800,
          background: '#ffffff',
          panels: [
            {
              id: 'panel-polygon',
              x: 100,
              y: 120,
              width: 400,
              height: 300,
              imageX: 0,
              imageY: 0,
              imageScale: 1,
              // Counter-clockwise on purpose; the parser should normalize the ring.
              points: [
                { x: 0, y: 0 },
                { x: 0, y: 300 },
                { x: 400, y: 0 },
              ],
              layers: [],
            },
            {
              id: 'panel-concave',
              x: 600,
              y: 120,
              width: 400,
              height: 300,
              imageX: 0,
              imageY: 0,
              imageScale: 1,
              // A simple concave ring: the notch at (200, 150) must be accepted.
              points: [
                { x: 0, y: 0 },
                { x: 400, y: 0 },
                { x: 200, y: 150 },
                { x: 400, y: 300 },
                { x: 0, y: 300 },
              ],
              layers: [],
            },
          ],
        },
      ],
    }

    const saved = await call(
      `/api/manga/projects/${project.id}`,
      json({ document, revision: project.revision }, 'PUT'),
    )
    expect(saved.status).toBe(200)
    const savedBody = (await saved.json()) as {
      revision: number
      document: MangaDocument
    }
    expect(savedBody.document.pages[0]?.panels[0]?.points).toEqual([
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 0, y: 300 },
    ])
    expect(savedBody.document.pages[0]?.panels[1]?.points).toEqual([
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 200, y: 150 },
      { x: 400, y: 300 },
      { x: 0, y: 300 },
    ])

    const opened = await call(`/api/manga/projects/${project.id}`)
    expect(opened.status).toBe(200)
    const openedBody = (await opened.json()) as {
      revision: number
      document: MangaDocument
    }
    const openedPanel = openedBody.document.pages[0]?.panels[0]
    expect(openedPanel?.x).toBe(100)
    expect(openedPanel?.width).toBe(400)
    expect(openedPanel?.points).toEqual([
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 0, y: 300 },
    ])

    const invalid = (points: { x: number; y: number }[]): MangaDocument => ({
      ...document,
      pages: [
        {
          ...document.pages[0]!,
          panels: [{ ...document.pages[0]!.panels[0]!, points }],
        },
      ],
    })
    const bowtie = await call(
      `/api/manga/projects/${project.id}`,
      json(
        {
          document: invalid([
            { x: 0, y: 0 },
            { x: 400, y: 300 },
            { x: 0, y: 300 },
            { x: 400, y: 0 },
          ]),
          revision: openedBody.revision,
        },
        'PUT',
      ),
    )
    expect(bowtie.status).toBe(422)
    const tooFew = await call(
      `/api/manga/projects/${project.id}`,
      json(
        {
          document: invalid([
            { x: 0, y: 0 },
            { x: 400, y: 0 },
          ]),
          revision: openedBody.revision,
        },
        'PUT',
      ),
    )
    expect(tooFew.status).toBe(422)

    // The polygon survives a snapshot restore, not only the row round-trip.
    const changed: MangaDocument = {
      ...document,
      pages: [{ ...document.pages[0]!, background: '#f0f0f0' }],
    }
    expect(
      (
        await call(
          `/api/manga/projects/${project.id}`,
          json({ document: changed, revision: openedBody.revision }, 'PUT'),
        )
      ).status,
    ).toBe(200)
    const { listBackups } = await import('../src/backup/snapshot')
    const { restoreEnvelope } = await import('../src/backup/restore')
    const latest = listBackups(project.id)[0]
    expect(latest).toBeDefined()
    restoreEnvelope(join(backupDir, project.id, latest!), { force: true })
    const restored = (await (await call(`/api/manga/projects/${project.id}`)).json()) as {
      document: MangaDocument
    }
    expect(restored.document.pages[0]?.background).toBe('#ffffff')
    expect(restored.document.pages[0]?.panels[0]?.points).toEqual([
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 0, y: 300 },
    ])
    expect(restored.document.pages[0]?.panels[1]?.points).toEqual([
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 200, y: 150 },
      { x: 400, y: 300 },
      { x: 0, y: 300 },
    ])
  })

  test('autosaves a Manga document without creating a snapshot', async () => {
    const created = await call('/api/projects', json({ kind: 'manga', name: 'Manga autosave' }))
    expect(created.status).toBe(200)
    const project = (await created.json()) as { id: string; revision: number }
    const document: MangaDocument = {
      format: 'sdtoolbox-manga',
      version: 2,
      pages: [
        {
          id: 'page-autosave',
          width: 1200,
          height: 1800,
          background: '#ffffff',
          panels: [
            {
              id: 'panel-autosave',
              x: 100,
              y: 100,
              width: 500,
              height: 400,
              imageX: 0,
              imageY: 0,
              imageScale: 1,
              points: [
                { x: 0, y: 0 },
                { x: 500, y: 0 },
                { x: 0, y: 400 },
              ],
              layers: [],
            },
          ],
        },
      ],
    }
    const { listBackups } = await import('../src/backup/snapshot')
    const before = listBackups(project.id).length
    const autosaved = await call(
      `/api/manga/projects/${project.id}`,
      json({ document, revision: project.revision, autosave: true }, 'PUT'),
    )
    expect(autosaved.status).toBe(200)
    const autosaveBody = (await autosaved.json()) as { revision: number }
    expect(autosaveBody.revision).toBe(2)
    expect(listBackups(project.id).length).toBe(before)

    const manual = await call(
      `/api/manga/projects/${project.id}`,
      json({ document, revision: autosaveBody.revision }, 'PUT'),
    )
    expect(manual.status).toBe(200)
    expect(listBackups(project.id).length).toBe(before + 1)
  })

  test('imports a legacy Atlas folder and drills restore-all', async () => {
    const legacyRoot = join(work, 'legacy-source')
    const legacyDir = join(legacyRoot, 'Legacy One')
    mkdirSync(legacyDir, { recursive: true })
    const bytes = readFileSync(resolve(import.meta.dir, '../../atlas/test-fixtures/heavy/1.png'))
    writeFileSync(join(legacyDir, 'one.png'), bytes)
    const legacyRecord: AtlasProjectRecord = {
      format: 'prompt-atlas',
      version: 1,
      root: legacyDir,
      name: 'Legacy One',
      savedAt: '',
      assets: [
        { hash: assetHash, name: 'one.png', size: bytes.byteLength, path: 'one.png' },
      ],
      nodes: [{ id: 'legacy-node', x: 10, y: 20, images: [assetHash], note: 'from FSA' }],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    writeFileSync(join(legacyDir, 'Legacy One.atlas.json'), JSON.stringify(legacyRecord))
    writeFileSync(
      join(legacyDir, 'annotations.json'),
      JSON.stringify({
        format: 'prompt-atlas-annotations',
        version: 1,
        annotations: [
          {
            nodeId: 'legacy-node',
            note: 'legacy note',
            tags: ['oil_painting'],
            subjects: [{ kind: 'artist', name: 'Legacy Artist', note: '' }],
          },
        ],
      }),
    )

    const { importAtlasProjects } = await import('../src/import/atlas')
    const dry = await importAtlasProjects({ root: legacyRoot })
    expect(dry.mode).toBe('dry-run')
    expect(dry.scanned).toBe(1)
    expect(dry.imported).toBe(0)
    expect(dry.projects[0]).toMatchObject({
      name: 'Legacy One',
      nodes: 1,
      present: 1,
      missing: 0,
      annotations: 1,
    })

    const written = await importAtlasProjects({
      root: legacyRoot,
      collectionPath: ['Legacy'],
      write: true,
      force: true,
    })
    expect(written.imported).toBe(1)
    const report = written.projects[0]!
    expect(report.projectId).toBeDefined()
    expect(report.present).toBe(1)
    expect(report.missing).toBe(0)
    expect(report.importedAnnotations).toBe(1)

    const imported = (await import('../src/db/repository')).getAtlasDocument(report.projectId!)
    expect(imported.document.nodes[0]?.id).toBe('legacy-node')
    const annotations = await call(`/api/atlas/projects/${report.projectId}/annotations`)
    expect(((await annotations.json()) as unknown[]).length).toBe(1)

    const { listBackups, snapshotProject } = await import('../src/backup/snapshot')
    const { restoreAll } = await import('../src/backup/restore')
    snapshotProject(report.projectId!)
    const latest = listBackups(report.projectId!)[0]
    expect(latest).toBeDefined()
    const recovery = join(work, 'recovery-drill')
    const recoveryProject = join(recovery, report.projectId!)
    mkdirSync(recoveryProject, { recursive: true })
    copyFileSync(join(backupDir, report.projectId!, latest!), join(recoveryProject, latest!))
    const restored = restoreAll(recovery, { force: true })
    expect(restored).toHaveLength(1)
    expect(restored[0]?.projectId).toBe(report.projectId)
    const restoredDocument = (await import('../src/db/repository')).getAtlasDocument(report.projectId!)
    expect(restoredDocument.document.assets).toHaveLength(1)
  })

  test('restores the pre-save snapshot', async () => {
    const list = await call(`/api/atlas/projects/${projectId}`)
    const current = (await list.json()) as {
      document: AtlasProjectRecord
      revision: number
    }
    const changed: AtlasProjectRecord = { ...current.document, name: 'Changed' }
    const save = await call(
      `/api/atlas/projects/${projectId}`,
      json({ document: changed, revision: current.revision }, 'PUT'),
    )
    expect(save.status).toBe(200)

    const { listBackups } = await import('../src/backup/snapshot')
    const { restoreEnvelope } = await import('../src/backup/restore')
    const latest = listBackups(projectId)[0]
    expect(latest).toBeDefined()
    const result = restoreEnvelope(join(backupDir, projectId, latest!), {
      force: true,
    })
    expect(result.projectId).toBe(projectId)

    const restored = await call(`/api/atlas/projects/${projectId}`)
    const body = (await restored.json()) as { document: AtlasProjectRecord }
    expect(body.document.name).toBe('Oil study')
    const restoredAnnotations = await call(
      `/api/atlas/projects/${projectId}/annotations`,
    )
    expect(((await restoredAnnotations.json()) as unknown[]).length).toBe(1)
  })
})

describe('manga fonts', () => {
  test('uploads a custom font and saves a woff2 subset for the document text', async () => {
    const created = await call(
      '/api/projects',
      json({ kind: 'manga', name: 'Font subset smoke' }),
    )
    expect(created.status).toBe(200)
    const project = (await created.json()) as { id: string }

    const fontForm = new FormData()
    fontForm.append(
      'file',
      new File(
        [readFileSync(resolve(import.meta.dir, 'fixtures/test-font.ttf'))],
        'test-font.ttf',
        { type: 'font/ttf' },
      ),
    )
    const uploaded = await call(`/api/projects/${project.id}/assets`, {
      method: 'POST',
      body: fontForm,
    })
    expect(uploaded.status).toBe(201)
    const font = (await uploaded.json()) as { asset: { hash: string; mime: string; size: number } }
    expect(font.asset.mime).toBe('font/ttf')

    const document: MangaDocument = {
      format: 'sdtoolbox-manga',
      version: 2,
      pages: [
        {
          id: 'font-page',
          width: 400,
          height: 600,
          background: '#ffffff',
          panels: [
            {
              id: 'font-panel',
              x: 0,
              y: 0,
              width: 400,
              height: 600,
              imageX: 0,
              imageY: 0,
              imageScale: 1,
              layers: [
                {
                  id: 'font-text',
                  kind: 'text',
                  name: 'Font',
                  visible: true,
                  locked: false,
                  includeInModel: false,
                  opacity: 1,
                  x: 20,
                  y: 20,
                  width: 300,
                  height: 100,
                  text: 'Hello subset',
                  fontFamily: 'test-font',
                  fontName: 'test-font.ttf',
                  fontHash: font.asset.hash,
                  fontSize: 32,
                },
              ],
            },
          ],
        },
      ],
    }
    const saved = await call(
      `/api/manga/projects/${project.id}`,
      json({ document, revision: 1 }, 'PUT'),
    )
    expect(saved.status).toBe(200)
    const body = (await saved.json()) as { document: MangaDocument }
    const layer = body.document.pages[0]?.panels[0]?.layers?.[0]
    expect(layer?.fontHash).toBe(font.asset.hash)
    expect(layer?.fontSubsetHash).toMatch(/^[0-9a-f]{64}$/)

    const subset = await call(`/api/assets/${layer!.fontSubsetHash}`)
    expect(subset.status).toBe(200)
    expect(subset.headers.get('content-type')).toBe('font/woff2')
    const bytes = new Uint8Array(await subset.arrayBuffer())
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x77, 0x4f, 0x46, 0x32])
    expect(bytes.byteLength).toBeLessThan(font.asset.size)
  }, 30_000)
})


describe('storage', () => {
  test('reports usage, deep-cleans unreferenced assets and protects snapshot references', async () => {
    const { upsertAsset } = await import('../src/db/repository')
    const { AssetStore } = await import('../src/storage/assets')
    const created = await call(
      '/api/projects',
      json({ kind: 'manga', name: 'Storage inventory test' }),
    )
    expect(created.status).toBe(200)
    const project = (await created.json()) as { id: string }

    const form = new FormData()
    form.append('file', new File([new Uint8Array([1, 2, 3, 4])], 'linked.png', { type: 'image/png' }))
    const uploaded = await call(`/api/projects/${project.id}/assets`, { method: 'POST', body: form })
    expect(uploaded.status).toBe(201)
    const linked = (await uploaded.json()) as { asset: { hash: string } }

    let response = await call('/api/storage')
    expect(response.status).toBe(200)
    let report = (await response.json()) as {
      totals: { assets: number; orphanCount: number }
      assets: { hash: string; status: string }[]
    }
    expect(report.assets.find((asset) => asset.hash === linked.asset.hash)?.status).toBe('linked')

    const dry = await call('/api/storage/gc', json({ dryRun: true }))
    expect(dry.status).toBe(200)
    const dryResult = (await dry.json()) as { deleted: string[]; dryRun: boolean }
    expect(dryResult.dryRun).toBe(true)
    expect(dryResult.deleted).not.toContain(linked.asset.hash)

    const real = await call('/api/storage/gc', json({ dryRun: false }))
    expect(real.status).toBe(200)
    const realResult = (await real.json()) as { deleted: string[] }
    expect(realResult.deleted).not.toContain(linked.asset.hash)
    expect((await call(`/api/assets/${linked.asset.hash}`)).status).toBe(200)

    const deep = (await (await call('/api/storage/gc', json({ dryRun: false, deep: true }))).json()) as {
      deleted: string[]
      unlinked: number
    }
    expect(deep.deleted).toContain(linked.asset.hash)
    expect(deep.unlinked).toBeGreaterThan(0)
    expect((await call(`/api/assets/${linked.asset.hash}`)).status).toBe(404)

    const orphanBytes = new TextEncoder().encode('orphan storage fixture')
    const orphanHash = await hashBytes(orphanBytes)
    const store = new AssetStore()
    store.write(orphanHash, orphanBytes)
    upsertAsset({
      hash: orphanHash,
      mime: 'image/png',
      size: orphanBytes.byteLength,
      storageKey: store.storageKey(orphanHash),
    })

    response = await call('/api/storage')
    report = (await response.json()) as typeof report
    expect(report.assets.find((asset) => asset.hash === orphanHash)?.status).toBe('orphan')
    const orphanGc = (await (await call('/api/storage/gc', json({ dryRun: false }))).json()) as {
      deleted: string[]
    }
    expect(orphanGc.deleted).toContain(orphanHash)
    expect((await call(`/api/assets/${orphanHash}`)).status).toBe(404)

    const snapshotBytes = new TextEncoder().encode('snapshot-only storage fixture')
    const snapshotHash = await hashBytes(snapshotBytes)
    store.write(snapshotHash, snapshotBytes)
    upsertAsset({
      hash: snapshotHash,
      mime: 'image/png',
      size: snapshotBytes.byteLength,
      storageKey: store.storageKey(snapshotHash),
    })
    const snapshotDir = join(process.env.BACKUP_DIR!, 'storage-snapshot')
    mkdirSync(snapshotDir, { recursive: true })
    writeFileSync(
      join(snapshotDir, 'snapshot.json'),
      JSON.stringify({
        project: { id: 'snapshot-project' },
        document: { asset: snapshotHash },
        assets: [{ hash: snapshotHash }],
      }),
    )

    response = await call('/api/storage')
    report = (await response.json()) as typeof report
    expect(report.assets.find((asset) => asset.hash === snapshotHash)?.status).toBe('snapshot')
    const snapshotGc = (await (await call('/api/storage/gc', json({ dryRun: false }))).json()) as {
      deleted: string[]
    }
    expect(snapshotGc.deleted).not.toContain(snapshotHash)
    expect((await call(`/api/assets/${snapshotHash}`)).status).toBe(200)

    const oldBytes = new TextEncoder().encode('old snapshot asset')
    const oldHash = await hashBytes(oldBytes)
    store.write(oldHash, oldBytes)
    upsertAsset({
      hash: oldHash,
      mime: 'image/png',
      size: oldBytes.byteLength,
      storageKey: store.storageKey(oldHash),
    })
    writeFileSync(
      join(snapshotDir, '2026-01-01-old.json'),
      JSON.stringify({
        project: { id: 'snapshot-project' },
        document: { asset: oldHash },
        assets: [{ hash: oldHash }],
      }),
    )
    writeFileSync(
      join(snapshotDir, '2026-01-02-new.json'),
      JSON.stringify({ project: { id: 'snapshot-project' }, document: { asset: null }, assets: [] }),
    )
    response = await call('/api/storage')
    report = (await response.json()) as typeof report
    expect(report.assets.find((asset) => asset.hash === oldHash)?.status).toBe('snapshot')

    const pruned = await call('/api/storage/snapshots/prune', json({ keep: 1 }))
    expect(pruned.status).toBe(200)
    const pruneResult = (await pruned.json()) as { deletedFiles: number }
    expect(pruneResult.deletedFiles).toBeGreaterThanOrEqual(1)

    response = await call('/api/storage')
    report = (await response.json()) as typeof report
    expect(report.assets.find((asset) => asset.hash === oldHash)?.status).toBe('orphan')
    const reclaimed = (await (await call('/api/storage/gc', json({ dryRun: false, deep: true }))).json()) as {
      deleted: string[]
    }
    expect(reclaimed.deleted).toContain(oldHash)
    expect((await call(`/api/assets/${oldHash}`)).status).toBe(404)
  })
})
