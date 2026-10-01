<script lang="ts">
    import {
        compareParams,
        rawEntries,
        softwareLabels,
    } from "prompt-atlas-shared";
    import { summarizeComparison } from "../canvas/comparison";
    import { displayUrl } from "../canvas/assets";
    import { formatSeeds } from "../canvas/ingest";
    import { issueDetail, issueLabel, issueTone } from "../canvas/issues";
    import type { AtlasEdge, AtlasNode, AtlasSelection } from "../canvas/types";
    import { t } from "../i18n/index.svelte";
    import CollapsibleDump from "./CollapsibleDump.svelte";
    import { formatBytes } from "./format";
    import ParamList from "./ParamList.svelte";
    import PromptTags from "./PromptTags.svelte";

    interface Props {
        node: AtlasNode;
        nodes: AtlasNode[];
        edges: AtlasEdge[];
        onselect: (selection: AtlasSelection | null) => void;
        onnote: (note: string) => void;
        onpivot: (pivot: boolean) => void;
        ondelete: () => void;
    }

    let { node, nodes, edges, onselect, onnote, onpivot, ondelete }: Props =
        $props();

    const batch = $derived(node.data.batch);
    let currentIndex = $state(0);

    const image = $derived(batch.images[currentIndex] ?? batch.images[0]);
    const raw = $derived(image?.metadata.raw);
    const comfyNodes = $derived(image?.metadata.comfyNodes);
    const seeds = $derived(
        batch.images
            .map((item) => item.seed)
            .filter((seed): seed is number => seed !== undefined),
    );

    interface ContextRow {
        edgeId: string;
        otherName: string;
        note: string;
        summary: string;
    }

    /**
     * What led here and what came out of here. The diff is always read in the
     * edge's own direction, so "from" rows describe what changed to produce this
     * node and "to" rows describe what was changed away from it.
     */
    const context = $derived.by(() => {
        const build = (
            list: AtlasEdge[],
            pickOther: (edge: AtlasEdge) => string,
        ) =>
            list.map((edge) => {
                const source = nodes.find((item) => item.id === edge.source);
                const target = nodes.find((item) => item.id === edge.target);
                const other = nodes.find((item) => item.id === pickOther(edge));
                return {
                    edgeId: edge.id,
                    otherName: other?.data.batch.images[0]?.asset.name ?? "?",
                    note: edge.data?.note?.trim() ?? "",
                    summary: summarizeComparison(
                        compareParams(
                            source?.data.batch.params,
                            target?.data.batch.params,
                        ),
                    ),
                } satisfies ContextRow;
            });

        return {
            incoming: build(
                edges.filter((edge) => edge.target === node.id),
                (edge) => edge.source,
            ),
            outgoing: build(
                edges.filter((edge) => edge.source === node.id),
                (edge) => edge.target,
            ),
        };
    });
</script>

<header>
    <span class="title">{t("inspector.nodeTitle")}</span>
    <button
        class="icon"
        onclick={() => onselect(null)}
        aria-label={t("inspector.close")}>×</button
    >
</header>

