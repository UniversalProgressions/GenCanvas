<script lang="ts">
    import { onMount } from 'svelte'
    import type { ProjectNode, StyleAnnotation } from '@gencanvas/shared'
    import type { ApiClient } from '@gencanvas/web-common'

    let {
        api,
        projectId,
        projectName,
        onclose,
        onchanged,
    }: {
        api: ApiClient
        projectId: string
        projectName: string
        onclose?: () => void
        onchanged?: () => void | Promise<void>
    } = $props()

    let annotations = $state<StyleAnnotation[]>([])
    let nodes = $state<ProjectNode[]>([])
    let targets = $state<Record<string, string>>({})
    let busy = $state(false)
    let error = $state('')
    let message = $state('')

    function messageOf(cause: unknown): string {
        return cause instanceof Error ? cause.message : String(cause)
    }

    function nodeLabel(node: ProjectNode): string {
        const note = node.note?.trim()
        return note ? `${node.id.slice(0, 8)} · ${note.slice(0, 28)}` : node.id.slice(0, 18)
    }

    async function load(): Promise<void> {
        busy = true
        error = ''
        try {
            const [detached, project] = await Promise.all([
                api.getDetachedAnnotations(projectId),
                api.getAtlasProject(projectId),
            ])
            annotations = detached
            nodes = project.document.nodes
            targets = Object.fromEntries(
                detached.map((annotation) => [annotation.nodeId, nodes[0]?.id ?? '']),
            )
        } catch (cause) {
            error = messageOf(cause)
        } finally {
            busy = false
        }
    }

    async function restore(annotation: StyleAnnotation): Promise<void> {
        const targetNodeId = targets[annotation.nodeId]
        if (!targetNodeId) {
            error = '先选择一个目标节点。'
            return
        }
        busy = true
        error = ''
        message = ''
        try {
            await api.restoreAnnotation(projectId, annotation.nodeId, targetNodeId)
            message = '归档标注已恢复。'
            await onchanged?.()
            await load()
        } catch (cause) {
            error = messageOf(cause)
        } finally {
            busy = false
        }
    }

    async function remove(annotation: StyleAnnotation): Promise<void> {
        if (!window.confirm(`删除归档注记 ${annotation.nodeId}？`)) return
        busy = true
        error = ''
        message = ''
        try {
            await api.deleteAnnotation(projectId, annotation.nodeId)
            message = '归档标注已删除。'
            await onchanged?.()
            await load()
        } catch (cause) {
            error = messageOf(cause)
        } finally {
            busy = false
        }
    }

    onMount(() => {
        void load()
    })
</script>

<div
    class="detached-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label="归档标注"
    tabindex="-1"
    onclick={() => onclose?.()}
    onkeydown={(event) => {
        if (event.key === 'Escape') onclose?.()
    }}
