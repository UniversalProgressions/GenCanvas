<script lang="ts">
    import { onDestroy, onMount } from 'svelte'
    import {
        effectiveLayerOpacity,
        layerVisible,
        scalePanelPoints,
        type MangaDocument,
        type MangaPage,
        type MangaPanel,
        type MangaPanelLayer,
        type MangaPanelPoint,
        type ProjectSummary,
        parseMangaDocument,
    } from '@gencanvas/shared'
    import { createClient, ApiError } from '@gencanvas/web-common'
    import { zipSync } from 'fflate'
    import PageCanvas from './lib/PageCanvas.svelte'
    import ProjectLinksPanel from './lib/ProjectLinksPanel.svelte'
    import StylesView from '@gencanvas/web-common/styles'
    import StorageView from '@gencanvas/web-common/storage'
    import { renderPageToCanvas } from './lib/render-panel'
    import { sameOutline } from './lib/vertex-edit'
    import { fingerprintDocument } from './lib/document-fingerprint'

    const api = createClient()

    /** Local crash protection: fast, but only in this browser. */
    const DRAFT_DEBOUNCE_MS = 700
    /** Server autosave: lazy enough not to churn revisions/snapshots during drawing. */
    const AUTOSAVE_IDLE_MS = 10_000
    /** Even during continuous editing, persist at least this often. */
    const AUTOSAVE_MAX_WAIT_MS = 30_000
    const AUTOSAVE_RETRY_MS = [10_000, 30_000, 60_000]

    const PAGE_PRESETS = {
        manga: { label: 'Manga 1200×1800', width: 1200, height: 1800 },
        b5: { label: 'B5 300dpi 2150×3035', width: 2150, height: 3035 },
        a4: { label: 'A4 300dpi 2480×3508', width: 2480, height: 3508 },
        webtoon: { label: 'Webtoon 800×1200', width: 800, height: 1200 },
    } as const
    type PagePreset = keyof typeof PAGE_PRESETS

    const PAGE_LAYOUTS = {
        one: { label: '单格', rows: 1, cols: 1, wideBottom: false },
        '2x2': { label: '2×2', rows: 2, cols: 2, wideBottom: false },
        '3x3': { label: '3×3', rows: 3, cols: 3, wideBottom: false },
        '4koma': { label: '四格', rows: 4, cols: 1, wideBottom: false },
        'wide-bottom': { label: '上二下宽', rows: 2, cols: 2, wideBottom: true },
    } as const
    type PageLayout = keyof typeof PAGE_LAYOUTS

    let projects = $state<ProjectSummary[]>([])
    let current = $state<ProjectSummary>()
    let manga = $state.raw<MangaDocument>()
    let revision = $state(0)
    let pageIndex = $state(0)
    let selectedId = $state<string>()
    let panelClipboard: MangaPanel | undefined
    let cellWorkspacePanelId = $state<string>()
    let CellWorkspaceComponent = $state<
        typeof import('./lib/CellWorkspace.svelte')['default']
    >()
    let vertexMode = $state(false)
    let vertexPanelId = $state<string>()
    let vertexStartPoints = $state<MangaPanelPoint[] | undefined>()
    let knifeMode = $state(false)
    let knifePanelId = $state<string>()
    let mergeMode = $state(false)
    let mergeFirstId = $state<string>()
    let linksOpen = $state(false)
    let stylesOpen = $state(false)
    let storageOpen = $state(false)
    let busy = $state(false)
    let saving = $state(false)
    let exporting = $state(false)
    let exportProgress = $state('')
    const pageRasterCache = new WeakMap<MangaPage, Map<string, Blob>>()
    let exportDpi = $state(300)
    let pdfBleed = $state(0)
    let pageZoom = $state<'fit' | 'actual'>('fit')
    let pagePreset = $state<PagePreset>('manga')
    let pageLayout = $state<PageLayout>('one')
    let splitRatio = $state(0.5)
    let randomCutCount = $state(4)
    let thumbs = $state<Record<string, string>>({})
    let draggingPageId = $state<string>()
    let pageDropId = $state<string>()
    const thumbCache = new WeakMap<MangaPage, string>()
    const thumbJobs = new WeakSet<MangaPage>()
    let error = $state('')
    let pageDirty = $state(false)
    let pendingDraft = $state<MangaDraft>()
    let draftTimer: ReturnType<typeof setTimeout> | undefined
    let autosaveIdleTimer: ReturnType<typeof setTimeout> | undefined
    let autosaveMaxTimer: ReturnType<typeof setTimeout> | undefined
    let autosaveRetryTimer: ReturnType<typeof setTimeout> | undefined
    let autosaving = $state(false)
    let lastSavedAt = $state<Date | undefined>()
    let autosaveError = $state('')
    let autosavePaused = $state(false)
    let conflict = $state(false)
    let lastSavedFingerprint: string | undefined
    let lastDraftFingerprint: string | undefined
    let saveInFlight: Promise<void> | undefined
    let autosaveQueued = false
    let autosaveRetryIndex = 0
    let pageHistory: MangaDocument[] = []
    let pageHistoryIndex = $state(-1)
    let lastHistoryDocument: MangaDocument | undefined
    let lastHistoryAt = 0
    let applyingHistory = false
    const canUndoPage = $derived(pageHistoryIndex > 0)
    const canRedoPage = $derived(pageHistoryIndex >= 0 && pageHistoryIndex < pageHistory.length - 1)
    let fileInput = $state<HTMLInputElement>()
    const page = $derived(manga?.pages[pageIndex])
    const selected = $derived(page?.panels.find((panel) => panel.id === selectedId))
    const cellWorkspacePanel = $derived(page?.panels.find((panel) => panel.id === cellWorkspacePanelId))
    const saveState = $derived(
        saving
            ? 'saving'
            : autosaving
              ? 'autosaving'
              : pageDirty
                ? 'dirty'
                : lastSavedAt
                  ? 'saved'
                  : 'clean',
    )

    interface MangaDraft {
        version: 1
        projectId: string
        revision: number
        savedAt: string
        pageIndex: number
        document: MangaDocument
    }

    const DRAFT_PREFIX = 'sdtoolbox:manga:draft:'

    function draftKey(projectId: string): string {
        return `${DRAFT_PREFIX}${projectId}`
    }

    function clearDraft(projectId: string | undefined): void {
        if (!projectId) return
        lastDraftFingerprint = undefined
        try {
            localStorage.removeItem(draftKey(projectId))
        } catch {
            // Private mode or quota failure; autosave is best-effort.
        }
    }

    function loadDraft(projectId: string): MangaDraft | undefined {
        try {
            const raw = localStorage.getItem(draftKey(projectId))
            if (!raw) return undefined
            const value = JSON.parse(raw) as MangaDraft
            if (value.version !== 1 || value.projectId !== projectId) return undefined
            if (parseMangaDocument(value.document).ok === false) return undefined
            return value
        } catch {
            return undefined
        }
    }

    async function saveDraft(): Promise<void> {
        const project = current
        const document = manga
        if (!project || !document || !pageDirty) return
        const projectId = project.id
        const draftRevision = revision
        const draftPageIndex = pageIndex
        const fingerprint = await fingerprintDocument(document)
        // The server save may have completed, or the document changed, while hashing.
        if (current?.id !== projectId || !pageDirty || manga !== document) return
        if (fingerprint === lastDraftFingerprint) return
        const draft: MangaDraft = {
            version: 1,
            projectId,
            revision: draftRevision,
            savedAt: new Date().toISOString(),
            pageIndex: draftPageIndex,
            document,
        }
        try {
            localStorage.setItem(draftKey(projectId), JSON.stringify(draft))
            lastDraftFingerprint = fingerprint
        } catch {
            // Quota/private mode: the server save and beforeunload warning remain.
        }
    }

    async function restoreDraft(): Promise<void> {
        const draft = pendingDraft
        if (!draft) return
        manga = draft.document
        revision = draft.revision
        pageIndex = Math.max(0, Math.min(draft.pageIndex, draft.document.pages.length - 1))
        selectedId = draft.document.pages[pageIndex]?.panels[0]?.id
        pageDirty = true
        pendingDraft = undefined
        lastDraftFingerprint = await fingerprintDocument(draft.document)
    }

    function discardDraft(): void {
        if (pendingDraft) clearDraft(pendingDraft.projectId)
        pendingDraft = undefined
        pageDirty = false
    }

    function clearAutosaveTimers(): void {
        if (autosaveIdleTimer) {
            clearTimeout(autosaveIdleTimer)
            autosaveIdleTimer = undefined
        }
        if (autosaveMaxTimer) {
            clearTimeout(autosaveMaxTimer)
            autosaveMaxTimer = undefined
        }
        if (autosaveRetryTimer) {
            clearTimeout(autosaveRetryTimer)
            autosaveRetryTimer = undefined
        }
    }

    function scheduleAutosave(): void {
        if (!current || !manga || !pageDirty || pendingDraft || autosavePaused) return
        if (autosaveRetryTimer) {
            clearTimeout(autosaveRetryTimer)
            autosaveRetryTimer = undefined
        }
        if (autosaveIdleTimer) clearTimeout(autosaveIdleTimer)
        autosaveIdleTimer = setTimeout(() => {
            autosaveIdleTimer = undefined
            void runAutosave()
        }, AUTOSAVE_IDLE_MS)
        if (!autosaveMaxTimer) {
            autosaveMaxTimer = setTimeout(() => {
                autosaveMaxTimer = undefined
                void runAutosave()
            }, AUTOSAVE_MAX_WAIT_MS)
        }
    }

    function scheduleAutosaveRetry(): void {
        if (!pageDirty || autosavePaused) return
        const delay =
            AUTOSAVE_RETRY_MS[
                Math.min(autosaveRetryIndex, AUTOSAVE_RETRY_MS.length - 1)
            ]!
        autosaveRetryIndex += 1
        if (autosaveRetryTimer) clearTimeout(autosaveRetryTimer)
        autosaveRetryTimer = setTimeout(() => {
            autosaveRetryTimer = undefined
            void runAutosave()
        }, delay)
    }

    async function ensureThumb(target: MangaPage): Promise<void> {
        const cached = thumbCache.get(target)
        if (cached) {
            if (thumbs[target.id] !== cached) thumbs = { ...thumbs, [target.id]: cached }
            return
        }
        if (thumbJobs.has(target)) return
        thumbJobs.add(target)
        try {
            const canvas = await renderPageToCanvas(target, {
                assetUrl: api.assetUrl,
                scale: 0.12,
            })
            const url = canvas.toDataURL('image/webp', 0.78)
            if (thumbCache.get(target) !== undefined) return
            if (!manga?.pages.includes(target)) return
            thumbCache.set(target, url)
            thumbs = { ...thumbs, [target.id]: url }
        } catch {
            // Thumbnails are best-effort; the page list still works without one.
        }
    }

    onMount(() => {
        void load()
        window.addEventListener('beforeunload', beforeUnload)
        window.addEventListener('keydown', handleShortcuts)
        window.addEventListener('paste', handlePaste)
    })

    onDestroy(() => {
        window.removeEventListener('beforeunload', beforeUnload)
        window.removeEventListener('keydown', handleShortcuts)
        window.removeEventListener('paste', handlePaste)
        if (draftTimer) clearTimeout(draftTimer)
        clearAutosaveTimers()
    })

    $effect(() => {
        const document = manga
        if (!document) return
        for (const target of document.pages) void ensureThumb(target)
    })

    $effect(() => {
        const project = current
        const document = manga
        const dirty = pageDirty
        if (!project || !document || !dirty || pendingDraft) return
        if (draftTimer) clearTimeout(draftTimer)
        draftTimer = setTimeout(() => void saveDraft(), DRAFT_DEBOUNCE_MS)
        return () => {
            if (draftTimer) {
                clearTimeout(draftTimer)
                draftTimer = undefined
            }
        }
    })

    $effect(() => {
        const project = current
        const document = manga
        const dirty = pageDirty
        const paused = autosavePaused
        if (!project || !document || !dirty || pendingDraft || paused) {
            clearAutosaveTimers()
            return
        }
        scheduleAutosave()
        return () => {
            if (autosaveIdleTimer) {
                clearTimeout(autosaveIdleTimer)
                autosaveIdleTimer = undefined
            }
        }
    })

    $effect(() => {
        const document = manga
        const dirty = pageDirty
        if (!document) return
        if (applyingHistory) {
            applyingHistory = false
            lastHistoryDocument = document
            return
        }
        if (!dirty) {
            lastHistoryDocument = document
            return
        }
        if (!lastHistoryDocument || lastHistoryDocument === document) return
        if (pageHistoryIndex >= 0 && pageHistoryIndex < pageHistory.length - 1) {
            pageHistory = pageHistory.slice(0, pageHistoryIndex + 1)
        }
        if (pageHistory.length === 0 && lastHistoryDocument) {
            pageHistory = [lastHistoryDocument]
            pageHistoryIndex = 0
        }
        const now = Date.now()
        if (now - lastHistoryAt < 450 && pageHistory.length > 0) {
            pageHistory[pageHistory.length - 1] = document
        } else {
            pageHistory = [...pageHistory, document]
            pageHistoryIndex = pageHistory.length - 1
        }
        lastHistoryDocument = document
        lastHistoryAt = now
        if (pageHistory.length > 50) {
            pageHistory = pageHistory.slice(-50)
            pageHistoryIndex = pageHistory.length - 1
        }
    })

    function resetPageHistory(): void {
        pageHistory = []
        pageHistoryIndex = -1
        lastHistoryDocument = undefined
        lastHistoryAt = 0
    }

    $effect(() => {
        const id = selectedId
        if (vertexMode && id !== vertexPanelId) finishVertexEdit()
        if (knifeMode && id !== knifePanelId) finishKnifeSplit()
    })

    function undoPage(): void {
        if (pageHistoryIndex <= 0) return
        finishVertexEdit()
        finishKnifeSplit()
        applyingHistory = true
        pageHistoryIndex -= 1
        const document = pageHistory[pageHistoryIndex]
        if (!document) return
        manga = document
        pageIndex = Math.max(0, Math.min(pageIndex, document.pages.length - 1))
        selectedId = document.pages[pageIndex]?.panels[0]?.id
        pageDirty = true
    }

    function redoPage(): void {
        if (pageHistoryIndex < 0 || pageHistoryIndex >= pageHistory.length - 1) return
        finishVertexEdit()
        finishKnifeSplit()
        applyingHistory = true
        pageHistoryIndex += 1
        const document = pageHistory[pageHistoryIndex]
        if (!document) return
        manga = document
        pageIndex = Math.max(0, Math.min(pageIndex, document.pages.length - 1))
        selectedId = document.pages[pageIndex]?.panels[0]?.id
        pageDirty = true
    }

    function reorderPages(fromId: string, toId: string): void {
        if (!manga || fromId === toId) return
        const from = manga.pages.findIndex((item) => item.id === fromId)
        const to = manga.pages.findIndex((item) => item.id === toId)
        if (from < 0 || to < 0) return
        const selectedPageId = manga.pages[pageIndex]?.id
        const pages = [...manga.pages]
        const [moved] = pages.splice(from, 1)
        if (!moved) return
        pages.splice(to, 0, moved)
        manga = { ...manga, pages }
        pageIndex = Math.max(0, pages.findIndex((item) => item.id === selectedPageId))
        pageDirty = true
    }


    function openAtlasNode(projectId: string, nodeId: string): void {
        const base =
            (import.meta.env.VITE_ATLAS_URL as string | undefined) ??
            `${location.protocol}//${location.hostname}:5173`
        window.open(
            `${base}/?project=${encodeURIComponent(projectId)}&node=${encodeURIComponent(nodeId)}`,
            '_blank',
        )
    }

    function beforeUnload(event: BeforeUnloadEvent): void {
        if (!pageDirty) return
        event.preventDefault()
        event.returnValue = ''
    }

    async function load(): Promise<void> {
        try {
            projects = await api.listProjects('manga')
            const requested = new URLSearchParams(window.location.search).get('project')
            if (requested) {
                let target = projects.find((project) => project.id === requested)
                if (!target) {
                    target = await api.getProject(requested)
                    projects = [...projects, target]
                }
                await openProject(target)
            }
        } catch (cause) {
            error = message(cause)
        }
    }

    function message(cause: unknown): string {
        if (cause instanceof ApiError) return `${cause.code}: ${cause.message}`
        return cause instanceof Error ? cause.message : String(cause)
    }

    function savedTime(value: Date): string {
        return value.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    }

    function newId(prefix: string): string {
        return `${prefix}-${crypto.randomUUID()}`
    }

    function defaultPage(
        width = 1200,
        height = 1800,
        layout: PageLayout = 'one',
    ): MangaPage {
        const panels =
            layout === 'one'
                ? [
                      {
                          x: 80,
                          y: 90,
                          width: Math.min(1040, Math.max(320, width - 160)),
                          height: Math.min(620, Math.max(240, height - 160)),
                      },
                  ]
                : buildLayout(layout, width, height)
        return {
            id: newId('page'),
            width,
            height,
            background: '#ffffff',
            dpi: 300,
            panels: panels.map((panel) => ({
                id: newId('panel'),
                ...panel,
                imageHash: null,
                imageX: 0,
                imageY: 0,
                imageScale: 1,
            })),
        }
    }

    function buildLayout(
        layout: PageLayout,
        width: number,
        height: number,
    ): { x: number; y: number; width: number; height: number }[] {
        const config = PAGE_LAYOUTS[layout]
        const margin = Math.round(Math.min(width, height) * 0.055)
        const gap = Math.round(Math.min(width, height) * 0.025)
        const innerWidth = width - margin * 2
        const innerHeight = height - margin * 2
        const rows = config.rows
        const cols = config.cols
        const cellWidth = (innerWidth - gap * (cols - 1)) / cols
        const cellHeight = (innerHeight - gap * (rows - 1)) / rows
        const panels: { x: number; y: number; width: number; height: number }[] = []
        for (let row = 0; row < rows; row += 1) {
            if (config.wideBottom && row === rows - 1) {
                panels.push({
                    x: margin,
                    y: Math.round(margin + row * (cellHeight + gap)),
                    width: innerWidth,
                    height: Math.round(cellHeight),
                })
                break
            }
            for (let col = 0; col < cols; col += 1) {
                panels.push({
                    x: Math.round(margin + col * (cellWidth + gap)),
                    y: Math.round(margin + row * (cellHeight + gap)),
                    width: Math.round(cellWidth),
                    height: Math.round(cellHeight),
                })
            }
        }
        return panels
    }

    async function deleteCurrentProject(): Promise<void> {
        if (!current) return
        if (
            !window.confirm(
                `删除项目「${current.name}」？\n项目会先写入恢复快照，再从列表移除。`,
            )
        ) {
            return
        }
        busy = true
        error = ''
        autosavePaused = true
        clearAutosaveTimers()
        try {
            await api.deleteProject(current.id)
            clearDraft(current.id)
            window.location.assign('/')
        } catch (cause) {
            autosavePaused = false
            error = message(cause)
            busy = false
        }
    }

    async function create(): Promise<void> {
        const name = prompt('漫画项目名称 / Manga project name', 'Untitled Manga')
        if (name === null || name.trim().length === 0) return
        busy = true
        error = ''
        finishVertexEdit()
        finishKnifeSplit()
        clearAutosaveTimers()
        if (draftTimer) {
            clearTimeout(draftTimer)
            draftTimer = undefined
        }
        try {
            const project = await api.createProject({ kind: 'manga', name: name.trim() })
            const draft: MangaDocument = {
                format: 'sdtoolbox-manga',
                version: 2,
                pages: [defaultPage()],
            }
            const saved = await api.saveMangaProject(project.id, draft, project.revision)
            const updated = { ...project, revision: saved.revision }
            projects = [...projects, updated]
            resetPageHistory()
            current = updated
            manga = saved.document
            revision = saved.revision
            pageDirty = false
            pendingDraft = undefined
            lastDraftFingerprint = undefined
            lastSavedFingerprint = await fingerprintDocument(saved.document)
            lastSavedAt = new Date()
            conflict = false
            autosavePaused = false
            autosaveError = ''
            autosaveRetryIndex = 0
            pageIndex = 0
            selectedId = saved.document.pages[0]?.panels[0]?.id
        } catch (cause) {
            error = message(cause)
        } finally {
            busy = false
        }
    }

    async function openProject(project: ProjectSummary): Promise<void> {
        if (busy) return
        busy = true
        error = ''
        finishVertexEdit()
        finishKnifeSplit()
        clearAutosaveTimers()
        if (draftTimer) {
            clearTimeout(draftTimer)
            draftTimer = undefined
        }
        try {
            const opened = await api.getMangaProject(project.id)
            resetPageHistory()
            current = project
            manga = opened.document
            revision = opened.revision
            pageDirty = false
            lastSavedFingerprint = await fingerprintDocument(opened.document)
            lastSavedAt = project.savedAt ? new Date(project.savedAt) : undefined
            lastDraftFingerprint = undefined
            conflict = false
            autosavePaused = false
            autosaveError = ''
            autosaveRetryIndex = 0
            pageIndex = 0
            selectedId = opened.document.pages[0]?.panels[0]?.id
            const draft = loadDraft(project.id)
            pendingDraft = draft && draft.revision >= opened.revision ? draft : undefined
        } catch (cause) {
            error = message(cause)
        } finally {
            busy = false
        }
    }

    function patchPage(index: number, update: (page: MangaPage) => MangaPage): void {
        if (!manga) return
        manga = {
            ...manga,
            pages: manga.pages.map((page, current) => (current === index ? update(page) : page)),
        }
    }

    function updatePanel(id: string, patch: Partial<MangaPanel>): void {
        patchPage(pageIndex, (page) => ({
            ...page,
            panels: page.panels.map((panel) => (panel.id === id ? { ...panel, ...patch } : panel)),
        }))
        markPageDirty()
    }

    function startVertexEdit(): void {
        if (!selected || vertexMode) return
        finishKnifeSplit()
        vertexPanelId = selected.id
        vertexStartPoints = selected.points
            ? selected.points.map((point) => ({ x: point.x, y: point.y }))
            : undefined
        vertexMode = true
        error = ''
    }

    function finishVertexEdit(): void {
        vertexMode = false
        vertexPanelId = undefined
        vertexStartPoints = undefined
    }

    function cancelVertexEdit(): void {
        const panelId = vertexPanelId
        const start = vertexStartPoints
        finishVertexEdit()
        if (!panelId) return
        updatePanelPoints(
            panelId,
            start ? start.map((point) => ({ x: point.x, y: point.y })) : undefined,
        )
    }

    function startKnifeSplit(): void {
        if (!selected || knifeMode) return
        finishVertexEdit()
        knifePanelId = selected.id
        knifeMode = true
        error = ''
    }

    function finishKnifeSplit(): void {
        knifeMode = false
        knifePanelId = undefined
    }

    function finishMergePanels(): void {
        mergeMode = false
        mergeFirstId = undefined
    }

    function startMergePanels(): void {
        if (!selected || mergeMode) return
        finishVertexEdit()
        finishKnifeSplit()
        mergeMode = true
        mergeFirstId = selected.id
        error = ''
    }

    function selectPanel(panelId: string): void {
        if (!mergeMode) {
            selectedId = panelId
            return
        }
        if (!mergeFirstId) {
            mergeFirstId = panelId
            selectedId = panelId
            return
        }
        if (mergeFirstId === panelId) return
        mergePanels(mergeFirstId, panelId)
    }

    function mergePanels(firstId: string, secondId: string): void {
        if (!page) return
        const first = page.panels.find((panel) => panel.id === firstId)
        const second = page.panels.find((panel) => panel.id === secondId)
        if (!first || !second) return
        if (
            first.points ||
            second.points ||
            first.imageHash ||
            second.imageHash ||
            (first.layers?.length ?? 0) > 0 ||
            (second.layers?.length ?? 0) > 0
        ) {
            error = '只能合并两个空白矩形分格；有内容或多边形的分格不能合并。'
            finishMergePanels()
            return
        }
        const left = Math.min(first.x, second.x)
        const top = Math.min(first.y, second.y)
        const right = Math.max(first.x + first.width, second.x + second.width)
        const bottom = Math.max(first.y + first.height, second.y + second.height)
        const merged = clonePanel(first)
        merged.x = left
        merged.y = top
        merged.width = right - left
        merged.height = bottom - top
        merged.points = undefined
        merged.imageHash = null
        merged.imageX = 0
        merged.imageY = 0
        merged.imageScale = 1
        merged.layers = []
        const insertAt = page.panels.findIndex((panel) => panel.id === first.id)
        patchPage(pageIndex, (current) => ({
            ...current,
            panels: [
                ...current.panels.slice(0, insertAt),
                merged,
                ...current.panels
                    .slice(insertAt)
                    .filter((panel) => panel.id !== first.id && panel.id !== second.id),
            ],
        }))
        selectedId = merged.id
        finishMergePanels()
        markPageDirty()
        error = ''
    }

    function cancelKnifeSplit(): void {
        finishKnifeSplit()
        error = ''
    }

    function halfPanel(source: MangaPanel, points: MangaPanelPoint[]): MangaPanel {
        const xs = points.map((point) => point.x)
        const ys = points.map((point) => point.y)
        const minX = Math.min(...xs)
        const minY = Math.min(...ys)
        const width = Math.max(1, Math.max(...xs) - minX)
        const height = Math.max(1, Math.max(...ys) - minY)
        const copy = clonePanel(source)
        copy.x = source.x + minX
        copy.y = source.y + minY
        copy.width = width
        copy.height = height
        copy.points = points.map((point) => ({ x: point.x - minX, y: point.y - minY }))
        copy.layers = (copy.layers ?? []).map((layer) => ({
            ...layer,
            x: layer.x - minX,
            y: layer.y - minY,
        }))
        return copy
    }

    function applyKnifeSplit(
        panelId: string,
        firstPoints: MangaPanelPoint[],
        secondPoints: MangaPanelPoint[],
    ): void {
        if (!manga || !page) return
        const source = page.panels.find((panel) => panel.id === panelId)
        if (!source) return
        const first = halfPanel(source, firstPoints)
        const second = halfPanel(source, secondPoints)
        finishKnifeSplit()
        patchPage(pageIndex, (current) => {
            const panels: MangaPanel[] = []
            for (const panel of current.panels) {
                if (panel.id === panelId) panels.push(first, second)
                else panels.push(panel)
            }
            return { ...current, panels }
        })
        selectedId = first.id
        markPageDirty()
        error = ''
    }

    function expandPanelOutline(
        panel: MangaPanel,
        points: MangaPanelPoint[],
    ): MangaPanel {
        const left = Math.min(0, ...points.map((point) => point.x))
        const top = Math.min(0, ...points.map((point) => point.y))
        const right = Math.max(panel.width, ...points.map((point) => point.x))
        const bottom = Math.max(panel.height, ...points.map((point) => point.y))
        const width = Math.max(1, right - left)
        const height = Math.max(1, bottom - top)
        const deltaWidth = width - panel.width
        const deltaHeight = height - panel.height
        return {
            ...panel,
            x: panel.x + left,
            y: panel.y + top,
            width,
            height,
            imageX: (panel.imageX ?? 0) - left - deltaWidth / 2,
            imageY: (panel.imageY ?? 0) - top - deltaHeight / 2,
            points: points.map((point) => ({ x: point.x - left, y: point.y - top })),
            split: undefined,
            layers: (panel.layers ?? []).map((layer) => ({
                ...layer,
                x: layer.x - left,
                y: layer.y - top,
            })),
        }
    }

    function updatePanelPoints(
        panelId: string,
        points: MangaPanelPoint[] | undefined,
    ): void {
        if (!manga || !page) return
        const panel = page.panels.find((entry) => entry.id === panelId)
        if (!panel) return
        if (sameOutline(panel.points, points)) return
        const adjusted = points?.map((point) => ({ x: point.x, y: point.y }))
        patchPage(pageIndex, (current) => ({
            ...current,
            panels: current.panels.map((entry) =>
                entry.id === panelId
                    ? adjusted
                        ? expandPanelOutline(entry, adjusted)
                        : { ...entry, points: undefined, split: undefined }
                    : entry,
            ),
        }))
        error = ''
        markPageDirty()
    }

    function resizePanel(id: string, width: number, height: number): void {
        const panel = page?.panels.find((entry) => entry.id === id)
        if (!panel) return
        changePanelGeometry(id, { x: panel.x, y: panel.y, width, height })
    }

    function updateCrop(
        patch: Partial<Pick<MangaPanel, 'imageCropX' | 'imageCropY' | 'imageCropWidth' | 'imageCropHeight'>>,
    ): void {
        if (!selected) return
        const x = Math.max(0, Math.min(0.99, patch.imageCropX ?? selected.imageCropX ?? 0))
        const y = Math.max(0, Math.min(0.99, patch.imageCropY ?? selected.imageCropY ?? 0))
        const width = Math.max(
            0.01,
            Math.min(1 - x, patch.imageCropWidth ?? selected.imageCropWidth ?? 1),
        )
        const height = Math.max(
            0.01,
            Math.min(1 - y, patch.imageCropHeight ?? selected.imageCropHeight ?? 1),
        )
        updatePanel(selected.id, {
            imageCropX: x,
            imageCropY: y,
            imageCropWidth: width,
            imageCropHeight: height,
        })
    }

    function updatePageSize(width: number, height: number): void {
        if (!page) return
        patchPage(pageIndex, (current) => ({
            ...current,
            width: Math.max(320, Math.round(width)),
            height: Math.max(320, Math.round(height)),
        }))
        markPageDirty()
    }

    function updatePageDpi(dpi: number): void {
        if (!page) return
        patchPage(pageIndex, (current) => ({
            ...current,
            dpi: Math.max(36, Math.min(1200, Math.round(dpi))),
        }))
        markPageDirty()
    }

    function addPage(): void {
        if (!manga) return
        const preset = PAGE_PRESETS[pagePreset]
        const next = defaultPage(preset.width, preset.height, pageLayout)
        const pages = [...manga.pages]
        pages.splice(pageIndex + 1, 0, next)
        manga = { ...manga, pages }
        markPageDirty()
        pageIndex += 1
        selectedId = next.panels[0]?.id
    }

    function applyLayout(): void {
        if (!page) return
        if (page.panels.length > 0 && !confirm('替换当前页的分格布局？')) return
        const panels = buildLayout(pageLayout, page.width, page.height).map((panel) => ({
            id: newId('panel'),
            ...panel,
            imageHash: null,
            imageX: 0,
            imageY: 0,
            imageScale: 1,
        }))
        patchPage(pageIndex, (current) => ({ ...current, panels }))
        selectedId = panels[0]?.id
        markPageDirty()
    }

    function changePage(delta: number): void {
        if (!manga || manga.pages.length === 0) return
        const next = Math.max(0, Math.min(manga.pages.length - 1, pageIndex + delta))
        if (next === pageIndex) return
        finishVertexEdit()
        finishKnifeSplit()
        finishMergePanels()
        pageIndex = next
        selectedId = manga.pages[next]?.panels[0]?.id
    }

    function removePage(): void {
        if (!manga || !page) return
        if (manga.pages.length <= 1) {
            error = '至少保留一页。'
            return
        }
        if (!confirm(`删除第 ${pageIndex + 1} 页？`)) return
        const pages = manga.pages.filter((item) => item.id !== page.id)
        manga = { ...manga, pages }
        pageIndex = Math.max(0, Math.min(pageIndex, pages.length - 1))
        selectedId = pages[pageIndex]?.panels[0]?.id
        markPageDirty()
    }

    function copyPanel(): void {
        if (!selected) return
        panelClipboard = clonePanel(selected)
    }

    function pastePanel(): void {
        if (!page || !panelClipboard) return
        const copy = clonePanel(panelClipboard)
        copy.x += 24
        copy.y += 24
        patchPage(pageIndex, (current) => ({
            ...current,
            panels: [...current.panels, copy],
        }))
        selectedId = copy.id
        markPageDirty()
    }

    async function handlePaste(event: ClipboardEvent): Promise<void> {
        const target = event.target instanceof HTMLElement ? event.target : null
        if (
            target?.closest('input, textarea, select, [contenteditable="true"]') ||
            cellWorkspacePanelId ||
            linksOpen ||
            stylesOpen
        ) {
            return
        }
        const image = [...(event.clipboardData?.files ?? [])].find((file) =>
            file.type.startsWith('image/'),
        )
        if (image) {
            if (!selected) return
            event.preventDefault()
            await uploadImageToPanel(selected.id, image)
            return
        }
        if (panelClipboard) {
            event.preventDefault()
            pastePanel()
        }
    }

    function handleShortcuts(event: KeyboardEvent): void {
        const target = event.target as HTMLElement | null
        if (
            target?.closest('input, textarea, select, [contenteditable="true"]') ||
            cellWorkspacePanelId ||
            linksOpen ||
            stylesOpen
        ) {
            return
        }
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
            event.preventDefault()
            copyPanel()
        } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
            event.preventDefault()
            if (event.shiftKey) redoPage()
            else undoPage()
        } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'y') {
            event.preventDefault()
            redoPage()
        } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
            event.preventDefault()
            void save()
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
            // In geometry modes PageCanvas owns Delete; never remove the panel.
            if (vertexMode || knifeMode || mergeMode) return
            if (!selected) return
            event.preventDefault()
            removePanel(selected.id)
        } else if (event.key === 'PageDown') {
            event.preventDefault()
            changePage(1)
        } else if (event.key === 'PageUp') {
            event.preventDefault()
            changePage(-1)
        }
    }

    function clonePanel(source: MangaPanel): MangaPanel {
        const layerIds = new Map<string, string>()
        for (const layer of source.layers ?? []) layerIds.set(layer.id, newId('layer'))
        const layers = (source.layers ?? []).map((layer) => ({
            ...structuredClone(layer),
            id: layerIds.get(layer.id)!,
            groupId: layer.groupId ? (layerIds.get(layer.groupId) ?? null) : null,
        }))
        return {
            ...structuredClone(source),
            id: newId('panel'),
            split: undefined,
            layers,
        }
    }

    function duplicatePage(): void {
        if (!manga || !page) return
        const copy: MangaPage = {
            ...structuredClone(page),
            id: newId('page'),
            panels: page.panels.map(clonePanel),
        }
        const pages = [...manga.pages]
        pages.splice(pageIndex + 1, 0, copy)
        manga = { ...manga, pages }
        pageIndex += 1
        selectedId = copy.panels[0]?.id
        markPageDirty()
    }

    function splitPanel(direction: 'horizontal' | 'vertical'): void {
        if (!page || !selected) return
        if (selected.points && selected.points.length >= 3) {
            error = '多边形分格需要刀具切分，暂不支持按比例切分。'
            return
        }
        const gap = 8
        if (direction === 'vertical' && selected.width < 80) {
            error = '分格太窄，无法左右切分。'
            return
        }
        if (direction === 'horizontal' && selected.height < 80) {
            error = '分格太矮，无法上下切分。'
            return
        }
        const first = clonePanel(selected)
        const second = clonePanel(selected)
        if (direction === 'vertical') {
            const usable = selected.width - gap
            const firstWidth = Math.max(40, Math.round(usable * splitRatio))
            const secondWidth = usable - firstWidth
            first.x = selected.x
            first.y = selected.y
            first.width = firstWidth
            first.height = selected.height
            second.x = selected.x + firstWidth + gap
            second.y = selected.y
            second.width = secondWidth
            second.height = selected.height
        } else {
            const usable = selected.height - gap
            const firstHeight = Math.max(40, Math.round(usable * splitRatio))
            const secondHeight = usable - firstHeight
            first.x = selected.x
            first.y = selected.y
            first.width = selected.width
            first.height = firstHeight
            second.x = selected.x
            second.y = selected.y + firstHeight + gap
            second.width = selected.width
            second.height = secondHeight
        }
        patchPage(pageIndex, (current) => {
            const panels: MangaPanel[] = []
            for (const panel of current.panels) {
                if (panel.id === selected.id) {
                    panels.push(first, second)
                } else {
                    panels.push(panel)
                }
            }
            return { ...current, panels }
        })
        selectedId = first.id
        markPageDirty()
    }

    function splitPanelGrid(rows: number, cols: number): void {
        if (!page || !selected) return
        if (selected.points && selected.points.length >= 3) {
            error = '多边形分格需要使用刀具切分。'
            return
        }
        if (selected.imageHash || (selected.layers?.length ?? 0) > 0) {
            error = '分格内已有内容；请先清空，再套用分格模板。'
            return
        }
        if (rows * cols < 2 || rows * cols > 9) return
        const gap = 8
        const usableWidth = selected.width - gap * (cols - 1)
        const usableHeight = selected.height - gap * (rows - 1)
        if (usableWidth < cols * 40 || usableHeight < rows * 40) {
            error = '分格太小，无法套用这个模板。'
            return
        }
        const cellWidth = Math.floor(usableWidth / cols)
        const cellHeight = Math.floor(usableHeight / rows)
        const created: MangaPanel[] = []
        for (let row = 0; row < rows; row += 1) {
            for (let col = 0; col < cols; col += 1) {
                const cell = clonePanel(selected)
                cell.x = selected.x + col * (cellWidth + gap)
                cell.y = selected.y + row * (cellHeight + gap)
                cell.width = col === cols - 1 ? selected.width - col * (cellWidth + gap) : cellWidth
                cell.height = row === rows - 1 ? selected.height - row * (cellHeight + gap) : cellHeight
                cell.imageHash = null
                cell.imageX = 0
                cell.imageY = 0
                cell.imageScale = 1
                cell.points = undefined
                cell.layers = []
                created.push(cell)
            }
        }
        patchPage(pageIndex, (current) => ({
            ...current,
            panels: current.panels.flatMap((panel) =>
                panel.id === selected.id ? created : [panel],
            ),
        }))
        selectedId = created[0]?.id
        markPageDirty()
        error = ''
    }

    function randomSplitPanel(): void {
        if (!page || !selected) return
        if (selected.points && selected.points.length >= 3) {
            error = '多边形分格需要使用刀具切分。'
            return
        }
        if (selected.imageHash || (selected.layers?.length ?? 0) > 0) {
            error = '分格内已有内容；请先清空，再随机切分。'
            return
        }
        const gap = 8
        const minSize = 60
        const target = Math.max(2, Math.min(6, Math.round(randomCutCount)))
        let cells = [
            { x: selected.x, y: selected.y, width: selected.width, height: selected.height },
        ]
        for (let attempt = 0; attempt < 80 && cells.length < target; attempt += 1) {
            const index = cells.reduce(
                (best, cell, cellIndex) =>
                    cell.width * cell.height > cells[best]!.width * cells[best]!.height
                        ? cellIndex
                        : best,
                0,
            )
            const cell = cells[index]!
            const canVertical = cell.width >= minSize * 2 + gap
            const canHorizontal = cell.height >= minSize * 2 + gap
            if (!canVertical && !canHorizontal) break
            const vertical =
                canVertical && (!canHorizontal ? true : cell.width >= cell.height || Math.random() < 0.5)
            const ratio = 0.35 + Math.random() * 0.3
            if (vertical) {
                const firstWidth = Math.round((cell.width - gap) * ratio)
                const secondWidth = cell.width - gap - firstWidth
                if (firstWidth < minSize || secondWidth < minSize) continue
                cells = [
                    ...cells.slice(0, index),
                    { ...cell, width: firstWidth },
                    { ...cell, x: cell.x + firstWidth + gap, width: secondWidth },
                    ...cells.slice(index + 1),
                ]
            } else {
                const firstHeight = Math.round((cell.height - gap) * ratio)
                const secondHeight = cell.height - gap - firstHeight
                if (firstHeight < minSize || secondHeight < minSize) continue
                cells = [
                    ...cells.slice(0, index),
                    { ...cell, height: firstHeight },
                    { ...cell, y: cell.y + firstHeight + gap, height: secondHeight },
                    ...cells.slice(index + 1),
                ]
            }
        }
        if (cells.length < 2) {
            error = '分格太小，无法随机切分。'
            return
        }
        const created = cells.map((cell) => {
            const panel = clonePanel(selected)
            panel.x = cell.x
            panel.y = cell.y
            panel.width = cell.width
            panel.height = cell.height
            panel.points = undefined
            panel.imageHash = null
            panel.imageX = 0
            panel.imageY = 0
            panel.imageScale = 1
            panel.layers = []
            return panel
        })
        patchPage(pageIndex, (current) => ({
            ...current,
            panels: current.panels.flatMap((panel) =>
                panel.id === selected.id ? created : [panel],
            ),
        }))
        selectedId = created[0]?.id
        markPageDirty()
        error = ''
    }

    function duplicatePanel(): void {
        if (!page || !selected) return
        const copy = clonePanel(selected)
        copy.x += 24
        copy.y += 24
        patchPage(pageIndex, (current) => ({
            ...current,
            panels: [...current.panels, copy],
        }))
        selectedId = copy.id
        markPageDirty()
    }

    function addPanel(): void {
        if (!manga || !page) return
        const index = page.panels.length
        const panel: MangaPanel = {
            id: newId('panel'),
            x: 80 + (index % 3) * 40,
            y: 760 + index * 50,
            width: 420,
            height: 320,
            imageHash: null,
            imageX: 0,
            imageY: 0,
            imageScale: 1,
        }
        patchPage(pageIndex, (page) => ({ ...page, panels: [...page.panels, panel] }))
        markPageDirty()
        selectedId = panel.id
    }

    function removePanel(id: string): void {
        patchPage(pageIndex, (page) => {
            const removed = page.panels.find((panel) => panel.id === id)
            return {
                ...page,
                panels: page.panels
                    .filter((panel) => panel.id !== id)
                    .map((panel) =>
                        removed?.split && panel.split?.id === removed.split.id
                            ? { ...panel, split: undefined }
                            : panel,
                    ),
            }
        })
        markPageDirty()
        if (selectedId === id) selectedId = undefined
    }

    async function chooseImage(): Promise<void> {
        if (!current || !selected) return
        fileInput?.click()
    }

    async function uploadImageToPanel(panelId: string, file: File): Promise<void> {
        if (!current) return
        busy = true
        error = ''
        try {
            const response = await api.uploadAsset(current.id, file)
            updatePanel(panelId, {
                imageHash: response.asset.hash,
                imageX: 0,
                imageY: 0,
                imageScale: 1,
            })
            selectedId = panelId
            markPageDirty()
        } catch (cause) {
            error = message(cause)
        } finally {
            busy = false
        }
    }

    async function onFile(event: Event): Promise<void> {
        const file = (event.target as HTMLInputElement).files?.[0]
        if (!file || !current || !selected) return
        await uploadImageToPanel(selected.id, file)
        if (fileInput) fileInput.value = ''
    }

    async function runAutosave(): Promise<void> {
        if (!current || !manga || !pageDirty || pendingDraft || autosavePaused) return
        clearAutosaveTimers()
        if (saveInFlight) {
            autosaveQueued = true
            return
        }
        await saveProject('auto')
    }

    async function saveProject(mode: 'auto' | 'manual'): Promise<void> {
        if (!current || !manga) return
        if (saveInFlight) {
            if (mode === 'auto') {
                autosaveQueued = true
                return
            }
            await saveInFlight
            if (pageDirty && !autosavePaused) await saveProject('manual')
            return
        }
        const project = current
        const snapshot = manga
        const promise = (async () => {
            if (mode === 'auto') autosaving = true
            else saving = true
            try {
                const snapshotFingerprint = await fingerprintDocument(snapshot)
                if (
                    lastSavedFingerprint !== undefined &&
                    snapshotFingerprint === lastSavedFingerprint
                ) {
                    if (current?.id === project.id) {
                        pageDirty = false
                        pendingDraft = undefined
                        clearDraft(project.id)
                        autosaveError = ''
                        conflict = false
                        autosavePaused = false
                        if (mode === 'manual' && !lastSavedAt) lastSavedAt = new Date()
                    }
                    return
                }
                const saved = await api.saveMangaProject(
                    project.id,
                    snapshot,
                    revision,
                    mode === 'auto' ? { autosave: true } : undefined,
                )
                const updated = { ...project, revision: saved.revision }
                projects = projects.map((entry) =>
                    entry.id === project.id ? updated : entry,
                )
                if (current?.id !== project.id) return
                const savedFingerprint = await fingerprintDocument(saved.document)
                lastSavedFingerprint = savedFingerprint
                revision = saved.revision
                current = updated
                lastSavedAt = new Date()
                autosaveError = ''
                autosaveRetryIndex = 0
                conflict = false
                autosavePaused = false
                if (manga === snapshot) {
                    manga = saved.document
                    pageDirty = false
                    pendingDraft = undefined
                    clearDraft(project.id)
                } else {
                    // Edits arrived while the PUT was in flight; keep them dirty.
                    scheduleAutosave()
                }
            } catch (cause) {
                if (current?.id !== project.id) return
                if (cause instanceof ApiError && cause.code === 'PROJECT_CHANGED') {
                    conflict = true
                    autosavePaused = true
                    autosaveError = ''
                } else if (mode === 'manual') {
                    error = message(cause)
                } else {
                    autosaveError = message(cause)
                    scheduleAutosaveRetry()
                }
            } finally {
                if (mode === 'auto') autosaving = false
                else saving = false
            }
        })()
        saveInFlight = promise
        try {
            await promise
        } finally {
            saveInFlight = undefined
            if (autosaveQueued) {
                autosaveQueued = false
                if (pageDirty && !autosavePaused) scheduleAutosave()
            }
        }
    }

    async function save(): Promise<void> {
        if (!current || !manga || saving) return
        clearAutosaveTimers()
        error = ''
        await saveProject('manual')
    }

    async function retryAutosave(): Promise<void> {
        autosaveError = ''
        autosavePaused = false
        conflict = false
        clearAutosaveTimers()
        await runAutosave()
    }

    async function reloadAfterConflict(): Promise<void> {
        if (!current) return
        if (!confirm('重新加载会丢弃当前页面未保存的修改，继续？')) return
        conflict = false
        autosavePaused = false
        await openProject(current)
    }

    async function overwriteAfterConflict(): Promise<void> {
        if (!current) return
        if (!confirm('用当前内容覆盖服务器上的新版本？')) return
        busy = true
        try {
            const latest = await api.getMangaProject(current.id)
            revision = latest.revision
            conflict = false
            autosavePaused = false
            autosaveError = ''
            await saveProject('manual')
        } catch (cause) {
            error = message(cause)
        } finally {
            busy = false
        }
    }

    async function openCellWorkspace(panelId: string): Promise<void> {
        if (busy) return
        selectedId = panelId
        cellWorkspacePanelId = panelId
        if (!CellWorkspaceComponent) {
            try {
                const module = await import('./lib/CellWorkspace.svelte')
                CellWorkspaceComponent = module.default
            } catch (cause) {
                cellWorkspacePanelId = undefined
                error = message(cause)
            }
        }
    }

    async function applyCellWorkspace(
        layers: MangaPanelLayer[],
        raster: { width: number; height: number; fit: 'contain' | 'cover' | 'stretch' },
    ): Promise<void> {
        if (saveInFlight) await saveInFlight
        if (!current || !manga || !cellWorkspacePanelId) return
        const project = current
        const next: MangaDocument = {
            ...manga,
            pages: manga.pages.map((page, index) =>
                index !== pageIndex
                    ? page
                    : {
                          ...page,
                          panels: page.panels.map((panel) =>
                              panel.id === cellWorkspacePanelId
                                  ? {
                                        ...panel,
                                        layers,
                                        rasterWidth: raster.width,
                                        rasterHeight: raster.height,
                                        rasterFit: raster.fit,
                                    }
                                  : panel,
                          ),
                      },
            ),
        }
        const saved = await api.saveMangaProject(project.id, next, revision)
        if (current?.id !== project.id) return
        manga = saved.document
        revision = saved.revision
        pageDirty = false
        pendingDraft = undefined
        clearDraft(project.id)
        lastSavedFingerprint = await fingerprintDocument(saved.document)
        lastSavedAt = new Date()
        conflict = false
        autosavePaused = false
        autosaveError = ''
        autosaveRetryIndex = 0
        const updated = { ...project, revision: saved.revision }
        current = updated
        projects = projects.map((entry) => (entry.id === project.id ? updated : entry))
    }

    function changePanelGeometry(
        panelId: string,
        geometry: { x: number; y: number; width: number; height: number },
    ): void {
        if (!manga || !page) return
        const sourcePanel = page.panels.find((panel) => panel.id === panelId)
        if (!sourcePanel) return
        const pages = manga.pages.map((page, index) =>
            index !== pageIndex
                ? page
                : {
                      ...page,
                      panels: page.panels.map((panel) =>
                          panel.id === panelId
                              ? {
                                    ...panel,
                                    ...geometry,
                                    split: undefined,
                                    points: panel.points
                                        ? scalePanelPoints(
                                              panel.points,
                                              panel.width,
                                              panel.height,
                                              geometry.width,
                                              geometry.height,
                                          )
                                        : undefined,
                                    layers: (panel.layers ?? []).map((layer) => ({
                                        ...layer,
                                        x: (layer.x / Math.max(1, panel.width)) * geometry.width,
                                        y: (layer.y / Math.max(1, panel.height)) * geometry.height,
                                        width:
                                            (layer.width / Math.max(1, panel.width)) *
                                            geometry.width,
                                        height:
                                            (layer.height / Math.max(1, panel.height)) *
                                            geometry.height,
                                    })),
                                }
                              : panel,
                      ),
                  },
        )
        manga = { ...manga, pages }
        markPageDirty()
    }

    function markPageDirty(): void {
        pageDirty = true
    }

    async function renderPage(target: MangaPage, scale = 1): Promise<Blob | undefined> {
        const key = scale.toFixed(4)
        let cache = pageRasterCache.get(target)
        if (!cache) {
            cache = new Map<string, Blob>()
            pageRasterCache.set(target, cache)
        }
        const cached = cache.get(key)
        if (cached) return cached
        const canvas = await renderPageToCanvas(target, { assetUrl: api.assetUrl, scale })
        const blob = await new Promise<Blob | undefined>((resolve) =>
            canvas.toBlob((blob) => resolve(blob ?? undefined), 'image/png'),
        )
        if (blob) cache.set(key, blob)
        return blob
    }

    async function exportPng(): Promise<void> {
        if (!page) return
        const scale = exportDpi / (page.dpi ?? 300)
        const blob = await renderPage(page, scale)
        if (!blob) return
        downloadBlob(blob, `${current?.name ?? 'manga'}.png`)
    }

    function blobToBase64(blob: Blob): Promise<string> {
        return new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result).replace(/^data:[^;]+;base64,/, ''))
            reader.onerror = () => reject(reader.error ?? new Error('could not read page image'))
            reader.readAsDataURL(blob)
        })
    }

    async function copyPageToClipboard(): Promise<void> {
        if (!page || exporting) return
        exporting = true
        error = ''
        try {
            if (!navigator.clipboard?.write || !window.ClipboardItem) {
                throw new Error('当前浏览器不支持页面图片复制到剪贴板。')
            }
            const scale = exportDpi / (page.dpi ?? 300)
            const blob = await renderPage(page, scale)
            if (!blob) throw new Error('页面渲染失败。')
            await navigator.clipboard.write([
                new window.ClipboardItem({ 'image/png': blob }),
            ])
        } catch (cause) {
            error = message(cause)
        } finally {
            exporting = false
        }
    }

    async function exportSvg(): Promise<void> {
        if (!page || exporting) return
        exporting = true
        error = ''
        try {
            const scale = exportDpi / (page.dpi ?? 300)
            const blob = await renderPage(page, scale)
            if (!blob) return
            const base64 = await blobToBase64(blob)
            const width = Math.round(page.width * scale)
            const height = Math.round(page.height * scale)
            const svg =
                `<?xml version="1.0" encoding="UTF-8"?>\n` +
                `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n` +
                `  <image href="data:image/png;base64,${base64}" width="${width}" height="${height}" />\n` +
                `</svg>\n`
            downloadBlob(
                new Blob([svg], { type: 'image/svg+xml' }),
                `${current?.name ?? 'manga'}.svg`,
            )
        } catch (cause) {
            error = message(cause)
        } finally {
            exporting = false
        }
    }

    async function renderPages(
        targets: MangaPage[],
        concurrency = 1,
        onProgress?: (done: number, total: number) => void,
    ): Promise<(Blob | undefined)[]> {
        const results: (Blob | undefined)[] = new Array(targets.length)
        let next = 0
        const worker = async (): Promise<void> => {
            while (true) {
                const index = next
                next += 1
                const target = targets[index]
                if (!target) return
                const scale = exportDpi / (target.dpi ?? 300)
                results[index] = await renderPage(target, scale)
                onProgress?.(results.filter(Boolean).length, targets.length)
            }
        }
        await Promise.all(
            Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()),
        )
        return results
    }

    async function exportCbz(): Promise<void> {
        if (!manga || exporting) return
        exporting = true
        try {
            const files: Record<string, Uint8Array> = {}
            const pageNames: string[] = []
            const blobs = await renderPages(manga.pages, 1, (done, total) => {
                exportProgress = `CBZ ${done}/${total}`
            })
            for (const [index, blob] of blobs.entries()) {
                if (!blob) continue
                const name = `page-${String(index + 1).padStart(3, '0')}.png`
                files[name] = new Uint8Array(await blob.arrayBuffer())
                pageNames.push(name)
            }
            if (pageNames.length === 0) return
            const title = escapeXml(current?.name ?? 'Manga')
            const pagesXml = pageNames
                .map((_, index) => `    <Page Image="${index}" />`)
                .join('\n')
            files['ComicInfo.xml'] = new TextEncoder().encode(
                `<?xml version="1.0" encoding="utf-8"?>\n<ComicInfo>\n  <Title>${title}</Title>\n  <Pages>\n${pagesXml}\n  </Pages>\n</ComicInfo>\n`,
            )
            const zipped = zipSync(files, { level: 6 })
            downloadBlob(
                new Blob([zipped as Uint8Array<ArrayBuffer>], {
                    type: 'application/vnd.comicbook+zip',
                }),
                `${current?.name ?? 'manga'}.cbz`,
            )
        } finally {
            exporting = false
            exportProgress = ''
        }
    }

    interface PdfWorkerPage {
        bytes: ArrayBuffer
        width: number
        height: number
    }

    function buildPdfInWorker(
        pages: PdfWorkerPage[],
        bleed: number,
        title: string,
    ): Promise<Uint8Array> {
        return new Promise((resolve, reject) => {
            const worker = new Worker(new URL('./lib/pdf.worker.ts', import.meta.url), {
                type: 'module',
            })
            worker.onmessage = (event: MessageEvent<
                | { type: 'progress'; done: number; total: number }
                | { type: 'done'; bytes: ArrayBuffer }
                | { type: 'error'; message: string }
            >) => {
                const message = event.data
                if (message.type === 'progress') {
                    exportProgress = `PDF ${message.done}/${message.total}`
                } else if (message.type === 'done') {
                    worker.terminate()
                    resolve(new Uint8Array(message.bytes))
                } else {
                    worker.terminate()
                    reject(new Error(message.message))
                }
            }
            worker.onerror = (event) => {
                worker.terminate()
                reject(new Error(event.message))
            }
            worker.postMessage(
                { type: 'render', pages, bleed, title },
                pages.map((page) => page.bytes),
            )
        })
    }

    async function exportPdf(): Promise<void> {
        if (!manga || exporting) return
        exporting = true
        try {
            const bleed = (pdfBleed / 25.4) * 72
            const blobs = await renderPages(manga.pages, 2, (done, total) => {
                exportProgress = `PDF 渲染 ${done}/${total}`
            })
            const pages: PdfWorkerPage[] = []
            for (const [index, blob] of blobs.entries()) {
                const target = manga.pages[index]
                if (!blob || !target) continue
                pages.push({
                    bytes: await blob.arrayBuffer(),
                    // Physical point size is based on the page's base DPI, not the export DPI.
                    width: (target.width / (target.dpi ?? 300)) * 72,
                    height: (target.height / (target.dpi ?? 300)) * 72,
                })
            }
            if (pages.length === 0) return
            exportProgress = 'PDF 组装中…'
            const bytes = await buildPdfInWorker(
                pages,
                bleed,
                current?.name ?? 'Manga',
            )
            downloadBlob(
                new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }),
                `${current?.name ?? 'manga'}.pdf`,
            )
        } finally {
            exporting = false
            exportProgress = ''
        }
    }

    function escapeXml(value: string): string {
        return value
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&apos;')
    }

    function downloadBlob(blob: Blob, name: string): void {
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = name
        link.click()
        URL.revokeObjectURL(url)
    }

