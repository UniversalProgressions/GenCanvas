<script lang="ts">
    import { onDestroy, onMount } from 'svelte'
    import {
        effectiveLayerOpacity,
        layerVisible,
        type MangaDocument,
        type MangaPage,
        type MangaPanel,
        type MangaPanelLayer,
        type ProjectSummary,
    } from '@sdtoolbox/shared'
    import { createClient, ApiError } from '@sdtoolbox/web-common'
    import PanelStudio from './lib/PanelStudio.svelte'
    import { zipSync } from 'fflate'
    import { PDFDocument } from 'pdf-lib'
    import PageCanvas from './lib/PageCanvas.svelte'
    import ProjectLinksPanel from './lib/ProjectLinksPanel.svelte'
    import StylesView from '@sdtoolbox/web-common/styles'

    const api = createClient()

    let projects = $state<ProjectSummary[]>([])
    let current = $state<ProjectSummary>()
    let manga = $state.raw<MangaDocument>()
    let revision = $state(0)
    let pageIndex = $state(0)
    let selectedId = $state<string>()
    let studioPanelId = $state<string>()
    let linksOpen = $state(false)
    let stylesOpen = $state(false)
    let busy = $state(false)
    let saving = $state(false)
    let exporting = $state(false)
    let pdfDpi = $state(150)
    let pdfBleed = $state(0)
    let error = $state('')
    let pageDirty = $state(false)
    let fileInput = $state<HTMLInputElement>()
    const page = $derived(manga?.pages[pageIndex])
    const selected = $derived(page?.panels.find((panel) => panel.id === selectedId))
    const studioPanel = $derived(page?.panels.find((panel) => panel.id === studioPanelId))

    onMount(() => {
        void load()
        window.addEventListener('beforeunload', beforeUnload)
    })

    onDestroy(() => {
        window.removeEventListener('beforeunload', beforeUnload)
    })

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

    function newId(prefix: string): string {
        return `${prefix}-${crypto.randomUUID()}`
    }

    function defaultPage(): MangaPage {
        return {
            id: newId('page'),
            width: 1200,
            height: 1800,
            background: '#ffffff',
            panels: [
                {
                    id: newId('panel'),
                    x: 80,
                    y: 90,
                    width: 1040,
                    height: 620,
                    imageHash: null,
                    imageX: 0,
                    imageY: 0,
                    imageScale: 1,
                },
            ],
        }
    }

    async function create(): Promise<void> {
        const name = prompt('漫画项目名称 / Manga project name', 'Untitled Manga')
        if (name === null || name.trim().length === 0) return
        busy = true
        error = ''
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
            current = updated
            manga = saved.document
            revision = saved.revision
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
        try {
            const opened = await api.getMangaProject(project.id)
            current = project
            manga = opened.document
            revision = opened.revision
            pageDirty = false
            pageIndex = 0
            selectedId = opened.document.pages[0]?.panels[0]?.id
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

    function addPage(): void {
        if (!manga) return
        const next = defaultPage()
        manga = { ...manga, pages: [...manga.pages, next] }
        markPageDirty()
        pageIndex = manga.pages.length - 1
        selectedId = next.panels[0]?.id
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
        patchPage(pageIndex, (page) => ({
            ...page,
            panels: page.panels.filter((panel) => panel.id !== id),
        }))
        markPageDirty()
        if (selectedId === id) selectedId = undefined
    }

    async function chooseImage(): Promise<void> {
        if (!current || !selected) return
        fileInput?.click()
    }

    async function onFile(event: Event): Promise<void> {
        const file = (event.target as HTMLInputElement).files?.[0]
        if (!file || !current || !selected) return
        busy = true
        error = ''
        try {
            const response = await api.uploadAsset(current.id, file)
            updatePanel(selected.id, {
                imageHash: response.asset.hash,
                imageX: 0,
                imageY: 0,
                imageScale: 1,
            })
            markPageDirty()
        } catch (cause) {
            error = message(cause)
        } finally {
            busy = false
            if (fileInput) fileInput.value = ''
        }
    }

    async function save(): Promise<void> {
        if (!current || !manga || saving) return
        saving = true
        error = ''
        try {
            const saved = await api.saveMangaProject(current.id, manga, revision)
            manga = saved.document
            revision = saved.revision
            pageDirty = false
            current = { ...current, revision: saved.revision }
            projects = projects.map((project) =>
                project.id === current!.id ? current! : project,
            )
        } catch (cause) {
            error = message(cause)
        } finally {
            saving = false
        }
    }

    function openStudio(panelId: string): void {
        if (busy) return
        selectedId = panelId
        studioPanelId = panelId
    }

    async function applyStudio(layers: MangaPanelLayer[]): Promise<void> {
        if (!current || !manga || !studioPanelId) return
        const next: MangaDocument = {
            ...manga,
            pages: manga.pages.map((page, index) =>
                index !== pageIndex
                    ? page
                    : {
                          ...page,
                          panels: page.panels.map((panel) =>
                              panel.id === studioPanelId ? { ...panel, layers } : panel,
                          ),
                      },
            ),
        }
        const saved = await api.saveMangaProject(current.id, next, revision)
        manga = saved.document
        revision = saved.revision
        pageDirty = false
        current = { ...current, revision: saved.revision }
        projects = projects.map((project) =>
            project.id === current!.id ? current! : project,
        )
    }

    function changePanelGeometry(
        panelId: string,
        geometry: { x: number; y: number; width: number; height: number },
    ): void {
        if (!manga || !page) return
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

    async function drawLayerLocal(
        context: CanvasRenderingContext2D,
        layer: MangaPanelLayer,
    ): Promise<void> {
        if (layer.kind === 'group' || layer.kind === 'reference') return
        context.save()
        context.globalAlpha = layer.opacity
        context.globalCompositeOperation = layer.blendMode ?? 'source-over'
        if ((layer.kind === 'paint' || layer.kind === 'model') && layer.assetHash) {
            const image = await loadLayerImage(layer)
            if (image) {
                context.drawImage(image, layer.x, layer.y, layer.width, layer.height)
            }
        } else if (layer.kind === 'text' || layer.kind === 'bubble') {
            if (layer.maskHash) {
                await drawMaskedTextLayer(context, layer, layer.x, layer.y)
            } else {
                if (layer.kind === 'bubble') {
                    context.fillStyle = layer.background ?? '#ffffff'
                    context.strokeStyle = layer.borderColor ?? '#111111'
                    context.lineWidth = layer.borderWidth ?? 2
                    const radius = layer.cornerRadius ?? 24
                    context.beginPath()
                    context.roundRect(layer.x, layer.y, layer.width, layer.height, radius)
                    context.fill()
                    context.stroke()
                    context.beginPath()
                    const tailX = layer.x + layer.width * 0.3 + (layer.tailX ?? 0)
                    const tailY = layer.y + layer.height + (layer.tailY ?? 28)
                    context.moveTo(tailX, layer.y + layer.height)
                    context.lineTo(tailX + layer.width * 0.08, tailY)
                    context.lineTo(tailX + layer.width * 0.18, layer.y + layer.height)
                    context.closePath()
                    context.fill()
                    context.stroke()
                }
                drawLayerText(context, layer, layer.x, layer.y)
            }
        }
        context.restore()
    }

    async function applyCanvasMask(
        canvas: HTMLCanvasElement,
        maskHash: string,
        feather = 0,
    ): Promise<void> {
        const context = canvas.getContext('2d')
        if (!context) return
        const mask = await loadImage(api.assetUrl(maskHash))
        if (!mask) return
        context.globalCompositeOperation = 'destination-in'
        if (feather > 0) context.filter = `blur(${feather}px)`
        context.drawImage(mask, 0, 0, canvas.width, canvas.height)
        context.filter = 'none'
        context.globalCompositeOperation = 'source-over'
    }

    async function drawLayerTree(
        context: CanvasRenderingContext2D,
        layers: MangaPanelLayer[],
        parentId: string | null,
    ): Promise<void> {
        for (const layer of layers) {
            if ((layer.groupId ?? null) !== parentId) continue
            if (layer.kind === 'group') {
                if (!layer.visible) continue
                const canvas = document.createElement('canvas')
                canvas.width = context.canvas.width
                canvas.height = context.canvas.height
                const groupContext = canvas.getContext('2d')
                if (!groupContext) continue
                await drawLayerTree(groupContext, layers, layer.id)
                if (layer.maskHash) {
                    await applyCanvasMask(canvas, layer.maskHash, layer.maskFeather ?? 0)
                }
                context.save()
                context.globalAlpha = layer.opacity
                context.globalCompositeOperation = layer.blendMode ?? 'source-over'
                context.drawImage(canvas, 0, 0)
                context.restore()
            } else if (layer.visible) {
                await drawLayerLocal(context, layer)
            }
        }
    }

    async function renderPanel(panel: MangaPanel): Promise<HTMLCanvasElement> {
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(panel.width))
        canvas.height = Math.max(1, Math.round(panel.height))
        const context = canvas.getContext('2d')
        if (!context) return canvas
        if (panel.imageHash) {
            const image = await loadImage(api.assetUrl(panel.imageHash))
            if (image) {
                const scale =
                    Math.max(panel.width / image.width, panel.height / image.height) *
                    panel.imageScale
                const width = image.width * scale
                const height = image.height * scale
                context.drawImage(
                    image,
                    panel.width / 2 + panel.imageX - width / 2,
                    panel.height / 2 + panel.imageY - height / 2,
                    width,
                    height,
                )
            }
        }
        await drawLayerTree(context, panel.layers ?? [], null)
        return canvas
    }

    async function renderPage(target: MangaPage): Promise<Blob | undefined> {
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(target.width)
        canvas.height = Math.round(target.height)
        const context = canvas.getContext('2d')
        if (!context) return undefined
        context.fillStyle = target.background
        context.fillRect(0, 0, canvas.width, canvas.height)

        for (const panel of target.panels) {
            const panelCanvas = await renderPanel(panel)
            context.drawImage(panelCanvas, panel.x, panel.y)
            context.strokeStyle = '#1c1b22'
            context.lineWidth = 4
            context.strokeRect(panel.x, panel.y, panel.width, panel.height)
        }

        return new Promise<Blob | undefined>((resolve) =>
            canvas.toBlob((blob) => resolve(blob ?? undefined), 'image/png'),
        )
    }

    async function exportPng(): Promise<void> {
        if (!page) return
        const blob = await renderPage(page)
        if (!blob) return
        downloadBlob(blob, `${current?.name ?? 'manga'}.png`)
    }

    async function exportCbz(): Promise<void> {
        if (!manga || exporting) return
        exporting = true
        try {
            const files: Record<string, Uint8Array> = {}
            const pageNames: string[] = []
            for (const [index, target] of manga.pages.entries()) {
                const blob = await renderPage(target)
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
        }
    }

    async function exportPdf(): Promise<void> {
        if (!manga || exporting) return
        exporting = true
        try {
            const pdf = await PDFDocument.create()
            pdf.setTitle(current?.name ?? 'Manga')
            pdf.setCreator('SD Toolbox')
            const scale = 72 / pdfDpi
            const bleed = (pdfBleed / 25.4) * 72
            let pages = 0
            for (const target of manga.pages) {
                const blob = await renderPage(target)
                if (!blob) continue
                const image = await pdf.embedPng(new Uint8Array(await blob.arrayBuffer()))
                const width = target.width * scale
                const height = target.height * scale
                const page = pdf.addPage([width + bleed * 2, height + bleed * 2])
                page.drawImage(image, { x: bleed, y: bleed, width, height })
                pages += 1
            }
            if (pages === 0) return
            const bytes = await pdf.save()
            downloadBlob(
                new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }),
                `${current?.name ?? 'manga'}.pdf`,
            )
        } finally {
            exporting = false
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

    async function drawMaskedTextLayer(
        context: CanvasRenderingContext2D,
        layer: MangaPanelLayer,
        x: number,
        y: number,
    ): Promise<void> {
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(layer.width))
        canvas.height = Math.max(1, Math.round(layer.height))
        const local = canvas.getContext('2d')
        if (!local) return
        if (layer.kind === 'bubble') {
            local.fillStyle = layer.background ?? '#ffffff'
            local.strokeStyle = layer.borderColor ?? '#111111'
            local.lineWidth = layer.borderWidth ?? 2
            local.beginPath()
            local.roundRect(0, 0, layer.width, layer.height, layer.cornerRadius ?? 24)
            local.fill()
            local.stroke()
            const tailX = layer.width * 0.3 + (layer.tailX ?? 0)
            const tailY = layer.height + (layer.tailY ?? 28)
            local.beginPath()
            local.moveTo(tailX, layer.height)
            local.lineTo(tailX + layer.width * 0.08, tailY)
            local.lineTo(tailX + layer.width * 0.18, layer.height)
            local.closePath()
            local.fill()
            local.stroke()
            drawLayerText(local, layer, 0, 0)
        } else {
            drawLayerText(local, layer, 0, 0)
        }
        if (layer.maskHash) {
            const mask = await loadImage(api.assetUrl(layer.maskHash))
            if (mask) {
                local.globalCompositeOperation = 'destination-in'
                if ((layer.maskFeather ?? 0) > 0) {
                    local.filter = `blur(${layer.maskFeather}px)`
                }
                local.drawImage(mask, 0, 0, canvas.width, canvas.height)
                local.filter = 'none'
                local.globalCompositeOperation = 'source-over'
            }
        }
        context.drawImage(canvas, x, y)
    }

    async function loadLayerImage(layer: MangaPanelLayer): Promise<CanvasImageSource | undefined> {
        if (!layer.assetHash) return undefined
        const image = await loadImage(api.assetUrl(layer.assetHash))
        if (!image) return undefined
        if (!layer.maskHash) return image
        const mask = await loadImage(api.assetUrl(layer.maskHash))
        if (!mask) return image
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(layer.width))
        canvas.height = Math.max(1, Math.round(layer.height))
        const context = canvas.getContext('2d')
        if (!context) return image
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        context.globalCompositeOperation = 'destination-in'
        if ((layer.maskFeather ?? 0) > 0) {
            context.filter = `blur(${layer.maskFeather}px)`
        }
        context.drawImage(mask, 0, 0, canvas.width, canvas.height)
        context.filter = 'none'
        context.globalCompositeOperation = 'source-over'
        return canvas
    }

    function drawLayerText(
        context: CanvasRenderingContext2D,
        layer: MangaPanelLayer,
        x: number,
        y: number,
    ): void {
        const text = layer.text ?? ''
        if (text.length === 0) return
        const size = layer.fontSize ?? 32
        const padding = 12
        context.fillStyle = layer.color ?? '#111111'
        context.font = `${layer.fontWeight ?? 400} ${size}px ${layer.fontFamily ?? 'sans-serif'}`
        context.textBaseline = 'top'
        context.textAlign = layer.align ?? 'left'
        const maxWidth = Math.max(1, layer.width - padding * 2)
        const lines: string[] = []
        for (const paragraph of text.split('\n')) {
            let line = ''
            for (const character of paragraph) {
                const candidate = line + character
                if (line.length > 0 && context.measureText(candidate).width > maxWidth) {
                    lines.push(line)
                    line = character
                } else {
                    line = candidate
                }
            }
            lines.push(line)
        }
        const alignX =
            layer.align === 'center'
                ? x + layer.width / 2
                : layer.align === 'right'
                  ? x + layer.width - padding
                  : x + padding
        const lineHeight = size * (layer.lineHeight ?? 1.2)
        lines.forEach((line, index) => {
            const lineY = y + padding + index * lineHeight
            if ((layer.strokeWidth ?? 0) > 0) {
                context.strokeStyle = layer.strokeColor ?? '#111111'
                context.lineWidth = layer.strokeWidth ?? 0
                context.strokeText(line, alignX, lineY)
            }
            context.fillText(line, alignX, lineY)
        })
    }

    function loadImage(src: string): Promise<HTMLImageElement | undefined> {
        return new Promise((resolve) => {
            const image = new Image()
            image.onload = () => resolve(image)
            image.onerror = () => resolve(undefined)
            image.src = src
        })
    }
</script>

<svelte:head>
    <title>{current ? `${current.name} — Manga` : 'SD Toolbox — Manga'}</title>
</svelte:head>

<div class="flex h-full min-h-0 bg-[#f6f6f8] text-[#1c1b22]">
    <aside class="flex w-64 shrink-0 flex-col border-r border-[#e2e2e8] bg-white">
        <div class="flex items-center justify-between border-b border-[#e2e2e8] p-3">
            <div>
                <div class="text-sm font-semibold">SD Toolbox</div>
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
                            class={`w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-[#f0f0f4] ${
                                index === pageIndex ? 'bg-[#ece6ff] text-[#5b21b6]' : ''
                            }`}
                            onclick={() => {
                                pageIndex = index
                                selectedId = item.panels[0]?.id
                            }}
                        >
                            第 {index + 1} 页
                            <span class="text-[#6b6375]"> · {item.panels.length} 格</span>
                        </button>
                    {/each}
                    <button
                        class="w-full rounded-md border border-dashed border-[#d8d8e2] px-2 py-1.5 text-xs text-[#6b6375]"
                        onclick={addPage}
                    >+ 添加页面</button>
                </div>
            {/if}
        </div>
    </aside>

    <main class="flex min-w-0 flex-1 flex-col">
        <header class="flex flex-wrap items-center gap-2 border-b border-[#e2e2e8] bg-white px-3 py-2">
            <div class="mr-auto text-sm font-semibold">
                {current ? current.name : '选择一个漫画项目'}
                {#if current}<span class="ml-2 text-[11px] font-normal text-[#6b6375]">r{revision}</span>{/if}
                {#if pageDirty}<span class="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-normal text-amber-800">未保存</span>{/if}
            </div>
            <button class="toolbar" onclick={addPanel} disabled={!manga}>+ 分格</button>
            <button class="toolbar" onclick={() => (linksOpen = true)} disabled={!current}>关联 Atlas</button>
            <button class="toolbar" onclick={() => (stylesOpen = true)}>Styles</button>
            <button class="toolbar" onclick={() => selected && openStudio(selected.id)} disabled={!selected || busy}>编辑分格</button>
            <button class="toolbar" onclick={chooseImage} disabled={!selected}>上传图片</button>
            <button class="toolbar" onclick={exportPng} disabled={!manga || exporting}>导出 PNG</button>
            <button class="toolbar" onclick={exportCbz} disabled={!manga || exporting}>{exporting ? '导出中…' : '导出 CBZ'}</button>
            <label class="toolbar flex items-center gap-1">DPI
                <select bind:value={pdfDpi} aria-label="PDF DPI">
                    <option value={72}>72</option>
                    <option value={150}>150</option>
                    <option value={300}>300</option>
                </select>
            </label>
            <label class="toolbar flex items-center gap-1">Bleed
                <input class="w-10" type="number" min="0" max="20" bind:value={pdfBleed} aria-label="PDF bleed mm" />mm
            </label>
            <button class="toolbar" onclick={exportPdf} disabled={!manga || exporting}>导出 PDF</button>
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

        <div class="flex min-h-0 flex-1">
            <div class="min-w-0 flex-1 overflow-auto bg-[#e9e9ef] p-6">
                {#if page}
                    <PageCanvas
                        {page}
                        {api}
                        selectedId={selectedId}
                        onselect={(panelId) => (selectedId = panelId)}
                        onopen={openStudio}
                        onchange={changePanelGeometry}
                    />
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
                    <div class="grid grid-cols-2 gap-2">
                        <label class="field">X<input type="number" value={selected.x} onchange={(event) => updatePanel(selected.id, { x: Number((event.target as HTMLInputElement).value) })} /></label>
                        <label class="field">Y<input type="number" value={selected.y} onchange={(event) => updatePanel(selected.id, { y: Number((event.target as HTMLInputElement).value) })} /></label>
                        <label class="field">宽<input type="number" value={selected.width} onchange={(event) => updatePanel(selected.id, { width: Math.max(40, Number((event.target as HTMLInputElement).value)) })} /></label>
                        <label class="field">高<input type="number" value={selected.height} onchange={(event) => updatePanel(selected.id, { height: Math.max(40, Number((event.target as HTMLInputElement).value)) })} /></label>
                    </div>
                    <div class="mt-3 grid grid-cols-2 gap-2">
                        <button class="toolbar" onclick={() => updatePanel(selected.id, { imageX: 0, imageY: 0, imageScale: 1 })}>重置图片</button>
                        <button class="toolbar text-red-700" onclick={() => removePanel(selected.id)}>删除分格</button>
                    </div>
                    <p class="mt-4 leading-relaxed text-[#6b6375]">
                        拖动分格移动；拖动紫色手柄改大小；拖动图片平移；上传图片后可用滑块缩放。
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

    {#if studioPanel && current}
        <PanelStudio
            projectId={current.id}
            panel={studioPanel}
            {api}
            onapply={applyStudio}
            onclose={() => (studioPanelId = undefined)}
        />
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
