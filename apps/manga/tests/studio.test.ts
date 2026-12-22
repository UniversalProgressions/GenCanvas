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

async function waitForStudioClosed(): Promise<void> {
    await page.getByText('Cell Workspace').waitFor({ state: 'detached' })
}

async function applyStudioAndWait(): Promise<void> {
    const saved = page.waitForResponse(
        (response) =>
            response.request().method() === 'PUT' &&
            response.url().includes('/api/manga/projects/'),
    )
    await page.getByRole('button', { name: '应用' }).click()
    await saved
    await waitForSaveState('saved')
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

async function openStudio(): Promise<void> {
    const canvas = page.locator('canvas.upper-canvas').first()
    const box = await canvas.boundingBox()
    if (!box) throw new Error('page canvas has no box')
    await page.mouse.dblclick(box.x + box.width * 0.5, box.y + box.height * 0.16)
    await page.getByRole('dialog', { name: 'Cell Workspace' }).waitFor()
    await page.locator('[aria-label="Cell Workspace"] canvas.upper-canvas').first().waitFor()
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
                rasterWidth?: number
                rasterHeight?: number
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

test('Cell Workspace edits, saves, rejects unsaved changes, and preserves the page', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    await openProject('Manga Studio test')
    await page.getByRole('button', { name: '100%', exact: true }).click()
    await waitForRender()
    const pageCanvasWidth = await page
        .locator('canvas')
        .first()
        .evaluate((canvas: HTMLCanvasElement) => canvas.width)
    expect(pageCanvasWidth).toBe(1200)
    await page.getByRole('button', { name: '适应' }).click()
    await openStudio()

    await page.getByRole('button', { name: '+ 绘' }).click()
    await page.getByRole('button', { name: '✎' }).click()
    const studioCanvas = page.locator('canvas.upper-canvas').last()
    const studioBox = await studioCanvas.boundingBox()
    if (!studioBox) throw new Error('studio canvas has no box')
    await page.mouse.move(studioBox.x + studioBox.width * 0.25, studioBox.y + studioBox.height * 0.3)
    await page.mouse.down()
    await page.mouse.move(studioBox.x + studioBox.width * 0.65, studioBox.y + studioBox.height * 0.55, {
        steps: 8,
    })
    await page.mouse.up()

    await page.getByRole('button', { name: '+ 字' }).click()
    await page.getByRole('button', { name: '在画布上编辑文字' }).click()
    const inline = page.locator('textarea[aria-label="编辑文字"]')
    await inline.waitFor()
    await inline.fill('中文 Cell Workspace 测试')
    await inline.press('Control+Enter')
    await page.getByLabel('方向').selectOption('vertical')
    const pixel = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
    )
    await page.getByRole('button', { name: '组', exact: true }).click()
    const studio = page.getByRole('dialog', { name: 'Cell Workspace' })
    await uploadAndWait(studio.locator('input[type=file]').nth(0), {
        name: 'reference.png',
        mimeType: 'image/png',
        buffer: pixel,
    })
    await uploadAndWait(studio.locator('input[type=file]').nth(1), {
        name: 'mask.png',
        mimeType: 'image/png',
        buffer: pixel,
    })
    await page.getByRole('button', { name: '组预览' }).click()
    await page.getByAltText('组混合预览').waitFor()
    await page.getByRole('button', { name: '组预览' }).click()
    await applyStudioAndWait()
    await page.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()

    const saved = await projectDocument('Manga Studio test')
    const layers = saved.document.pages[0]?.panels[0]?.layers ?? []
    expect(layers.some((layer) => layer.kind === 'paint' && layer.assetHash)).toBe(true)
    expect(layers.some((layer) => layer.kind === 'text' && layer.text?.includes('中文'))).toBe(true)
    expect(layers.some((layer) => layer.kind === 'text' && layer.writingMode === 'vertical')).toBe(true)
    expect(layers.some((layer) => layer.kind === 'group')).toBe(true)
    expect(layers.some((layer) => layer.kind === 'reference')).toBe(true)
    expect(layers.some((layer) => layer.kind === 'reference' && layer.maskHash)).toBe(true)

    await page.evaluate(async () => {
        await fetch('/api/projects', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ kind: 'atlas', name: 'Linked Atlas' }),
        })
    })
    await page.getByRole('button', { name: '关联 Atlas' }).click()
    await page.getByRole('button', { name: '关联', exact: true }).click()
    await page
        .getByRole('dialog', { name: '关联 Atlas 项目' })
        .getByText('Linked Atlas')
        .waitFor()
    const mangaId = await projectId('Manga Studio test')
    const links = (await page.evaluate(async (id) => {
        const response = await fetch(`/api/projects/${id}/links`)
        return response.json()
    }, mangaId)) as { name: string; label: string }[]
    expect(links[0]?.name).toBe('Linked Atlas')
    await page.getByRole('button', { name: '关闭' }).click()

    await page.getByRole('button', { name: 'Styles' }).click()
    await page.getByRole('dialog', { name: 'Manga Styles' }).waitFor()
    await page.getByRole('button', { name: '关闭' }).click()

    await openStudio()
    await page.getByRole('button', { name: '+ 字' }).click()
    await page.locator('textarea').first().fill('discard me')
    await page.getByRole('button', { name: '关闭' }).click()
    await page.getByText('工作还没有保存').waitFor()
    await page.getByRole('button', { name: '不保存退出' }).click()
    await waitForStudioClosed()

    const afterDiscard = await projectDocument('Manga Studio test')
    expect(afterDiscard.document.pages[0]?.panels[0]?.layers).toHaveLength(layers.length)

    await page.getByRole('button', { name: /添加页面/ }).click()
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 CBZ' }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toEndWith('.cbz')
    const path = await download.path()
    if (!path) throw new Error('CBZ download has no path')
    const entries = Object.keys(unzipSync(new Uint8Array(readFileSync(path))))
    expect(entries).toContain('ComicInfo.xml')
    expect(entries).toContain('page-001.png')
    expect(entries).toContain('page-002.png')

    const pdfPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 PDF' }).click()
    const pdf = await pdfPromise
    expect(pdf.suggestedFilename()).toEndWith('.pdf')
    const pdfPath = await pdf.path()
    if (!pdfPath) throw new Error('PDF download has no path')
    expect(readFileSync(pdfPath).subarray(0, 5).toString()).toBe('%PDF-')
}, 120_000)

test('shared renderer applies group masks with alpha cutoff', async () => {
    const result = await page.evaluate(async () => {
        const { renderPanelToCanvas } = await import('/src/lib/render-panel.ts')
        const makeImage = (draw: (context: CanvasRenderingContext2D) => void): string => {
            const canvas = document.createElement('canvas')
            canvas.width = 100
            canvas.height = 100
            const context = canvas.getContext('2d')
            if (context) draw(context)
            return canvas.toDataURL('image/png')
        }
        const red = makeImage((context) => {
            context.fillStyle = '#ff0000'
            context.fillRect(0, 0, 100, 100)
        })
        const leftMask = makeImage((context) => {
            context.fillStyle = '#ffffff'
            context.fillRect(0, 0, 50, 100)
        })
        const panel = {
            id: 'render-panel',
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            imageHash: null,
            imageX: 0,
            imageY: 0,
            imageScale: 1,
            layers: [
                {
                    id: 'group',
                    kind: 'group',
                    name: 'Group',
                    visible: true,
                    locked: false,
                    includeInModel: false,
                    opacity: 1,
                    blendMode: 'source-over',
                    maskHash: leftMask,
                    x: 0,
                    y: 0,
                    width: 100,
                    height: 100,
                },
                {
                    id: 'paint',
                    kind: 'paint',
                    name: 'Paint',
                    visible: true,
                    locked: false,
                    includeInModel: true,
                    opacity: 1,
                    blendMode: 'source-over',
                    groupId: 'group',
                    assetHash: red,
                    x: 0,
                    y: 0,
                    width: 100,
                    height: 100,
                },
            ],
        }
        const canvas = await renderPanelToCanvas(panel, { assetUrl: (hash: string) => hash })
        const context = canvas.getContext('2d')
        if (!context) throw new Error('no render context')
        const inside = context.getImageData(20, 20, 1, 1).data
        const outside = context.getImageData(80, 20, 1, 1).data
        return { width: canvas.width, inside: [...inside], outside: [...outside] }
    })
    expect(result.width).toBe(100)
    expect(result.inside[0]).toBe(255)
    expect(result.inside[3]).toBeGreaterThan(0)
    expect(result.outside[3]).toBe(0)
}, 30_000)

test('100% page preview is close to the exported PNG', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByRole('button', { name: '100%', exact: true }).click()
    await page.getByRole('button', { name: '取消选择' }).click()
    await page.getByRole('button', { name: '取消选择' }).waitFor({ state: 'detached' })

    const preview = await page
        .locator('canvas')
        .first()
        .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL('image/png'))
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 PNG' }).click()
    const download = await downloadPromise
    const path = await download.path()
    if (!path) throw new Error('PNG download has no path')
    const exported = readFileSync(path).toString('base64')

    const diff = await page.evaluate(async ({ a, b }) => {
        const load = (src: string): Promise<HTMLImageElement> =>
            new Promise((resolve, reject) => {
                const image = new Image()
                image.onload = () => resolve(image)
                image.onerror = reject
                image.src = src
            })
        const [left, right] = await Promise.all([load(a), load(b)])
        if (left.width !== right.width || left.height !== right.height) {
            return { ratio: 1, left: [left.width, left.height], right: [right.width, right.height] }
        }
        const read = (image: HTMLImageElement): Uint8ClampedArray => {
            const canvas = document.createElement('canvas')
            canvas.width = image.width
            canvas.height = image.height
            const context = canvas.getContext('2d')
            if (!context) throw new Error('no comparison context')
            context.drawImage(image, 0, 0)
            return context.getImageData(0, 0, image.width, image.height).data
        }
        const leftData = read(left)
        const rightData = read(right)
        let changed = 0
        for (let index = 0; index < leftData.length; index += 4) {
            const maximum = Math.max(
                Math.abs(leftData[index]! - rightData[index]!),
                Math.abs(leftData[index + 1]! - rightData[index + 1]!),
                Math.abs(leftData[index + 2]! - rightData[index + 2]!),
                Math.abs(leftData[index + 3]! - rightData[index + 3]!),
            )
            if (maximum > 12) changed += 1
        }
        return { ratio: changed / (left.width * left.height), width: left.width, height: left.height }
    }, { a: preview, b: `data:image/png;base64,${exported}` })

    expect(diff.ratio).toBeLessThan(0.04)
}, 30_000)

test('applies a bubble preset with a hidden tail', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByRole('button', { name: '适应' }).click()
    await waitForRender()
    await openStudio()
    await page.getByRole('button', { name: '+ 泡' }).click()
    await page.getByRole('button', { name: '旁白' }).click()
    await applyStudioAndWait()
    await page.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()

    const project = await projectDocument('Manga Studio test')
    const bubble = project.document.pages[0]?.panels[0]?.layers?.find(
        (layer) => layer.kind === 'bubble',
    )
    expect(bubble?.bubbleStyle).toBe('rectangle')
    expect(bubble?.tailStyle).toBe('none')
}, 30_000)

