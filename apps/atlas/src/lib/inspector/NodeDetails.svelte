<script lang="ts">
    import {
        compareParams,
        rawEntries,
        softwareLabels,
        type ParsedMetadata,
        type RawEntry,
    } from "../../domain";
    import { summarizeComparison } from "../canvas/comparison";
    import AssetView from "../canvas/AssetView.svelte";
    import { localFile } from "../canvas/assets";
    import { coverImage } from "../canvas/cover";
    import { formatSeeds } from "../canvas/ingest";
    import { issueDetail, issueLabel, issueTone } from "../canvas/issues";
    import type { AtlasEdge, AtlasNode, AtlasSelection } from "../canvas/types";
    import { t } from "../i18n/index.svelte";
    import CollapsibleDump from "./CollapsibleDump.svelte";
    import { formatBytes } from "./format";
    import { loadHeavyMetadata } from "./heavy";
    import ParamList from "./ParamList.svelte";
    import PromptTags from "./PromptTags.svelte";

    interface Props {
        node: AtlasNode;
        nodes: AtlasNode[];
        edges: AtlasEdge[];
        /**
         * Which image of this batch is on screen.
         *
         * Lifted into the shell rather than kept here, because `Inspector` keys this component on the
         * node id: the state would be thrown away every time another node was selected, which is the
         * one thing "which image was I looking at" must survive.
         */
        imageIndex: number;
        onimageindex: (index: number) => void;
        onselect: (selection: AtlasSelection | null) => void;
        onnote: (note: string) => void;
        onpivot: (pivot: boolean) => void;
        ondelete: () => void;
        /**
         * Put this node beside another one, image by image.
         *
         * The other node's id rather than the edge's: the window is about two batches, and an edge is
         * only how the user got to the second one — which is why it works for any pair at all.
         */
        oncompare: (nodeId: string) => void;
        /**
         * Pin an image as this node's cover: the one the card and everything that names the node
         * shows. An asset hash, which is what the record stores — see `covers.md`.
         */
        oncover: (hash: string) => void;
    }

    let {
        node,
        nodes,
        edges,
        imageIndex,
        onimageindex,
        onselect,
        onnote,
        onpivot,
        ondelete,
        oncompare,
        oncover,
    }: Props = $props();

    const batch = $derived(node.data.batch);

    /**
     * The remembered index, straight from the shell.
     *
     * There is no clamp here because there is nothing to clamp: the only writer is the shell, the
     * only values it is given come from this batch's own filmstrip and arrows, and it forgets the
     * entry when the node goes. A remembered index that could not be reached would need a batch that
     * shrank, and images are added to batches, never taken away.
     */
    const currentIndex = $derived(imageIndex);

    const image = $derived(batch.images[currentIndex] ?? batch.images[0]);

    /**
     * Which image is the cover, whether or not anybody pinned it.
     *
     * The implicit answer — the first image — is the cover too, and saying so is the honest thing: the
     * card really is showing it, and the control below says "this is already the cover" rather than
     * offering to pin what is already true.
     */
    const coverHash = $derived(coverImage(node.data)?.asset.hash);

    /**
     * Whether the browser holds this image's bytes.
     *
     * This is the whole difference between the two doors, and it is what tells an absent
     * `raw` apart from "nobody has asked yet". A dropped image was parsed in full on the way
     * in, so an absent `raw` means there is nothing there; a scanned one arrived as a digest
     * — everything except the two heavy members — and has to fetch the bytes before it can
     * answer at all.
     */
    const bytesHere = $derived(
        image !== undefined && localFile(image) !== undefined,
    );

    /** What the fetch-and-parse produced, for the image currently on screen. */
    let heavy = $state<ParsedMetadata | null>(null);

    /** A different image is a different parse, and the sections have to forget the old one. */
    const imageId = $derived(image?.id ?? "");
    $effect(() => {
        if (imageId === "") return;
        heavy = null;
    });

    const raw = $derived(image?.metadata.raw ?? heavy?.raw);
    const comfyNodes = $derived(
        image?.metadata.comfyNodes ?? heavy?.comfyNodes,
    );

    /**
     * The node count is only known once the graph has been read, so the title gains it then
     * rather than claiming zero.
     */
    const graphTitle = $derived(
        comfyNodes
            ? `${t("inspector.comfyGraph")} · ${t("inspector.comfyNodeCount", {
                  count: Object.keys(comfyNodes).length,
              })}`
            : t("inspector.comfyGraph"),
    );

    /**
     * The heavy members for the image on screen, from wherever they are.
     *
     * `null` means the bytes could not be read at all — the asset has gone, or this tab never
     * held them — so a section can say that instead of claiming there is nothing to show.
     */
    async function heavyMetadata(): Promise<ParsedMetadata | null> {
        if (!image) return null;

        // Dropped bytes were parsed in full on the way in, so there is nothing to fetch.
        if (bytesHere) return image.metadata;

        const result = await loadHeavyMetadata(image);
        if (!result.ok) return null;

        heavy = result.metadata;
        return result.metadata;
    }

    async function rawSection(): Promise<RawEntry[] | null> {
        const metadata = await heavyMetadata();
        if (metadata === null) return null;
        return metadata.raw ? rawEntries(metadata.raw) : [];
    }

    async function graphSection(): Promise<RawEntry[] | null> {
        const metadata = await heavyMetadata();
        if (metadata === null) return null;
        if (!metadata.comfyNodes) return [];

        return [
            {
                label: "graph",
                text: JSON.stringify(metadata.comfyNodes, null, 2),
            },
        ];
    }

    const seeds = $derived(
        batch.images
            .map((item) => item.seed)
            .filter((seed): seed is number => seed !== undefined),
    );

    /**
     * The two keys this surface owns.
     *
     * The element is focusable for the arrows, and the arrows are why the element is focusable at
     * all: a batch is one recipe run several times, and the difference between its images is the seed
     * and the picture.
     *
     * `Backspace` and `Delete` are *stopped* here rather than passed on, and that is not a detail.
     * The canvas deletes the selected node on those two keys from a listener on `window`, and it
     * spares only inputs, textareas and contenteditable elements — a `div` is none of those. A picture
     * big enough to look at is exactly where the focus is when someone presses one of them.
     */
    function onKeydown(event: KeyboardEvent) {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            step(event.key === "ArrowRight" ? 1 : -1);
            return;
        }

        if (event.key === "Backspace" || event.key === "Delete") {
            event.stopPropagation();
        }
    }

    /** Another image in the same batch, wrapping: the list is short and both ends are in sight. */
    function step(delta: number) {
        const count = batch.images.length;
        if (count === 0) return;

        onimageindex((currentIndex + delta + count) % count);
    }

    interface ContextRow {
        edgeId: string;
        /** The node at the other end, which is what the comparison window opens on. */
        otherId: string;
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
                    otherId: pickOther(edge),
                    // The neighbour's cover, not its first image: this names a node, and the card
                    // that the comparison window and the canvas both show is the cover.
                    otherName:
                        (other ? coverImage(other.data) : undefined)?.asset
                            .name ?? "?",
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
    <!--
        Keyed by position, never by `issue.code`: two files of one batch can be gone, and two
        `asset-missing` issues under one key threw `each_key_duplicate` — which takes the whole panel
        down rather than one badge. The card learned this first (`GenerationNode`).
    -->
    {#each batch.issues as issue, index (index)}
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

{#if image}
    <!--
        The image itself, at the width of the panel, with the filmstrip under it to switch it. This is
        the reason the filmstrip exists: at 44px a thumbnail says which image this is and nothing about
        what it looks like.

        `contain`, not `cover`: a picture worth looking at is a picture worth not cropping.
    -->
    <div
        class="main"
        role="button"
        tabindex="0"
        aria-label={t("inspector.imageHint")}
        onkeydown={onKeydown}
    >
        <AssetView {image} fit="contain" />
    </div>
{/if}

{#if image && batch.images.length > 1}
    <!--
        The pin, where the choice is being made: the image on screen is the one you want to stand for
        the node. Absent for a batch of one, because nothing can change; disabled on the image that is
        already the cover — which includes the implicit first image — so the state reads as a state
        rather than as a missing button. `covers.md` §6.
    -->
    <div class="field">
        <button
            class="pin"
            disabled={image.asset.hash === coverHash}
            onclick={() => oncover(image.asset.hash)}
        >
            {image.asset.hash === coverHash
                ? t("inspector.coverIs")
                : t("inspector.cover")}
        </button>
        <p class="hint">{t("inspector.coverHint")}</p>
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
                    class:cover={item.asset.hash === coverHash}
                    onclick={() => onimageindex(index)}
                    title={item.asset.name}
                >
                    <AssetView image={item} />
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
                <!--
                    Two buttons, not one inside the other: selecting the step and putting the two
                    nodes side by side are different things, and a button cannot contain a button.
                -->
                <div class="context">
                    <button
                        class="row"
                        onclick={() =>
                            onselect({ kind: "edge", id: row.edgeId })}
                    >
                        <span class="other">{row.otherName}</span>
                        {#if row.note}<span class="note">{row.note}</span>{/if}
                        <span class="summary">{row.summary}</span>
                    </button>
                    <button
                        class="compare"
                        onclick={() => oncompare(row.otherId)}
                        >{t("compare.action")}</button
                    >
                </div>
            {/each}
        {/if}

        {#if context.outgoing.length > 0}
            <span class="group-title">{t("inspector.outgoing")}</span>
            {#each context.outgoing as row (row.edgeId)}
                <div class="context">
                    <button
                        class="row"
                        onclick={() =>
                            onselect({ kind: "edge", id: row.edgeId })}
                    >
                        <span class="other">{row.otherName}</span>
                        {#if row.note}<span class="note">{row.note}</span>{/if}
                        <span class="summary">{row.summary}</span>
                    </button>
                    <button
                        class="compare"
                        onclick={() => oncompare(row.otherId)}
                        >{t("compare.action")}</button
                    >
                </div>
            {/each}
        {/if}
    {/if}
</div>

<!--
    Keyed on the image, because a section reads once and a `<details>` that stayed mounted
    would keep showing the previous image's dump. Keying remounts them, which also collapses
    them — the right state for an image nobody has looked at yet.
-->
{#key imageId}
    {#if raw !== undefined || !bytesHere}
        <CollapsibleDump title={t("inspector.raw")} load={rawSection} />
    {/if}

    {#if comfyNodes !== undefined || !bytesHere}
        <CollapsibleDump title={graphTitle} load={graphSection} />
    {/if}
{/key}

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

    .main {
        width: 100%;
        /*
         * Square, and the same box for every image in the batch. A box that resized itself to each
         * picture would move the filmstrip and the facts under it as the arrows are pressed, which is
         * the layout version of a lie: the page would twitch to say "this one is portrait".
         */
        aspect-ratio: 1;
        /*
         * And it may not be squeezed. The panel is a flex column, and a flex column shrinks its items
         * to fit; every other item stops at the height of its own text, while this one's height is
         * derived from `aspect-ratio` and its width from the panel — so its minimum is nothing, and it
         * is the one item with nothing to stop at.
         *
         * Measured on a real node, in the panel and not on paper: with a Forge parameter set the box
         * came out **2px** high, and with no parameters at all it was the full 315. That is why it was
         * reported as a picture area that appears on the nodes whose parameters *cannot* be read — the
         * correlation is with how much the panel has to say, not with the metadata.
         */
        flex: 0 0 auto;
        border: 1px solid var(--border);
        border-radius: 8px;
        overflow: hidden;
        background: var(--surface-2);
    }

    .main:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: 1px;
    }

    .thumb {
        padding: 0;
        /* The cover's mark is positioned against this. */
        position: relative;
        width: 44px;
        height: 44px;
        border: 1px solid var(--border);
        border-radius: 6px;
        overflow: hidden;
        background: var(--surface-2);
        cursor: pointer;
    }

    /*
        Which thumbnail is the cover, without having to click anything to find out. A dot rather than a
        border, because the border is already saying which image is on screen.
    */
    .thumb.cover::after {
        content: "";
        position: absolute;
        right: 2px;
        bottom: 2px;
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--accent);
        box-shadow: 0 0 0 1px var(--surface);
    }

    .pin {
        padding: 4px 8px;
        border: 1px solid var(--border);
        border-radius: 6px;
        background: var(--surface-2);
        color: var(--text);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
    }

    .pin:hover:not(:disabled) {
        border-color: var(--accent);
    }

    .pin:disabled {
        color: var(--text-dim);
        cursor: default;
    }

    .thumb.active {
        border-color: var(--accent);
        box-shadow: 0 0 0 2px var(--accent-soft);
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
        align-items: stretch;
        gap: 4px;
    }

    .context .row {
        display: flex;
        flex: 1 1 auto;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
        padding: 5px 7px;
        border: 1px solid var(--border);
        border-radius: 7px;
        background: var(--surface-2);
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
    }

    .context .row:hover {
        border-color: var(--accent);
    }

    .compare {
        align-self: flex-start;
        padding: 4px 6px;
        border: 1px solid var(--border);
        border-radius: 6px;
        background: var(--surface);
        color: var(--text-dim);
        font: inherit;
        font-size: 11px;
        cursor: pointer;
    }

    .compare:hover {
        border-color: var(--accent);
        color: var(--text);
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
