import { afterAll, beforeAll, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'

const root = resolve(import.meta.dir, '../../..')
const serverDir = join(root, 'apps/server')
const mangaDir = join(root, 'apps/manga')
const port = 3110
const vitePort = 5190
const api = `http://127.0.0.1:${port}`

let work: string
let server: ReturnType<typeof Bun.spawn> | undefined
let vite: ReturnType<typeof Bun.spawn> | undefined
let browser: Browser
let page: Page

async function waitFor(url: string, timeoutMs = 30_000): Promise<void> {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
        try {
            const response = await fetch(url)
            if (response.ok) return
        } catch {
            // retry
        }
        await Bun.sleep(150)
    }
    throw new Error(`timeout waiting for ${url}`)
}

function layer(pageIndex: number, panelIndex: number, layerIndex: number) {
    return {
        id: `p${pageIndex}-g${panelIndex}-l${layerIndex}`,
        kind: 'text' as const,
        name: `text ${layerIndex}`,
        visible: true,
        locked: false,
        includeInModel: false,
        opacity: 1,
        blendMode: 'source-over' as const,
        x: 10,
        y: 10 + layerIndex * 4,
        width: 300,
        height: 40,
        text: `page ${pageIndex + 1} panel ${panelIndex + 1} layer ${layerIndex}`,
        fontFamily: 'sans-serif',
        fontSize: 18,
        color: '#111111',
        align: 'left' as const,
    }
}

function document(): unknown {
    return {
        format: 'sdtoolbox-manga',
        version: 2,
        pages: Array.from({ length: 20 }, (_, pageIndex) => ({
            id: `page-${pageIndex}`,
            width: 1200,
            height: 1800,
            background: '#ffffff',
            panels: Array.from({ length: 9 }, (_, panelIndex) => ({
                id: `page-${pageIndex}-panel-${panelIndex}`,
                x: (panelIndex % 3) * 390 + 15,
                y: Math.floor(panelIndex / 3) * 590 + 15,
                width: 370,
                height: 570,
                imageHash: null,
                imageX: 0,
                imageY: 0,
                imageScale: 1,
                layers: Array.from(
                    { length: pageIndex === 0 && panelIndex === 0 ? 100 : 4 },
                    (_, layerIndex) => layer(pageIndex, panelIndex, layerIndex),
                ),
            })),
        })),
    }
}

beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), 'sdtoolbox-fabric-perf-'))
    const env = {
        ...process.env,
        PORT: String(port),
        DATABASE_PATH: join(work, 'perf.sqlite'),
        ASSET_DIR: join(work, 'assets'),
        BACKUP_DIR: join(work, 'backups'),
    }

    const migrate = Bun.spawn([process.execPath, 'src/db/migrate.ts'], {
        cwd: serverDir,
        env,
        stdout: 'ignore',
        stderr: 'pipe',
    })
    if ((await migrate.exited) !== 0) throw new Error('migration failed')

    server = Bun.spawn([process.execPath, 'src/index.ts'], {
        cwd: serverDir,
        env,
        stdout: 'ignore',
        stderr: 'pipe',
    })
    await waitFor(`${api}/api/health`)

    vite = Bun.spawn(
        [process.execPath, 'run', 'dev', '--', '--host', '127.0.0.1', '--port', String(vitePort)],
        {
            cwd: mangaDir,
            env: { ...process.env, VITE_API_TARGET: api },
            stdout: 'ignore',
            stderr: 'pipe',
        },
    )
    await waitFor(`http://127.0.0.1:${vitePort}/`)

    const created = await fetch(`${api}/api/projects`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'manga', name: 'Fabric Perf' }),
    }).then((response) => response.json()) as { id: string; revision: number }

    const saved = await fetch(`${api}/api/manga/projects/${created.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ document: document(), revision: created.revision }),
    })
    if (!saved.ok) throw new Error(`seed failed: ${saved.status} ${await saved.text()}`)

    browser = await chromium.launch({ headless: true })
    page = await browser.newPage({ acceptDownloads: true })
    page.setDefaultTimeout(30_000)
})

afterAll(async () => {
    await browser?.close()
    vite?.kill()
    server?.kill()
    if (work) rmSync(work, { recursive: true, force: true })
})

test('measures Fabric page, studio and export timings', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'networkidle' })

    const openStart = performance.now()
    await page.getByRole('button', { name: 'Fabric Perf' }).click()
    await page.locator('canvas').first().waitFor()
    await page.waitForTimeout(500)
    const openMs = performance.now() - openStart

    const switchStart = performance.now()
    await page.getByRole('button', { name: /第 20 页/ }).click()
    await page.waitForTimeout(300)
    const switchMs = performance.now() - switchStart

    await page.getByRole('button', { name: /第 1 页/ }).click()
    await page.waitForTimeout(300)
    const studioStart = performance.now()
    await page.getByRole('button', { name: '编辑分格' }).click()
    await page.getByRole('dialog').waitFor()
    await page.waitForTimeout(300)
    const studioMs = performance.now() - studioStart
    await page.getByRole('button', { name: '关闭' }).click()

    const saveStart = performance.now()
    await page.getByRole('button', { name: '保存' }).click()
    await page.waitForTimeout(500)
    const saveMs = performance.now() - saveStart

    const cbzStart = performance.now()
    const cbzPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 CBZ' }).click()
    await cbzPromise
    const cbzMs = performance.now() - cbzStart

    const pdfStart = performance.now()
    const pdfPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 PDF' }).click()
    await pdfPromise
    const pdfMs = performance.now() - pdfStart

    await page.reload({ waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Fabric Perf' }).click()
    await page.locator('canvas').first().waitFor()
    await page.waitForTimeout(400)
    const coldPdfStart = performance.now()
    const coldPdfPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 PDF' }).click()
    await coldPdfPromise
    const coldPdfMs = performance.now() - coldPdfStart

    console.log(JSON.stringify({
        projectOpenMs: Math.round(openMs),
        pageSwitchMs: Math.round(switchMs),
        studioOpenMs: Math.round(studioMs),
        saveMs: Math.round(saveMs),
        cbzExportMs: Math.round(cbzMs),
        pdfExportMs: Math.round(pdfMs),
        coldPdfExportMs: Math.round(coldPdfMs),
        pages: 20,
        panels: 180,
        layers: 20 * 9 * 4 + 96,
    }, null, 2))
}, 120_000)
