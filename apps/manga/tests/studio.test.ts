import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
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

async function openProject(name: string): Promise<void> {
    page.once('dialog', (dialog) => void dialog.accept(name))
    await page.getByRole('button', { name: /新建漫画项目/ }).click()
    await page.getByText(name).first().waitFor()
    await page.waitForTimeout(500)
}

async function openStudio(): Promise<void> {
    const canvas = page.locator('canvas.upper-canvas').first()
    const box = await canvas.boundingBox()
    if (!box) throw new Error('page canvas has no box')
    await page.mouse.dblclick(box.x + box.width * 0.5, box.y + box.height * 0.16)
    await page.getByText('Panel Studio').waitFor()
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
    document: {
        pages: {
            panels: {
                layers: { id: string; kind: string; text?: string; assetHash?: string }[]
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

test('Panel Studio edits, saves, rejects unsaved changes, and preserves the page', async () => {
    await page.goto(`http://127.0.0.1:${vitePort}/`, { waitUntil: 'networkidle' })
    await openProject('Manga Studio test')
    await page.getByRole('button', { name: '100%', exact: true }).click()
    await page.waitForTimeout(300)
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
    await inline.fill('中文 Panel Studio 测试')
    await inline.press('Control+Enter')
    await page.getByLabel('方向').selectOption('vertical')
    const pixel = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
    )
    await page.getByRole('button', { name: '组', exact: true }).click()
    const studio = page.getByRole('dialog', { name: 'Panel Studio' })
    await studio.locator('input[type=file]').nth(0).setInputFiles({
        name: 'reference.png',
        mimeType: 'image/png',
        buffer: pixel,
    })
    await page.waitForTimeout(300)
    await studio.locator('input[type=file]').nth(1).setInputFiles({
        name: 'mask.png',
        mimeType: 'image/png',
        buffer: pixel,
    })
    await page.waitForTimeout(300)
    await page.getByRole('button', { name: '组预览' }).click()
    await page.getByAltText('组混合预览').waitFor()
    await page.getByRole('button', { name: '组预览' }).click()
    await page.getByRole('button', { name: '应用' }).click()
    await page.waitForTimeout(1_000)
    await page.getByRole('button', { name: '关闭' }).click()
    await page.waitForTimeout(500)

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
    await page.waitForTimeout(500)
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
    await page.waitForTimeout(500)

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
    await page.waitForTimeout(500)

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
    await page.waitForTimeout(300)
    await openStudio()
    await page.getByRole('button', { name: '+ 泡' }).click()
    await page.getByRole('button', { name: '旁白' }).click()
    await page.getByRole('button', { name: '应用' }).click()
    await page.waitForTimeout(700)
    await page.getByRole('button', { name: '关闭' }).click()
    await page.waitForTimeout(400)

    const project = await projectDocument('Manga Studio test')
    const bubble = project.document.pages[0]?.panels[0]?.layers?.find(
        (layer) => layer.kind === 'bubble',
    )
    expect(bubble?.bubbleStyle).toBe('rectangle')
    expect(bubble?.tailStyle).toBe('none')
}, 30_000)

test('reorders pages by drag and saves the new order', async () => {
    await page.getByRole('button', { name: /添加页面/ }).click()
    await page.getByRole('button', { name: '保存' }).click()
    await page.waitForTimeout(600)

    const before = await projectDocument('Manga Studio test')
    const firstId = before.document.pages[0]?.id
    const secondId = before.document.pages[1]?.id
    expect(firstId).toBeTruthy()
    expect(secondId).toBeTruthy()

    const first = page.getByRole('button', { name: /第 1 页/ }).first()
    const second = page.getByRole('button', { name: /第 2 页/ }).first()
    await first.dragTo(second)
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: '保存' }).click()
    await page.waitForTimeout(600)

    const after = await projectDocument('Manga Studio test')
    expect(after.document.pages[0]?.id).toBe(secondId)
    expect(after.document.pages[1]?.id).toBe(firstId)
}, 30_000)

test('duplicates a page and a panel with fresh ids', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByRole('button', { name: '复制页' }).click()
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: '复制分格' }).click()
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: '保存' }).click()
    await page.waitForTimeout(600)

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
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: '保存' }).click()
    await page.waitForTimeout(600)

    const project = await projectDocument('Manga Studio test')
    const webtoon = project.document.pages.find(
        (page) => page.width === 800 && page.height === 1200,
    )
    expect(webtoon).toBeTruthy()
}, 30_000)

