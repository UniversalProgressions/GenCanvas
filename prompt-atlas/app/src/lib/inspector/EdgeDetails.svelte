<script lang="ts">
    import { compareParams } from "prompt-atlas-shared";
    import { coverImage } from "../canvas/cover";
    import type { AtlasEdge, AtlasNode, AtlasSelection } from "../canvas/types";
    import { t } from "../i18n/index.svelte";
    import DiffView from "./DiffView.svelte";

    interface Props {
        edge: AtlasEdge;
        nodes: AtlasNode[];
        onselect: (selection: AtlasSelection | null) => void;
        onnote: (note: string) => void;
        ondelete: () => void;
    }

    let { edge, nodes, onselect, onnote, ondelete }: Props = $props();

    const from = $derived(nodes.find((node) => node.id === edge.source));
    const to = $derived(nodes.find((node) => node.id === edge.target));
    const comparison = $derived(
        compareParams(from?.data.batch.params, to?.data.batch.params),
    );

    function nameOf(node: AtlasNode | undefined): string {
        // The node's cover, not its first image: this button names a *node*, and the card that opens
        // when it is clicked shows the cover.
        return (node ? coverImage(node.data) : undefined)?.asset.name ?? "?";
    }
</script>

<header>
    <span class="title">{t("inspector.edgeTitle")}</span>
    <button
        class="icon"
        onclick={() => onselect(null)}
        aria-label={t("inspector.close")}>×</button
    >
</header>

<div class="pair">
    <button
        class="endpoint"
        title={nameOf(from)}
        onclick={() => from && onselect({ kind: "node", id: from.id })}
    >
        {nameOf(from)}
    </button>
    <span class="arrow">→</span>
    <button
        class="endpoint"
        title={nameOf(to)}
        onclick={() => to && onselect({ kind: "node", id: to.id })}
    >
        {nameOf(to)}
    </button>
</div>

<label class="field">
    <span class="subtitle">{t("edge.inspectorTitle")}</span>
    <textarea
        rows="3"
        placeholder={t("edge.notePlaceholder")}
        value={edge.data?.note ?? ""}
        oninput={(event) => onnote(event.currentTarget.value)}
    ></textarea>
</label>

<div class="field">
    <span class="subtitle">{t("edge.diffTitle")}</span>
    <DiffView {comparison} />
</div>

<button class="delete" onclick={ondelete}>{t("edge.delete")}</button>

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

    .pair {
        display: flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
    }

    .endpoint {
        min-width: 0;
        max-width: 130px;
        padding: 2px 6px;
        border: 1px solid var(--border);
        border-radius: 6px;
        background: var(--surface-2);
        color: var(--text-dim);
        font-family: var(--mono);
        font-size: 11px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        cursor: pointer;
    }

    .endpoint:hover {
        border-color: var(--accent);
        color: var(--accent);
    }

    .arrow {
        flex: none;
        color: var(--text-dim);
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

    .delete {
        padding: 5px;
        border: 1px solid var(--border);
        border-radius: 7px;
        background: var(--surface-2);
        color: var(--danger);
        cursor: pointer;
    }
</style>