test('reorders pages by drag and saves the new order', async () => {
    await page.getByRole('button', { name: /添加页面/ }).click()
    await saveAndWait()

    const before = await projectDocument('Manga Studio test')
    const firstId = before.document.pages[0]?.id
    const secondId = before.document.pages[1]?.id
    expect(firstId).toBeTruthy()
    expect(secondId).toBeTruthy()

    const first = page.getByRole('button', { name: /第 1 页/ }).first()
    const second = page.getByRole('button', { name: /第 2 页/ }).first()
    await first.dragTo(second)
    await waitForSaveState('dirty')
    await saveAndWait()

    const after = await projectDocument('Manga Studio test')
    expect(after.document.pages[0]?.id).toBe(secondId)
    expect(after.document.pages[1]?.id).toBe(firstId)
}, 30_000)

test('duplicates a page and a panel with fresh ids', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByRole('button', { name: '复制页' }).click()
    await page.getByRole('button', { name: '复制分格' }).click()
    await waitForSaveState('dirty')
    await saveAndWait()

    const project = await projectDocument('Manga Studio test')
    expect(project.document.pages.length).toBe(3)
    const duplicated = project.document.pages[1]
    expect(duplicated?.panels.length).toBe(2)
    const ids = new Set(project.document.pages.map((page) => page.id))
    expect(ids.size).toBe(3)
    const panelIds = duplicated?.panels.map((panel) => panel.id) ?? []
    expect(new Set(panelIds).size).toBe(2)
}, 30_000)

test('adds a page using the selected size preset', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByLabel('新页面尺寸').selectOption('webtoon')
    await page.getByRole('button', { name: /添加页面/ }).click()
    await saveAndWait()

    const project = await projectDocument('Manga Studio test')
    const webtoon = project.document.pages.find(
        (page) => page.width === 800 && page.height === 1200,
    )
    expect(webtoon).toBeTruthy()
}, 30_000)

test('keyboard shortcuts navigate, delete a panel and save', async () => {
    await openExistingProject('Manga Studio test')
    const before = await projectDocument('Manga Studio test')
    const firstPagePanels = before.document.pages[0]?.panels.length ?? 0
    const beforePage = await currentPageId()
    await page.keyboard.press('PageDown')
    await waitForPageChange(beforePage)
    await page.keyboard.press('Delete')
    await waitForSaveState('dirty')
    await saveWithKeyboard()

    const after = await projectDocument('Manga Studio test')
    expect(after.document.pages[1]?.panels.length).toBe(Math.max(0, (before.document.pages[1]?.panels.length ?? 0) - 1))
    expect(after.document.pages[0]?.panels.length).toBe(firstPagePanels)
}, 30_000)

test('adds a page from a layout template', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByLabel('页面布局').selectOption('2x2')
    await page.getByRole('button', { name: /添加页面/ }).click()
    await saveAndWait()

    const project = await projectDocument('Manga Studio test')
    expect(project.document.pages.some((page) => page.panels.length === 4)).toBe(true)
}, 30_000)

test('autosaves and restores an unsaved page draft', async () => {
    await openExistingProject('Manga Studio test')
    const before = await projectDocument('Manga Studio test')
    const panelCount = before.document.pages[0]?.panels.length ?? 0
    await page.getByRole('button', { name: '+ 分格' }).click()
    const id = await projectId('Manga Studio test')
    await waitForDraftKey(id)
    const stored = await page.evaluate((projectId) => {
        return localStorage.getItem(`sdtoolbox:manga:draft:${projectId}`)
    }, id)
    expect(stored).toBeTruthy()

    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByText('发现未保存草稿').waitFor()
    await page.getByRole('button', { name: '恢复草稿' }).click()
    await waitForSaveState('dirty')
    await saveAndWait()

    const after = await projectDocument('Manga Studio test')
    expect(after.document.pages[0]?.panels.length).toBe(panelCount + 1)
}, 30_000)

test('undoes a page edit from the page history', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    await openExistingProject('Manga Studio test')
    const before = await projectDocument('Manga Studio test')
    const count = before.document.pages[0]?.panels.length ?? 0
    await page.getByRole('button', { name: '+ 分格' }).click()
    await waitForSaveState('dirty')
    await page.getByRole('button', { name: '↶ 页' }).click()
    await waitForSaveState('dirty')
    await saveNoopAndWait()

    const after = await projectDocument('Manga Studio test')
    expect(after.document.pages[0]?.panels.length).toBe(count)
}, 30_000)

test('restores an unapplied Cell Workspace draft', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByRole('button', { name: '适应' }).click()
    await waitForRender()
    await openStudio()
    await page.getByRole('button', { name: '+ 字' }).click()
    await page.locator('textarea').first().fill('studio draft recovery')
    await page.waitForTimeout(1_200)

    await page.reload({ waitUntil: 'domcontentloaded' })
    await openExistingProject('Manga Studio test')
    await openStudio()
    await page.getByText('发现未应用的 Cell Workspace 编辑').waitFor()
    await page.getByRole('button', { name: '恢复编辑' }).click()
    await applyStudioAndWait()
    await page.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()

    const project = await projectDocument('Manga Studio test')
    expect(
        project.document.pages[0]?.panels[0]?.layers?.some(
            (layer) => layer.kind === 'text' && layer.text?.includes('studio draft recovery'),
        ),
    ).toBe(true)
}, 40_000)

test('draws a custom bubble outline', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByRole('button', { name: '适应' }).click()
    await waitForRender()
    await openStudio()
    await page.getByRole('button', { name: '+ 泡' }).click()
    await page.getByRole('button', { name: '自由绘制轮廓' }).click()
    await page.getByRole('button', { name: /在画布上拖出轮廓/ }).waitFor()
    const canvas = page.locator('[aria-label="Cell Workspace"] canvas.upper-canvas').first()
    await canvas.scrollIntoViewIfNeeded()
    const box = await canvas.boundingBox()
    if (!box) throw new Error('studio canvas has no box')
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.25, { steps: 4 })
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.4, { steps: 4 })
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5, { steps: 4 })
    await page.mouse.up()
    await applyStudioAndWait()
    await page.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()

    const project = await projectDocument('Manga Studio test')
    const bubble = project.document.pages[0]?.panels[0]?.layers?.find(
        (layer) => layer.kind === 'bubble' && layer.bubbleStyle === 'custom',
    )
    expect(bubble).toBeTruthy()
    expect(bubble?.bubblePoints?.length).toBeGreaterThanOrEqual(3)
}, 40_000)

test('splits the selected panel into two', async () => {
    await openExistingProject('Manga Studio test')
    const before = await projectDocument('Manga Studio test')
    const count = before.document.pages[0]?.panels.length ?? 0
    await page.getByRole('button', { name: '左右切分' }).click()
    await saveAndWait()

    const after = await projectDocument('Manga Studio test')
    expect(after.document.pages[0]?.panels.length).toBe(count + 1)
}, 30_000)

test('clips triangle and concave polygon panels in the shared renderer', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
        const { renderPanelToCanvas, renderPageToCanvas } = await import(
            '/src/lib/render-panel.ts'
        )
        const source = document.createElement('canvas')
        source.width = 200
        source.height = 100
        const sourceContext = source.getContext('2d')
        if (!sourceContext) throw new Error('no source context')
        sourceContext.fillStyle = '#ff0000'
        sourceContext.fillRect(0, 0, 200, 100)
        const layer = {
            id: 'layer-paint',
            kind: 'paint',
            name: 'Paint',
            visible: true,
            locked: false,
            includeInModel: true,
            opacity: 1,
            x: 0,
            y: 0,
            width: 200,
            height: 100,
            assetHash: 'inline',
        }
        const options = { assetUrl: (hash: string) => hash, layerCanvas: () => source }
        const panel = (points: { x: number; y: number }[]) => ({
            id: 'panel',
            x: 0,
            y: 0,
            width: 200,
            height: 100,
            imageX: 0,
            imageY: 0,
            imageScale: 1,
            points,
            layers: [layer],
        })
        const pixel = (canvas: HTMLCanvasElement, x: number, y: number): number[] => {
            const context = canvas.getContext('2d')
            if (!context) throw new Error('no canvas context')
            return Array.from(context.getImageData(x, y, 1, 1).data)
        }
        const triangle = await renderPanelToCanvas(
            panel([
                { x: 0, y: 0 },
                { x: 200, y: 0 },
                { x: 0, y: 100 },
            ]),
            options,
        )
        const concave = await renderPanelToCanvas(
            panel([
                { x: 0, y: 0 },
                { x: 200, y: 0 },
                { x: 100, y: 50 },
                { x: 200, y: 100 },
                { x: 0, y: 100 },
            ]),
            options,
        )
        const page = {
            id: 'page',
            width: 400,
            height: 300,
            background: '#ffffff',
            panels: [
                {
                    ...panel([
                        { x: 0, y: 0 },
                        { x: 200, y: 0 },
                        { x: 0, y: 100 },
                    ]),
                    x: 50,
                    y: 50,
                },
            ],
        }
        const pageCanvas = await renderPageToCanvas(page, options)
        return {
            triangleInside: pixel(triangle, 10, 10),
            triangleOutside: pixel(triangle, 190, 90),
            concaveInside: pixel(concave, 50, 50),
            concaveOutside: pixel(concave, 150, 50),
            pageOutside: pixel(pageCanvas, 240, 140),
            pageBorder: pixel(pageCanvas, 150, 100),
        }
    })
    expect(result.triangleInside[3]).toBe(255)
    expect(result.triangleInside[0]).toBeGreaterThan(200)
    expect(result.triangleOutside[3]).toBe(0)
    expect(result.concaveInside[3]).toBe(255)
    expect(result.concaveOutside[3]).toBe(0)
    expect(result.pageOutside.slice(0, 3)).toEqual([255, 255, 255])
    expect(result.pageBorder[0]).toBeLessThan(100)
}, 30_000)