test('keyboard shortcuts navigate, delete a panel and save', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.waitForTimeout(400)
    const before = await projectDocument('Manga Studio test')
    const firstPagePanels = before.document.pages[0]?.panels.length ?? 0
    await page.keyboard.press('PageDown')
    await page.waitForTimeout(300)
    await page.keyboard.press('Delete')
    await page.waitForTimeout(300)
    await page.keyboard.press('Control+s')
    await page.waitForTimeout(700)

    const after = await projectDocument('Manga Studio test')
    expect(after.document.pages[1]?.panels.length).toBe(Math.max(0, (before.document.pages[1]?.panels.length ?? 0) - 1))
    expect(after.document.pages[0]?.panels.length).toBe(firstPagePanels)
}, 30_000)

test('adds a page from a layout template', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByLabel('页面布局').selectOption('2x2')
    await page.getByRole('button', { name: /添加页面/ }).click()
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: '保存' }).click()
    await page.waitForTimeout(600)

    const project = await projectDocument('Manga Studio test')
    expect(project.document.pages.some((page) => page.panels.length === 4)).toBe(true)
}, 30_000)

test('autosaves and restores an unsaved page draft', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.waitForTimeout(400)
    const before = await projectDocument('Manga Studio test')
    const panelCount = before.document.pages[0]?.panels.length ?? 0
    await page.getByRole('button', { name: '+ 分格' }).click()
    await page.waitForTimeout(1_200)

    const id = await projectId('Manga Studio test')
    const stored = await page.evaluate((projectId) => {
        return localStorage.getItem(`sdtoolbox:manga:draft:${projectId}`)
    }, id)
    expect(stored).toBeTruthy()

    await page.reload({ waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByText('发现未保存草稿').waitFor()
    await page.getByRole('button', { name: '恢复草稿' }).click()
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: '保存' }).click()
    await page.waitForTimeout(700)

    const after = await projectDocument('Manga Studio test')
    expect(after.document.pages[0]?.panels.length).toBe(panelCount + 1)
}, 30_000)

test('undoes a page edit from the page history', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.waitForTimeout(400)
    const before = await projectDocument('Manga Studio test')
    const count = before.document.pages[0]?.panels.length ?? 0
    await page.getByRole('button', { name: '+ 分格' }).click()
    await page.waitForTimeout(500)
    await page.getByRole('button', { name: '↶ 页' }).click()
    await page.waitForTimeout(300)
    await page.getByRole('button', { name: '保存' }).click()
    await page.waitForTimeout(700)

    const after = await projectDocument('Manga Studio test')
    expect(after.document.pages[0]?.panels.length).toBe(count)
}, 30_000)

test('restores an unapplied Panel Studio draft', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByRole('button', { name: '适应' }).click()
    await page.waitForTimeout(300)
    await openStudio()
    await page.getByRole('button', { name: '+ 字' }).click()
    await page.locator('textarea').first().fill('studio draft recovery')
    await page.waitForTimeout(1_200)

    await page.reload({ waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.getByRole('button', { name: '适应' }).click()
    await page.waitForTimeout(400)
    await openStudio()
    await page.getByText('发现未应用的 Panel Studio 编辑').waitFor()
    await page.getByRole('button', { name: '恢复编辑' }).click()
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: '应用' }).click()
    await page.waitForTimeout(800)
    await page.getByRole('button', { name: '关闭' }).click()
    await page.waitForTimeout(400)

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
    await page.waitForTimeout(300)
    await openStudio()
    await page.getByRole('button', { name: '+ 泡' }).click()
    await page.getByRole('button', { name: '自由绘制轮廓' }).click()
    await page.getByRole('button', { name: /在画布上拖出轮廓/ }).waitFor()
    await page.waitForTimeout(200)
    const canvas = page.locator('[aria-label="Panel Studio"] canvas.upper-canvas').first()
    await canvas.scrollIntoViewIfNeeded()
    const box = await canvas.boundingBox()
    if (!box) throw new Error('studio canvas has no box')
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.25, { steps: 4 })
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.4, { steps: 4 })
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5, { steps: 4 })
    await page.mouse.up()
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: '应用' }).click()
    await page.waitForTimeout(700)
    await page.getByRole('button', { name: '关闭' }).click()
    await page.waitForTimeout(400)

    const project = await projectDocument('Manga Studio test')
    const bubble = project.document.pages[0]?.panels[0]?.layers?.find(
        (layer) => layer.kind === 'bubble' && layer.bubbleStyle === 'custom',
    )
    expect(bubble).toBeTruthy()
    expect(bubble?.bubblePoints?.length).toBeGreaterThanOrEqual(3)
}, 40_000)

test('splits the selected panel into two', async () => {
    await page.getByRole('button', { name: 'Manga Studio test' }).first().click()
    await page.waitForTimeout(400)
    const before = await projectDocument('Manga Studio test')
    const count = before.document.pages[0]?.panels.length ?? 0
    await page.getByRole('button', { name: '左右切分' }).click()
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: '保存' }).click()
    await page.waitForTimeout(700)

    const after = await projectDocument('Manga Studio test')
    expect(after.document.pages[0]?.panels.length).toBe(count + 1)
}, 30_000)
