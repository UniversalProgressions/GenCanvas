<script lang="ts">
    import { onMount } from 'svelte'
    import type { ApiClient } from '@sdtoolbox/web-common'
    import type { StyleSearchResponse } from '@sdtoolbox/shared'

    let {
        api,
        onopen,
        onclose,
    }: {
        api: ApiClient
        onopen: (projectId: string, nodeId: string) => void
        onclose: () => void
    } = $props()

    let q = $state('')
    let tags = $state('')
    let result = $state.raw<StyleSearchResponse>()
    let loading = $state(false)
    let error = $state('')

    onMount(() => {
        void search()
    })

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
</script>

<div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
    role="dialog"
    aria-modal="true"
    aria-label="Manga Styles"
    tabindex="-1"
    onclick={onclose}
    onkeydown={(event) => {
        if (event.key === 'Escape') onclose()
    }}
>
    <div
        class="flex max-h-[90vh] w-[min(1000px,96vw)] flex-col overflow-hidden rounded-xl border border-[#e2e2e8] bg-white shadow-2xl"
        onclick={(event) => event.stopPropagation()}
        role="presentation"
    >
        <header class="flex flex-wrap items-end gap-3 border-b border-[#e2e2e8] p-4">
            <div class="mr-auto">
                <h2 class="text-sm font-semibold">Styles</h2>
                <p class="mt-1 text-[11px] text-[#6b6375]">
                    Atlas 节点风格 · {result ? `${result.counts.nodes} nodes / ${result.counts.projects} projects` : '…'}
                </p>
            </div>
            <form
                class="flex flex-wrap gap-2"
                onsubmit={(event) => {
                    event.preventDefault()
                    void search()
                }}
            >
                <input
                    bind:value={q}
                    class="w-48 rounded border border-[#e2e2e8] bg-[#f8f8fa] px-2 py-1.5 text-xs"
                    placeholder="描述、画师、材质…"
                />
                <input
                    bind:value={tags}
                    class="w-44 rounded border border-[#e2e2e8] bg-[#f8f8fa] px-2 py-1.5 text-xs"
                    placeholder="精确标签，逗号分隔"
                />
                <button class="rounded-md bg-[#7c3aed] px-3 py-1.5 text-xs text-white" disabled={loading}>
                    {loading ? '搜索中…' : '搜索'}
                </button>
            </form>
            <button class="toolbar" onclick={onclose}>关闭</button>
        </header>

        {#if error}
            <p class="border-b border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>
        {/if}

        <div class="flex min-h-0 flex-1">
            <aside class="w-48 shrink-0 overflow-auto border-r border-[#e2e2e8] p-3">
                <h3 class="mb-2 text-[10px] uppercase tracking-wider text-[#6b6375]">项目</h3>
                {#each result?.projects ?? [] as project (project.id)}
                    <div class="flex justify-between py-1 text-[11px]">
                        <span class="truncate">{project.name}</span>
                        <span class="text-[#6b6375]">{project.count}</span>
                    </div>
                {/each}
                <h3 class="mb-2 mt-4 text-[10px] uppercase tracking-wider text-[#6b6375]">标签</h3>
                <div class="flex flex-wrap gap-1">
                    {#each result?.facets.tags.slice(0, 30) ?? [] as facet (facet.tag)}
                        <button
                            class="rounded-full border border-[#e2e2e8] bg-[#f0f0f4] px-2 py-0.5 text-[10px]"
                            onclick={() => addTag(facet.tag)}
                        >{facet.tag} {facet.count}</button>
                    {/each}
                </div>
            </aside>

            <main class="min-w-0 flex-1 overflow-auto p-3">
                {#if !result || result.nodes.length === 0}
                    <p class="p-6 text-center text-xs text-[#6b6375]">没有匹配的风格标注。</p>
                {:else}
                    <div class="space-y-2">
                        {#each result.nodes as node (node.annotationId)}
                            <article class="flex gap-3 rounded-lg border border-[#e2e2e8] p-2">
                                {#if node.coverHash}
                                    <img
                                        class="h-16 w-16 shrink-0 rounded object-cover"
                                        src={api.assetUrl(node.coverHash)}
                                        alt=""
                                        loading="lazy"
                                    />
                                {:else}
                                    <div class="h-16 w-16 shrink-0 rounded bg-[#f0f0f4]"></div>
                                {/if}
                                <div class="min-w-0">
                                    <div class="flex flex-wrap items-baseline gap-2">
                                        <span class="text-xs font-semibold">{node.projectName}</span>
                                        <span class="text-[10px] text-[#6b6375]">{node.nodeId}</span>
                                    </div>
                                    {#if node.note}<p class="mt-1 text-[11px]">{node.note}</p>{/if}
                                    {#if node.promptExcerpt}<p class="mt-1 line-clamp-2 text-[10px] text-[#6b6375]">{node.promptExcerpt}</p>{/if}
                                    <div class="mt-1 flex flex-wrap gap-1">
                                        {#each node.tags as tag (tag)}
                                            <span class="rounded bg-[#ece6ff] px-1.5 py-0.5 text-[10px] text-[#5b21b6]">{tag}</span>
                                        {/each}
                                        {#each node.subjects as subject (subject.kind + subject.name)}
                                            <span class="rounded bg-[#f0f0f4] px-1.5 py-0.5 text-[10px]">{subject.kind}: {subject.name}</span>
                                        {/each}
                                    </div>
                                    <button
                                        class="mt-2 rounded border border-[#e2e2e8] bg-[#f0f0f4] px-2 py-1 text-[10px]"
                                        onclick={() => onopen(node.projectId, node.nodeId)}
                                    >在 Atlas 打开</button>
                                </div>
                            </article>
                        {/each}
                    </div>
                {/if}
            </main>
        </div>
    </div>
</div>