test('opens, saves, previews and exports a hand-authored polygon panel', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const document = {
        format: 'sdtoolbox-manga',
        version: 2,
        pages: [
            {
                id: 'page-polygon',
                width: 400,
                height: 300,
                background: '#ffffff',
                panels: [
                    {
                        id: 'panel-polygon',
                        x: 50,
                        y: 50,
                        width: 200,
                        height: 100,
                        imageX: 0,
                        imageY: 0,
                        imageScale: 1,
                        // Counter-clockwise input; the server normalizes it.
                        points: [
                            { x: 0, y: 0 },
                            { x: 0, y: 100 },
                            { x: 200, y: 0 },
                        ],
                        layers: [
                            {
                                id: 'layer-fill',
                                kind: 'bubble',
                                name: 'Fill',
                                visible: true,
                                locked: false,
                                includeInModel: false,
                                opacity: 1,
                                x: 0,
                                y: 0,
                                width: 200,
                                height: 100,
                                text: '',
                                bubbleStyle: 'rectangle',
                                tailStyle: 'none',
                                background: '#ff0000',
                                borderColor: '#ff0000',
                                borderWidth: 0,
                                cornerRadius: 0,
                            },
                        ],
                    },
                ],
            },
        ],
    }
    const project = await createMangaProject('Polygon page test', document)
    const samplePreview = (): Promise<Record<string, number[]>> =>
        page.evaluate(() => {
            const canvas = document.querySelector<HTMLCanvasElement>('canvas.lower-canvas')
            if (!canvas) throw new Error('page canvas missing')
            const context = canvas.getContext('2d')
            if (!context) throw new Error('page context missing')
            const ratio = canvas.width / 400
            const pixel = (x: number, y: number): number[] =>
                Array.from(
                    context.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data,
                )
            return {
                inside: pixel(60, 60),
                outside: pixel(240, 140),
                borderScan: Array.from({ length: 11 }, (_, index) =>
                    pixel(150 + index - 5, 100 + (index - 5) * 2),
                ),
            }
        })

    await openMangaProject(project.id)
    const preview = await samplePreview()
    expect(preview.inside[0]).toBeGreaterThan(200)
    expect(preview.inside[1]).toBeLessThan(80)
    expect(preview.outside.slice(0, 3)).toEqual([255, 255, 255])
    // The first panel is selected, so the Fabric polygon border is the selection purple.
    // Fabric positions a stroked Polygon by its stroke-inclusive bounds, so scan
    // perpendicular to the hypotenuse for the stroke instead of assuming the exact midpoint.
    const strongestBorder = preview.borderScan.reduce((best, sample) =>
        sample[2]! - sample[0]! > best[2]! - best[0]! ? sample : best,
    )
    expect(strongestBorder[2]).toBeGreaterThan(150)
    expect(strongestBorder[0]).toBeLessThan(180)

    await saveNoopAndWait()
    const saved = await projectDocument('Polygon page test')
    expect(saved.document.pages[0]?.panels[0]?.points).toEqual([
        { x: 0, y: 0 },
        { x: 200, y: 0 },
        { x: 0, y: 100 },
    ])

    await page.getByRole('button', { name: '取消选择' }).click()
    await page.getByRole('button', { name: '取消选择' }).waitFor({ state: 'detached' })
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 PNG' }).click()
    const download = await downloadPromise
    const path = await download.path()
    if (!path) throw new Error('PNG download has no path')
    const exported = readFileSync(path).toString('base64')

    const exportSamples = await page.evaluate(async (base64: string) => {
        const image = await new Promise<HTMLImageElement>((resolve, reject) => {
            const element = new Image()
            element.onload = () => resolve(element)
            element.onerror = reject
            element.src = `data:image/png;base64,${base64}`
        })
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const context = canvas.getContext('2d')
        if (!context) throw new Error('export context missing')
        context.drawImage(image, 0, 0)
        const pixel = (x: number, y: number): number[] =>
            Array.from(context.getImageData(x, y, 1, 1).data)
        return {
            width: image.width,
            height: image.height,
            inside: pixel(60, 60),
            outside: pixel(240, 140),
            border: pixel(150, 100),
        }
    }, exported)
    expect(exportSamples.width).toBe(400)
    expect(exportSamples.height).toBe(300)
    expect(exportSamples.inside[0]).toBeGreaterThan(200)
    expect(exportSamples.inside[1]).toBeLessThan(80)
    expect(exportSamples.outside.slice(0, 3)).toEqual([255, 255, 255])
    expect(exportSamples.border[0]).toBeLessThan(100)

    await openMangaProject(project.id)
    const restored = await samplePreview()
    expect(restored.inside[0]).toBeGreaterThan(200)
    expect(restored.outside.slice(0, 3)).toEqual([255, 255, 255])
}, 60_000)

async function openMangaProject(id: string): Promise<void> {
    await page.goto(`http://127.0.0.1:${vitePort}/?project=${id}`, {
        waitUntil: 'domcontentloaded',
    })
    await page.locator(`[data-project-id="${id}"]`).waitFor()
    await waitForRender()
}

async function canvasScreenPoint(
    pageWidth: number,
    pageHeight: number,
    x: number,
    y: number,
): Promise<{ x: number; y: number }> {
    const canvas = page.locator('canvas.upper-canvas').first()
    const box = await canvas.boundingBox()
    if (!box) throw new Error('page canvas has no box')
    return {
        x: box.x + (x / pageWidth) * box.width,
        y: box.y + (y / pageHeight) * box.height,
    }
}

function typographyTestDocument(): unknown {
    return {
        format: 'sdtoolbox-manga',
        version: 2,
        pages: [
            {
                id: `page-${Math.random().toString(36).slice(2)}`,
                width: 1200,
                height: 1800,
                background: '#ffffff',
                panels: [
                    {
                        id: `panel-${Math.random().toString(36).slice(2)}`,
                        x: 100,
                        y: 100,
                        width: 600,
                        height: 500,
                        imageX: 0,
                        imageY: 0,
                        imageScale: 1,
                        layers: [
                            {
                                id: `layer-${Math.random().toString(36).slice(2)}`,
                                kind: 'text',
                                name: 'Auto-fit shadow',
                                visible: true,
                                locked: false,
                                includeInModel: false,
                                opacity: 1,
                                x: 20,
                                y: 20,
                                width: 300,
                                height: 120,
                                text: 'one two three four five six seven eight',
                                fontFamily: 'sans-serif',
                                fontSize: 48,
                                fontWeight: 400,
                                lineHeight: 1.2,
                                letterSpacing: 1,
                                autoFit: true,
                                minFontSize: 12,
                                color: '#222222',
                                align: 'left',
                                writingMode: 'horizontal',
                                shadowColor: '#ff0000',
                                shadowBlur: 4,
                                shadowOffsetX: 3,
                                shadowOffsetY: 3,
                            },
                        ],
                    },
                ],
            },
        ],
    }
}

function verticalStudioTestDocument(): unknown {
    const document = typographyTestDocument() as {
        pages: { panels: { layers: Record<string, unknown>[] }[] }[]
    }
    const layer = document.pages[0]!.panels[0]!.layers[0]!
    layer.text = '中文漫画测试：你好，世界！'
    layer.writingMode = 'vertical'
    layer.autoFit = true
    layer.x = 20
    layer.y = 20
    layer.width = 180
    layer.height = 400
    return document
}

function verticalBubbleTestDocument(): unknown {
    const document = typographyTestDocument() as {
        pages: { panels: { layers: Record<string, unknown>[] }[] }[]
    }
    const layer = document.pages[0]!.panels[0]!.layers[0]!
    layer.kind = 'bubble'
    layer.text = '你好，世界。'
    layer.writingMode = 'vertical'
    layer.autoFit = true
    layer.x = 40
    layer.y = 40
    layer.width = 220
    layer.height = 300
    layer.background = '#ffffff'
    layer.borderColor = '#111111'
    layer.borderWidth = 2
    layer.cornerRadius = 24
    layer.bubbleStyle = 'rounded'
    layer.tailStyle = 'triangle'
    return document
}

function vertexTestDocument(
    points?: { x: number; y: number }[],
    panel = { x: 100, y: 100, width: 600, height: 500 },
): unknown {
    return {
        format: 'sdtoolbox-manga',
        version: 2,
        pages: [
            {
                id: `page-${Math.random().toString(36).slice(2)}`,
                width: 1200,
                height: 1800,
                background: '#ffffff',
                panels: [
                    {
                        id: `panel-${Math.random().toString(36).slice(2)}`,
                        ...panel,
                        imageX: 0,
                        imageY: 0,
                        imageScale: 1,
                        ...(points ? { points } : {}),
                        layers: [
                            {
                                id: `layer-${Math.random().toString(36).slice(2)}`,
                                kind: 'bubble',
                                name: 'Fill',
                                visible: true,
                                locked: false,
                                includeInModel: false,
                                opacity: 1,
                                x: 0,
                                y: 0,
                                width: panel.width,
                                height: panel.height,
                                text: '',
                                bubbleStyle: 'rectangle',
                                tailStyle: 'none',
                                background: '#ff0000',
                                borderColor: '#ff0000',
                                borderWidth: 0,
                                cornerRadius: 0,
                            },
                        ],
                    },
                ],
            },
        ],
    }
}

test('vertex editor turns a rectangle into a trapezoid with one undo step', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Vertex edit test', vertexTestDocument())
    await openMangaProject(project.id)
    await page.getByRole('button', { name: '顶点编辑' }).click()
    await page.getByRole('button', { name: '完成顶点' }).waitFor()

    const start = await canvasScreenPoint(1200, 1800, 100, 100)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 80, start.y + 4, { steps: 8 })
    await page.mouse.up()
    await waitForSaveState('dirty')

    // One undo must remove the whole drag, not one pointer-move slice.
    await page.keyboard.press('Control+z')
    await waitForSaveState('dirty')
    await saveNoopAndWait()
    let saved = await projectDocument('Vertex edit test')
    expect(saved.document.pages[0]?.panels[0]?.points).toBeUndefined()

    await page.keyboard.press('Control+y')
    await waitForSaveState('dirty')
    await saveAndWait()
    saved = await projectDocument('Vertex edit test')
    const points = saved.document.pages[0]?.panels[0]?.points
    expect(points).toHaveLength(4)
    const top = points!.filter((point) => Math.abs(point.y) < 0.001)
    expect(top).toHaveLength(2)
    const cut = Math.min(...top.map((point) => point.x))
    expect(cut).toBeGreaterThan(0)
    expect(cut).toBeLessThan(600)

    // Reopen, preview and export use the same clipped polygon.
    await openMangaProject(project.id)
    const outsideLocal = { x: Math.max(1, cut * 0.2), y: 10 }
    const insideLocal = { x: Math.min(590, cut + 20), y: 10 }
    const preview = await page.evaluate(
        ({ inside, outside }: { inside: { x: number; y: number }; outside: { x: number; y: number } }) => {
            const canvas = document.querySelector<HTMLCanvasElement>('canvas.lower-canvas')
            if (!canvas) throw new Error('page canvas missing')
            const context = canvas.getContext('2d')
            if (!context) throw new Error('page context missing')
            const ratio = canvas.width / 1200
            const pixel = (point: { x: number; y: number }): number[] =>
                Array.from(
                    context.getImageData(
                        Math.round(point.x * ratio),
                        Math.round(point.y * ratio),
                        1,
                        1,
                    ).data,
                )
            return { inside: pixel(inside), outside: pixel(outside) }
        },
        {
            inside: { x: 100 + insideLocal.x, y: 100 + insideLocal.y },
            outside: { x: 100 + outsideLocal.x, y: 100 + outsideLocal.y },
        },
    )
    expect(preview.inside[0]).toBeGreaterThan(200)
    expect(preview.outside.slice(0, 3)).toEqual([255, 255, 255])

    await page.getByRole('button', { name: '取消选择' }).click()
    await page.getByRole('button', { name: '取消选择' }).waitFor({ state: 'detached' })
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 PNG' }).click()
    const download = await downloadPromise
    const path = await download.path()
    if (!path) throw new Error('PNG download has no path')
    const exported = readFileSync(path).toString('base64')
    const exportSamples = await page.evaluate(
        async ({ base64, inside, outside }: { base64: string; inside: { x: number; y: number }; outside: { x: number; y: number } }) => {
            const image = await new Promise<HTMLImageElement>((resolve, reject) => {
                const element = new Image()
                element.onload = () => resolve(element)
                element.onerror = reject
                element.src = `data:image/png;base64,${base64}`
            })
            const canvas = document.createElement('canvas')
            canvas.width = image.width
            canvas.height = image.height
            const context = canvas.getContext('2d')
            if (!context) throw new Error('export context missing')
            context.drawImage(image, 0, 0)
            const pixel = (point: { x: number; y: number }): number[] =>
                Array.from(context.getImageData(point.x, point.y, 1, 1).data)
            return {
                width: image.width,
                height: image.height,
                inside: pixel(inside),
                outside: pixel(outside),
            }
        },
        {
            base64: exported,
            inside: { x: 100 + insideLocal.x, y: 100 + insideLocal.y },
            outside: { x: 100 + outsideLocal.x, y: 100 + outsideLocal.y },
        },
    )
    expect(exportSamples.width).toBe(1200)
    expect(exportSamples.height).toBe(1800)
    expect(exportSamples.inside[0]).toBeGreaterThan(200)
    expect(exportSamples.outside.slice(0, 3)).toEqual([255, 255, 255])
}, 60_000)