</script>

<svelte:head>
    <title>{current ? `${current.name} — Manga` : 'GenCanvas — Manga'}</title>
</svelte:head>

<div class="flex h-full min-h-0 bg-[#f6f6f8] text-[#1c1b22]">
    <aside class="flex w-64 shrink-0 flex-col border-r border-[#e2e2e8] bg-white">
        <div class="flex items-center justify-between border-b border-[#e2e2e8] p-3">
            <div>
                <div class="text-sm font-semibold">GenCanvas</div>
                <div class="text-[11px] text-[#6b6375]">Manga · M2 Studio</div>
            </div>
            <button
                class="rounded-md border border-[#e2e2e8] bg-[#f0f0f4] px-2 py-1 text-xs"
                onclick={create}
                disabled={busy}
            >+ 新建</button>
        </div>

        <div class="min-h-0 flex-1 overflow-auto p-2">
            <div class="px-1 pb-2 text-[10px] uppercase tracking-wider text-[#6b6375]">项目</div>
            <ul class="space-y-1">
                {#each projects as project (project.id)}
                    <li>
                        <button
                            class={`w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-[#f0f0f4] ${
                                current?.id === project.id ? 'bg-[#ece6ff] text-[#5b21b6]' : ''
                            }`}
                            onclick={() => openProject(project)}
                        >{project.name}</button>
                    </li>
                {/each}
            </ul>

            {#if manga}
                <div class="mt-4 px-1 pb-2 text-[10px] uppercase tracking-wider text-[#6b6375]">页面</div>
                <div class="space-y-1">
                    {#each manga.pages as item, index (item.id)}
                        <button
                            class={`flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-xs hover:bg-[#f0f0f4] ${
                                index === pageIndex ? 'bg-[#ece6ff] text-[#5b21b6]' : ''
                            } ${draggingPageId === item.id ? 'opacity-40' : ''} ${
                                pageDropId === item.id ? 'ring-2 ring-[#a78bfa]' : ''
                            }`}
                            draggable="true"
                            ondragstart={(event) => {
                                draggingPageId = item.id
                                if (event.dataTransfer) {
                                    event.dataTransfer.effectAllowed = 'move'
                                    event.dataTransfer.setData('text/plain', item.id)
                                }
                            }}
                            ondragover={(event) => {
                                if (!draggingPageId || draggingPageId === item.id) return
                                pageDropId = item.id
                                event.preventDefault()
                            }}
                            ondrop={(event) => {
                                event.preventDefault()
                                if (draggingPageId) reorderPages(draggingPageId, item.id)
                                draggingPageId = undefined
                                pageDropId = undefined
                            }}
                            ondragend={() => {
                                draggingPageId = undefined
                                pageDropId = undefined
                            }}
                            onclick={() => {
                                pageIndex = index
                                selectedId = item.panels[0]?.id
                            }}
                        >
                            <span class="flex h-12 w-9 shrink-0 items-center justify-center overflow-hidden rounded border border-[#e2e2e8] bg-[#f8f8fa]">
                                {#if thumbs[item.id]}
                                    <img
                                        src={thumbs[item.id]}
                                        alt={`第 ${index + 1} 页缩略图`}
                                        class="h-full w-full object-cover"
                                        draggable="false"
                                    />
                                {:else}
                                    <span class="text-[9px] text-[#9b95a6]">…</span>
                                {/if}
                            </span>
                            <span class="min-w-0">
                                <span class="block">第 {index + 1} 页</span>
                                <span class="text-[#6b6375]">{item.panels.length} 格</span>
                            </span>
                        </button>
                    {/each}
                    <select
                        class="w-full rounded-md border border-[#e2e2e8] bg-white px-2 py-1.5 text-xs"
                        bind:value={pagePreset}
                        aria-label="新页面尺寸"
                    >
                        {#each Object.entries(PAGE_PRESETS) as [key, preset] (key)}
                            <option value={key}>{preset.label}</option>
                        {/each}
                    </select>
                    <select
                        class="w-full rounded-md border border-[#e2e2e8] bg-white px-2 py-1.5 text-xs"
                        bind:value={pageLayout}
                        aria-label="页面布局"
                    >
                        {#each Object.entries(PAGE_LAYOUTS) as [key, layout] (key)}
                            <option value={key}>{layout.label}</option>
                        {/each}
                    </select>
                    <button
                        class="w-full rounded-md border border-dashed border-[#d8d8e2] px-2 py-1.5 text-xs text-[#6b6375]"
                        onclick={addPage}
                    >+ 添加页面</button>
                    <button
                        class="w-full rounded-md border border-[#e2e2e8] px-2 py-1.5 text-xs text-[#6b6375]"
                        onclick={applyLayout}
                    >套用到当前页</button>
                    {#if page}
                        <div class="grid grid-cols-2 gap-1 pt-1">
                            <label class="text-[10px] text-[#6b6375]">宽
                                <input
                                    class="w-full rounded border border-[#e2e2e8] bg-white px-1 py-0.5 text-xs"
                                    type="number"
                                    value={page.width}
                                    onchange={(event) => updatePageSize(Number((event.target as HTMLInputElement).value), page?.height ?? 1800)}
                                />
                            </label>
                            <label class="text-[10px] text-[#6b6375]">高
                                <input
                                    class="w-full rounded border border-[#e2e2e8] bg-white px-1 py-0.5 text-xs"
                                    type="number"
                                    value={page.height}
                                    onchange={(event) => updatePageSize(page?.width ?? 1200, Number((event.target as HTMLInputElement).value))}
                                />
                            </label>
                            <label class="text-[10px] text-[#6b6375]">页面 DPI
                                <input
                                    class="w-full rounded border border-[#e2e2e8] bg-white px-1 py-0.5 text-xs"
                                    type="number"
                                    min="36"
                                    max="1200"
                                    value={page.dpi ?? 300}
                                    onchange={(event) => updatePageDpi(Number((event.target as HTMLInputElement).value))}
                                />
                            </label>
                            <div class="text-[9px] leading-relaxed text-[#6b6375]">
                                物理尺寸 {((page.width / (page.dpi ?? 300)) * 25.4).toFixed(1)} ×
                                {((page.height / (page.dpi ?? 300)) * 25.4).toFixed(1)} mm
                            </div>
                        </div>
                    {/if}
                </div>
            {/if}
        </div>
    </aside>

    <main class="flex min-w-0 flex-1 flex-col">
        <header class="flex flex-wrap items-center gap-2 border-b border-[#e2e2e8] bg-white px-3 py-2">
            <div
                class="mr-auto text-sm font-semibold"
                data-save-state={saveState}
                data-project-id={current?.id ?? ''}
            >
                {current ? current.name : '选择一个漫画项目'}
                {#if current}<span class="ml-2 text-[11px] font-normal text-[#6b6375]">r{revision}</span>{/if}
                {#if saving || autosaving}
                    <span class="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-normal text-sky-800">保存中…</span>
                {:else if pageDirty}
                    <span class="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-normal text-amber-800">未保存</span>
                {:else if lastSavedAt}
                    <span class="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-normal text-emerald-800">已保存 {savedTime(lastSavedAt)}</span>
                {/if}
            </div>
            <button class={`toolbar ${pageZoom === 'fit' ? 'primary' : ''}`} onclick={() => (pageZoom = 'fit')}>适应</button>
            <button class={`toolbar ${pageZoom === 'actual' ? 'primary' : ''}`} onclick={() => (pageZoom = 'actual')}>100%</button>
            <button class="toolbar" onclick={addPanel} disabled={!manga}>+ 分格</button>
            <button class="toolbar" onclick={duplicatePage} disabled={!manga}>复制页</button>
            <button class="toolbar text-red-700" onclick={removePage} disabled={!manga}>删除页</button>
            <button class="toolbar" onclick={undoPage} disabled={!canUndoPage}>↶ 页</button>
            <button class="toolbar" onclick={redoPage} disabled={!canRedoPage}>↷ 页</button>
            <button class="toolbar" onclick={() => (linksOpen = true)} disabled={!current}>关联 Atlas</button>
            <button class="toolbar" onclick={() => (stylesOpen = true)}>Styles</button>
            <button class="toolbar" onclick={() => (storageOpen = true)}>存储</button>
            <button class="toolbar text-red-700" onclick={() => void deleteCurrentProject()} disabled={!current || busy}>删除项目</button>
            <button class="toolbar" onclick={() => selected && openCellWorkspace(selected.id)} disabled={!selected || busy || vertexMode || knifeMode || mergeMode}>编辑分格</button>
            {#if vertexMode}
                <button class="toolbar primary" onclick={finishVertexEdit}>完成顶点</button>
                <button class="toolbar" onclick={cancelVertexEdit}>取消顶点</button>
            {:else if knifeMode}
                <button class="toolbar primary" onclick={cancelKnifeSplit}>取消切分</button>
            {:else if mergeMode}
                <button class="toolbar primary" onclick={finishMergePanels}>取消合并</button>
            {:else}
                <button class="toolbar" onclick={startVertexEdit} disabled={!selected || busy}>顶点编辑</button>
                <button class="toolbar" onclick={startKnifeSplit} disabled={!selected || busy}>刀具切分</button>
                <button class="toolbar" onclick={startMergePanels} disabled={!selected || busy}>合并分格</button>
            {/if}
            <button class="toolbar" onclick={chooseImage} disabled={!selected}>上传图片</button>
            <button class="toolbar" onclick={exportPng} disabled={!manga || exporting}>导出 PNG</button>
            <button class="toolbar" onclick={copyPageToClipboard} disabled={!page || exporting}>复制图像</button>
            <button class="toolbar" onclick={exportSvg} disabled={!page || exporting}>导出 SVG</button>
            <button class="toolbar" onclick={exportCbz} disabled={!manga || exporting}>{exporting ? (exportProgress || '导出中…') : '导出 CBZ'}</button>
            <label class="toolbar flex items-center gap-1">导出 DPI
                <select bind:value={exportDpi} aria-label="导出 DPI">
                    <option value={72}>72</option>
                    <option value={150}>150</option>
                    <option value={300}>300</option>
                    <option value={600}>600</option>
                </select>
            </label>
            <label class="toolbar flex items-center gap-1">Bleed
                <input class="w-10" type="number" min="0" max="20" bind:value={pdfBleed} aria-label="PDF bleed mm" />mm
            </label>
            <button class="toolbar" onclick={exportPdf} disabled={!manga || exporting}>{exporting ? (exportProgress || '导出中…') : '导出 PDF'}</button>
            <button
                class="rounded-md bg-[#7c3aed] px-3 py-1.5 text-xs text-white disabled:opacity-50"
                onclick={save}
                disabled={!manga || saving}
            >{saving ? '保存中…' : '保存'}</button>
            <input
                bind:this={fileInput}
                class="hidden"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onchange={onFile}
            />
        </header>

        {#if error}
            <div class="border-b border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
        {/if}

        {#if conflict}
            <div class="flex flex-wrap items-center gap-2 border-b border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                <span class="mr-auto">项目已在别处更新，自动保存已暂停。请选择重新加载或以当前内容覆盖。</span>
                <button class="toolbar" onclick={reloadAfterConflict}>重新加载</button>
                <button class="toolbar" onclick={overwriteAfterConflict}>覆盖保存</button>
            </div>
        {:else if autosaveError}
            <div class="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <span class="mr-auto">自动保存失败：{autosaveError}</span>
                <button class="toolbar" onclick={retryAutosave}>重试</button>
            </div>
        {/if}

        {#if pendingDraft}
            <div class="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <span class="mr-auto">
                    发现未保存草稿 · {new Date(pendingDraft.savedAt).toLocaleString()}
                </span>
                <button class="toolbar" onclick={restoreDraft}>恢复草稿</button>
                <button class="toolbar" onclick={discardDraft}>丢弃草稿</button>
            </div>
        {/if}

        <div class="flex min-h-0 flex-1">
            <div class="min-w-0 flex-1 overflow-auto bg-[#e9e9ef] p-6">
                {#if page}
                    {#key page.id}
                        <PageCanvas
                            {page}
                            {api}
                            selectedId={selectedId}
                            zoomMode={pageZoom}
                            {vertexMode}
                            {knifeMode}
                            onselect={selectPanel}
                            onopen={openCellWorkspace}
                            onchange={changePanelGeometry}
                            onpoints={updatePanelPoints}
                            onvertexcancel={cancelVertexEdit}
                            onvertexerror={(message) => (error = message)}
                            onknife={applyKnifeSplit}
                            onknifecancel={cancelKnifeSplit}
                            onknifeerror={(message) => (error = message)}
                            onfile={(panelId, file) => void uploadImageToPanel(panelId, file)}
                        />
                    {/key}
                {:else}
                    <div class="flex h-full items-center justify-center text-center text-sm text-[#6b6375]">
                        <div>
                            <h1 class="text-2xl font-semibold text-[#1c1b22]">Manga</h1>
                            <p class="mt-2 max-w-sm">新建或选择一个漫画项目，然后添加页面和分格。</p>
                            <button class="mt-4 rounded-md bg-[#7c3aed] px-4 py-2 text-xs text-white" onclick={create}>
                                + 新建漫画项目
                            </button>
                        </div>
                    </div>
                {/if}
            </div>

            {#if selected}
                <aside class="w-60 shrink-0 overflow-auto border-l border-[#e2e2e8] bg-white p-3 text-xs">
                    <div class="mb-2 font-semibold">分格</div>
                    <label class="field">
                        图片缩放
                        <input
                            type="range"
                            min="0.5"
                            max="3"
                            step="0.05"
                            value={selected.imageScale}
                            oninput={(event) =>
                                updatePanel(selected.id, {
                                    imageScale: Number((event.target as HTMLInputElement).value),
                                })}
                        />
                    </label>
                    <label class="field">
                        旋转 {Math.round(selected.imageRotation ?? 0)}°
                        <input
                            type="range"
                            min="-180"
                            max="180"
                            step="1"
                            value={selected.imageRotation ?? 0}
                            oninput={(event) =>
                                updatePanel(selected.id, {
                                    imageRotation: Number(
                                        (event.target as HTMLInputElement).value,
                                    ),
                                })}
                        />
                    </label>
                    <div class="mb-2 flex gap-2">
                        <button
                            class="toolbar"
                            onclick={() =>
                                updatePanel(selected.id, { imageFlipX: !(selected.imageFlipX ?? false) })}
                        >水平翻转</button>
                        <button
                            class="toolbar"
                            onclick={() =>
                                updatePanel(selected.id, { imageFlipY: !(selected.imageFlipY ?? false) })}
                        >垂直翻转</button>
                    </div>
                    <label class="field">
                        滤镜
                        <select
                            value={selected.imageFilter ?? 'none'}
                            onchange={(event) =>
                                updatePanel(selected.id, {
                                    imageFilter: (event.target as HTMLSelectElement)
                                        .value as MangaPanel['imageFilter'],
                                })}
                        >
                            <option value="none">无</option>
                            <option value="mono">单色</option>
                            <option value="mono-soft">柔和单色</option>
                            <option value="mono-hard">强对比单色</option>
                            <option value="ink">墨线</option>
                            <option value="noir">黑色电影</option>
                            <option value="sepia">棕褐</option>
                            <option value="warm">暖色</option>
                            <option value="cool">冷色</option>
                            <option value="high-contrast">高对比</option>
                            <option value="soft">柔和</option>
                            <option value="threshold">阈值</option>
                            <option value="posterize">海报化</option>
                            <option value="invert">反色</option>
                            <option value="duotone">双色调</option>
                        </select>
                    </label>
                    <div class="mb-1 text-[10px] text-[#6b6375]">裁剪（%）</div>
                    <div class="grid grid-cols-4 gap-1">
                        <label class="field">X
                            <input
                                type="number"
                                min="0"
                                max="99"
                                value={Math.round((selected.imageCropX ?? 0) * 100)}
                                onchange={(event) => updateCrop({ imageCropX: Number((event.target as HTMLInputElement).value) / 100 })}
                            />
                        </label>
                        <label class="field">Y
                            <input
                                type="number"
                                min="0"
                                max="99"
                                value={Math.round((selected.imageCropY ?? 0) * 100)}
                                onchange={(event) => updateCrop({ imageCropY: Number((event.target as HTMLInputElement).value) / 100 })}
                            />
                        </label>
                        <label class="field">宽
                            <input
                                type="number"
                                min="1"
                                max="100"
                                value={Math.round((selected.imageCropWidth ?? 1) * 100)}
                                onchange={(event) => updateCrop({ imageCropWidth: Number((event.target as HTMLInputElement).value) / 100 })}
                            />
                        </label>
                        <label class="field">高
                            <input
                                type="number"
                                min="1"
                                max="100"
                                value={Math.round((selected.imageCropHeight ?? 1) * 100)}
                                onchange={(event) => updateCrop({ imageCropHeight: Number((event.target as HTMLInputElement).value) / 100 })}
                            />
                        </label>
                    </div>
                    <div class="grid grid-cols-2 gap-2">
                        <label class="field">X<input type="number" value={selected.x} onchange={(event) => updatePanel(selected.id, { x: Number((event.target as HTMLInputElement).value) })} /></label>
                        <label class="field">Y<input type="number" value={selected.y} onchange={(event) => updatePanel(selected.id, { y: Number((event.target as HTMLInputElement).value) })} /></label>
                        <label class="field">宽<input type="number" disabled={vertexMode || knifeMode} value={Math.round(selected.width)} onchange={(event) => resizePanel(selected.id, Math.max(40, Number((event.target as HTMLInputElement).value)), selected.height)} /></label>
                        <label class="field">高<input type="number" disabled={vertexMode || knifeMode} value={Math.round(selected.height)} onchange={(event) => resizePanel(selected.id, selected.width, Math.max(40, Number((event.target as HTMLInputElement).value)))} /></label>
                    </div>
                    <label class="field">
                        切分比例 {Math.round(splitRatio * 100)}%
                        <input
                            type="range"
                            min="0.2"
                            max="0.8"
                            step="0.05"
                            value={splitRatio}
                            oninput={(event) =>
                                (splitRatio = Number((event.target as HTMLInputElement).value))}
                        />
                    </label>
                    <div class="mb-1 mt-3 text-[10px] text-[#6b6375]">分格模板（仅空白分格）</div>
                    <div class="grid grid-cols-4 gap-1">
                        <button class="toolbar" onclick={() => splitPanelGrid(1, 2)}>1×2</button>
                        <button class="toolbar" onclick={() => splitPanelGrid(2, 1)}>2×1</button>
                        <button class="toolbar" onclick={() => splitPanelGrid(2, 2)}>2×2</button>
                        <button class="toolbar" onclick={() => splitPanelGrid(3, 3)}>3×3</button>
                    </div>
                    <div class="mt-2 flex items-center gap-1">
                        <select
                            class="min-w-0 flex-1 rounded border border-[#e2e2e8] bg-white px-1 py-0.5 text-[10px]"
                            bind:value={randomCutCount}
                            aria-label="随机切分数量"
                        >
                            {#each [2, 3, 4, 5, 6] as count (count)}
                                <option value={count}>{count} 格</option>
                            {/each}
                        </select>
                        <button class="toolbar" onclick={randomSplitPanel}>随机切分</button>
                    </div>
                    <div class="mt-3 grid grid-cols-2 gap-2">
                        <button class="toolbar" onclick={() => updatePanel(selected.id, { imageX: 0, imageY: 0, imageScale: 1, imageRotation: 0, imageFlipX: false, imageFlipY: false, imageCropX: 0, imageCropY: 0, imageCropWidth: 1, imageCropHeight: 1, imageFilter: 'none' })}>重置图片</button>
                        <button class="toolbar text-red-700" onclick={() => removePanel(selected.id)}>删除分格</button>
                        <button class="toolbar" onclick={duplicatePanel}>复制分格</button>
                        <button class="toolbar" onclick={pastePanel} disabled={!panelClipboard}>粘贴分格</button>
                        <button class="toolbar" onclick={() => splitPanel('vertical')} disabled={vertexMode || knifeMode}>左右切分</button>
                        <button class="toolbar" onclick={() => splitPanel('horizontal')} disabled={vertexMode || knifeMode}>上下切分</button>
                        <button class="toolbar" onclick={() => (selectedId = undefined)}>取消选择</button>
                    </div>
                    <p class="mt-4 leading-relaxed text-[#6b6375]">
                        {#if vertexMode}
                            拖动橙色顶点移动；拖动蓝色中点新增顶点；点击顶点后按 Delete 删除；Esc 取消本次顶点编辑；完成后点「完成顶点」。
                        {:else if knifeMode}
                            在选中分格上拖出一条直线进行切分；线不能穿过顶点，且必须恰好穿过轮廓两次；Esc 取消切分。
                        {:else}
                            拖动分格移动；拖动紫色手柄改大小；拖动图片平移；上传图片后可用滑块缩放。切分后的两半是独立分格，互不联动。使用「顶点编辑」改轮廓（顶点可以拖出当前分格，包围盒会自动扩展），或用「刀具切分」直线切分。
                        {/if}
                    </p>
                </aside>
            {/if}
        </div>
    </main>
    {#if linksOpen && current}
        <ProjectLinksPanel project={current} {api} onclose={() => (linksOpen = false)} />
    {/if}

    {#if stylesOpen}
        <div
            class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label="Manga Styles"
            tabindex="-1"
            onclick={() => (stylesOpen = false)}
            onkeydown={(event) => {
                if (event.key === 'Escape') stylesOpen = false
            }}
        >
            <div
                class="relative h-[88vh] w-[min(1000px,96vw)] overflow-hidden rounded-xl border border-[#e2e2e8] bg-white shadow-2xl"
                onclick={(event) => event.stopPropagation()}
                role="presentation"
            >
                <button
                    class="absolute right-3 top-3 z-10 rounded border border-[#e2e2e8] bg-white px-2 py-1 text-xs"
                    onclick={() => (stylesOpen = false)}
                >关闭</button>
                <StylesView {api} onopen={openAtlasNode} />
            </div>
        </div>
    {/if}

    {#if cellWorkspacePanel && current && CellWorkspaceComponent}
        <CellWorkspaceComponent
            projectId={current.id}
            panel={cellWorkspacePanel}
            {api}
            pageWidth={page?.width}
            pageHeight={page?.height}
            onapply={applyCellWorkspace}
            onclose={() => (cellWorkspacePanelId = undefined)}
        />
    {/if}

    {#if storageOpen}
        <StorageView {api} onclose={() => (storageOpen = false)} />
    {/if}
</div>

<style>
    .toolbar {
        border: 1px solid #e2e2e8;
        border-radius: 6px;
        background: #f0f0f4;
        padding: 5px 8px;
        font-size: 11px;
        cursor: pointer;
    }

    .toolbar:disabled {
        opacity: 0.45;
        cursor: default;
    }

    .field {
        display: flex;
        flex-direction: column;
        gap: 3px;
        margin-bottom: 7px;
        color: #6b6375;
    }

    .field input[type='number'],
    .field input[type='range'] {
        width: 100%;
        border: 1px solid #e2e2e8;
        border-radius: 5px;
        padding: 3px 5px;
        background: #f8f8fa;
    }
</style>
