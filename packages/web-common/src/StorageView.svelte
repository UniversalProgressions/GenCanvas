<script lang="ts">
    import { onMount } from 'svelte'
    import type { StorageReport } from '@gencanvas/shared'
    import type { ApiClient } from './client'

    let { api, onclose }: { api: ApiClient; onclose?: () => void } = $props()
    let report = $state<StorageReport>()
    let busy = $state(false)
    let error = $state('')
    let message = $state('')
    let keep = $state<number>()

    function formatBytes(bytes: number): string {
        if (bytes < 1024) return `${bytes} B`
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
        if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
        return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
    }

    function messageOf(cause: unknown): string {
        return cause instanceof Error ? cause.message : String(cause)
    }

    async function refresh(): Promise<void> {
        busy = true
        error = ''
        message = ''
        try {
            report = await api.storage()
            if (keep === undefined) keep = report.snapshotRetention
        } catch (cause) {
            error = messageOf(cause)
        } finally {
            busy = false
        }
    }

    async function collect(): Promise<void> {
        if (!report) return
        const linkedCount = report.assets.filter((asset) => asset.status === 'linked').length
        const candidates = report.totals.orphanCount + linkedCount
        if (candidates === 0) return
        const confirmed = window.confirm(
            `将深度清理 ${candidates} 个资源：孤儿资源，以及只有项目链接、没有当前文档/快照引用的资源。继续？`,
        )
        if (!confirmed) return
        busy = true
        error = ''
        message = ''
        try {
            const result = await api.gcStorage(false, true)
            report = result.report
            message = `已删除 ${result.deleted.length} 个资源，移除 ${result.unlinked} 条项目链接，释放 ${formatBytes(result.bytes)}。`
        } catch (cause) {
            error = messageOf(cause)
        } finally {
            busy = false
        }
    }

    async function pruneSnapshots(): Promise<void> {
        if (!report) return
        const target = keep ?? report.snapshotRetention
        const confirmed = window.confirm(
            `只保留每个项目最近 ${target} 个快照，删除更旧的快照。继续？`,
        )
        if (!confirmed) return
        busy = true
        error = ''
        message = ''
        try {
            const result = await api.pruneSnapshots(target)
            await refresh()
            message = `已删除 ${result.deletedFiles} 个旧快照，释放 ${formatBytes(result.bytes)}。`
        } catch (cause) {
            error = messageOf(cause)
        } finally {
            busy = false
        }
    }

    const statusLabel: Record<string, string> = {
        live: '当前文档',
        snapshot: '仅快照',
        linked: '仅项目链接',
        orphan: '孤儿',
    }

    onMount(() => {
        void refresh()
    })
</script>

<div
    class="storage-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label="存储"
    tabindex="-1"
    onclick={() => onclose?.()}
    onkeydown={(event) => {
        if (event.key === 'Escape') onclose?.()
    }}
