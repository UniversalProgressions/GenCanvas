<script lang="ts">
    import { onMount, tick } from 'svelte'
    import type {
        AnnotationSummary,
        AtlasProjectRecord,
        ProjectBacklink,
        ProjectSummary,
        SkippedFile,
    } from '@gencanvas/shared'
    import { createClient, ApiError } from '@gencanvas/web-common'
    import AtlasCanvas from './lib/canvas/AtlasCanvas.svelte'
    import { releaseBatches } from './lib/canvas/assets'
    import { SKIPPED_REASON_KEYS } from './lib/canvas/issues'
    import type {
        AtlasEdge,
        AtlasNode,
        AtlasSelection,
    } from './lib/canvas/types'
    import CompareWindow from './lib/compare/CompareWindow.svelte'
    import Inspector from './lib/inspector/Inspector.svelte'
    import { i18n, setLocale, t } from './lib/i18n/index.svelte'
    import { openAtlasProject, saveAtlasProject } from './lib/server-project'
    import { importLegacyProject } from './lib/legacy-import'
    import StyleAnnotationEditor from './lib/StyleAnnotationEditor.svelte'
    import StylesView from '@gencanvas/web-common/styles'
    import StorageView from '@gencanvas/web-common/storage'
    import DetachedAnnotationsView from './lib/DetachedAnnotationsView.svelte'

    const api = createClient()

    let projects = $state<ProjectSummary[]>([])
    let current = $state<ProjectSummary>()
    let record = $state.raw<AtlasProjectRecord>()
    let revision = $state(0)
    let nodes = $state.raw<AtlasNode[]>([])
    let edges = $state.raw<AtlasEdge[]>([])
    let skipped = $state<SkippedFile[]>([])
    let selection = $state<AtlasSelection | null>(null)
    let indices = $state<Record<string, number>>({})
    let compare = $state<{
        left: { nodeId: string; index: number }
        right: { nodeId: string; index: number }
    }>()
    let canvas = $state<ReturnType<typeof AtlasCanvas>>()
    let busy = $state<'open' | 'save'>()
    let notice = $state<{ kind: 'error' | 'ok'; text: string }>()
    let annotations = $state.raw<Record<string, AnnotationSummary>>({})
    let backlinks = $state<ProjectBacklink[]>([])
    let annotationOpen = $state(false)
    let styles = $state(false)
    let storage = $state(false)
    let detachedOpen = $state(false)
    let importing = $state(false)

    onMount(() => {
        void loadProjects()
    })

    async function loadProjects(): Promise<void> {
        try {
            projects = await api.listProjects('atlas')
            const params = new URLSearchParams(window.location.search)
            const projectId = params.get('project')
            if (projectId !== null) {
                let target = projects.find((project) => project.id === projectId)
                if (target === undefined) {
                    target = await api.getProject(projectId)
                    projects = [...projects, target]
                }
                await openProject(target, params.get('node') ?? undefined)
            }
        } catch (error) {
            notify('error', message(error))
        }
    }

    function message(error: unknown): string {
        if (error instanceof ApiError) return `${error.code}: ${error.message}`
        return error instanceof Error ? error.message : String(error)
    }

    function notify(kind: 'error' | 'ok', text: string): void {
        notice = { kind, text }
    }

    async function openProject(project: ProjectSummary, focusNode?: string): Promise<void> {
        if (busy !== undefined) return
        busy = 'open'
        notice = undefined
        try {
            const [opened, incoming] = await Promise.all([
                openAtlasProject(api, project.id),
                api.getProjectBacklinks(project.id),
            ])
            backlinks = incoming
            releaseBatches(nodes.map((node) => node.data.batch))
            current = project
            record = opened.record
            revision = opened.revision
            annotations = Object.fromEntries(opened.annotations.map((row) => [row.nodeId, row]))
            nodes = opened.nodes
            edges = opened.edges
            selection = focusNode ? { kind: 'node', id: focusNode } : null
            annotationOpen = focusNode !== undefined
            compare = undefined
            indices = {}
            await tick()
            canvas?.showProject(
                {
                    nodes,
                    edges,
                    viewport: opened.record.viewport,
                },
                focusNode,
            )
            await tick()
            if (focusNode !== undefined) {
                selection = { kind: 'node', id: focusNode }
                annotationOpen = true
            }
            await tick()
        } catch (error) {
            notify('error', message(error))
        } finally {
            busy = undefined
        }
    }

    async function refreshAnnotations(): Promise<void> {
        if (!current) return
        try {
            const rows = await api.getAnnotations(current.id)
            annotations = Object.fromEntries(
                rows.map((row) => [
                    row.nodeId,
                    {
                        annotationId: row.id,
                        nodeId: row.nodeId,
                        tagsCount: row.tags.length,
                        subjectsCount: row.subjects.length,
                        updatedAt: row.updatedAt,
                    },
                ]),
            )
        } catch (error) {
            notify('error', message(error))
        }
    }

    function openManga(projectId: string): void {
        const base =
            (import.meta.env.VITE_MANGA_URL as string | undefined) ??
            `${location.protocol}//${location.hostname}:5174`
        window.open(`${base}/?project=${encodeURIComponent(projectId)}`, '_blank')
    }

    async function newProject(): Promise<void> {
        if (busy !== undefined) return
        const name = prompt('项目名称 / Project name', 'Untitled Atlas')
        if (name === null || name.trim().length === 0) return
        busy = 'open'
        notice = undefined
        try {
            const project = await api.createProject({
                kind: 'atlas',
                name: name.trim(),
            })
            projects = [...projects, project]
            busy = undefined
            await openProject(project)
        } catch (error) {
            notify('error', message(error))
        } finally {
            busy = undefined
        }
    }

    async function importLegacy(): Promise<void> {
        if (importing || busy !== undefined) return
        importing = true
        notice = undefined
        try {
            const result = await importLegacyProject(api)
            if (result === undefined) return
            const project = await api.getProject(result.projectId)
            projects = [...projects.filter((item) => item.id !== project.id), project]
            await openProject(project)
            notify(
                'ok',
                `已导入 ${result.uploaded} 个资源，${result.missing} 个缺失，${result.annotations} 条标注`,
            )
        } catch (error) {
            notify('error', message(error))
        } finally {
            importing = false
        }
    }

    function exportProject(): void {
        if (current === undefined) return
        window.open(api.exportUrl(current.id), '_blank')
    }

    async function save(): Promise<void> {
        if (busy !== undefined || current === undefined || record === undefined) return
        busy = 'save'
        notice = undefined
        try {
            const saved = await saveAtlasProject(
                api,
                current.id,
                record,
                {
                    nodes,
                    edges,
                    viewport: canvas?.viewport() ?? record.viewport,
                },
                revision,
            )
            record = saved.record
            revision = saved.revision
            annotations = Object.fromEntries(saved.annotations.map((row) => [row.nodeId, row]))
            projects = projects.map((project) =>
                project.id === current!.id
                    ? { ...project, revision: saved.revision, savedAt: saved.record.savedAt }
                    : project,
            )
            current = projects.find((project) => project.id === current!.id) ?? current
            notify('ok', `已保存 / Saved r${saved.revision}`)
        } catch (error) {
            notify('error', message(error))
        } finally {
            busy = undefined
        }
    }

    async function openFromStyles(projectId: string, nodeId: string): Promise<void> {
        const known = projects.find((project) => project.id === projectId)
        const project = known ?? (await api.getProject(projectId))
        if (!known) projects = [...projects, project]
        styles = false
        await openProject(project, nodeId || undefined)
    }

    function updateAnnotation(summary: AnnotationSummary | undefined): void {
        if (!selection || selection.kind !== 'node') return
        const next = { ...annotations }
        if (summary) next[selection.id] = summary
        else delete next[selection.id]
        annotations = next
    }

    function handleSkipped(files: SkippedFile[]): void {
        skipped = [...skipped, ...files]
    }

    function handleNote(edgeId: string, note: string): void {
        edges = edges.map((edge) =>
            edge.id === edgeId ? { ...edge, data: { ...edge.data, note } } : edge,
        )
    }

    function handleNodeNote(nodeId: string, note: string): void {
        nodes = nodes.map((node) =>
            node.id === nodeId ? { ...node, data: { ...node.data, note } } : node,
        )
    }

    function handleNodePivot(nodeId: string, pivot: boolean): void {
        nodes = nodes.map((node) =>
            node.id === nodeId ? { ...node, data: { ...node.data, pivot } } : node,
        )
    }

    function handleNodeCover(nodeId: string, cover: string): void {
        nodes = nodes.map((node) =>
            node.id === nodeId ? { ...node, data: { ...node.data, cover } } : node,
        )
    }

    function handleDeleteEdge(edgeId: string): void {
        edges = edges.filter((edge) => edge.id !== edgeId)
        selection = null
    }

    function handleDeleteNode(nodeId: string): void {
        const node = nodes.find((item) => item.id === nodeId)
        if (node) releaseBatches([node.data.batch])
        const { [nodeId]: _forgotten, ...rest } = indices
        indices = rest
        nodes = nodes.filter((item) => item.id !== nodeId)
        edges = edges.filter(
            (edge) => edge.source !== nodeId && edge.target !== nodeId,
        )
        selection = null
        annotationOpen = false
    }

    function compareWith(here: string, otherId: string): void {
        compare = {
            left: { nodeId: here, index: indices[here] ?? 0 },
            right: { nodeId: otherId, index: indices[otherId] ?? 0 },
        }
    }

    function dismissSkipped(): void {
        skipped = []
    }
