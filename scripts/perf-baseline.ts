import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const work = mkdtempSync(join(tmpdir(), 'sdtoolbox-perf-'))
process.env.DATABASE_PATH = join(work, 'perf.sqlite')
process.env.ASSET_DIR = join(work, 'assets')
process.env.BACKUP_DIR = join(work, 'backups')
process.env.SKIP_PRE_EXPORT = '1'

await import('../apps/server/src/db/migrate')
const repo = await import('../apps/server/src/db/repository')

function time<T>(label: string, run: () => T): { label: string; ms: number; value: T } {
  const start = performance.now()
  const value = run()
  return { label, ms: Math.round((performance.now() - start) * 10) / 10, value }
}

try {
  const atlasProject = repo.createProject({ kind: 'atlas', name: 'Perf Atlas' })
  const fakeHash = 'a'.repeat(60)
  const nodes = Array.from({ length: 500 }, (_, index) => ({
    id: `node-${index}`,
    x: (index % 25) * 120,
    y: Math.floor(index / 25) * 90,
    note: `synthetic node ${index}`,
    images: [`${fakeHash.slice(0, 60)}${index.toString(16).padStart(4, '0')}`],
  }))
  const edges = Array.from({ length: 499 }, (_, index) => ({
    id: `edge-${index}`,
    source: `node-${index}`,
    target: `node-${index + 1}`,
    note: '',
  }))
  const atlasDocument = {
    format: 'prompt-atlas' as const,
    version: 1,
    root: 'Perf Atlas',
    name: 'Perf Atlas',
    savedAt: '',
    assets: [],
    nodes,
    edges,
    viewport: { x: 0, y: 0, zoom: 1 },
  }
  const atlasSave = time('atlas save 500 nodes / 499 edges', () =>
    repo.saveAtlasDocument(atlasProject.id, atlasDocument, atlasProject.revision),
  )
  const atlasOpen = time('atlas open 500 nodes / 499 edges', () =>
    repo.getAtlasDocument(atlasProject.id),
  )
  const atlasList = time('atlas list projects', () => repo.listProjects({ kind: 'atlas' }))

  const mangaProject = repo.createProject({ kind: 'manga', name: 'Perf Manga' })
  const pages = Array.from({ length: 30 }, (_, pageIndex) => ({
    id: `page-${pageIndex}`,
    width: 1200,
    height: 1800,
    background: '#ffffff',
    panels: Array.from({ length: 9 }, (_, panelIndex) => ({
      id: `page-${pageIndex}-panel-${panelIndex}`,
      x: (panelIndex % 3) * 380 + 30,
      y: Math.floor(panelIndex / 3) * 580 + 30,
      width: 350,
      height: 550,
      imageHash: null,
      imageX: 0,
      imageY: 0,
      imageScale: 1,
      layers: Array.from({ length: 4 }, (_, layerIndex) => ({
        id: `page-${pageIndex}-panel-${panelIndex}-layer-${layerIndex}`,
        kind: layerIndex === 0 ? ('paint' as const) : ('text' as const),
        name: `layer ${layerIndex}`,
        visible: true,
        locked: false,
        includeInModel: layerIndex === 0,
        opacity: 1,
        blendMode: 'source-over' as const,
        x: 10,
        y: 10,
        width: 300,
        height: 100,
        ...(layerIndex === 0
          ? {}
          : {
              text: `panel ${panelIndex} layer ${layerIndex}`,
              fontFamily: 'sans-serif',
              fontSize: 28,
              color: '#111111',
              align: 'left' as const,
            }),
      })),
    })),
  }))
  const mangaDocument = {
    format: 'sdtoolbox-manga' as const,
    version: 2,
    pages,
  }
  const mangaSave = time('manga save 30 pages / 270 panels / 1080 layers', () =>
    repo.saveMangaDocument(mangaProject.id, mangaDocument, mangaProject.revision),
  )
  const mangaOpen = time('manga open 30 pages / 270 panels / 1080 layers', () =>
    repo.getMangaDocument(mangaProject.id),
  )

  console.log(
    JSON.stringify(
      {
        work,
        atlas: {
          nodes: nodes.length,
          edges: edges.length,
          saveMs: atlasSave.ms,
          openMs: atlasOpen.ms,
          listMs: atlasList.ms,
          openedNodes: atlasOpen.value.document.nodes.length,
        },
        manga: {
          pages: pages.length,
          panels: pages.length * 9,
          layers: pages.length * 9 * 4,
          saveMs: mangaSave.ms,
          openMs: mangaOpen.ms,
          openedPages: mangaOpen.value.document.pages.length,
        },
      },
      null,
      2,
    ),
  )
} finally {
  rmSync(work, { recursive: true, force: true })
}