test('vertex snapping prefers panel edges and page grid, but is page-bounded', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
        const { snapVertexPoint } = await import('/src/lib/vertex-edit.ts')
        const options = {
            panel: { x: 100, y: 100, width: 600, height: 500 },
            page: { width: 1200, height: 1800 },
            zoom: 1,
        }
        return {
            edge: snapVertexPoint({ x: 2, y: 498 }, options),
            grid: snapVertexPoint({ x: 203, y: 251 }, options),
            outsidePanel: snapVertexPoint({ x: -40, y: 900 }, options),
            outsidePage: snapVertexPoint({ x: -400, y: 2500 }, options),
        }
    })
    expect(result.edge).toEqual({ x: 0, y: 500 })
    expect(result.grid.x).toBe(200)
    expect(result.outsidePanel).toEqual({ x: -40, y: 900 })
    expect(result.outsidePage).toEqual({ x: -100, y: 1700 })
}, 30_000)

test('vertex editor inserts a midpoint vertex and deletes it again', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Vertex add test', vertexTestDocument())
    await openMangaProject(project.id)
    await page.getByRole('button', { name: '顶点编辑' }).click()
    await page.getByRole('button', { name: '完成顶点' }).waitFor()

    const midpoint = await canvasScreenPoint(1200, 1800, 400, 100)
    await page.mouse.move(midpoint.x, midpoint.y)
    await page.mouse.down()
    await page.mouse.move(midpoint.x, midpoint.y + 40, { steps: 8 })
    await page.mouse.up()
    await waitForSaveState('dirty')
    await saveAndWait()

    let saved = await projectDocument('Vertex add test')
    let points = saved.document.pages[0]?.panels[0]?.points
    expect(points).toHaveLength(5)
    const added = points!.find((point) => point.y > 1 && point.y < 499)
    expect(added).toBeTruthy()

    const target = await canvasScreenPoint(1200, 1800, 100 + added!.x, 100 + added!.y)
    await page.mouse.click(target.x, target.y)
    await page.keyboard.press('Delete')
    await waitForSaveState('dirty')
    await saveAndWait()

    saved = await projectDocument('Vertex add test')
    points = saved.document.pages[0]?.panels[0]?.points
    expect(points).toHaveLength(4)
}, 60_000)

test('vertex editor keeps at least three vertices', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject(
        'Vertex guard test',
        vertexTestDocument([
            { x: 0, y: 0 },
            { x: 600, y: 0 },
            { x: 0, y: 500 },
        ]),
    )
    await openMangaProject(project.id)
    await page.getByRole('button', { name: '顶点编辑' }).click()
    await page.getByRole('button', { name: '完成顶点' }).waitFor()

    const first = await canvasScreenPoint(1200, 1800, 100, 100)
    await page.mouse.click(first.x, first.y)
    await page.keyboard.press('Delete')
    await page.getByText('至少保留 3 个顶点', { exact: false }).waitFor()
    const saved = await projectDocument('Vertex guard test')
    expect(saved.document.pages[0]?.panels).toHaveLength(1)
    expect(saved.document.pages[0]?.panels[0]?.points).toHaveLength(3)
}, 40_000)

test('vertex editor Escape restores the outline from before the session', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Vertex cancel test', vertexTestDocument())
    await openMangaProject(project.id)
    await page.getByRole('button', { name: '顶点编辑' }).click()
    await page.getByRole('button', { name: '完成顶点' }).waitFor()

    const start = await canvasScreenPoint(1200, 1800, 100, 100)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 60, start.y + 4, { steps: 6 })
    await page.mouse.up()
    await waitForSaveState('dirty')
    await page.keyboard.press('Escape')
    await saveNoopAndWait()

    const saved = await projectDocument('Vertex cancel test')
    expect(saved.document.pages[0]?.panels[0]?.points).toBeUndefined()

    // Escape while the pointer is still down cancels only the drag; the mode stays open.
    await page.getByRole('button', { name: '顶点编辑' }).click()
    await page.getByRole('button', { name: '完成顶点' }).waitFor()
    const again = await canvasScreenPoint(1200, 1800, 100, 100)
    await page.mouse.move(again.x, again.y)
    await page.mouse.down()
    await page.mouse.move(again.x + 60, again.y + 4, { steps: 6 })
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await page.getByRole('button', { name: '完成顶点' }).click()
    await saveNoopAndWait()

    const afterDragCancel = await projectDocument('Vertex cancel test')
    expect(afterDragCancel.document.pages[0]?.panels[0]?.points).toBeUndefined()
}, 60_000)

test('knife geometry splits rectangles and concave outlines and rejects degenerate cuts', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
        const { clipLineToBounds, splitOutlineByLine } = await import('/src/lib/knife.ts')
        const area = (points: { x: number; y: number }[]): number => {
            let sum = 0
            for (let index = 0; index < points.length; index += 1) {
                const point = points[index]!
                const next = points[(index + 1) % points.length]!
                sum += point.x * next.y - next.x * point.y
            }
            return sum / 2
        }
        const rectangle = [
            { x: 0, y: 0 },
            { x: 600, y: 0 },
            { x: 600, y: 500 },
            { x: 0, y: 500 },
        ]
        const concave = [
            { x: 0, y: 0 },
            { x: 600, y: 0 },
            { x: 300, y: 200 },
            { x: 600, y: 400 },
            { x: 0, y: 400 },
        ]
        const uShape = [
            { x: 0, y: 0 },
            { x: 600, y: 0 },
            { x: 600, y: 400 },
            { x: 450, y: 400 },
            { x: 450, y: 100 },
            { x: 150, y: 100 },
            { x: 150, y: 400 },
            { x: 0, y: 400 },
        ]
        const rectangleSplit = splitOutlineByLine(rectangle, {
            start: { x: 300, y: -100 },
            end: { x: 300, y: 600 },
        })
        const concaveSplit = splitOutlineByLine(concave, {
            start: { x: 150, y: -100 },
            end: { x: 150, y: 500 },
        })
        const missed = splitOutlineByLine(rectangle, {
            start: { x: -100, y: -100 },
            end: { x: -100, y: 700 },
        })
        const throughVertex = splitOutlineByLine(rectangle, {
            start: { x: 0, y: -100 },
            end: { x: 0, y: 600 },
        })
        const disconnected = splitOutlineByLine(uShape, {
            start: { x: -10, y: 250 },
            end: { x: 610, y: 250 },
        })
        return {
            rectangle: rectangleSplit.ok
                ? {
                      first: rectangleSplit.first.length,
                      second: rectangleSplit.second.length,
                      sum: area(rectangleSplit.first) + area(rectangleSplit.second),
                      original: area(rectangle),
                  }
                : rectangleSplit,
            concave: concaveSplit.ok
                ? {
                      first: concaveSplit.first.length,
                      second: concaveSplit.second.length,
                      sum: area(concaveSplit.first) + area(concaveSplit.second),
                      original: area(concave),
                  }
                : concaveSplit,
            missed,
            throughVertex,
            disconnected,
            preview: clipLineToBounds(
                { start: { x: 300, y: -100 }, end: { x: 300, y: 600 } },
                600,
                500,
            ),
        }
    })
    expect(result.rectangle).toMatchObject({
        first: 4,
        second: 4,
        original: 300_000,
    })
    expect(result.rectangle.sum).toBeCloseTo(300_000, 3)
    expect(result.concave).toMatchObject({ original: 180_000 })
    expect(result.concave.sum).toBeCloseTo(180_000, 3)
    expect(result.missed.ok).toBe(false)
    expect(result.throughVertex.ok).toBe(false)
    expect(result.disconnected.ok).toBe(false)
    expect(result.preview).toEqual({
        start: { x: 300, y: 0 },
        end: { x: 300, y: 500 },
    })
}, 30_000)

function outlineArea(points: { x: number; y: number }[]): number {
    let sum = 0
    for (let index = 0; index < points.length; index += 1) {
        const point = points[index]!
        const next = points[(index + 1) % points.length]!
        sum += point.x * next.y - next.x * point.y
    }
    return Math.abs(sum / 2)
}

test('knife split creates two panels, copies layers and undo restores the source', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Knife split test', vertexTestDocument())
    await openMangaProject(project.id)
    const before = await projectDocument('Knife split test')
    const source = before.document.pages[0]!.panels[0]!
    const sourceId = source.id
    const sourceLayerId = source.layers[0]!.id

    await page.getByRole('button', { name: '刀具切分' }).click()
    await page.getByRole('button', { name: '取消切分' }).waitFor()
    const start = await canvasScreenPoint(1200, 1800, 400, 40)
    const end = await canvasScreenPoint(1200, 1800, 400, 760)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, { steps: 8 })
    await page.mouse.up()
    await waitForSaveState('dirty')
    await saveAndWait()

    let saved = await projectDocument('Knife split test')
    let panels = saved.document.pages[0]?.panels ?? []
    expect(panels).toHaveLength(2)
    const [left, right] = panels
    expect(left!.id).not.toBe(sourceId)
    expect(right!.id).not.toBe(sourceId)
    expect(left!.id).not.toBe(right!.id)
    expect(left!.points).toHaveLength(4)
    expect(right!.points).toHaveLength(4)
    const leftArea = outlineArea(left!.points!)
    const rightArea = outlineArea(right!.points!)
    expect(leftArea).toBeGreaterThan(140_000)
    expect(rightArea).toBeGreaterThan(140_000)
    expect(leftArea + rightArea).toBeCloseTo(300_000, 0)
    expect(left!.layers).toHaveLength(1)
    expect(right!.layers).toHaveLength(1)
    expect(left!.layers[0]!.id).not.toBe(sourceLayerId)
    expect(right!.layers[0]!.id).not.toBe(sourceLayerId)
    expect(left!.layers[0]!.id).not.toBe(right!.layers[0]!.id)
    expect(left!.layers[0]!.x).toBeCloseTo(0, 3)
    expect(right!.layers[0]!.x).toBeCloseTo(-left!.width, 3)
    expect(left!.x).toBeCloseTo(100, 0)
    expect(left!.y).toBeCloseTo(100, 0)
    expect(left!.width).toBeGreaterThan(280)
    expect(left!.width).toBeLessThan(320)
    expect(left!.height).toBeCloseTo(500, 0)
    expect(right!.x).toBeCloseTo(100 + left!.width, 3)
    expect(right!.x + right!.width).toBeCloseTo(700, 3)

    // The two halves are independent: resizing the selected half does not resize its sibling.
    const heightField = page
        .locator('aside')
        .last()
        .locator('label.field')
        .filter({ hasText: /^高/ })
        .last()
        .locator('input')
    await heightField.fill(String(Math.round(left!.height + 80)))
    await heightField.press('Enter')
    await waitForSaveState('dirty')
    await saveAndWait()
    saved = await projectDocument('Knife split test')
    const resizedPanels = saved.document.pages[0]?.panels ?? []
    const resizedLeft = resizedPanels.find((panel) => panel.id === left!.id)!
    const resizedRight = resizedPanels.find((panel) => panel.id === right!.id)!
    expect(resizedLeft.height).toBeGreaterThan(left!.height + 40)
    expect(resizedRight.height).toBeCloseTo(right!.height, 5)
    panels = resizedPanels

    // One split is one history entry: one undo restores the source panel.
    await page.keyboard.press('Control+z')
    await waitForSaveState('dirty')
    await saveAndWait()
    saved = await projectDocument('Knife split test')
    expect(saved.document.pages[0]?.panels).toHaveLength(1)
    expect(saved.document.pages[0]?.panels[0]?.points).toBeUndefined()

    await page.keyboard.press('Control+y')
    await waitForSaveState('dirty')
    await saveAndWait()
    saved = await projectDocument('Knife split test')
    panels = saved.document.pages[0]?.panels ?? []
    expect(panels).toHaveLength(2)

    await openMangaProject(project.id)
    const samples = {
        left: { x: 250, y: 250 },
        right: { x: 500, y: 250 },
        outside: { x: 1000, y: 1000 },
    }
    const preview = await page.evaluate((points) => {
        const canvas = document.querySelector<HTMLCanvasElement>('canvas.lower-canvas')
        if (!canvas) throw new Error('page canvas missing')
        const context = canvas.getContext('2d')
        if (!context) throw new Error('page context missing')
        const ratio = canvas.width / 1200
        const pixel = (point: { x: number; y: number }): number[] =>
            Array.from(
                context.getImageData(
                    Math.round(point.x * ratio),
                    Math.round(point.y * ratio),
                    1,
                    1,
                ).data,
            )
        return {
            left: pixel(points.left),
            right: pixel(points.right),
            outside: pixel(points.outside),
        }
    }, samples)
    expect(preview.left[0]).toBeGreaterThan(200)
    expect(preview.right[0]).toBeGreaterThan(200)
    expect(preview.outside.slice(0, 3)).toEqual([255, 255, 255])

    await page.getByRole('button', { name: '取消选择' }).click()
    await page.getByRole('button', { name: '取消选择' }).waitFor({ state: 'detached' })
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 PNG' }).click()
    const download = await downloadPromise
    const path = await download.path()
    if (!path) throw new Error('PNG download has no path')
    const exported = readFileSync(path).toString('base64')
    const exportSamples = await page.evaluate(
        async ({ base64, points }) => {
            const image = await new Promise<HTMLImageElement>((resolve, reject) => {
                const element = new Image()
                element.onload = () => resolve(element)
                element.onerror = reject
                element.src = `data:image/png;base64,${base64}`
            })
            const canvas = document.createElement('canvas')
            canvas.width = image.width
            canvas.height = image.height
            const context = canvas.getContext('2d')
            if (!context) throw new Error('export context missing')
            context.drawImage(image, 0, 0)
            const pixel = (point: { x: number; y: number }): number[] =>
                Array.from(context.getImageData(point.x, point.y, 1, 1).data)
            return {
                width: image.width,
                height: image.height,
                left: pixel(points.left),
                right: pixel(points.right),
                outside: pixel(points.outside),
            }
        },
        { base64: exported, points: samples },
    )
    expect(exportSamples.width).toBe(1200)
    expect(exportSamples.height).toBe(1800)
    expect(exportSamples.left[0]).toBeGreaterThan(200)
    expect(exportSamples.right[0]).toBeGreaterThan(200)
    expect(exportSamples.outside.slice(0, 3)).toEqual([255, 255, 255])
}, 60_000)

