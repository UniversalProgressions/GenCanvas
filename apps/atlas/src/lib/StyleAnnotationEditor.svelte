<script lang="ts">
    import type {
        AnnotationSubject,
        AnnotationSummary,
        StyleAnnotation,
        TagSuggestion,
    } from '@gencanvas/shared'
    import type { ApiClient } from '@gencanvas/web-common'
    import { ApiError } from '@gencanvas/web-common'

    interface Props {
        api: ApiClient
        projectId: string
        nodeId: string
        onchanged: (summary: AnnotationSummary | undefined) => void
        onclose: () => void
    }

    let { api, projectId, nodeId, onchanged, onclose }: Props = $props()

    let annotation = $state.raw<StyleAnnotation>()
    let note = $state('')
    let promptExcerpt = $state('')
    let tagsText = $state('')
    let subjects = $state<AnnotationSubject[]>([])
    let loading = $state(false)
    let saving = $state(false)
    let error = $state('')
    let suggestions = $state<TagSuggestion[]>([])
    let loadedFor = ''
    let tagRequest = 0

    $effect(() => {
        const key = `${projectId}:${nodeId}`
        if (key === loadedFor) return
        loadedFor = key
        void load()
    })

    async function load(): Promise<void> {
        loading = true
        error = ''
        suggestions = []
        try {
            annotation = await api.getAnnotation(projectId, nodeId)
            note = annotation.note
            promptExcerpt = annotation.promptExcerpt
            tagsText = annotation.tags.join(', ')
            subjects = annotation.subjects.map((subject) => ({ ...subject }))
        } catch (cause) {
            if (cause instanceof ApiError && cause.status === 404) {
                annotation = undefined
                note = ''
                promptExcerpt = ''
                tagsText = ''
                subjects = []
            } else {
                error = cause instanceof Error ? cause.message : String(cause)
            }
        } finally {
            loading = false
        }
    }

    function parsedTags(): string[] {
        return tagsText
            .split(',')
            .map((tag) => tag.trim())
            .filter(Boolean)
    }

    async function searchTagSuggestions(): Promise<void> {
        const last = tagsText.split(',').at(-1)?.trim() ?? ''
        const request = ++tagRequest
        if (last.length < 2) {
            suggestions = []
            return
        }
        try {
            const rows = await api.searchTags({ q: last, limit: 8 })
            if (request === tagRequest) suggestions = rows
        } catch {
            if (request === tagRequest) suggestions = []
        }
    }

    function applySuggestion(suggestion: TagSuggestion): void {
        const parts = tagsText.split(',')
        parts[parts.length - 1] = ` ${suggestion.name}`
        tagsText = parts.map((part) => part.trim()).filter(Boolean).join(', ')
        suggestions = []
    }

    function addSubject(kind: AnnotationSubject['kind'] = 'artist'): void {
        subjects = [
            ...subjects,
            { kind, name: '', artistTag: '', note: '' },
        ]
    }

    function removeSubject(index: number): void {
        subjects = subjects.filter((_, current) => current !== index)
    }

    async function save(): Promise<void> {
        if (saving) return
        saving = true
        error = ''
        try {
            const saved = await api.saveAnnotation(projectId, nodeId, {
                note,
                promptExcerpt,
                tags: parsedTags(),
                subjects: subjects
                    .map((subject) => ({
                        ...subject,
                        name: subject.name.trim(),
                        artistTag: subject.artistTag.trim(),
                        note: subject.note.trim(),
                    }))
                    .filter((subject) => subject.name.length > 0),
            })
            annotation = saved
            note = saved.note
            promptExcerpt = saved.promptExcerpt
            tagsText = saved.tags.join(', ')
            subjects = saved.subjects.map((subject) => ({ ...subject }))
            onchanged({
                annotationId: saved.id,
                nodeId: saved.nodeId,
                tagsCount: saved.tags.length,
                subjectsCount: saved.subjects.length,
                updatedAt: saved.updatedAt,
            })
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            saving = false
        }
    }

    async function remove(): Promise<void> {
        if (saving || !confirm('删除这条风格标注？/ Delete this annotation?')) return
        saving = true
        error = ''
        try {
            await api.deleteAnnotation(projectId, nodeId)
            annotation = undefined
            note = ''
            promptExcerpt = ''
            tagsText = ''
            subjects = []
            onchanged(undefined)
            onclose()
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            saving = false
        }
    }
</script>

