import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { unzipSync } from 'fflate'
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
const fixturePath = join(root, 'apps/atlas/test-fixtures/heavy/1.png')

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

async function projectByName(name: string): Promise<{ id: string; name: string }> {
    const rows = (await api('/api/projects')) as unknown as { id: string; name: string }[]
    const found = rows.find((row) => row.name === name)
    if (!found) throw new Error(`project ${name} not found`)
    return found
}

async function seed(): Promise<void> {
    const atlas = await api('/api/projects', json({ kind: 'atlas', name: atlasName }))
    atlasId = atlas.id as string
    const bytes = new Uint8Array(readFileSync(fixturePath))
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
        waitUntil: 'domcontentloaded',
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
    await mangaPage.goto(`${mangaBase}/?project=${mangaId}`, { waitUntil: 'domcontentloaded' })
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
    await atlasPopup.waitForLoadState('domcontentloaded')
    expect(atlasPopup.url()).toContain(`:${atlasPort}`)
    expect(atlasPopup.url()).toContain(`project=${atlasId}`)
    await atlasPopup.locator('.project-title').filter({ hasText: atlasName }).waitFor()
    const backlink = atlasPopup.locator('button.backlink').filter({ hasText: mangaName })
    await backlink.waitFor()

    const mangaPopupPromise = atlasPopup.waitForEvent('popup')
    await backlink.click()
    const mangaPopup = await mangaPopupPromise
    await mangaPopup.waitForLoadState('domcontentloaded')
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

test('Atlas UI lifecycle: create, drop, save, annotate, Styles, export and legacy import', async () => {
    const atlasUiName = 'E2E Atlas UI'
    const lifecycleNote = 'atlas ui lifecycle note'
    const legacyName = 'E2E Legacy'
    const atlasPage = await context.newPage()
    try {
        await atlasPage.goto(atlasBase, { waitUntil: 'domcontentloaded' })
        atlasPage.once('dialog', (dialog) => void dialog.accept(atlasUiName))
        await atlasPage.getByRole('button', { name: /新建 \/ New/ }).first().click()
        await atlasPage.getByText(atlasUiName).first().waitFor()

        const base64 = readFileSync(fixturePath).toString('base64')
        await atlasPage.evaluate(
            ({ base64 }: { base64: string }) => {
                const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
                const transfer = new DataTransfer()
                transfer.items.add(new File([bytes], 'one.png', { type: 'image/png' }))
                const stage = document.querySelector('.stage')
                if (!stage) throw new Error('Atlas stage missing')
                for (const type of ['dragenter', 'dragover', 'drop']) {
                    stage.dispatchEvent(
                        new DragEvent(type, {
                            bubbles: true,
                            cancelable: true,
                            dataTransfer: transfer,
                            clientX: 400,
                            clientY: 300,
                        }),
                    )
                }
            },
            { base64 },
        )
        await atlasPage.locator('.svelte-flow__node').first().waitFor({ state: 'attached' })
        await atlasPage.getByRole('button', { name: '保存', exact: true }).click()
        await atlasPage.getByText(/已保存/).first().waitFor()

        const project = await projectByName(atlasUiName)
        const opened = (await api(`/api/atlas/projects/${project.id}`)) as unknown as {
            document: { nodes: { id: string }[] }
        }
        const droppedNode = opened.document.nodes[0]
        expect(droppedNode).toBeTruthy()

        await atlasPage.goto(`${atlasBase}/?project=${project.id}&node=${droppedNode!.id}`, {
            waitUntil: 'domcontentloaded',
        })
        const editor = atlasPage.locator('.annotation')
        await editor.waitFor()
        await editor.locator('textarea').nth(0).fill(lifecycleNote)
        await editor.locator('textarea').nth(1).fill('ui lifecycle prompt')
        await editor.locator('input').first().fill('oil_painting')
        await editor.getByRole('button', { name: '保存标注' }).click()
        await editor.getByText('更新于', { exact: false }).waitFor()

        await atlasPage.getByRole('button', { name: 'Styles', exact: true }).click()
        await atlasPage.getByRole('heading', { name: 'Styles' }).waitFor()
        await atlasPage.getByPlaceholder('描述、画师、材质、标签…').fill('lifecycle')
        await atlasPage.getByRole('button', { name: '搜索' }).click()
        await atlasPage.getByText(lifecycleNote).waitFor()
        await atlasPage.locator('.styles article .title button').first().click()
        await editor.waitFor()
        expect(await editor.locator('textarea').first().inputValue()).toBe(lifecycleNote)

        const exported = await fetch(`${apiBase}/api/atlas/projects/${project.id}/export`)
        expect(exported.status).toBe(200)
        const zipNames = Object.keys(unzipSync(new Uint8Array(await exported.arrayBuffer())))
        expect(zipNames.some((name) => name.endsWith('.atlas.json'))).toBe(true)
        expect(zipNames.some((name) => name.endsWith('annotations.json'))).toBe(true)

        const fixtureBytes = readFileSync(fixturePath)
        const hash = createHash('sha256').update(fixtureBytes).digest('hex')
        const legacyRecord = {
            format: 'prompt-atlas',
            version: 1,
            root: legacyName,
            name: legacyName,
            savedAt: '',
            assets: [{ hash, name: 'one.png', size: fixtureBytes.byteLength, path: 'one.png' }],
            nodes: [
                { id: 'legacy-node', x: 10, y: 20, note: 'legacy node', images: [hash] },
            ],
            edges: [],
            viewport: { x: 0, y: 0, zoom: 1 },
        }
        const legacyAnnotations = {
            format: 'prompt-atlas-annotations',
            version: 1,
            annotations: [
                {
                    nodeId: 'legacy-node',
                    note: 'legacy imported annotation',
                    promptExcerpt: 'oil painting',
                    tags: ['oil_painting'],
                    subjects: [{ kind: 'artist', name: 'E2E Artist', note: '' }],
                },
            ],
        }
        await atlasPage.evaluate(
            ({
                record,
                annotations,
                base64,
                legacyName,
            }: {
                record: unknown
                annotations: unknown
                base64: string
                legacyName: string
            }) => {
                const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
                const files: Record<string, File> = {
                    [`${legacyName}.atlas.json`]: new File(
                        [JSON.stringify(record)],
                        `${legacyName}.atlas.json`,
                        { type: 'application/json' },
                    ),
                    'one.png': new File([bytes], 'one.png', { type: 'image/png' }),
                    'annotations.json': new File([JSON.stringify(annotations)], 'annotations.json', {
                        type: 'application/json',
                    }),
                }
                const rootHandle = {
                    kind: 'directory',
                    name: legacyName,
                    async *entries() {
                        for (const name of Object.keys(files)) {
                            yield [name, { kind: 'file', name }]
                        }
                    },
                    async getFileHandle(name: string) {
                        const file = files[name]
                        if (!file) throw new DOMException('not found', 'NotFoundError')
                        return {
                            kind: 'file',
                            name,
                            async getFile() {
                                return file
                            },
                        }
                    },
                    async getDirectoryHandle() {
                        throw new DOMException('not found', 'NotFoundError')
                    },
                }
                ;(
                    window as unknown as {
                        showDirectoryPicker: () => Promise<unknown>
                    }
                ).showDirectoryPicker = async () => rootHandle
            },
            {
                record: legacyRecord,
                annotations: legacyAnnotations,
                base64: fixtureBytes.toString('base64'),
                legacyName,
            },
        )
        await atlasPage.getByRole('button', { name: /导入旧项目/ }).click()
        await atlasPage.getByText(legacyName).first().waitFor({ timeout: 30_000 })
        const imported = await projectByName(legacyName)
        const importedAnnotations = (await api(
            `/api/atlas/projects/${imported.id}/annotations`,
        )) as unknown as { nodeId: string }[]
        expect(importedAnnotations).toHaveLength(1)
        expect(importedAnnotations[0]?.nodeId).toBe('legacy-node')
        const importedAsset = await fetch(`${apiBase}/api/assets/${hash}`)
        expect(importedAsset.status).toBe(200)
    } finally {
        await atlasPage.close()
    }
}, 120_000)

test('Manga UI lifecycle: create, upload, save, export and reopen', async () => {
    const mangaUiName = 'E2E Manga UI'
    const mangaPage = await context.newPage()
    try {
        await mangaPage.goto(mangaBase, { waitUntil: 'domcontentloaded' })
        mangaPage.once('dialog', (dialog) => void dialog.accept(mangaUiName))
        await mangaPage.getByRole('button', { name: /新建漫画项目/ }).first().click()
        await mangaPage.getByText(mangaUiName).first().waitFor()
        const project = await projectByName(mangaUiName)

        const uploadPromise = mangaPage.waitForResponse(
            (response) =>
                response.request().method() === 'POST' &&
                response.url().includes(`/api/projects/${project.id}/assets`),
        )
        await mangaPage.locator('input[type=file]').first().setInputFiles({
            name: 'one.png',
            mimeType: 'image/png',
            buffer: readFileSync(fixturePath),
        })
        expect((await uploadPromise).status()).toBe(201)
        await mangaPage.locator('[data-save-state="dirty"]').waitFor()

        await mangaPage.getByRole('button', { name: '保存', exact: true }).click()
        await mangaPage.locator('[data-save-state="saved"]').waitFor()
        let document = (await api(`/api/manga/projects/${project.id}`)) as unknown as {
            document: {
                pages: {
                    panels: { imageHash?: string | null }[]
                }[]
            }
        }
        expect(document.document.pages[0]?.panels[0]?.imageHash).toBeTruthy()

        const downloadPromise = mangaPage.waitForEvent('download')
        await mangaPage.getByRole('button', { name: '导出 PNG' }).click()
        const download = await downloadPromise
        const path = await download.path()
        if (!path) throw new Error('PNG download has no path')
        expect(statSync(path).size).toBeGreaterThan(1_000)

        await mangaPage.getByRole('button', { name: /添加页面/ }).click()
        await mangaPage.locator('[data-save-state="dirty"]').waitFor()
        await mangaPage.getByRole('button', { name: '保存', exact: true }).click()
        await mangaPage.locator('[data-save-state="saved"]').waitFor()

        await mangaPage.goto(`${mangaBase}/?project=${project.id}`, {
            waitUntil: 'domcontentloaded',
        })
        await mangaPage.getByText(mangaUiName).first().waitFor()
        await mangaPage.locator('[data-render-ready="true"]').waitFor()
        document = (await api(`/api/manga/projects/${project.id}`)) as unknown as typeof document
        expect(document.document.pages).toHaveLength(2)
        expect(document.document.pages[0]?.panels[0]?.imageHash).toBeTruthy()
    } finally {
        await mangaPage.close()
    }
}, 120_000)
