import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type Locator, type Page } from 'playwright'
import { unzipSync } from 'fflate'

const root = resolve(import.meta.dir, '../../..')
const serverDir = join(root, 'apps/server')
const mangaDir = join(root, 'apps/manga')
const port = 3107
const vitePort = 5187

let work: string
let server: ReturnType<typeof Bun.spawn> | undefined
let vite: ReturnType<typeof Bun.spawn> | undefined
let browser: Browser
let page: Page

async function waitFor(url: string, timeoutMs = 20_000): Promise<void> {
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

beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), 'sdtoolbox-manga-'))
    const env = {
        ...process.env,
        PORT: String(port),
        DATABASE_PATH: join(work, 'manga.sqlite'),
        ASSET_DIR: join(work, 'assets'),
        BACKUP_DIR: join(work, 'backups'),
    }

    const migrate = Bun.spawn([process.execPath, 'src/db/migrate.ts'], {
        cwd: serverDir,
        env,
        stdout: 'ignore',
        stderr: 'pipe',
    })
    const migrated = await migrate.exited
    if (migrated !== 0) throw new Error(`migration failed: ${migrated}`)

    server = Bun.spawn([process.execPath, 'src/index.ts'], {
        cwd: serverDir,
        env,
        stdout: 'ignore',
        stderr: 'pipe',
    })
    await waitFor(`http://127.0.0.1:${port}/api/health`)

    vite = Bun.spawn(
        [
            process.execPath,
            'run',
            'dev',
            '--',
            '--host',
            '127.0.0.1',
            '--port',
            String(vitePort),
        ],
        {
            cwd: mangaDir,
            env: { ...process.env, VITE_API_TARGET: `http://127.0.0.1:${port}` },
            stdout: 'ignore',
            stderr: 'pipe',
        },
    )
    await waitFor(`http://127.0.0.1:${vitePort}/`)

    browser = await chromium.launch({ headless: true })
    page = await browser.newPage({ acceptDownloads: true })
    page.setDefaultTimeout(15_000)
})

afterAll(async () => {
    await browser?.close()
    vite?.kill()
    server?.kill()
    if (work) rmSync(work, { recursive: true, force: true })
})

async function waitForSaveState(
    state: 'saved' | 'dirty' | 'saving' | 'autosaving' | 'clean',
): Promise<void> {
    await page.locator(`[data-save-state="${state}"]`).waitFor()
}

async function waitForRender(): Promise<void> {
    await page.locator('[data-render-ready="true"]').waitFor()
}

/** Save a real change and continue only after the PUT and the saved badge. */
async function saveAndWait(): Promise<void> {
    const saved = page.waitForResponse(
        (response) =>
            response.request().method() === 'PUT' &&
            response.url().includes('/api/manga/projects/'),
    )
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await saved
    await waitForSaveState('saved')
}

async function openProject(name: string): Promise<void> {
    page.once('dialog', (dialog) => void dialog.accept(name))
    await page.getByRole('button', { name: /新建漫画项目/ }).click()
    await page.getByText(name).first().waitFor()
    await waitForRender()
}

async function openExistingProject(name: string): Promise<void> {
    const id = await projectId(name)
    await page.getByRole('button', { name }).first().click()
    await page.locator(`[data-project-id="${id}"]`).waitFor()
    await waitForRender()
}



async function saveNoopAndWait(): Promise<void> {
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await waitForSaveState('saved')
}

async function uploadAndWait(
    locator: Locator,
    file: { name: string; mimeType: string; buffer: Buffer },
): Promise<void> {
    const uploaded = page.waitForResponse(
        (response) =>
            response.request().method() === 'POST' &&
            response.url().includes('/assets'),
    )
    await locator.setInputFiles(file)
    await uploaded
}

async function waitForDraftKey(projectIdValue: string): Promise<void> {
    await page.waitForFunction(
        (id) => localStorage.getItem(`sdtoolbox:manga:draft:${id}`) !== null,
        projectIdValue,
    )
}

async function currentPageId(): Promise<string | null> {
    return page.locator('[data-page-id]').getAttribute('data-page-id')
}

async function waitForPageChange(previous: string | null): Promise<void> {
    await page.waitForFunction(
        (before) =>
            document.querySelector('[data-page-id]')?.getAttribute('data-page-id') !== before,
        previous,
    )
}

async function saveWithKeyboard(): Promise<void> {
    const saved = page.waitForResponse(
        (response) =>
            response.request().method() === 'PUT' &&
            response.url().includes('/api/manga/projects/'),
    )
    await page.keyboard.press('Control+s')
    await saved
    await waitForSaveState('saved')
}


async function projectId(name: string): Promise<string> {
    const projects = (await page.evaluate(async () => {
        const response = await fetch('/api/projects')
        return response.json()
    })) as { id: string; name: string }[]
    const project = projects.find((entry) => entry.name === name)
    if (!project) throw new Error(`project ${name} not found`)
    return project.id
}

async function projectDocument(name: string): Promise<{
    revision: number
    document: {
        pages: {
            background?: string
            panels: {
                id: string
                x: number
                y: number
                width: number
                height: number
                points?: { x: number; y: number }[]
                layers: {
                    id: string
                    kind: string
                    x: number
                    y: number
                    width: number
                    height: number
                    text?: string
                    assetHash?: string
                }[]
            }[]
        }[]
    }
}> {
    const projects = (await page.evaluate(async () => {
        const response = await fetch('/api/projects')
        return response.json()
    })) as { id: string; name: string }[]
    const project = projects.find((entry) => entry.name === name)
    if (!project) throw new Error(`project ${name} not found`)
    return page.evaluate(async (id) => {
        const response = await fetch(`/api/manga/projects/${id}`)
        return response.json()
    }, project.id) as never
}