</script>

<svelte:head>
    <title>{current ? `${current.name} — Atlas` : 'GenCanvas — Atlas'}</title>
</svelte:head>

<div class="shell">
    <header>
        <div class="brand">
            <strong>GenCanvas</strong>
            <span class="sub">Atlas</span>
        </div>

        {#if current}
            <div class="project-title">
                <span>{current.name}</span>
                <span class="revision">r{revision}</span>
                {#if backlinks.length > 0}
                    <span class="used-in">Used in</span>
                    {#each backlinks as link (link.sourceProjectId)}
                        <button class="backlink" onclick={() => openManga(link.sourceProjectId)}>
                            {link.name}
                        </button>
                    {/each}
                {/if}
            </div>
        {:else}
            <div class="project-title dim">未打开项目 / No project open</div>
        {/if}

        <div class="actions">
            <button onclick={newProject} disabled={busy !== undefined}>
                + 新建 / New
            </button>
            <button onclick={save} disabled={busy !== undefined || current === undefined}>
                {busy === 'save' ? '保存中…' : t('project.action.save')}
            </button>
            <button class:active={styles} onclick={() => (styles = !styles)}>
                Styles
            </button>
            <button onclick={() => (storage = true)}>存储</button>
            <button onclick={() => (detachedOpen = true)} disabled={current === undefined}>归档标注</button>
            <button onclick={importLegacy} disabled={importing || busy !== undefined}>
                {importing ? '导入中…' : '导入旧项目'}
            </button>
            <button onclick={exportProject} disabled={current === undefined}>
                导出
            </button>
            <button
                class:active={i18n.locale === 'zh'}
                onclick={() => setLocale('zh')}
            >中</button>
            <button
                class:active={i18n.locale === 'en'}
                onclick={() => setLocale('en')}
            >EN</button>
        </div>
    </header>

    {#if styles}
        <div class="styles-body">
            <StylesView {api} onopen={openFromStyles} />
        </div>
    {:else}
    <div class="body">
        <aside class="sidebar">
            <div class="sidebar-title">项目 / Projects</div>
            {#if projects.length === 0}
                <p class="empty">还没有项目。点“新建”。<br />No projects yet.</p>
            {:else}
                <ul>
                    {#each projects as project (project.id)}
                        <li>
                            <button
                                class:active={current?.id === project.id}
                                onclick={() => openProject(project)}
                                disabled={busy !== undefined}
                            >
                                <span class="name">{project.name}</span>
                                <span class="meta">r{project.revision}</span>
                            </button>
                        </li>
                    {/each}
                </ul>
            {/if}
        </aside>

        <main>
            {#if current}
                <AtlasCanvas
                    bind:this={canvas}
                    bind:nodes
                    bind:edges
                    canDelete={compare === undefined}
                    onskipped={handleSkipped}
                    onselect={(next) => {
                        selection = next
                        annotationOpen = next?.kind === 'node'
                    }}
                />
            {:else}
                <div class="welcome">
                    <h1>Prompt Atlas</h1>
                    <p>选择一个项目，或新建一个。</p>
                    <button onclick={newProject} disabled={busy !== undefined}>
                        + 新建项目 / New project
                    </button>
                </div>
            {/if}
        </main>

        {#if current && selection}
            {@const selected = selection.id}
            <Inspector
                {selection}
                {nodes}
                {edges}
                imageIndex={indices[selected] ?? 0}
                onimageindex={(index) =>
                    (indices = { ...indices, [selected]: index })}
                onselect={(next) => (selection = next)}
                oncompare={(otherId) => compareWith(selected, otherId)}
                onnote={handleNote}
                onnodenote={handleNodeNote}
                onpivot={handleNodePivot}
                oncover={handleNodeCover}
                ondelete={handleDeleteEdge}
                onnodedelete={handleDeleteNode}
            />
        {/if}
    </div>
    {/if}

    {#if !styles && current && selection?.kind === 'node' && annotationOpen}
        <StyleAnnotationEditor
            {api}
            projectId={current.id}
            nodeId={selection.id}
            onchanged={updateAnnotation}
            onclose={() => (annotationOpen = false)}
        />
    {/if}

    {#if busy}
        <div class="busy" role="status">
            {busy === 'open' ? '正在打开…' : '正在保存…'}
        </div>
    {/if}

    {#if notice}
        <div class:error={notice.kind === 'error'} class="notice" role="status">
            <span>{notice.text}</span>
            <button onclick={() => (notice = undefined)} aria-label="dismiss">×</button>
        </div>
    {/if}

    {#if skipped.length > 0}
        <div class="notice skipped" role="status">
            <strong>未能导入 {skipped.length} 个文件</strong>
            <ul>
                {#each skipped as file, index (index)}
                    <li>{file.fileName} — {t(SKIPPED_REASON_KEYS[file.reason])}</li>
                {/each}
            </ul>
            <button onclick={dismissSkipped} aria-label="dismiss">×</button>
            {#if storage}
        <StorageView {api} onclose={() => (storage = false)} />
    {/if}

    {#if detachedOpen && current}
        <DetachedAnnotationsView
            {api}
            projectId={current.id}
            projectName={current.name}
            onchanged={refreshAnnotations}
            onclose={() => (detachedOpen = false)}
        />
    {/if}
</div>
    {/if}
</div>

{#if compare}
    <CompareWindow
        left={compare.left}
        right={compare.right}
        {nodes}
        {edges}
        {indices}
        onclose={() => (compare = undefined)}
    />
{/if}

<style>
    .shell {
        height: 100%;
        display: flex;
        flex-direction: column;
        background: var(--bg);
    }

    header {
        display: flex;
        align-items: center;
        gap: 18px;
        min-height: 52px;
        padding: 0 14px;
        border-bottom: 1px solid var(--border);
        background: var(--surface);
    }

    .brand {
        display: flex;
        align-items: baseline;
        gap: 7px;
        white-space: nowrap;
    }

    .brand .sub {
        color: var(--text-dim);
        font-size: 12px;
    }

    .used-in {
        color: var(--text-dim);
        font-size: 10px;
        margin-left: 8px;
    }

    .backlink {
        border: 1px solid var(--border);
        border-radius: 5px;
        background: var(--surface-2);
        color: var(--text);
        padding: 2px 6px;
        font-size: 10px;
        cursor: pointer;
    }

    .project-title {
        display: flex;
        align-items: baseline;
        gap: 8px;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        font-weight: 600;
    }

    .project-title.dim {
        color: var(--text-dim);
        font-weight: 400;
    }

    .revision {
        color: var(--text-dim);
        font-family: var(--mono);
        font-size: 11px;
    }

    .actions {
        margin-left: auto;
        display: flex;
        align-items: center;
        gap: 6px;
    }

    .actions button,
    .welcome button {
        border: 1px solid var(--border);
        border-radius: 7px;
        background: var(--surface-2);
        padding: 5px 10px;
        cursor: pointer;
    }

    .actions button:hover,
    .welcome button:hover {
        border-color: var(--accent);
    }

    .actions button:disabled {
        opacity: 0.5;
        cursor: default;
    }

    .actions button.active {
        color: var(--accent);
        border-color: var(--accent);
        background: var(--accent-soft);
    }

    .body {
        flex: 1;
        min-height: 0;
        display: flex;
    }

    .styles-body {
        flex: 1;
        min-height: 0;
    }

    .sidebar {
        width: 230px;
        flex: 0 0 auto;
        border-right: 1px solid var(--border);
        background: var(--surface);
        padding: 10px;
        overflow: auto;
    }

    .sidebar-title {
        font-size: 11px;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--text-dim);
        padding: 4px 6px 8px;
    }

    .sidebar ul {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
    }

    .sidebar li button {
        width: 100%;
        display: flex;
        align-items: baseline;
        gap: 8px;
        border: 0;
        border-radius: 7px;
        background: transparent;
        padding: 7px 8px;
        text-align: left;
        cursor: pointer;
    }

    .sidebar li button:hover {
        background: var(--surface-2);
    }

    .sidebar li button.active {
        background: var(--accent-soft);
        color: var(--accent);
    }

    .sidebar .name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .sidebar .meta {
        margin-left: auto;
        color: var(--text-dim);
        font-family: var(--mono);
        font-size: 10px;
    }

    .empty {
        color: var(--text-dim);
        font-size: 12px;
        line-height: 1.6;
        padding: 6px;
    }

    main {
        position: relative;
        flex: 1;
        min-width: 0;
        min-height: 0;
    }

    .welcome {
        height: 100%;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 12px;
        color: var(--text-dim);
    }

    .welcome h1 {
        margin: 0;
        font-size: 24px;
        color: var(--text);
    }

    .welcome p {
        margin: 0;
    }

    .busy {
        position: fixed;
        left: 50%;
        top: 64px;
        transform: translateX(-50%);
        z-index: 20;
        padding: 6px 12px;
        border-radius: 999px;
        background: var(--surface);
        border: 1px solid var(--border);
        box-shadow: var(--shadow);
        font-size: 12px;
    }

    .notice {
        position: fixed;
        right: 16px;
        bottom: 16px;
        z-index: 30;
        max-width: min(520px, 70vw);
        display: flex;
        align-items: flex-start;
        gap: 10px;
        padding: 10px 12px;
        border: 1px solid var(--border);
        border-left: 3px solid var(--pivot);
        border-radius: 8px;
        background: var(--surface);
        box-shadow: var(--shadow);
        font-size: 12px;
    }

    .notice.error {
        border-left-color: var(--danger);
    }

    .notice.skipped {
        left: 250px;
        right: auto;
        flex-direction: column;
    }

    .notice button {
        border: 0;
        background: transparent;
        cursor: pointer;
        font-size: 16px;
        line-height: 1;
    }

    .notice ul {
        margin: 6px 0 0;
        padding-left: 18px;
        max-height: 160px;
        overflow: auto;
    }
</style>