<div class="annotation">
    <div class="head">
        <strong>风格标注</strong>
        <span class="node">{nodeId}</span>
        <button class="close" onclick={onclose} aria-label="close">×</button>
    </div>

    {#if loading}
        <p class="muted">正在读取…</p>
    {:else}
        <label>
            <span>描述 / Note</span>
            <textarea bind:value={note} rows="3" placeholder="画面、笔触、人物特征…"></textarea>
        </label>

        <label>
            <span>Prompt 摘录</span>
            <textarea bind:value={promptExcerpt} rows="2" placeholder="by artist_name, oil painting…"></textarea>
        </label>

        <label class="tags">
            <span>标签 / Tags（逗号分隔）</span>
            <input
                bind:value={tagsText}
                oninput={searchTagSuggestions}
                placeholder="oil_painting, realistic, plump"
                autocomplete="off"
            />
            {#if suggestions.length > 0}
                <ul class="suggestions">
                    {#each suggestions as suggestion (suggestion.source + suggestion.name)}
                        <li>
                            <button type="button" onclick={() => applySuggestion(suggestion)}>
                                {suggestion.name}
                                <span>{suggestion.source} · {suggestion.postCount}</span>
                            </button>
                        </li>
                    {/each}
                </ul>
            {/if}
        </label>

        <div class="subjects">
            <div class="subjects-head">
                <span>主体 / Subjects</span>
                <button type="button" onclick={() => addSubject('artist')}>+ 画师</button>
                <button type="button" onclick={() => addSubject('material')}>+ 材质</button>
                <button type="button" onclick={() => addSubject('other')}>+ 其他</button>
            </div>
            {#each subjects as subject, index (index)}
                <div class="subject">
                    <select bind:value={subject.kind}>
                        <option value="artist">artist</option>
                        <option value="material">material</option>
                        <option value="other">other</option>
                    </select>
                    <input bind:value={subject.name} placeholder="名称" />
                    <input bind:value={subject.artistTag} placeholder="artist tag（可选）" />
                    <input bind:value={subject.note} placeholder="备注（可选）" />
                    <button type="button" class="remove" onclick={() => removeSubject(index)}>×</button>
                </div>
            {/each}
        </div>

        {#if error}
            <p class="error">{error}</p>
        {/if}

        <div class="actions">
            <span class="muted">
                {annotation ? `更新于 ${new Date(annotation.updatedAt).toLocaleString()}` : '尚未标注'}
            </span>
            <button class="delete" disabled={!annotation || saving} onclick={remove}>删除</button>
            <button class="save" disabled={saving} onclick={save}>
                {saving ? '保存中…' : '保存标注'}
            </button>
        </div>
    {/if}
</div>

<style>
    .annotation {
        position: absolute;
        right: 14px;
        bottom: 14px;
        z-index: 25;
        width: min(390px, calc(100vw - 270px));
        max-height: min(72vh, 680px);
        overflow: auto;
        padding: 12px;
        border: 1px solid var(--border);
        border-radius: 10px;
        background: var(--surface);
        box-shadow: var(--shadow);
        font-size: 12px;
    }

    .head {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 10px;
    }

    .head .node {
        font-family: var(--mono);
        font-size: 10px;
        color: var(--text-dim);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .close {
        margin-left: auto;
        border: 0;
        background: transparent;
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
    }

    label {
        display: block;
        margin-bottom: 9px;
    }

    label > span,
    .subjects-head > span {
        display: block;
        margin-bottom: 3px;
        color: var(--text-dim);
        font-size: 11px;
    }

    textarea,
    input,
    select {
        width: 100%;
        border: 1px solid var(--border);
        border-radius: 6px;
        background: var(--surface-2);
        color: var(--text);
        font: inherit;
        padding: 6px 7px;
    }

    textarea {
        resize: vertical;
    }

    .tags {
        position: relative;
    }

    .suggestions {
        position: absolute;
        left: 0;
        right: 0;
        z-index: 2;
        max-height: 160px;
        overflow: auto;
        margin: 2px 0 0;
        padding: 4px;
        list-style: none;
        border: 1px solid var(--border);
        border-radius: 6px;
        background: var(--surface);
        box-shadow: var(--shadow);
    }

    .suggestions button {
        width: 100%;
        display: flex;
        justify-content: space-between;
        gap: 8px;
        border: 0;
        border-radius: 4px;
        background: transparent;
        padding: 4px 6px;
        text-align: left;
        cursor: pointer;
    }

    .suggestions button:hover {
        background: var(--surface-2);
    }

    .suggestions span {
        color: var(--text-dim);
        font-size: 10px;
    }

    .subjects {
        margin: 10px 0;
    }

    .subjects-head {
        display: flex;
        align-items: center;
        gap: 5px;
        margin-bottom: 5px;
    }

    .subjects-head > span {
        margin: 0 auto 0 0;
    }

    .subjects-head button,
    .actions button,
    .subject .remove {
        border: 1px solid var(--border);
        border-radius: 5px;
        background: var(--surface-2);
        padding: 2px 6px;
        cursor: pointer;
        font-size: 11px;
    }

    .subject {
        display: grid;
        grid-template-columns: 78px 1fr 1fr 1fr 24px;
        gap: 4px;
        margin-bottom: 4px;
    }

    .subject .remove {
        padding: 0;
        color: var(--danger);
    }

    .actions {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 10px;
    }

    .actions .muted {
        margin-right: auto;
    }

    .actions .save {
        border-color: var(--accent);
        background: var(--accent);
        color: white;
    }

    .actions .delete {
        color: var(--danger);
    }

    .muted {
        color: var(--text-dim);
        font-size: 11px;
    }

    .error {
        color: var(--danger);
        margin: 6px 0 0;
    }
</style>