>
    <section class="storage-panel" role="presentation" onclick={(event) => event.stopPropagation()}>
        <header class="storage-header">
            <div>
                <h2>存储 / Storage</h2>
                <p>当前文档、项目链接与恢复快照引用的资源统计。先清理旧快照，再深度清理失去引用的资源。</p>
            </div>
            <div class="storage-actions">
                <label class="keep">本次快照保留
                    <input type="number" min="1" max="1000" bind:value={keep} disabled={busy} />
                </label>
                <button onclick={() => void pruneSnapshots()} disabled={busy || (report?.scanErrors ?? 0) > 0}>清理旧快照</button>
                <button onclick={() => void refresh()} disabled={busy}>刷新</button>
                <button
                    class="danger"
                    onclick={() => void collect()}
                    disabled={busy || !report || report.scanErrors > 0 || report.totals.orphanCount + report.assets.filter((asset) => asset.status === 'linked').length === 0}
                >
                    深度清理
                </button>
                <button onclick={() => onclose?.()}>关闭</button>
            </div>
        </header>

        {#if error}
            <p class="storage-error">{error}</p>
        {/if}
        {#if message}
            <p class="storage-message">{message}</p>
        {/if}

        {#if !report}
            <p class="storage-loading">{busy ? '扫描中…' : '还没有扫描结果。'}</p>
        {:else}
            <div class="storage-stats">
                <div><strong>{report.totals.assets}</strong><span>资源</span><small>{formatBytes(report.totals.bytes)}</small></div>
                <div><strong>{formatBytes(report.totals.liveBytes)}</strong><span>当前文档引用</span><small>live</small></div>
                <div><strong>{formatBytes(report.totals.snapshotOnlyBytes)}</strong><span>仅快照引用</span><small>snapshot</small></div>
                <div><strong>{formatBytes(report.totals.linkedOnlyBytes)}</strong><span>仅项目链接</span><small>linked</small></div>
                <div class:warning={report.totals.orphanCount > 0}>
                    <strong>{formatBytes(report.totals.orphanBytes)}</strong><span>孤儿资源</span><small>{report.totals.orphanCount} 个</small>
                </div>
                <div><strong>{report.totals.snapshots}</strong><span>快照</span><small>{formatBytes(report.totals.snapshotBytes)} · retain {report.snapshotRetention}</small></div>
            </div>

            {#if report.scanErrors > 0}
                <p class="storage-warning">
                    有 {report.scanErrors} 个项目文档或快照无法解析；为避免误删，清理功能已禁用。
                </p>
            {:else if report.totals.missingFiles > 0}
                <p class="storage-warning">有 {report.totals.missingFiles} 个数据库资源缺少实际文件。</p>
            {/if}

            <div class="storage-grid">
                <section>
                    <h3>项目</h3>
                    <div class="storage-table-wrap">
                        <table>
                            <thead><tr><th>项目</th><th>资源</th><th>资源大小</th><th>快照</th><th>快照大小</th></tr></thead>
                            <tbody>
                                {#each report.projects as project (project.id)}
                                    <tr>
                                        <td><span class="kind">{project.kind}</span>{project.name}</td>
                                        <td>{project.assets}</td>
                                        <td>{formatBytes(project.bytes)}</td>
                                        <td>{project.snapshots}</td>
                                        <td>{formatBytes(project.snapshotBytes)}</td>
                                    </tr>
                                {/each}
                            </tbody>
                        </table>
                    </div>
                </section>

                <section>
                    <h3>最大资源</h3>
                    <div class="storage-table-wrap">
                        <table>
                            <thead><tr><th>资源</th><th>大小</th><th>状态</th><th>项目</th></tr></thead>
                            <tbody>
                                {#each report.assets.slice(0, 80) as asset (asset.hash)}
                                    <tr>
                                        <td>
                                            <span class="mime">{asset.mime}</span>
                                            <span class="hash" title={asset.hash}>{asset.name}</span>
                                        </td>
                                        <td>{formatBytes(asset.size)}</td>
                                        <td><span class={`status ${asset.status}`}>{statusLabel[asset.status]}</span></td>
                                        <td class="projects">{asset.projects.join('、') || '—'}</td>
                                    </tr>
                                {/each}
                            </tbody>
                        </table>
                    </div>
                </section>
            </div>
        {/if}
    </section>
</div>

<style>
    .storage-backdrop {
        position: fixed;
        inset: 0;
        z-index: 80;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1rem;
        background: rgba(0, 0, 0, 0.55);
    }
    .storage-panel {
        display: flex;
        max-height: 90vh;
        width: min(1080px, 96vw);
        flex-direction: column;
        overflow: hidden;
        border: 1px solid #e2e2e8;
        border-radius: 12px;
        background: #ffffff;
        color: #1c1b22;
        box-shadow: 0 24px 80px rgba(0, 0, 0, 0.3);
    }
    .storage-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 1rem;
        border-bottom: 1px solid #e2e2e8;
        padding: 14px 16px;
    }
    h2 {
        margin: 0;
        font-size: 15px;
    }
    .storage-header p {
        margin: 3px 0 0;
        color: #6b6375;
        font-size: 11px;
    }
    .storage-actions {
        display: flex;
        flex-shrink: 0;
        gap: 6px;
    }
    .storage-actions .keep {
        display: flex;
        align-items: center;
        gap: 4px;
        color: #6b6375;
        font-size: 10px;
    }
    .storage-actions .keep input {
        width: 48px;
        border: 1px solid #d8d8e2;
        border-radius: 5px;
        background: #ffffff;
        color: #1c1b22;
        padding: 5px 4px;
        font-size: 10px;
    }
    .storage-actions button {
        border: 1px solid #d8d8e2;
        border-radius: 6px;
        background: #f8f8fa;
        color: #1c1b22;
        padding: 6px 10px;
        font-size: 11px;
        cursor: pointer;
    }
    .storage-actions button:disabled {
        cursor: default;
        opacity: 0.45;
    }
    .storage-actions .danger {
        border-color: #f0c4c4;
        background: #fff5f5;
        color: #b42323;
    }
    .storage-error,
    .storage-message,
    .storage-warning,
    .storage-loading {
        margin: 0;
        padding: 8px 16px;
        font-size: 11px;
    }
    .storage-error {
        background: #fff1f1;
        color: #b42323;
    }
    .storage-message {
        background: #effaf3;
        color: #17663a;
    }
    .storage-warning {
        background: #fff8e6;
        color: #8a5b00;
    }
    .storage-loading {
        color: #6b6375;
    }
    .storage-stats {
        display: grid;
        grid-template-columns: repeat(6, minmax(0, 1fr));
        gap: 8px;
        padding: 12px 16px;
        border-bottom: 1px solid #e2e2e8;
    }
    .storage-stats > div {
        display: flex;
        min-width: 0;
        flex-direction: column;
        border: 1px solid #e2e2e8;
        border-radius: 8px;
        padding: 8px;
        background: #fafafc;
    }
    .storage-stats > div.warning {
        border-color: #f0c4c4;
        background: #fff7f7;
    }
    .storage-stats strong {
        font-size: 16px;
        font-variant-numeric: tabular-nums;
    }
    .storage-stats span {
        color: #6b6375;
        font-size: 10px;
    }
    .storage-stats small {
        color: #9b95a6;
        font-size: 9px;
    }
    .storage-grid {
        display: grid;
        min-height: 0;
        flex: 1;
        grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.15fr);
        gap: 1px;
        overflow: hidden;
        background: #e2e2e8;
    }
    .storage-grid section {
        display: flex;
        min-height: 0;
        flex-direction: column;
        overflow: hidden;
        background: #ffffff;
    }
    h3 {
        margin: 0;
        padding: 10px 14px 4px;
        color: #6b6375;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
    }
    .storage-table-wrap {
        min-height: 0;
        flex: 1;
        overflow: auto;
        padding: 0 10px 10px;
    }
    table {
        width: 100%;
        border-collapse: collapse;
        font-size: 10px;
    }
    th {
        position: sticky;
        top: 0;
        z-index: 1;
        border-bottom: 1px solid #e2e2e8;
        background: #ffffff;
        color: #6b6375;
        padding: 5px 4px;
        text-align: left;
        font-weight: 500;
    }
    td {
        border-bottom: 1px solid #f0f0f4;
        padding: 5px 4px;
        vertical-align: top;
    }
    td.projects {
        max-width: 180px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .kind,
    .mime {
        display: inline-block;
        margin-right: 4px;
        border-radius: 3px;
        background: #f0f0f4;
        color: #6b6375;
        padding: 1px 4px;
        font-size: 8px;
        text-transform: uppercase;
    }
    .hash {
        font-family: var(--mono, ui-monospace, monospace);
        word-break: break-all;
    }
    .status {
        display: inline-block;
        border-radius: 999px;
        padding: 1px 5px;
        font-size: 9px;
        white-space: nowrap;
    }
    .status.live {
        background: #e8f7ee;
        color: #17663a;
    }
    .status.snapshot {
        background: #eef2ff;
        color: #3849a5;
    }
    .status.linked {
        background: #fff7e6;
        color: #895d00;
    }
    .status.orphan {
        background: #fff0f0;
        color: #b42323;
    }
    @media (max-width: 760px) {
        .storage-stats {
            grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .storage-grid {
            grid-template-columns: 1fr;
        }
    }
</style>