test('knife split handles a concave panel and restores both outputs', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const concave = [
        { x: 0, y: 0 },
        { x: 600, y: 0 },
        { x: 300, y: 200 },
        { x: 600, y: 400 },
        { x: 0, y: 400 },
    ]
    const project = await createMangaProject(
        'Knife concave test',
        vertexTestDocument(concave, { x: 100, y: 100, width: 600, height: 400 }),
    )
    await openMangaProject(project.id)
    await page.getByRole('button', { name: '刀具切分' }).click()
    await page.getByRole('button', { name: '取消切分' }).waitFor()
    const start = await canvasScreenPoint(1200, 1800, 250, 40)
    const end = await canvasScreenPoint(1200, 1800, 250, 560)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, { steps: 8 })
    await page.mouse.up()
    await waitForSaveState('dirty')
    await saveAndWait()

    const saved = await projectDocument('Knife concave test')
    const panels = saved.document.pages[0]?.panels ?? []
    expect(panels).toHaveLength(2)
    for (const panel of panels) {
        expect(panel.points?.length ?? 0).toBeGreaterThanOrEqual(3)
    }
    expect(
        outlineArea(panels[0]!.points!) + outlineArea(panels[1]!.points!),
    ).toBeCloseTo(180_000, 0)

    await openMangaProject(project.id)
    const restored = await projectDocument('Knife concave test')
    const restoredPanels = restored.document.pages[0]?.panels ?? []
    expect(restoredPanels).toHaveLength(2)
    expect(restoredPanels[0]?.points).toEqual(panels[0]?.points)
    expect(restoredPanels[1]?.points).toEqual(panels[1]?.points)
}, 60_000)

test('document fingerprints ignore key order and change with content', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
        const { canonicalJson, fingerprintDocument } = await import(
            '/src/lib/document-fingerprint.ts'
        )
        const left = {
            format: 'sdtoolbox-manga',
            version: 2,
            pages: [
                {
                    id: 'page-1',
                    width: 1200,
                    height: 1800,
                    background: '#ffffff',
                    panels: [],
                },
            ],
        }
        const reordered = {
            pages: [
                {
                    panels: [],
                    background: '#ffffff',
                    height: 1800,
                    width: 1200,
                    id: 'page-1',
                },
            ],
            version: 2,
            format: 'sdtoolbox-manga',
        }
        const changed = {
            ...left,
            pages: [{ ...left.pages[0]!, background: '#000000' }],
        }
        return {
            left: await fingerprintDocument(left as never),
            reordered: await fingerprintDocument(reordered as never),
            changed: await fingerprintDocument(changed as never),
            canonicalLeft: canonicalJson(left),
            canonicalReordered: canonicalJson(reordered),
        }
    })
    expect(result.canonicalLeft).toBe(result.canonicalReordered)
    expect(result.left).toBe(result.reordered)
    expect(result.left).not.toBe(result.changed)
}, 30_000)

test('autosave skips no-op changes, saves real edits and pauses on conflict', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Autosave test', vertexTestDocument())
    const clockPage = await browser.newPage()
    try {
        await clockPage.goto(`http://127.0.0.1:${vitePort}/?project=${project.id}`, {
            waitUntil: 'domcontentloaded',
        })
        await clockPage.getByText('Autosave test').first().waitFor()
        await clockPage.locator('[data-save-state="saved"]').waitFor()
        await clockPage.clock.install()

        let puts = 0
        clockPage.on('request', (request) => {
            if (
                request.method() === 'PUT' &&
                request.url().includes(`/api/manga/projects/${project.id}`)
            ) {
                puts += 1
            }
        })

        // Duplicate a page and undo it before the autosave timer fires: content equals the
        // last saved document, so the fingerprint check must suppress the PUT.
        await clockPage.getByRole('button', { name: '复制页' }).click()
        await clockPage.waitForTimeout(150)
        await clockPage.keyboard.press('Control+z')
        await clockPage.waitForTimeout(150)
        await clockPage.clock.fastForward(10_200)
        await clockPage.locator('[data-save-state="saved"]').waitFor()
        expect(puts).toBe(0)

        // A real edit autosaves with the autosave flag and bumps the revision.
        const before = await projectDocument('Autosave test')
        const responsePromise = clockPage.waitForResponse(
            (response) =>
                response.request().method() === 'PUT' &&
                response.url().includes(`/api/manga/projects/${project.id}`),
        )
        await clockPage.getByRole('button', { name: '复制页' }).click()
        await clockPage.clock.fastForward(10_200)
        const response = await responsePromise
        expect(response.status()).toBe(200)
        expect(response.request().postDataJSON().autosave).toBe(true)
        await clockPage.getByText('已保存', { exact: false }).first().waitFor()
        const after = await projectDocument('Autosave test')
        expect(after.revision).toBe(before.revision + 1)

        // A stale revision (another writer) pauses autosave and surfaces the conflict banner.
        const conflictBase = await projectDocument('Autosave test')
        const externalDocument = {
            ...conflictBase.document,
            pages: conflictBase.document.pages.map((page, index) =>
                index === 0 ? { ...page, background: '#f0f0f0' } : page,
            ),
        }
        const externalStatus = await page.evaluate(
            async ({ id, body }) => {
                const result = await fetch(`/api/manga/projects/${id}`, {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(body),
                })
                return result.status
            },
            {
                id: project.id,
                body: { document: externalDocument, revision: conflictBase.revision },
            },
        )
        expect(externalStatus).toBe(200)

        const conflictPromise = clockPage.waitForResponse(
            (response) =>
                response.request().method() === 'PUT' &&
                response.url().includes(`/api/manga/projects/${project.id}`),
        )
        await clockPage.getByRole('button', { name: '复制页' }).click()
        await clockPage.clock.fastForward(10_200)
        const conflictResponse = await conflictPromise
        expect(conflictResponse.status()).toBe(409)
        await clockPage.getByText('项目已在别处更新', { exact: false }).first().waitFor()
    } finally {
        await clockPage.close()
    }
}, 60_000)

test('CJK-aware text layout keeps words, kinsoku punctuation and letter spacing', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
        const { wrapTextLines } = await import('/src/lib/text-layout.ts')
        const measure = (value: string): number => [...value].length * 10
        return {
            latin: wrapTextLines('hello world again', { maxWidth: 110, measure }),
            cjk: wrapTextLines('你好。世界', { maxWidth: 20, measure }),
            opening: wrapTextLines('（你', { maxWidth: 10, measure }),
            spacing: wrapTextLines('abcd', { maxWidth: 45, measure, letterSpacing: 5 }),
            newlines: wrapTextLines('one\n\ntwo', { maxWidth: 100, measure }),
            long: wrapTextLines('abcdefgh', { maxWidth: 25, measure }),
        }
    })
    expect(result.latin).toEqual(['hello world', 'again'])
    expect(result.cjk).toEqual(['你好。', '世界'])
    expect(result.opening.every((line) => !line.endsWith('（'))).toBe(true)
    expect(result.spacing).toEqual(['abc', 'd'])
    expect(result.newlines).toEqual(['one', '', 'two'])
    expect(result.long).toEqual(['ab', 'cd', 'ef', 'gh'])
}, 30_000)

test('screentone and speed-line patterns respond to their settings', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
        const { drawSpeedLines, drawTonePattern } = await import('/src/lib/patterns.ts')
        const count = (
            draw: (context: CanvasRenderingContext2D, width: number, height: number) => void,
        ): number => {
            const canvas = document.createElement('canvas')
            canvas.width = 120
            canvas.height = 120
            const context = canvas.getContext('2d')
            if (!context) throw new Error('pattern context missing')
            draw(context, canvas.width, canvas.height)
            const data = context.getImageData(0, 0, canvas.width, canvas.height).data
            let visible = 0
            for (let index = 3; index < data.length; index += 4) {
                if (data[index]! > 0) visible += 1
            }
            return visible
        }
        const tone = (spacing: number, dotSize: number, angle = 0): number =>
            count((context, width, height) =>
                drawTonePattern(context, width, height, {
                    spacing,
                    dotSize,
                    angle,
                    color: '#000000',
                    opacity: 1,
                }),
            )
        const speed = (lineCount: number, spread: number): number =>
            count((context, width, height) =>
                drawSpeedLines(context, width, height, {
                    count: lineCount,
                    innerRadius: 10,
                    angle: 0,
                    spread,
                    lineWidth: 2,
                    color: '#000000',
                    opacity: 1,
                }),
            )
        return {
            toneSparse: tone(24, 2),
            toneDense: tone(12, 2),
            toneBig: tone(24, 4),
            toneRotated: tone(16, 2, 30),
            speedFew: speed(8, 360),
            speedMany: speed(32, 360),
            speedNarrow: speed(32, 90),
        }
    })
    expect(result.toneDense).toBeGreaterThan(result.toneSparse)
    expect(result.toneBig).toBeGreaterThan(result.toneSparse)
    expect(result.toneRotated).toBeGreaterThan(0)
    expect(result.speedMany).toBeGreaterThan(result.speedFew)
    expect(result.speedNarrow).toBeLessThan(result.speedMany)
}, 30_000)

