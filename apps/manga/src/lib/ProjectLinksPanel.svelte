<script lang="ts">
    import { onMount } from 'svelte'
    import type { ApiClient } from '@gencanvas/web-common'
    import type { ProjectLinkSummary, ProjectSummary } from '@gencanvas/shared'

    let {
        project,
        api,
        onclose,
    }: {
        project: ProjectSummary
        api: ApiClient
        onclose: () => void
    } = $props()

    let links = $state<ProjectLinkSummary[]>([])
    let atlasProjects = $state<ProjectSummary[]>([])
    let targetId = $state('')
    let label = $state('')
    let busy = $state(false)
    let error = $state('')

    onMount(() => {
        void load()
    })

    async function load(): Promise<void> {
        try {
            const [current, candidates] = await Promise.all([
                api.getProjectLinks(project.id),
                api.listProjects('atlas'),
            ])
            links = current
            atlasProjects = candidates.filter(
                (candidate) => !current.some((link) => link.targetProjectId === candidate.id),
            )
            if (!targetId && atlasProjects[0]) targetId = atlasProjects[0].id
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        }
    }

    async function add(): Promise<void> {
        if (!targetId || busy) return
        busy = true
        error = ''
        try {
            const next = [
                ...links.map((link) => ({
                    targetProjectId: link.targetProjectId,
                    label: link.label,
                })),
                { targetProjectId: targetId, label: label.trim() },
            ]
            links = await api.saveProjectLinks(project.id, next)
            atlasProjects = atlasProjects.filter((candidate) => candidate.id !== targetId)
            targetId = atlasProjects[0]?.id ?? ''
            label = ''
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            busy = false
        }
    }

    function atlasUrl(projectId: string): string {
        const base = (import.meta.env.VITE_ATLAS_URL as string | undefined) ?? `${location.protocol}//${location.hostname}:5173`
        return `${base}/?project=${encodeURIComponent(projectId)}`
    }

    async function createAtlas(): Promise<void> {
        const name = prompt('新 Atlas 探索名称 / New Atlas exploration', `${project.name} exploration`)
        if (name === null || name.trim().length === 0 || busy) return
        busy = true
        error = ''
        try {
            const created = await api.createProject({ kind: 'atlas', name: name.trim() })
            links = await api.saveProjectLinks(project.id, [
                ...links.map((link) => ({ targetProjectId: link.targetProjectId, label: link.label })),
                { targetProjectId: created.id, label: 'Created from Manga' },
            ])
            atlasProjects = [...atlasProjects, created]
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            busy = false
        }
    }

    async function remove(id: string): Promise<void> {
        if (busy) return
        busy = true
        error = ''
        try {
            links = await api.saveProjectLinks(
                project.id,
                links
                    .filter((link) => link.targetProjectId !== id)
                    .map((link) => ({ targetProjectId: link.targetProjectId, label: link.label })),
            )
            await load()
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            busy = false
        }
    }
</script>

<div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
    role="dialog"
    aria-modal="true"
    aria-label="关联 Atlas 项目"
    tabindex="-1"
    onclick={onclose}
    onkeydown={(event) => {
        if (event.key === 'Escape') onclose()
    }}
>
    <div
        class="w-[min(600px,94vw)] rounded-xl border border-[#e2e2e8] bg-white p-5 shadow-2xl"
        onclick={(event) => event.stopPropagation()}
        role="presentation"
    >
        <header class="mb-4 flex items-center justify-between">
            <div>
                <h2 class="text-sm font-semibold">关联 Atlas 项目</h2>
                <p class="mt-1 text-[11px] text-[#6b6375]">
                    {project.name} 使用过哪些 Atlas 风格探索
                </p>
            </div>
            <button class="toolbar" onclick={onclose}>关闭</button>
        </header>

        {#if error}
            <p class="mb-3 rounded bg-red-50 px-2 py-1 text-xs text-red-700">{error}</p>
        {/if}

        {#if links.length > 0}
            <ul class="mb-4 divide-y divide-[#eeeef3] rounded border border-[#e2e2e8]">
                {#each links as link (link.targetProjectId)}
                    <li class="flex items-center gap-2 px-3 py-2 text-xs">
                        <div class="min-w-0 flex-1">
                            <div class="truncate font-medium">{link.name}</div>
                            {#if link.label}<div class="truncate text-[10px] text-[#6b6375]">{link.label}</div>{/if}
                        </div>
                        <span class="text-[10px] text-[#6b6375]">Atlas · r{link.revision}</span>
                        <button class="toolbar" onclick={() => window.open(atlasUrl(link.targetProjectId), '_blank')}>打开</button>
                        <button class="toolbar" onclick={() => remove(link.targetProjectId)} disabled={busy}>移除</button>
                    </li>
                {/each}
            </ul>
        {:else}
            <p class="mb-4 text-xs text-[#6b6375]">还没有关联的 Atlas 项目。</p>
        {/if}

        <div class="flex flex-wrap items-end gap-2 border-t border-[#eeeef3] pt-3">
            <label class="flex min-w-0 flex-1 flex-col gap-1 text-[11px] text-[#6b6375]">
                Atlas 项目
                <select bind:value={targetId} class="rounded border border-[#e2e2e8] bg-[#f8f8fa] px-2 py-1.5 text-xs text-[#1c1b22]">
                    {#each atlasProjects as candidate (candidate.id)}
                        <option value={candidate.id}>{candidate.name}</option>
                    {/each}
                </select>
            </label>
            <label class="flex w-40 flex-col gap-1 text-[11px] text-[#6b6375]">
                备注
                <input bind:value={label} class="rounded border border-[#e2e2e8] bg-[#f8f8fa] px-2 py-1.5 text-xs" placeholder="可选" />
            </label>
            <button
                class="rounded-md bg-[#7c3aed] px-3 py-1.5 text-xs text-white disabled:opacity-40"
                onclick={add}
                disabled={!targetId || busy}
            >关联</button>
            <button class="toolbar" onclick={createAtlas} disabled={busy}>+ 新建 Atlas</button>
        </div>
    </div>
</div>
