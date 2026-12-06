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