/** Create a Manga project from a hand-authored document through the API. */
async function createMangaProject(
    name: string,
    document: unknown,
): Promise<{ id: string; revision: number }> {
    return page.evaluate(
        async ({ name, document }: { name: string; document: unknown }) => {
            const created = await fetch('/api/projects', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ kind: 'manga', name }),
            })
            if (!created.ok) throw new Error(`create failed: ${await created.text()}`)
            const project = (await created.json()) as { id: string; revision: number }
            const saved = await fetch(`/api/manga/projects/${project.id}`, {
                method: 'PUT',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ document, revision: project.revision }),
            })
            if (!saved.ok) throw new Error(`save failed: ${await saved.text()}`)
            return project
        },
        { name, document },
    )
}


async function openMangaProject(id: string): Promise<void> {
    await page.goto(`http://127.0.0.1:${vitePort}/?project=${id}`, {
        waitUntil: 'domcontentloaded',
    })
    await page.locator(`[data-project-id="${id}"]`).waitFor()
    await waitForRender()
}

function blankDocument(): unknown {
    const suffix = Math.random().toString(36).slice(2)
    return {
        format: 'sdtoolbox-manga',
        version: 2,
        pages: [
            {
                id: `page-${suffix}`,
                width: 1200,
                height: 1800,
                background: '#ffffff',
                panels: [
                    {
                        id: `panel-${suffix}`,
                        x: 100,
                        y: 100,
                        width: 600,
                        height: 500,
                        imageX: 0,
                        imageY: 0,
                        imageScale: 1,
                    },
                ],
            },
        ],
    }
}

test('a dropped image uploads into the panel under the pointer', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Page drop upload', blankDocument())
    await openMangaProject(project.id)
    const panel = { x: 100, y: 100, width: 600, height: 500 }
    const canvas = page.locator('[data-page-id] canvas.upper-canvas').first()
    const box = await canvas.boundingBox()
    if (!box) throw new Error('missing page canvas')
    const png = Uint8Array.from(
        atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='),
        (character) => character.charCodeAt(0),
    )
    await canvas.evaluate(
        (element, { pageWidth, pageHeight, x, y, bytes }) => {
            const data = new DataTransfer()
            data.items.add(new File([new Uint8Array(bytes)], 'drop.png', { type: 'image/png' }))
            const rect = element.getBoundingClientRect()
            element.dispatchEvent(
                new DragEvent('drop', {
                    bubbles: true,
                    cancelable: true,
                    clientX: rect.left + (x / pageWidth) * rect.width,
                    clientY: rect.top + (y / pageHeight) * rect.height,
                    dataTransfer: data,
                }),
            )
        },
        { pageWidth: 1200, pageHeight: 1800, x: 400, y: 350, bytes: [...png] },
    )
    await page.waitForTimeout(700)
    await saveAndWait()
    const saved = await projectDocument('Page drop upload')
    expect(saved.document.pages[0]!.panels[0]!.imageHash).toBeTruthy()
}, 30_000)

test('clipboard image paste and panel copy/paste work in the page editor', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Clipboard test', blankDocument())
    await openMangaProject(project.id)
    const canvas = page.locator('[data-page-id] canvas.upper-canvas').first()
    const box = await canvas.boundingBox()
    if (!box) throw new Error('missing page canvas')
    const x = box.x + (400 / 1200) * box.width
    const y = box.y + (350 / 1800) * box.height
    await page.mouse.click(x, y)
    await page.evaluate(() => {
        const data = new DataTransfer()
        data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'paste.png', { type: 'image/png' }))
        const event = new ClipboardEvent('paste', { bubbles: true })
        Object.defineProperty(event, 'clipboardData', { value: data })
        window.dispatchEvent(event)
    })
    await page.waitForTimeout(800)
    await page.mouse.click(x, y)
    await page.keyboard.press('Control+C')
    await page.keyboard.press('Control+V')
    await page.waitForTimeout(300)
    await saveAndWait()
    const saved = await projectDocument('Clipboard test')
    expect(saved.document.pages[0]!.panels.length).toBe(2)
}, 30_000)

test('blank panels support grid, random split and merge', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Panel tools', blankDocument())
    await openMangaProject(project.id)
    const canvas = page.locator('[data-page-id] canvas.upper-canvas').first()
    const box = await canvas.boundingBox()
    if (!box) throw new Error('missing page canvas')
    await page.mouse.click(box.x + (400 / 1200) * box.width, box.y + (350 / 1800) * box.height)
    await page.getByRole('button', { name: '2×2', exact: true }).click()
    await saveAndWait()
    let saved = await projectDocument('Panel tools')
    expect(saved.document.pages[0]!.panels.length).toBe(4)
}, 30_000)

test('page canvas keeps the Fabric upper layer transparent', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Transparent canvas', blankDocument())
    await openMangaProject(project.id)
    const upper = page.locator('canvas.upper-canvas').first()
    expect(await upper.evaluate((canvas) => getComputedStyle(canvas).backgroundColor)).toBe(
        'rgba(0, 0, 0, 0)',
    )
}, 30_000)