<div class="badges">
    {#if batch.software}
        <span class="badge software">{softwareLabels[batch.software]}</span>
    {/if}
    <span class="badge neutral"
        >{t("node.imageCount", { count: batch.images.length })}</span
    >
    {#each batch.issues as issue (issue.code)}
        <span class="badge {issueTone(issue)}" title={issueDetail(issue)}
            >{issueLabel(issue)}</span
        >
    {/each}
</div>

<div class="field">
    <span class="subtitle">{t("inspector.nodeNote")}</span>
    <textarea
        rows="2"
        placeholder={t("inspector.nodeNotePlaceholder")}
        value={node.data.note ?? ""}
        oninput={(event) => onnote(event.currentTarget.value)}
    ></textarea>
</div>

<div class="field">
    <label class="toggle">
        <input
            type="checkbox"
            checked={node.data.pivot ?? false}
            onchange={(event) => onpivot(event.currentTarget.checked)}
        />
        <span>{t("inspector.pivot")}</span>
    </label>
    <p class="hint">{t("inspector.pivotHint")}</p>
</div>

{#if seeds.length > 0}
    <div class="field">
        <span class="subtitle"
            >{t("node.seedRange", { seeds: formatSeeds(seeds) })}</span
        >
    </div>
{/if}

{#if batch.images.length > 1}
    <div class="field">
        <span class="subtitle">{t("inspector.images")}</span>
        <div class="strip">
            {#each batch.images as item, index (item.id)}
                <button
                    class="thumb"
                    class:active={index === currentIndex}
                    onclick={() => (currentIndex = index)}
                    title={item.asset.name}
                >
                    <img
                        src={displayUrl(item)}
                        alt={item.asset.name}
                        draggable="false"
                    />
                </button>
            {/each}
        </div>
    </div>
{/if}

{#if image}
    <div class="field">
        <span class="subtitle">{t("inspector.file")}</span>
        <div class="file">
            <span class="name" title={image.asset.name}>{image.asset.name}</span
            >
            <span class="meta">
                {formatBytes(image.asset.size)}{#if image.seed !== undefined}
                    · seed {image.seed}{/if}
            </span>
        </div>
    </div>
{/if}

{#if batch.params}
    <div class="field">
        <span class="subtitle">{t("inspector.params")}</span>
        <ParamList params={batch.params} />
        <p class="hint">{t("inspector.seedIsPerImage")}</p>
    </div>

    <div class="field">
        <PromptTags title={t("inspector.prompt")} text={batch.params.prompt} />
    </div>

    <div class="field">
        <PromptTags
            title={t("inspector.negativePrompt")}
            text={batch.params.negativePrompt}
        />
    </div>
{/if}

<div class="field">
    <span class="subtitle">{t("inspector.context")}</span>
    {#if context.incoming.length === 0 && context.outgoing.length === 0}
        <p class="hint">{t("inspector.noContext")}</p>
    {:else}
        {#if context.incoming.length > 0}
            <span class="group-title">{t("inspector.incoming")}</span>
            {#each context.incoming as row (row.edgeId)}
                <button
                    class="context"
                    onclick={() => onselect({ kind: "edge", id: row.edgeId })}
                >
                    <span class="other">{row.otherName}</span>
                    {#if row.note}<span class="note">{row.note}</span>{/if}
                    <span class="summary">{row.summary}</span>
                </button>
            {/each}
        {/if}

        {#if context.outgoing.length > 0}
            <span class="group-title">{t("inspector.outgoing")}</span>
            {#each context.outgoing as row (row.edgeId)}
                <button
                    class="context"
                    onclick={() => onselect({ kind: "edge", id: row.edgeId })}
                >
                    <span class="other">{row.otherName}</span>
                    {#if row.note}<span class="note">{row.note}</span>{/if}
                    <span class="summary">{row.summary}</span>
                </button>
            {/each}
        {/if}
    {/if}
</div>

{#if raw}
    <CollapsibleDump title={t("inspector.raw")} load={() => rawEntries(raw)} />
{/if}

{#if comfyNodes}
    <CollapsibleDump
        title="{t('inspector.comfyGraph')} · {t('inspector.comfyNodeCount', {
            count: Object.keys(comfyNodes).length,
        })}"
        load={() => [
            {
                label: "graph",
                text: JSON.stringify(comfyNodes, null, 2),
            },
        ]}
    />
{/if}

<button class="delete" onclick={ondelete}>{t("inspector.nodeDelete")}</button>

<style>
    header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
    }

    .title {
        font-weight: 600;
    }

    .icon {
        border: 0;
        background: transparent;
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        color: var(--text-dim);
    }

    .badges {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }

    .badge {
        padding: 1px 6px;
        border-radius: 999px;
        font-size: 11px;
        line-height: 1.6;
        cursor: help;
    }

    .badge.software {
        background: var(--accent-soft);
        color: var(--accent);
    }

    .badge.neutral {
        background: var(--surface-2);
        color: var(--text-dim);
    }

    .badge.warn {
        background: var(--warn-soft);
        color: var(--warn);
    }

    .badge.danger {
        background: var(--danger-soft);
        color: var(--danger);
    }

    .field {
        display: flex;
        flex-direction: column;
        gap: 5px;
    }

    .subtitle {
        color: var(--text-dim);
        font-weight: 600;
    }

    .hint {
        margin: 0;
        color: var(--text-dim);
        font-size: 11px;
    }

    /* Kept identical to the edge note's textarea so the two read as one control. */
    textarea {
        font: inherit;
        resize: vertical;
        padding: 6px 7px;
        border: 1px solid var(--border);
        border-radius: 7px;
        background: var(--surface-2);
        color: var(--text);
    }

    textarea:focus {
        outline: none;
        border-color: var(--accent);
        box-shadow: 0 0 0 2px var(--accent-soft);
    }

    .toggle {
        display: flex;
        align-items: center;
        gap: 6px;
        cursor: pointer;
    }

    .toggle input {
        margin: 0;
        accent-color: var(--accent);
        cursor: pointer;
    }

    .strip {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
    }

    .thumb {
        padding: 0;
        width: 44px;
        height: 44px;
        border: 1px solid var(--border);
        border-radius: 6px;
        overflow: hidden;
        background: var(--surface-2);
        cursor: pointer;
    }

    .thumb.active {
        border-color: var(--accent);
        box-shadow: 0 0 0 2px var(--accent-soft);
    }

    .thumb img {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
    }

    .file {
        display: flex;
        flex-direction: column;
        gap: 2px;
    }

    .name {
        font-family: var(--mono);
        font-size: 12px;
        overflow-wrap: anywhere;
    }

    .meta {
        color: var(--text-dim);
        font-size: 11px;
    }

    .group-title {
        color: var(--text-dim);
        font-size: 11px;
    }

    .context {
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 5px 7px;
        border: 1px solid var(--border);
        border-radius: 7px;
        background: var(--surface-2);
        text-align: left;
        cursor: pointer;
    }

    .context:hover {
        border-color: var(--accent);
    }

    .other {
        font-family: var(--mono);
        font-size: 11px;
    }

    .note {
        color: var(--text);
    }

    .summary {
        color: var(--text-dim);
        font-family: var(--mono);
        font-size: 10px;
        overflow-wrap: anywhere;
    }

    .delete {
        padding: 5px;
        border: 1px solid var(--border);
        border-radius: 7px;
        background: var(--surface-2);
        color: var(--danger);
        cursor: pointer;
    }
</style>
