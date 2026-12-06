import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type BrowserContext } from 'playwright'

const root = resolve(import.meta.dir, '../../..')
const serverDir = join(root, 'apps/server')
const atlasDir = join(root, 'apps/atlas')
const mangaDir = join(root, 'apps/manga')
const serverPort = 3109
const atlasPort = 5190
const mangaPort = 5191
const apiBase = `http://127.0.0.1:${serverPort}`
const atlasBase = `http://127.0.0.1:${atlasPort}`
const mangaBase = `http://127.0.0.1:${mangaPort}`
const atlasName = 'Cross-tool Atlas'
const mangaName = 'Cross-tool Manga'
const nodeId = 'node-e2e'
const note = 'cross-tool e2e note'

let work: string
let server: ReturnType<typeof Bun.spawn> | undefined
let atlasVite: ReturnType<typeof Bun.spawn> | undefined
let mangaVite: ReturnType<typeof Bun.spawn> | undefined
let browser: Browser
let context: BrowserContext
let atlasId = ''
let mangaId = ''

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

const json = (body: unknown, method = 'POST'): RequestInit => ({
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
})

async function api(path: string, init?: RequestInit): Promise<Record<string, any>> {
    const response = await fetch(`${apiBase}${path}`, init)
    if (!response.ok) {
        throw new Error(`${init?.method ?? 'GET'} ${path} -> ${response.status}: ${await response.text()}`)
    }
    return (await response.json()) as Record<string, any>
}

async function seed(): Promise<void> {
    const atlas = await api('/api/projects', json({ kind: 'atlas', name: atlasName }))
    atlasId = atlas.id as string
    const bytes = new Uint8Array(
        readFileSync(join(root, 'apps/atlas/test-fixtures/heavy/1.png')),
    )
    const form = new FormData()
    form.append('file', new File([bytes], 'one.png', { type: 'image/png' }))
    const upload = (await api(`/api/projects/${atlasId}/assets`, {
        method: 'POST',
        body: form,
    })) as { asset: { hash: string; size: number } }
    const hash = upload.asset.hash
    const atlasDocument = {
        format: 'prompt-atlas',
        version: 1,
        root: 'cross-tool',
        name: atlasName,
        savedAt: '',
        assets: [{ hash, name: 'one.png', size: upload.asset.size, path: 'one.png' }],
        nodes: [{ id: nodeId, x: 120, y: 80, note: 'seed node', cover: hash, images: [hash] }],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
    }
    await api(
        `/api/atlas/projects/${atlasId}`,
        json({ document: atlasDocument, revision: atlas.revision }, 'PUT'),
    )

    const manga = await api('/api/projects', json({ kind: 'manga', name: mangaName }))
    mangaId = manga.id as string
    const mangaDocument = {
        format: 'sdtoolbox-manga',
        version: 2,
        pages: [
            {
                id: 'page-e2e',
                width: 1200,
                height: 1800,
                background: '#ffffff',
                panels: [
                    {
                        id: 'panel-e2e',
                        x: 100,
                        y: 100,
                        width: 500,
                        height: 400,
                        imageX: 0,
                        imageY: 0,
                        imageScale: 1,
                        layers: [],
                    },
                ],
            },
        ],
    }
    await api(
        `/api/manga/projects/${mangaId}`,
        json({ document: mangaDocument, revision: manga.revision }, 'PUT'),
    )
}

beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), 'sdtoolbox-cross-tool-'))
    const serverEnv = {
        ...process.env,
        PORT: String(serverPort),
        DATABASE_PATH: join(work, 'db.sqlite'),
        ASSET_DIR: join(work, 'assets'),
        BACKUP_DIR: join(work, 'backups'),
    }
    const migrate = Bun.spawn([process.execPath, 'src/db/migrate.ts'], {
        cwd: serverDir,
        env: serverEnv,
        stdout: 'ignore',
        stderr: 'pipe',
    })
    if ((await migrate.exited) !== 0) throw new Error('migration failed')
    server = Bun.spawn([process.execPath, 'src/index.ts'], {
        cwd: serverDir,
        env: serverEnv,
        stdout: 'ignore',
        stderr: 'pipe',
    })
    await waitFor(`${apiBase}/api/health`)

    atlasVite = Bun.spawn(
        [process.execPath, 'run', 'dev', '--', '--host', '127.0.0.1', '--port', String(atlasPort)],
        {
            cwd: atlasDir,
            env: {
                ...process.env,
                VITE_API_TARGET: apiBase,
                VITE_MANGA_URL: mangaBase,
            },
            stdout: 'ignore',
            stderr: 'pipe',
        },
    )
    mangaVite = Bun.spawn(
        [process.execPath, 'run', 'dev', '--', '--host', '127.0.0.1', '--port', String(mangaPort)],
        {
            cwd: mangaDir,
            env: {
                ...process.env,
                VITE_API_TARGET: apiBase,
                VITE_ATLAS_URL: atlasBase,
            },
            stdout: 'ignore',
            stderr: 'pipe',
        },
    )
    await Promise.all([waitFor(`${atlasBase}/`), waitFor(`${mangaBase}/`)])

    browser = await chromium.launch({ headless: true })
    context = await browser.newContext()
    await seed()
})