test('Cell Workspace creates a screentone paint layer', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Pattern test', vertexTestDocument())
    await openMangaProject(project.id)
    await openStudio()
    const studio = page.locator('[aria-label="Cell Workspace"]')
    await studio.getByRole('button', { name: '网点', exact: true }).click()
    await studio.getByText('Tone', { exact: true }).first().waitFor()
    await applyStudioAndWait()
    await studio.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()

    const raw = (await page.evaluate(async (id) => {
        const response = await fetch(`/api/manga/projects/${id}`)
        return response.json()
    }, project.id)) as {
        document: {
            pages: {
                panels: {
                    layers: { name: string; kind: string; assetHash?: string }[]
                }[]
            }[]
        }
    }
    const created = raw.document.pages[0]?.panels[0]?.layers.find(
        (layer) => layer.name === 'Tone' && layer.kind === 'paint',
    )
    expect(created).toBeTruthy()
    expect(created?.assetHash).toBeTruthy()
}, 60_000)

test('brush stabilizer damps pointer movement and clamps at the maximum', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
        const { stabilizePoint } = await import('/src/lib/brush.ts')
        const previous = { x: 0, y: 0 }
        const next = { x: 10, y: 20 }
        return {
            none: stabilizePoint(previous, next, 0),
            half: stabilizePoint(previous, next, 0.5),
            maximum: stabilizePoint(previous, next, 0.9),
            clamped: stabilizePoint(previous, next, 2),
            negative: stabilizePoint(previous, next, -1),
        }
    })
    expect(result.none).toEqual({ x: 10, y: 20 })
    expect(result.half).toEqual({ x: 5, y: 10 })
    expect(result.maximum.x).toBeCloseTo(1, 6)
    expect(result.maximum.y).toBeCloseTo(2, 6)
    expect(result.clamped.x).toBeCloseTo(result.maximum.x, 6)
    expect(result.clamped.y).toBeCloseTo(result.maximum.y, 6)
    expect(result.negative).toEqual(result.none)
}, 30_000)

test('auto-fit helpers shrink to the box and never go below the minimum', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
        const { fitFontSize, fitVerticalFontSize } = await import('/src/lib/text-layout.ts')
        const measure = (line: string): number => [...line].length * 10
        return {
            horizontal: fitFontSize({
                text: 'one\ntwo\nthree\nfour\nfive',
                maxWidth: 1000,
                maxHeight: 100,
                fontSize: 40,
                minFontSize: 8,
                lineHeight: 1.2,
                measure,
            }),
            minimum: fitFontSize({
                text: 'a very long line that cannot fit at any allowed size',
                maxWidth: 10,
                maxHeight: 10,
                fontSize: 40,
                minFontSize: 12,
                lineHeight: 1.2,
                measure,
            }),
            vertical: fitVerticalFontSize({
                glyphCount: 5,
                maxWidth: 50,
                maxHeight: 200,
                fontSize: 40,
                minFontSize: 8,
                lineHeight: 1.2,
            }),
        }
    })
    expect(result.horizontal).toBe(16)
    expect(result.minimum).toBe(12)
    expect(result.vertical).toBeLessThanOrEqual(40)
    expect(result.vertical).toBeGreaterThanOrEqual(8)
}, 30_000)

test('auto-fit text stays inside the layer and a text shadow renders', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
        const { drawLayerText } = await import('/src/lib/render-panel.ts')
        const base = {
            id: 'text-layer',
            kind: 'text' as const,
            name: 'Text',
            visible: true,
            locked: false,
            includeInModel: false,
            opacity: 1,
            x: 0,
            y: 0,
            width: 200,
            height: 100,
            text: 'one\ntwo\nthree\nfour',
            fontFamily: 'sans-serif',
            fontSize: 40,
            fontWeight: 400,
            lineHeight: 1.2,
            letterSpacing: 0,
            color: '#000000',
            align: 'left' as const,
            writingMode: 'horizontal' as const,
            autoFit: true,
            minFontSize: 8,
        }
        const fitted = document.createElement('canvas')
        fitted.width = 300
        fitted.height = 200
        const fittedContext = fitted.getContext('2d')
        if (!fittedContext) throw new Error('fitted context missing')
        drawLayerText(fittedContext, base, 0, 0)
        const fittedData = fittedContext.getImageData(0, 0, 300, 200).data
        let visible = 0
        let maxY = -1
        for (let y = 0; y < 200; y += 1) {
            for (let x = 0; x < 300; x += 1) {
                if (fittedData[(y * 300 + x) * 4 + 3]! > 0) {
                    visible += 1
                    maxY = Math.max(maxY, y)
                }
            }
        }

        const shadowed = document.createElement('canvas')
        shadowed.width = 300
        shadowed.height = 200
        const shadowContext = shadowed.getContext('2d')
        if (!shadowContext) throw new Error('shadow context missing')
        drawLayerText(
            shadowContext,
            {
                ...base,
                text: 'X',
                autoFit: false,
                fontSize: 60,
                shadowColor: '#ff0000',
                shadowBlur: 0,
                shadowOffsetX: 12,
                shadowOffsetY: 12,
            },
            0,
            0,
        )
        const shadowData = shadowContext.getImageData(0, 0, 300, 200).data
        let shadowPixels = 0
        for (let index = 0; index < shadowData.length; index += 4) {
            if (shadowData[index]! > 120 && shadowData[index + 1]! < 100 && shadowData[index + 2]! < 100) {
                shadowPixels += 1
            }
        }
        return { visible, maxY, shadowPixels }
    })
    expect(result.visible).toBeGreaterThan(0)
    expect(result.maxY).toBeLessThanOrEqual(100)
    expect(result.shadowPixels).toBeGreaterThan(0)
}, 30_000)


test('auto-fit and text shadow survive save, reopen and Studio controls', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Typography test', typographyTestDocument())
    const saved = await projectDocument('Typography test')
    const layer = saved.document.pages[0]?.panels[0]?.layers[0]
    expect(layer?.autoFit).toBe(true)
    expect(layer?.minFontSize).toBe(12)
    expect(layer?.shadowColor).toBe('#ff0000')
    expect(layer?.shadowBlur).toBe(4)
    expect(layer?.shadowOffsetX).toBe(3)
    expect(layer?.shadowOffsetY).toBe(3)

    await openMangaProject(project.id)
    await openStudio()
    const studio = page.getByRole('dialog', { name: 'Cell Workspace' })
    expect(await studio.getByLabel('自动缩放').isChecked()).toBe(true)
    expect(await studio.getByLabel('文字阴影').isChecked()).toBe(true)
    await studio.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()
}, 60_000)

test('custom font upload persists the font and a subset after apply', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Custom font test', typographyTestDocument())
    await openMangaProject(project.id)
    await openStudio()
    const studio = page.getByRole('dialog', { name: 'Cell Workspace' })
    await uploadAndWait(studio.locator('input[type=file]').nth(2), {
        name: 'test-font.ttf',
        mimeType: 'font/ttf',
        buffer: readFileSync(resolve(import.meta.dir, 'fixtures/test-font.ttf')),
    })
    await studio.getByText('test-font.ttf', { exact: true }).waitFor()
    await applyStudioAndWait()

    const saved = await projectDocument('Custom font test')
    const layer = saved.document.pages[0]?.panels[0]?.layers[0]
    expect(layer?.fontHash).toMatch(/^[0-9a-f]{64}$/)
    expect(layer?.fontSubsetHash).toMatch(/^[0-9a-f]{64}$/)
    expect(layer?.fontName).toBe('test-font.ttf')

    const subset = (await page.evaluate(async (hash) => {
        const response = await fetch(`/api/assets/${hash}`)
        return {
            type: response.headers.get('content-type'),
            bytes: new Uint8Array(await response.arrayBuffer()).slice(0, 4),
        }
    }, layer!.fontSubsetHash!)) as { type: string; bytes: number[] }
    expect(subset.type).toBe('font/woff2')
    expect(Array.from(subset.bytes)).toEqual([0x77, 0x4f, 0x46, 0x32])

    await studio.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()
    await waitForRender()
    const subsetFamily = `sdtoolbox-font-${layer!.fontSubsetHash!}`
    const loadedSubset = await page.evaluate(
        (family) => [...document.fonts].some((face) => face.family === family),
        subsetFamily,
    )
    expect(loadedSubset).toBe(true)
}, 60_000)

test('vertical CJK punctuation hangs and uses upright cell offsets', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
        const { layoutVerticalText } = await import('/src/lib/vertical-text.ts')
        const summary = (text: string, perColumn: number): {
            char: string
            column: number
            row: number
            dx: number
            dy: number
        }[] => layoutVerticalText(text, perColumn)
        return {
            hanging: summary('你好世界。', 2),
            opening: summary('你（好', 2),
        }
    })
    const byChar = new Map(result.hanging.map((glyph) => [glyph.char, glyph]))
    expect(byChar.get('你')).toMatchObject({ column: 0, row: 0 })
    expect(byChar.get('好')).toMatchObject({ column: 0, row: 1 })
    expect(byChar.get('世')).toMatchObject({ column: 1, row: 0 })
    expect(byChar.get('界')).toMatchObject({ column: 1, row: 1 })
    expect(byChar.get('。')).toMatchObject({ column: 1, row: 2 })
    expect(byChar.get('。')!.dx).toBeGreaterThan(0)
    expect(byChar.get('。')!.dy).toBeLessThan(0)

    const opening = new Map(result.opening.map((glyph) => [glyph.char, glyph]))
    expect(opening.get('你')).toMatchObject({ column: 0, row: 0 })
    expect(opening.get('（')).toMatchObject({ column: 1, row: 0 })
    expect(opening.get('好')).toMatchObject({ column: 1, row: 1 })
    expect(opening.get('（')!.dx).toBeLessThan(0)
    expect(opening.get('（')!.dy).toBeGreaterThan(0)
}, 30_000)


test('Cell Workspace renders a tall vertical text layer', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Vertical Studio test', verticalStudioTestDocument())
    await openMangaProject(project.id)
    await openStudio()
    const studio = page.getByRole('dialog', { name: 'Cell Workspace' })
    await studio.getByText('Auto-fit shadow', { exact: true }).first().waitFor()
    await studio.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()
}, 60_000)


test('Cell Workspace renders a vertical bubble text layer', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Vertical bubble test', verticalBubbleTestDocument())
    await openMangaProject(project.id)
    await openStudio()
    const studio = page.getByRole('dialog', { name: 'Cell Workspace' })
    await studio.getByText('Auto-fit shadow', { exact: true }).first().waitFor()
    await studio.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()
}, 60_000)

test('Cell Workspace renders horizontal text as line groups', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Horizontal line group test', typographyTestDocument())
    await openMangaProject(project.id)
    await openStudio()
    const studio = page.getByRole('dialog', { name: 'Cell Workspace' })
    await studio.getByText('Auto-fit shadow', { exact: true }).first().waitFor()
    await page.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    const darkPixels = await page.evaluate(() => {
        const canvas = document.querySelector(
            '[aria-label="Cell Workspace"] canvas.lower-canvas',
        ) as HTMLCanvasElement | null
        const context = canvas?.getContext('2d')
        if (!context) return 0
        const data = context.getImageData(0, 0, canvas!.width, canvas!.height).data
        let dark = 0
        for (let index = 0; index < data.length; index += 4) {
            if (
                data[index]! < 120 &&
                data[index + 1]! < 120 &&
                data[index + 2]! < 120 &&
                data[index + 3]! > 0
            ) {
                dark += 1
            }
        }
        return dark
    })
    expect(darkPixels).toBeGreaterThan(100)
    await studio.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()
}, 60_000)

