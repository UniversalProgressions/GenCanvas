<script lang="ts">
    import type { StyleSearchResponse } from '@gencanvas/shared'
    import type { ApiClient } from '@gencanvas/web-common'

    interface Props {
        api: ApiClient
        onopen: (projectId: string, nodeId: string) => void
    }

    let { api, onopen }: Props = $props()

    let q = $state('')
    let tags = $state('')
    let result = $state.raw<StyleSearchResponse>()
    let loading = $state(false)
    let error = $state('')

    async function search(): Promise<void> {
        loading = true
        error = ''
        try {
            result = await api.searchStyles({
                q,
                tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
                limit: 100,
            })
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            loading = false
        }
    }

    function addTag(tag: string): void {
        const current = tags.split(',').map((item) => item.trim()).filter(Boolean)
        if (!current.includes(tag)) current.push(tag)
        tags = current.join(', ')
        void search()
    }

    search()
</script>

<div class="styles">
    <header>
        <div>
            <h1>Styles</h1>
            <p>Across every Atlas project · {result ? `${result.counts.nodes} nodes in ${result.counts.projects} projects` : '…'}</p>
        </div>
        <form onsubmit={(event) => { event.preventDefault(); void search() }}>
            <input bind:value={q} placeholder="描述、画师、材质、标签…" />
            <input bind:value={tags} placeholder="精确标签，逗号分隔" />
            <button type="submit" disabled={loading}>{loading ? '搜索中…' : '搜索'}</button>
        </form>
    </header>

    {#if error}
        <p class="error">{error}</p>
    {/if}

    {#if result}
        <div class="layout">
            <aside>
                <section>
                    <h2>项目</h2>
                    {#each result.projects as project (project.id)}
                        <button class="project" onclick={() => onopen(project.id, '')}>
                            <span>{project.name}</span>
                            <span class="count">{project.count}</span>
                        </button>
                    {/each}
                </section>
                <section>
                    <h2>标签</h2>
                    <div class="facets">
                        {#each result.facets.tags.slice(0, 20) as facet (facet.tag)}
                            <button onclick={() => addTag(facet.tag)}>
                                {facet.tag}<span>{facet.count}</span>
                            </button>
                        {/each}
                    </div>
                </section>
                <section>
                    <h2>主体</h2>
                    <div class="facets">
                        {#each result.facets.subjects.slice(0, 20) as facet (facet.name + facet.artistTag)}
                            <span class="facet">{facet.name || facet.artistTag}<span>{facet.count}</span></span>
                        {/each}
                    </div>
                </section>
            </aside>

            <main>
                {#if result.nodes.length === 0}
                    <div class="empty">
                        <strong>没有匹配的风格标注</strong>
                        <p>打开一个 Atlas 项目，在节点上写一段风格描述和标签。</p>
                    </div>
                {:else}
                    {#each result.nodes as node (node.annotationId)}
                        <article>
                            {#if node.coverHash}
                                <img src={api.assetUrl(node.coverHash)} alt="" loading="lazy" />
                            {:else}
                                <div class="cover-placeholder"></div>
                            {/if}
                            <div class="content">
                                <div class="title">
                                    <button onclick={() => onopen(node.projectId, node.nodeId)}>
                                        {node.projectName}
                                    </button>
                                    <span class="node">{node.nodeId}</span>
                                </div>
                                {#if node.note}<p class="note">{node.note}</p>{/if}
                                {#if node.promptExcerpt}<p class="prompt">{node.promptExcerpt}</p>{/if}
                                <div class="chips">
                                    {#each node.tags as tag (tag)}<span class="tag">{tag}</span>{/each}
                                    {#each node.subjects as subject (subject.kind + subject.name)}
                                        <span class="subject">{subject.kind}: {subject.name || subject.artistTag}</span>
                                    {/each}
                                </div>
                            </div>
                        </article>
                    {/each}
                {/if}
            </main>
        </div>
    {/if}
</div>

<style>
    .styles {
        --bg: var(--page-bg, #f6f6f8);
        --text: var(--page-text, #1c1b22);
        --text-dim: var(--page-text-dim, #6b6375);
        --border: var(--page-border, #e2e2e8);
        --surface: var(--page-surface, #ffffff);
        --surface-2: var(--page-surface-2, #f0f0f4);
        --accent: var(--page-accent, #7c3aed);
        --mono: var(--page-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
        height: 100%;
        overflow: auto;
        padding: 18px;
        background: var(--bg);
        color: var(--text);
    }

    header {
        display: flex;
        align-items: flex-end;
        gap: 24px;
        margin-bottom: 16px;
    }

    h1 {
        margin: 0;
        font-size: 22px;
    }

    header p {
        margin: 3px 0 0;
        color: var(--text-dim);
        font-size: 12px;
    }

    form {
        display: flex;
        gap: 6px;
        margin-left: auto;
    }

    input {
        border: 1px solid var(--border);
        border-radius: 7px;
        background: var(--surface);
        color: var(--text);
        padding: 7px 9px;
        min-width: 190px;
        font: inherit;
        font-size: 12px;
    }

    button {
        border: 1px solid var(--border);
        border-radius: 7px;
        background: var(--surface);
        color: var(--text);
        padding: 6px 9px;
        cursor: pointer;
        font: inherit;
        font-size: 12px;
    }

    form button {
        border-color: var(--accent);
        background: var(--accent);
        color: white;
    }

    .layout {
        display: grid;
        grid-template-columns: 230px minmax(0, 1fr);
        gap: 16px;
        align-items: start;
    }

    aside {
        display: flex;
        flex-direction: column;
        gap: 12px;
    }

    section {
        border: 1px solid var(--border);
        border-radius: 9px;
        background: var(--surface);
        padding: 9px;
    }

    h2 {
        margin: 0 0 7px;
        font-size: 11px;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--text-dim);
    }

    .project {
        width: 100%;
        display: flex;
        justify-content: space-between;
        gap: 8px;
        border: 0;
        background: transparent;
        text-align: left;
        padding: 5px 4px;
    }

    .project:hover {
        background: var(--surface-2);
    }

    .count,
    .facets span > span {
        color: var(--text-dim);
        font-family: var(--mono);
        font-size: 10px;
    }

    .facets {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
    }

    .facets button,
    .facet {
        border: 1px solid var(--border);
        border-radius: 999px;
        background: var(--surface-2);
        padding: 2px 7px;
        font-size: 11px;
    }

    .facets button {
        cursor: pointer;
    }

    main {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    article {
        display: grid;
        grid-template-columns: 96px minmax(0, 1fr);
        gap: 11px;
        border: 1px solid var(--border);
        border-radius: 9px;
        background: var(--surface);
        padding: 9px;
    }

    article > img,
    .cover-placeholder {
        width: 96px;
        height: 96px;
        object-fit: cover;
        border-radius: 6px;
        background: var(--surface-2);
    }

    .content {
        min-width: 0;
    }

    .title {
        display: flex;
        align-items: baseline;
        gap: 8px;
    }

    .title button {
        border: 0;
        background: transparent;
        padding: 0;
        font-weight: 600;
    }

    .node {
        color: var(--text-dim);
        font-family: var(--mono);
        font-size: 10px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .note,
    .prompt {
        margin: 5px 0 0;
        font-size: 12px;
        line-height: 1.5;
    }

    .prompt {
        color: var(--text-dim);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .chips {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        margin-top: 7px;
    }

    .tag,
    .subject {
        border-radius: 4px;
        background: var(--accent-soft);
        color: var(--accent);
        padding: 2px 6px;
        font-size: 10px;
    }

    .subject {
        background: var(--surface-2);
        color: var(--text-dim);
    }

    .empty {
        border: 1px dashed var(--border);
        border-radius: 10px;
        padding: 40px;
        text-align: center;
        color: var(--text-dim);
    }

    .error {
        color: var(--danger);
    }
</style>