>
    <section class="detached-panel" role="presentation" onclick={(event) => event.stopPropagation()}>
        <header>
            <div>
                <h2>归档标注 / Detached annotations</h2>
                <p>{projectName} · 节点消失后保留的注解，可以恢复到当前节点或删除。</p>
            </div>
            <button onclick={() => onclose?.()}>关闭</button>
        </header>

        {#if error}<p class="error">{error}</p>{/if}
        {#if message}<p class="message">{message}</p>{/if}

        {#if busy && annotations.length === 0}
            <p class="empty">加载中…</p>
        {:else if annotations.length === 0}
            <p class="empty">没有归档标注。当前项目的节点消失后，原有注解会自动归档到这里。</p>
        {:else}
            {#if nodes.length === 0}
                <p class="warning">当前项目没有节点，只能删除归档注解。先恢复一个节点再尝试恢复注解。</p>
            {/if}
            <div class="list">
                {#each annotations as annotation (annotation.nodeId)}
                    <article class="card">
                        <div class="card-head">
                            <span class="node-id" title={annotation.nodeId}>{annotation.nodeId.slice(0, 16)}</span>
                            <span class="date">
                                {annotation.detachedAt
                                    ? new Date(annotation.detachedAt).toLocaleString()
                                    : 'detached'}
                            </span>
                        </div>
                        {#if annotation.note}
                            <p class="note">{annotation.note}</p>
                        {/if}
                        {#if annotation.promptExcerpt}
                            <p class="prompt">{annotation.promptExcerpt}</p>
                        {/if}
                        {#if annotation.tags.length > 0}
                            <div class="chips">
                                {#each annotation.tags as tag (tag)}<span class="chip">{tag}</span>{/each}
                            </div>
                        {/if}
                        {#if annotation.subjects.length > 0}
                            <div class="chips">
                                {#each annotation.subjects as subject, index (`${subject.kind}-${subject.name}-${index}`)}
                                    <span class="chip subject">{subject.kind}: {subject.name || subject.artistTag}</span>
                                {/each}
                            </div>
                        {/if}
                        <div class="card-actions">
                            <label>
                                恢复到
                                <select
                                    value={targets[annotation.nodeId] ?? ''}
                                    onchange={(event) =>
                                        (targets = {
                                            ...targets,
                                            [annotation.nodeId]: (event.target as HTMLSelectElement).value,
                                        })}
                                    disabled={busy || nodes.length === 0}
                                >
                                    {#if nodes.length === 0}<option value="">没有可用节点</option>{/if}
                                    {#each nodes as node (node.id)}
                                        <option value={node.id}>{nodeLabel(node)}</option>
                                    {/each}
                                </select>
                            </label>
                            <button
                                class="primary"
                                onclick={() => void restore(annotation)}
                                disabled={busy || nodes.length === 0}
                            >恢复</button>
                            <button class="danger" onclick={() => void remove(annotation)} disabled={busy}>删除</button>
                        </div>
                    </article>
                {/each}
            </div>
        {/if}
    </section>
</div>

<style>
    .detached-backdrop {
        position: fixed;
        inset: 0;
        z-index: 90;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1rem;
        background: rgba(0, 0, 0, 0.55);
    }
    .detached-panel {
        display: flex;
        max-height: 88vh;
        width: min(760px, 96vw);
        flex-direction: column;
        overflow: hidden;
        border: 1px solid var(--border, #e2e2e8);
        border-radius: 12px;
        background: var(--surface, #ffffff);
        color: var(--text, #1c1b22);
        box-shadow: 0 24px 80px rgba(0, 0, 0, 0.3);
    }
    header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 1rem;
        border-bottom: 1px solid var(--border, #e2e2e8);
        padding: 14px 16px;
    }
    h2 {
        margin: 0;
        font-size: 15px;
    }
    header p {
        margin: 4px 0 0;
        color: var(--text-dim, #6b6375);
        font-size: 11px;
    }
    header button,
    .card-actions button {
        flex-shrink: 0;
        border: 1px solid var(--border, #d8d8e2);
        border-radius: 6px;
        background: var(--surface-2, #f8f8fa);
        color: inherit;
        padding: 6px 10px;
        font-size: 11px;
        cursor: pointer;
    }
    button:disabled {
        cursor: default;
        opacity: 0.45;
    }
    .primary {
        border-color: #b9a6f4 !important;
        background: #f1ebff !important;
        color: #5b21b6 !important;
    }
    .danger {
        border-color: #f0c4c4 !important;
        background: #fff5f5 !important;
        color: #b42323 !important;
    }
    .error,
    .message,
    .warning,
    .empty {
        margin: 0;
        border-bottom: 1px solid var(--border, #e2e2e8);
        padding: 9px 16px;
        font-size: 11px;
    }
    .error {
        background: #fff1f1;
        color: #b42323;
    }
    .message {
        background: #effaf3;
        color: #17663a;
    }
    .warning {
        background: #fff8e6;
        color: #8a5b00;
    }
    .empty {
        color: var(--text-dim, #6b6375);
    }
    .list {
        min-height: 0;
        overflow: auto;
        padding: 12px 16px 16px;
    }
    .card {
        margin-bottom: 10px;
        border: 1px solid var(--border, #e2e2e8);
        border-radius: 8px;
        padding: 10px;
        background: var(--surface-2, #fafafc);
    }
    .card-head {
        display: flex;
        justify-content: space-between;
        gap: 8px;
        color: var(--text-dim, #6b6375);
        font-size: 10px;
    }
    .node-id {
        font-family: var(--mono, ui-monospace, monospace);
    }
    .note {
        margin: 7px 0 0;
        font-size: 12px;
    }
    .prompt {
        margin: 5px 0 0;
        color: var(--text-dim, #6b6375);
        font-size: 10px;
        white-space: pre-wrap;
    }
    .chips {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        margin-top: 6px;
    }
    .chip {
        border-radius: 999px;
        background: #f0f0f4;
        padding: 2px 6px;
        color: var(--text-dim, #6b6375);
        font-size: 9px;
    }
    .chip.subject {
        background: #eef2ff;
        color: #3849a5;
    }
    .card-actions {
        display: flex;
        align-items: flex-end;
        gap: 6px;
        margin-top: 9px;
        border-top: 1px solid var(--border, #e2e2e8);
        padding-top: 8px;
    }
    .card-actions label {
        display: flex;
        flex: 1;
        min-width: 0;
        flex-direction: column;
        gap: 3px;
        color: var(--text-dim, #6b6375);
        font-size: 10px;
    }
    select {
        min-width: 0;
        border: 1px solid var(--border, #d8d8e2);
        border-radius: 5px;
        background: var(--surface, #ffffff);
        color: inherit;
        padding: 4px 6px;
        font-size: 11px;
    }
</style>