test('storage panel opens and reports assets', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: '存储', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '存储' })
    await dialog.getByText('存储 / Storage', { exact: true }).waitFor()
    await dialog.getByText('资源', { exact: true }).first().waitFor()
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
}, 30_000)

test('inline text editor uses the renderer inset and writing mode', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const horizontal = await createMangaProject('Inline editor horizontal', typographyTestDocument())
    await openMangaProject(horizontal.id)
    await openStudio()
    const studio = page.getByRole('dialog', { name: 'Cell Workspace' })
    await studio.getByRole('button', { name: '在画布上编辑文字' }).click()
    const horizontalStyle = await page.locator('textarea[aria-label="编辑文字"]').evaluate((element) => {
        const style = getComputedStyle(element)
        return {
            whiteSpace: style.whiteSpace,
            lineBreak: style.lineBreak,
            writingMode: style.writingMode,
            textOrientation: style.textOrientation,
            boxSizing: style.boxSizing,
            paddingTop: style.paddingTop,
            width: Number.parseFloat(style.width),
            height: Number.parseFloat(style.height),
        }
    })
    expect(horizontalStyle.whiteSpace).toBe('pre-wrap')
    expect(horizontalStyle.lineBreak).toBe('strict')
    expect(horizontalStyle.writingMode).toBe('horizontal-tb')
    expect(horizontalStyle.boxSizing).toBe('border-box')
    expect(horizontalStyle.paddingTop).toBe('0px')
    expect(horizontalStyle.width).toBeGreaterThan(0)
    expect(horizontalStyle.height).toBeGreaterThan(0)
    await page.keyboard.press('Escape')
    await studio.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()

    const vertical = await createMangaProject('Inline editor vertical', verticalStudioTestDocument())
    await openMangaProject(vertical.id)
    await openStudio()
    const verticalStudio = page.getByRole('dialog', { name: 'Cell Workspace' })
    await verticalStudio.getByRole('button', { name: '在画布上编辑文字' }).click()
    const verticalStyle = await page.locator('textarea[aria-label="编辑文字"]').evaluate((element) => {
        const style = getComputedStyle(element)
        return {
            writingMode: style.writingMode,
            textOrientation: style.textOrientation,
            width: Number.parseFloat(style.width),
            height: Number.parseFloat(style.height),
        }
    })
    expect(verticalStyle.writingMode).toBe('vertical-rl')
    expect(verticalStyle.textOrientation).toBe('upright')
    expect(verticalStyle.width).toBeGreaterThan(0)
    expect(verticalStyle.height).toBeGreaterThan(0)
    await page.keyboard.press('Escape')
    await verticalStudio.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()
}, 60_000)

test('pressure and texture brush strokes produce different footprints', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
        const { drawBrushStroke } = await import('/src/lib/brush-engine.ts')
        const draw = (
            pressures: number[],
            texture: 'solid' | 'grain' | 'spray',
        ): { pixels: number; height: number } => {
            const canvas = document.createElement('canvas')
            canvas.width = 140
            canvas.height = 100
            const context = canvas.getContext('2d')
            if (!context) throw new Error('brush context missing')
            drawBrushStroke(
                context,
                [
                    { x: 20, y: 50 },
                    { x: 120, y: 50 },
                ],
                pressures,
                { size: 24, color: '#222222', opacity: 1, hardness: 1, texture, pressure: true },
            )
            const data = context.getImageData(0, 0, canvas.width, canvas.height).data
            let pixels = 0
            let top = canvas.height
            let bottom = -1
            for (let y = 0; y < canvas.height; y += 1) {
                for (let x = 0; x < canvas.width; x += 1) {
                    if (data[(y * canvas.width + x) * 4 + 3]! > 0) {
                        pixels += 1
                        top = Math.min(top, y)
                        bottom = Math.max(bottom, y)
                    }
                }
            }
            return { pixels, height: bottom - top + 1 }
        }
        return {
            low: draw([0.1, 0.1], 'solid'),
            high: draw([1, 1], 'solid'),
            grain: draw([1, 1], 'grain'),
            spray: draw([1, 1], 'spray'),
        }
    })
    expect(result.high.height).toBeGreaterThan(result.low.height)
    expect(result.grain.pixels).toBeGreaterThan(0)
    expect(result.spray.pixels).toBeGreaterThan(0)
}, 30_000)

test('page canvas keeps the Fabric upper layer transparent and paints the panel', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Page canvas visibility', typographyTestDocument())
    await openMangaProject(project.id)
    const result = await page.evaluate(() => {
        const upper = document.querySelector<HTMLCanvasElement>('canvas.upper-canvas')
        const lower = document.querySelector<HTMLCanvasElement>('canvas.lower-canvas')
        if (!upper || !lower) return null
        const style = getComputedStyle(upper)
        const context = lower.getContext('2d')
        if (!context) return null
        const data = context.getImageData(0, 0, lower.width, lower.height).data
        let ink = 0
        for (let index = 0; index < data.length; index += 4) {
            const [red, green, blue] = [data[index]!, data[index + 1]!, data[index + 2]!]
            if (red < 240 || green < 240 || blue < 240) ink += 1
        }
        return { backgroundColor: style.backgroundColor, ink, width: lower.width, height: lower.height }
    })
    expect(result).not.toBeNull()
    expect(result!.backgroundColor).toBe('rgba(0, 0, 0, 0)')
    expect(result!.ink).toBeGreaterThan(0)
}, 30_000)

test('deletes a Manga project from the header', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Delete project test', typographyTestDocument())
    await openMangaProject(project.id)
    page.once('dialog', (dialog) => void dialog.accept())
    await page.getByRole('button', { name: '删除项目' }).click()
    await page.waitForURL(`http://127.0.0.1:${vitePort}/`)
    const projects = (await page.evaluate(async () => {
        const response = await fetch('/api/projects')
        return response.json()
    })) as { id: string }[]
    expect(projects.some((entry) => entry.id === project.id)).toBe(false)
}, 30_000)

test('vertex editing can extend the panel outside its old box', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Vertex expand test', vertexTestDocument())
    await openMangaProject(project.id)
    await page.getByRole('button', { name: '顶点编辑' }).click()
    await page.getByRole('button', { name: '完成顶点' }).waitFor()

    const start = await canvasScreenPoint(1200, 1800, 100, 100)
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x - 40, start.y - 30, { steps: 8 })
    await page.mouse.up()
    await waitForSaveState('dirty')
    await saveAndWait()

    const saved = await projectDocument('Vertex expand test')
    const panel = saved.document.pages[0]!.panels[0]!
    expect(panel.x).toBeLessThan(100)
    expect(panel.y).toBeLessThan(100)
    expect(panel.width).toBeGreaterThan(600)
    expect(panel.height).toBeGreaterThan(500)
    expect(panel.points!.some((point) => point.x === 0 && point.y === 0)).toBe(true)
}, 60_000)

test('custom panel bbox outside the polygon is not draggable', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject(
        'Polygon hit test',
        vertexTestDocument([
            { x: 0, y: 0 },
            { x: 600, y: 0 },
            { x: 0, y: 500 },
        ]),
    )
    await openMangaProject(project.id)
    await page.getByRole('button', { name: '取消选择' }).click()
    const outside = await canvasScreenPoint(1200, 1800, 500, 350)
    await page.mouse.click(outside.x, outside.y)
    await page.waitForTimeout(150)
    expect(await page.getByText('图片缩放').count()).toBe(0)
    const inside = await canvasScreenPoint(1200, 1800, 150, 150)
    await page.mouse.click(inside.x, inside.y)
    await page.waitForTimeout(150)
    expect(await page.getByText('图片缩放').count()).toBe(1)
}, 30_000)


test('Studio raster resolution is independent from the panel box', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Raster resolution test', typographyTestDocument())
    await openMangaProject(project.id)
    await openStudio()
    const studio = page.getByRole('dialog', { name: 'Cell Workspace' })
    await studio.getByLabel('绘图分辨率宽').fill('640')
    await studio.getByLabel('绘图分辨率高').fill('480')
    await studio.getByLabel('设置绘图分辨率').click()
    await page.waitForTimeout(250)
    await studio.getByRole('button', { name: '+ 绘' }).click()
    await studio.getByRole('button', { name: '✎' }).click()
    const studioCanvas = page.locator('[aria-label="Cell Workspace"] canvas.upper-canvas').first()
    const box = await studioCanvas.boundingBox()
    if (!box) throw new Error('studio canvas has no box')
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 6 })
    await page.mouse.up()
    await studio.getByRole('button', { name: '应用', exact: true }).click()
    await page.waitForTimeout(250)
    await studio.getByRole('button', { name: '关闭' }).click()
    await page.waitForTimeout(250)
    const saved = await projectDocument('Raster resolution test')
    const panel = saved.document.pages[0]!.panels[0]!
    expect(panel.width).toBe(600)
    expect(panel.height).toBe(500)
    expect(panel.rasterWidth).toBe(640)
    expect(panel.rasterHeight).toBe(480)
    expect(panel.rasterFit).toBe('contain')
    const paint = panel.layers.find((layer) => layer.kind === 'paint')
    expect(paint?.assetHash).toBeTruthy()
    const assetSize = await page.evaluate(async (hash) => {
        const image = await new Promise<HTMLImageElement>((resolve, reject) => {
            const element = new Image()
            element.onload = () => resolve(element)
            element.onerror = reject
            element.src = `/api/assets/${hash}`
        })
        return [image.naturalWidth, image.naturalHeight]
    }, paint!.assetHash!)
    expect(assetSize).toEqual([640, 480])
}, 60_000)


test('raster fit contain preserves aspect and centers the raster', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const result = await page.evaluate(async () => {
        const { rasterFitRect } = await import('/src/lib/render-panel.ts')
        return {
            contain: rasterFitRect(600, 500, 640, 480, 'contain'),
            cover: rasterFitRect(600, 500, 640, 480, 'cover'),
            stretch: rasterFitRect(600, 500, 640, 480, 'stretch'),
        }
    })
    expect(result.contain.width).toBeCloseTo(600, 5)
    expect(result.contain.height).toBeCloseTo(450, 5)
    expect(result.contain.y).toBeCloseTo(25, 5)
    expect(result.cover.width).toBe(600)
    expect(result.cover.height).toBe(500)
    expect(result.cover.sourceHeight).toBeCloseTo(480, 5)
    expect(result.stretch.width).toBe(600)
    expect(result.stretch.height).toBe(500)
}, 30_000)


test('group preview keeps the Studio canvas stage geometry', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Group preview geometry', typographyTestDocument())
    await openMangaProject(project.id)
    await openStudio()
    const studio = page.getByRole('dialog', { name: 'Cell Workspace' })
    const stage = studio.locator('.studio-canvas-stage')
    const before = await stage.evaluate((element) => element.getBoundingClientRect().toJSON())
    await studio.getByRole('button', { name: '组预览' }).click()
    const image = studio.locator('img[alt="组混合预览"]')
    await image.waitFor()
    const after = await image.evaluate((element) => element.getBoundingClientRect().toJSON())
    expect(after.x).toBeCloseTo(before.x, 0)
    expect(after.y).toBeCloseTo(before.y, 0)
    expect(after.width).toBeCloseTo(before.width, 0)
    expect(after.height).toBeCloseTo(before.height, 0)
    await studio.getByRole('button', { name: '组预览' }).click()
    await studio.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()
}, 30_000)