afterAll(async () => {
    await context?.close()
    await browser?.close()
    atlasVite?.kill()
    mangaVite?.kill()
    server?.kill()
    if (work) rmSync(work, { recursive: true, force: true })
})

test('Atlas annotation/Styles and Manga ↔ Atlas links work across both frontends', async () => {
    const atlasPage = await context.newPage()
    await atlasPage.goto(`${atlasBase}/?project=${atlasId}&node=${nodeId}`, {
        waitUntil: 'networkidle',
    })
    const editor = atlasPage.locator('.annotation')
    await editor.waitFor()
    const textareas = editor.locator('textarea')
    await textareas.first().waitFor()
    await textareas.nth(0).fill(note)
    await textareas.nth(1).fill('oil painting, cross-tool prompt')
    await editor.locator('input').first().fill('oil_painting')
    await editor.getByRole('button', { name: '保存标注' }).click()
    await editor.getByText('更新于', { exact: false }).waitFor()

    await atlasPage.getByRole('button', { name: 'Styles', exact: true }).click()
    await atlasPage.getByRole('heading', { name: 'Styles' }).waitFor()
    await atlasPage.getByPlaceholder('描述、画师、材质、标签…').fill('cross-tool')
    await atlasPage.getByRole('button', { name: '搜索' }).click()
    await atlasPage.getByText(note).waitFor()
    await atlasPage.locator('.styles article .title button').first().click()
    await editor.waitFor()
    expect(await textareas.first().inputValue()).toBe(note)

    const mangaPage = await context.newPage()
    await mangaPage.goto(`${mangaBase}/?project=${mangaId}`, { waitUntil: 'networkidle' })
    await mangaPage.getByText(mangaName).first().waitFor()
    await mangaPage.getByRole('button', { name: '关联 Atlas' }).click()
    const dialog = mangaPage.getByRole('dialog', { name: '关联 Atlas 项目' })
    await dialog.waitFor()
    await dialog.getByRole('button', { name: '关联', exact: true }).click()
    await dialog.getByText(atlasName).waitFor()
    const links = (await api(`/api/projects/${mangaId}/links`)) as unknown as {
        name: string
    }[]
    expect(links[0]?.name).toBe(atlasName)

    const atlasPopupPromise = mangaPage.waitForEvent('popup')
    await dialog.getByRole('button', { name: '打开' }).click()
    const atlasPopup = await atlasPopupPromise
    await atlasPopup.waitForLoadState('networkidle')
    expect(atlasPopup.url()).toContain(`:${atlasPort}`)
    expect(atlasPopup.url()).toContain(`project=${atlasId}`)
    await atlasPopup.locator('.project-title').filter({ hasText: atlasName }).waitFor()
    const backlink = atlasPopup.locator('button.backlink').filter({ hasText: mangaName })
    await backlink.waitFor()

    const mangaPopupPromise = atlasPopup.waitForEvent('popup')
    await backlink.click()
    const mangaPopup = await mangaPopupPromise
    await mangaPopup.waitForLoadState('networkidle')
    await mangaPopup.getByText(mangaName).first().waitFor()
    expect(mangaPopup.url()).toContain(`:${mangaPort}`)
    expect(mangaPopup.url()).toContain(`project=${mangaId}`)

    await mangaPopup.getByRole('button', { name: 'Styles' }).click()
    const stylesDialog = mangaPopup.getByRole('dialog', { name: 'Manga Styles' })
    await stylesDialog.waitFor()
    await stylesDialog
        .getByPlaceholder('描述、画师、材质、标签…')
        .fill('cross-tool')
    await stylesDialog.getByRole('button', { name: '搜索' }).click()
    await stylesDialog.getByText(note).waitFor()
    expect(await stylesDialog.getByText(note).count()).toBeGreaterThan(0)
}, 120_000)