test('Studio view zoom and pan are view-only and start centered', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Studio viewport test', typographyTestDocument())
    await openMangaProject(project.id)
    await openStudio()
    const studio = page.getByRole('dialog', { name: 'Cell Workspace' })
    const viewport = studio.locator('.studio-viewport')
    const stage = studio.locator('.studio-canvas-stage')
    const viewportBox = await viewport.boundingBox()
    const stageBox = await stage.boundingBox()
    if (!viewportBox || !stageBox) throw new Error('missing view boxes')
    expect(stageBox.x + stageBox.width / 2).toBeCloseTo(viewportBox.x + viewportBox.width / 2, 0)
    expect(stageBox.y + stageBox.height / 2).toBeCloseTo(viewportBox.y + viewportBox.height / 2, 0)
    const before = await stage.boundingBox()
    await studio.getByLabel('放大视图').click()
    await page.waitForTimeout(150)
    const zoomed = await stage.boundingBox()
    expect(zoomed!.width).toBeGreaterThan(before!.width + 10)
    await studio.getByLabel('平移视图').click()
    await page.mouse.move(viewportBox.x + viewportBox.width / 2, viewportBox.y + viewportBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(
        viewportBox.x + viewportBox.width / 2 + 40,
        viewportBox.y + viewportBox.height / 2 + 20,
        { steps: 4 },
    )
    await page.mouse.up()
    const panned = await stage.boundingBox()
    expect(panned!.x).toBeGreaterThan(zoomed!.x + 20)
    await studio.getByLabel('适应视图').click()
    const saved = await projectDocument('Studio viewport test')
    expect(saved.document.pages[0]?.panels[0]?.width).toBe(600)
    await studio.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()
}, 30_000)


test('a dropped image uploads into the panel under the pointer', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Page drop upload', typographyTestDocument())
    await openMangaProject(project.id)
    const before = await projectDocument('Page drop upload')
    const panel = before.document.pages[0]!.panels[0]!
    const canvas = page.locator('[data-page-id] canvas.upper-canvas').first()
    const box = await canvas.boundingBox()
    if (!box) throw new Error('missing page canvas')
    const png = Uint8Array.from(
        atob(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        ),
        (character) => character.charCodeAt(0),
    )
    await canvas.evaluate(
        (element, { pageWidth, pageHeight, x, y, bytes }) => {
            const data = new DataTransfer()
            data.items.add(new File([new Uint8Array(bytes)], 'drop.png', { type: 'image/png' }))
            element.dispatchEvent(
                new DragEvent('drop', {
                    bubbles: true,
                    cancelable: true,
                    clientX: element.getBoundingClientRect().left + (x / pageWidth) * element.getBoundingClientRect().width,
                    clientY: element.getBoundingClientRect().top + (y / pageHeight) * element.getBoundingClientRect().height,
                    dataTransfer: data,
                }),
            )
        },
        {
            pageWidth: before.document.pages[0]!.width,
            pageHeight: before.document.pages[0]!.height,
            x: panel.x + panel.width / 2,
            y: panel.y + panel.height / 2,
            bytes: [...png],
        },
    )
    await page.waitForTimeout(700)
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.waitForTimeout(400)
    const after = await projectDocument('Page drop upload')
    expect(after.document.pages[0]!.panels[0]!.imageHash).toBeTruthy()
}, 60_000)

test('clipboard image paste and panel copy/paste work in the page editor', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Clipboard test', typographyTestDocument())
    await openMangaProject(project.id)
    const pageCanvas = page.locator('[data-page-id] canvas.upper-canvas').first()
    await pageCanvas.waitFor()
    const initial = await projectDocument('Clipboard test')
    const firstPanel = initial.document.pages[0]!.panels[0]!
    const canvasBox = await pageCanvas.boundingBox()
    if (!canvasBox) throw new Error('missing page canvas')
    const pageWidth = initial.document.pages[0]!.width
    const pageHeight = initial.document.pages[0]!.height
    const panelX = canvasBox.x + ((firstPanel.x + firstPanel.width / 2) / pageWidth) * canvasBox.width
    const panelY = canvasBox.y + ((firstPanel.y + firstPanel.height / 2) / pageHeight) * canvasBox.height
    await page.mouse.click(panelX, panelY)
    const png = Uint8Array.from(
        atob(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        ),
        (character) => character.charCodeAt(0),
    )
    await page.evaluate((bytes) => {
        const data = new DataTransfer()
        data.items.add(new File([new Uint8Array(bytes)], 'paste.png', { type: 'image/png' }))
        const event = new ClipboardEvent('paste', { bubbles: true })
        Object.defineProperty(event, 'clipboardData', { value: data })
        window.dispatchEvent(event)
    }, [...png])
    await page.waitForTimeout(1200)
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.waitForTimeout(400)
    const withImage = await projectDocument('Clipboard test')
    expect(withImage.document.pages[0]!.panels[0]!.imageHash).toBeTruthy()
    await page.mouse.click(panelX, panelY)
    await page.keyboard.press('Control+C')
    await page.keyboard.press('Control+V')
    await page.waitForTimeout(300)
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.waitForTimeout(300)
    const copied = await projectDocument('Clipboard test')
    expect(copied.document.pages[0]!.panels.length).toBe(
        withImage.document.pages[0]!.panels.length + 1,
    )
}, 60_000)

test('a blank panel can be expanded with a grid template', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const document = JSON.parse(JSON.stringify(typographyTestDocument())) as {
        pages: { width: number; height: number; panels: { x: number; y: number; width: number; height: number; layers?: unknown[] }[] }[]
    }
    document.pages[0]!.panels[0]!.layers = []
    const project = await createMangaProject('Panel grid template', document)
    await openMangaProject(project.id)
    const pageCanvas = page.locator('[data-page-id] canvas.upper-canvas').first()
    const box = await pageCanvas.boundingBox()
    if (!box) throw new Error('missing page canvas')
    const panel = document.pages[0]!.panels[0]!
    await page.mouse.click(
        box.x + ((panel.x + panel.width / 2) / document.pages[0]!.width) * box.width,
        box.y + ((panel.y + panel.height / 2) / document.pages[0]!.height) * box.height,
    )
    await page.getByRole('button', { name: '2×2', exact: true }).click()
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.waitForTimeout(300)
    const saved = await projectDocument('Panel grid template')
    expect(saved.document.pages[0]!.panels.length).toBe(4)
}, 60_000)

test('a blank panel can be split randomly', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const document = JSON.parse(JSON.stringify(typographyTestDocument())) as {
        pages: { width: number; height: number; panels: { x: number; y: number; width: number; height: number; layers?: unknown[] }[] }[]
    }
    document.pages[0]!.panels[0]!.layers = []
    const project = await createMangaProject('Random cut test', document)
    await openMangaProject(project.id)
    const pageCanvas = page.locator('[data-page-id] canvas.upper-canvas').first()
    const box = await pageCanvas.boundingBox()
    if (!box) throw new Error('missing page canvas')
    const panel = document.pages[0]!.panels[0]!
    await page.mouse.click(
        box.x + ((panel.x + panel.width / 2) / document.pages[0]!.width) * box.width,
        box.y + ((panel.y + panel.height / 2) / document.pages[0]!.height) * box.height,
    )
    await page.getByRole('button', { name: '随机切分', exact: true }).click()
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.waitForTimeout(300)
    const saved = await projectDocument('Random cut test')
    expect(saved.document.pages[0]!.panels.length).toBe(4)
}, 60_000)

test('two blank panels can be merged', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const document = {
        format: 'sdtoolbox-manga',
        version: 2,
        pages: [
            {
                id: 'page-merge',
                width: 1200,
                height: 1800,
                background: '#ffffff',
                panels: [
                    { id: 'panel-a', x: 100, y: 100, width: 300, height: 300, imageX: 0, imageY: 0, imageScale: 1 },
                    { id: 'panel-b', x: 500, y: 100, width: 300, height: 300, imageX: 0, imageY: 0, imageScale: 1 },
                ],
            },
        ],
    }
    const project = await createMangaProject('Panel merge test', document)
    await openMangaProject(project.id)
    const pageCanvas = page.locator('[data-page-id] canvas.upper-canvas').first()
    const box = await pageCanvas.boundingBox()
    if (!box) throw new Error('missing page canvas')
    const click = async (x: number, y: number) => {
        await page.mouse.click(box.x + (x / 1200) * box.width, box.y + (y / 1800) * box.height)
    }
    await click(250, 250)
    await page.getByRole('button', { name: '合并分格', exact: true }).click()
    await click(650, 250)
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.waitForTimeout(300)
    const saved = await projectDocument('Panel merge test')
    expect(saved.document.pages[0]!.panels.length).toBe(1)
    expect(saved.document.pages[0]!.panels[0]!.width).toBe(700)
}, 60_000)

test('export DPI scales the rendered page independently from its layout pixels', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const document = {
        format: 'sdtoolbox-manga',
        version: 2,
        pages: [
            {
                id: 'page-dpi',
                width: 400,
                height: 300,
                background: '#ffffff',
                dpi: 150,
                panels: [
                    { id: 'panel-dpi', x: 0, y: 0, width: 400, height: 300, imageX: 0, imageY: 0, imageScale: 1 },
                ],
            },
        ],
    }
    const project = await createMangaProject('Export DPI test', document)
    await openMangaProject(project.id)
    await page.getByLabel('导出 DPI').selectOption('300')
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 PNG', exact: true }).click()
    const download = await downloadPromise
    const path = await download.path()
    if (!path) throw new Error('missing PNG download')
    const dimensions = await page.evaluate(async (base64) => {
        const image = await new Promise<HTMLImageElement>((resolve, reject) => {
            const element = new Image()
            element.onload = () => resolve(element)
            element.onerror = reject
            element.src = `data:image/png;base64,${base64}`
        })
        return { width: image.naturalWidth, height: image.naturalHeight }
    }, readFileSync(path).toString('base64'))
    expect(dimensions).toEqual({ width: 800, height: 600 })
}, 30_000)

test('text decoration presets persist from the Cell Workspace', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const project = await createMangaProject('Text decoration test', typographyTestDocument())
    await openMangaProject(project.id)
    await openStudio()
    const studio = page.getByRole('dialog', { name: 'Cell Workspace' })
    await studio.getByText('Auto-fit shadow', { exact: true }).first().click()
    await studio.getByLabel('字体装饰').selectOption('comic')
    await applyStudioAndWait()
    await studio.getByRole('button', { name: '关闭' }).click()
    await waitForStudioClosed()
    const saved = await projectDocument('Text decoration test')
    expect(saved.document.pages[0]?.panels[0]?.layers?.[0]?.textDecor).toBe('comic')
}, 60_000)

test('exports the current page as an svg wrapper around the rendered page', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'domcontentloaded' })
    const document = {
        format: 'sdtoolbox-manga',
        version: 2,
        pages: [
            {
                id: 'page-svg',
                width: 400,
                height: 300,
                background: '#ffffff',
                dpi: 300,
                panels: [
                    { id: 'panel-svg', x: 0, y: 0, width: 400, height: 300, imageX: 0, imageY: 0, imageScale: 1 },
                ],
            },
        ],
    }
    const project = await createMangaProject('SVG export test', document)
    await openMangaProject(project.id)
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '导出 SVG', exact: true }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toEndWith('.svg')
    const path = await download.path()
    if (!path) throw new Error('missing SVG download')
    const svg = readFileSync(path, 'utf8')
    expect(svg).toContain('<svg')
    expect(svg).toContain('<image')
    expect(svg).toContain('width="400"')
}, 30_000)
