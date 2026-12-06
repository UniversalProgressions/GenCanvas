<script lang="ts">
    import { compareParams } from "../../domain";
    import { untrack } from "svelte";
    import AssetView from "../canvas/AssetView.svelte";
    import { summarizeComparison } from "../canvas/comparison";
    import { coverImage } from "../canvas/cover";
    import type { AtlasEdge, AtlasNode } from "../canvas/types";
    import { t } from "../i18n/index.svelte";
    import {
        IDENTITY,
        pan,
        sameScale,
        zoomAbout,
        type Transform,
    } from "./transform";

    /**
     * One half of the window: which node it holds, which image of it, and how it is being looked at.
     *
     * A slot rather than a pair, and deliberately unsynchronised with the other one beyond the one
     * button that copies a transform. Image *i* of two different recipes has no shared meaning, so any
     * pairing this component did by itself would be a claim it cannot support — see the design's §3.
     */
    interface Slot {
        nodeId: string;
        index: number;
        transform: Transform;
    }

    type Side = "left" | "right";

    interface Props {
        /** The pair to open on, with the images the sidebar was showing. */
        left: { nodeId: string; index: number };
        right: { nodeId: string; index: number };
        nodes: AtlasNode[];
        edges: AtlasEdge[];
        /**
         * Which image of each node the shell remembers.
         *
         * Read, never written: swapping a half to another node should open on the image that node was
         * last showing rather than on its first, but the shell's map is the *sidebar's* memory and the
         * window is a look at two nodes, not a visit to them.
         */
        indices: Record<string, number>;
        onclose: () => void;
    }

    let { left, right, nodes, edges, indices, onclose }: Props = $props();

    /**
     * Read once, on purpose: the window is created when it opens and unmounted when it closes, so its
     * starting pair is a starting pair. `untrack` is that statement in code — the warning it silences
     * is the one that would be right if this component lived on between opens.
     */
    let slots = $state<Record<Side, Slot>>(
        untrack(() => ({
            left: {
                nodeId: left.nodeId,
                index: left.index,
                transform: { ...IDENTITY },
            },
            right: {
                nodeId: right.nodeId,
                index: right.index,
                transform: { ...IDENTITY },
            },
        })),
    );

    /**
     * The half the arrows and the sync act on.
     *
     * Left until someone acts on the right, so the ring is never absent: the window is always about
     * one of the two halves, and an unfocused window with no ring would leave "where do the arrows
     * go" unanswered.
     */
    let focused = $state<Side>("left");

    const nodeOf = (slot: Slot) =>
        nodes.find((item) => item.id === slot.nodeId);
    const batchOf = (slot: Slot) => nodeOf(slot)?.data.batch;
    const imageOf = (slot: Slot) => {
        const images = batchOf(slot)?.images ?? [];
        return images[slot.index] ?? images[0];
    };

    /**
     * What a node is called in the picker: the same thing the sidebar's context rows call it, so a
     * click on "Anima_00003.png" lands in a window that also says "Anima_00003.png".
     */
    function nameOf(node: AtlasNode): string {
        // The node's cover, so the picker names a node the way the card and the sidebar do.
        return coverImage(node.data)?.asset.name ?? node.id;
    }

    /** Pure and derived, so a swap to another node reads the new batch's parameters immediately. */
    const summary = $derived(
        summarizeComparison(
            compareParams(
                batchOf(slots.left)?.params,
                batchOf(slots.right)?.params,
            ),
        ),
    );

    /**
     * The note on this step — when there is exactly one step.
     *
     * Several edges between the same pair have no obvious one to show, and no edge means the two
     * nodes are not a step at all. Both fall back to the diff alone, which is the reason the window
     * works for *any* pair rather than only for pairs the graph already joined.
     */
    const note = $derived.by(() => {
        const a = slots.left.nodeId;
        const b = slots.right.nodeId;
        const joining = edges.filter(
            (edge) =>
                (edge.source === a && edge.target === b) ||
                (edge.source === b && edge.target === a),
        );
        return joining.length === 1
            ? (joining[0]?.data?.note?.trim() ?? "")
            : "";
    });

    const scalesMatch = $derived(
        sameScale(slots.left.transform, slots.right.transform),
    );

    /**
     * The gesture table from the design's §4, in code.
     *
     * The wheel zooms the half it is over and goes no further; the column beside it scrolls natively,
     * because this handler is on the stage and not on the overlay.
     */
    const ZOOM_STEP = 1.1;

    function zoom(side: Side, event: WheelEvent) {
        event.preventDefault();
        event.stopPropagation();

        const box = (
            event.currentTarget as HTMLElement
        ).getBoundingClientRect();
        const factor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
        const at = { x: event.clientX - box.left, y: event.clientY - box.top };

        slots[side] = {
            ...slots[side],
            transform: zoomAbout(slots[side].transform, factor, at),
        };
        focused = side;
    }

    let drag = $state<{
        side: Side;
        pointer: number;
        x: number;
        y: number;
    } | null>(null);

    function startDrag(side: Side, event: PointerEvent) {
        if (event.button !== 0) return;
        event.preventDefault();

        const stage = event.currentTarget as HTMLElement;
        stage.setPointerCapture(event.pointerId);
        drag = {
            side,
            pointer: event.pointerId,
            x: event.clientX,
            y: event.clientY,
        };
        focused = side;
    }

    function moveDrag(event: PointerEvent) {
        const started = drag;
        if (started === null || started.pointer !== event.pointerId) return;

        const dx = event.clientX - started.x;
        const dy = event.clientY - started.y;
        drag = { ...started, x: event.clientX, y: event.clientY };
        slots[started.side] = {
            ...slots[started.side],
            transform: pan(slots[started.side].transform, dx, dy),
        };
    }

    function endDrag(event: PointerEvent) {
        const started = drag;
        if (started === null || started.pointer !== event.pointerId) return;

        const stage = event.currentTarget as HTMLElement;
        if (stage.hasPointerCapture(event.pointerId)) {
            stage.releasePointerCapture(event.pointerId);
        }
        drag = null;
    }

    /**
     * The arrows step the half that has the picture.
     *
     * On the stage rather than on the half, because the node picker is a `<select>` and a select's
     * arrows are its own business: the ring says which half is being acted on, and this handler says
     * where the arrows land. Both are true of the half whose picture has focus.
     */
    function onStageKey(side: Side, event: KeyboardEvent) {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        step(side, event.key === "ArrowRight" ? 1 : -1);
    }

    /**
     * The two delete keys stop at the window.
     *
     * The canvas deletes the selected node on `Backspace` and `Delete` from a listener on `window`,
     * and the library's guard spares inputs, textareas, selects and contenteditable elements and
     * nothing else — none of this window is one of those. Stopping them here keeps an event that
     * started inside the window from reaching that listener; `canDelete={false}` on the canvas is
     * what covers the other half of the problem, a keystroke that arrives after focus has slipped
     * outside (there is no focus trap: this is a window to look through, and Tab can leave it).
     */
    function onOverlayKey(event: KeyboardEvent) {
        if (event.key === "Backspace" || event.key === "Delete") {
            event.stopPropagation();
        }
    }

    /**
     * A wheel over the backdrop does nothing at all — to the canvas, and to the page behind it either.
     *
     * `preventDefault` rather than nothing, because the browser's default for a wheel nothing handled
     * is to scroll the nearest scrollable ancestor, which here is the document: a wheel off the edge of
     * a picture would walk the page under the window.
     *
     * The column is let through. A batch longer than the column has to be scrollable, and cancelling
     * the event here would take that away from it — this handler runs after the column's own, and the
     * default action is only performed once the event has finished bubbling.
     */
    function onOverlayWheel(event: WheelEvent) {
        if ((event.target as Element | null)?.closest(".column")) return;
        event.preventDefault();
    }

    function chooseNode(side: Side, nodeId: string) {
        slots[side] = {
            ...slots[side],
            nodeId,
            // The index belonged to the batch that is going away. The transform stays: keeping the
            // same zoom across a swap is what makes two nodes comparable at the same detail, which is
            // the whole reason the halves are independent to begin with.
            index: indices[nodeId] ?? 0,
        };
        focused = side;
    }

    function chooseImage(side: Side, index: number) {
        slots[side] = { ...slots[side], index };
        focused = side;
    }

    /** Another image of the same batch, wrapping, exactly as the sidebar's arrows do. */
    function step(side: Side, delta: number) {
        const count = batchOf(slots[side])?.images.length ?? 0;
        if (count === 0) return;

        chooseImage(side, (slots[side].index + delta + count) % count);
    }

    /** Back to fitted — the way out of a pan that has pushed the picture out of sight. */
    function fit(side: Side) {
        slots[side] = { ...slots[side], transform: { ...IDENTITY } };
        focused = side;
    }

    /** Copy the focused half's transform onto the other, for when the question *is* "the same". */
    function sync() {
        const other: Side = focused === "left" ? "right" : "left";
        slots[other] = {
            ...slots[other],
            transform: { ...slots[focused].transform },
        };
    }
</script>

<svelte:window
    onkeydown={(event) => {
        if (event.key === "Escape") onclose();
    }}
/>

<!--
    One snippet for both halves. The two are the same thing with a different node in them, and the
    only way they differ is which slot they read — which is why "both columns wired to one index" is a
    one-character mistake and why the browser lane asserts it.
-->
{#snippet half(side: Side)}
    {@const slot = slots[side]}
    {@const image = imageOf(slot)}
    <section
        class="half"
        class:focused={focused === side}
        class:right={side === "right"}
        onfocusin={() => (focused = side)}
    >
        <div class="pane">
            <div class="head">
                <select
                    class="which"
                    aria-label={t("compare.choose")}
                    value={slot.nodeId}
                    onchange={(event) =>
                        chooseNode(side, event.currentTarget.value)}
                >
                    {#each nodes as item (item.id)}
                        <option value={item.id}>{nameOf(item)}</option>
                    {/each}
                </select>
                <button
                    class="zoom"
                    title={t("compare.fit")}
                    aria-label={t("compare.fitLabel", {
                        scale: slot.transform.scale.toFixed(2),
                    })}
                    onclick={() => fit(side)}
                    >×{slot.transform.scale.toFixed(2)}</button
                >
            </div>

            {#if image}
                <div
                    class="stage"
                    class:dragging={drag?.side === side}
                    role="button"
                    tabindex="0"
                    aria-label={t("compare.view")}
                    onwheel={(event) => zoom(side, event)}
                    onpointerdown={(event) => startDrag(side, event)}
                    onpointermove={moveDrag}
                    onpointerup={endDrag}
                    onpointercancel={endDrag}
                    onkeydown={(event) => onStageKey(side, event)}
                >
                    <!--
                        `transform-origin: 0 0` is not decoration: the arithmetic in `transform.ts`
                        puts a content point at `x + c * scale`, which is an origin at the box's own
                        corner. Any other origin and zooming at the cursor drifts.
                    -->
                    <div
                        class="film"
                        style="transform: translate({slot.transform.x}px, {slot
                            .transform.y}px) scale({slot.transform.scale})"
                    >
                        <AssetView {image} fit="contain" />
                    </div>
                </div>

                <p class="facts">
                    <span class="name" title={image.asset.name}
                        >{image.asset.name}</span
                    >
                    {#if image.seed !== undefined}
                        <span class="seed">· {image.seed}</span>
                    {/if}
                </p>
            {/if}
        </div>

        <!--
            The column is last in the markup for both halves and `row-reverse` puts it on the *outer*
            edge of the left one: one description of a half, and the two images end up adjacent across
            the middle column while the far column never moves when the near one is scrolled.
        -->
        <div class="column" aria-label={t("compare.images")}>
            {#each batchOf(slot)?.images ?? [] as item, index (item.id)}
                <button
                    class="thumb"
                    class:active={index === slot.index}
                    onclick={() => chooseImage(side, index)}
                    title={item.asset.name}
                >
                    <AssetView image={item} />
                </button>
            {/each}
        </div>
    </section>
{/snippet}

<div
    class="window"
    role="dialog"
    aria-modal="true"
    aria-label={t("compare.title")}
    tabindex="-1"
    onkeydown={onOverlayKey}
    onwheel={onOverlayWheel}
>
    {@render half("left")}

    <div class="middle">
        <button class="close" onclick={onclose} aria-label={t("compare.close")}
            >×</button
        >

        {#if note !== ""}
            <p class="note">{note}</p>
        {/if}
        <p class="summary">{summary}</p>

        <div class="foot">
            {#if !scalesMatch}
                <!--
                    Deliberately not `--warn`: that colour means "this file has a problem", and this
                    is not that. It is a fact about two zooms that the readouts above already show,
                    said in words because the numbers are two hundred pixels apart.
                -->
                <p class="mismatch">{t("compare.mismatch")}</p>
            {/if}
            <button class="sync" onclick={sync}>{t("compare.sync")}</button>
        </div>
    </div>

    {@render half("right")}
</div>

<style>
    .window {
        position: fixed;
        inset: 0;
        z-index: 10;
        display: flex;
        align-items: stretch;
        /*
            Two pictures and a diff need room. Measured, not guessed: the browser lane runs a 414px
            viewport, and a window that followed the viewport down to it gave each picture 7px. The
            rest of this app is a desktop surface wider than its viewport too — the sidebar is 340px
            and the canvas is whatever the graph needs — so the window scrolls rather than folding up.
        */
        overflow: auto;
        background: color-mix(in srgb, var(--bg) 94%, transparent);
    }

    .half {
        display: flex;
        flex: 1 1 0;
        min-width: 320px;
    }

    /*
        The left half's column is on its left, and the right half's on its right. Reversing the left
        one is what lets a single snippet describe both; the DOM order is the same in each, so what
        moves is only which edge the column sits against.
    */
    .half:not(.right) {
        flex-direction: row-reverse;
    }

    /* The same ring a selected card wears: one language for "this is the thing you are acting on". */
    .half.focused {
        box-shadow: inset 0 0 0 2px var(--accent);
    }

    .pane {
        display: flex;
        flex: 1 1 0;
        flex-direction: column;
        gap: 6px;
        min-width: 0;
        padding: 8px;
    }

    .head {
        display: flex;
        align-items: center;
        gap: 8px;
    }

    .which {
        flex: 1 1 auto;
        min-width: 0;
        padding: 2px 4px;
        border: 1px solid var(--border);
        border-radius: 5px;
        background: var(--surface);
        color: var(--text);
        font: inherit;
        font-size: 12px;
    }

    .zoom {
        flex: 0 0 auto;
        padding: 2px 6px;
        border: 1px solid var(--border);
        border-radius: 5px;
        background: var(--surface);
        color: var(--text-dim);
        font: inherit;
        font-size: 11px;
        font-variant-numeric: tabular-nums;
        cursor: pointer;
    }

    /*
        The two stages are the same box: `flex: 1 1 0` inside two equal halves, so "equal" is a
        consequence of the layout rather than a number that has to be kept in step by hand. No fixed
        ratio — the sidebar's box is square because the panel is narrow, and here the room is worth
        using.
    */
    .stage {
        position: relative;
        flex: 1 1 0;
        min-height: 0;
        overflow: hidden;
        border: 1px solid var(--border);
        border-radius: 8px;
        background: var(--surface-2);
        cursor: grab;
        /* The pointer handlers own the drag; without this the browser scrolls the page instead. */
        touch-action: none;
        /* Focus is visible as the half's ring, which follows focus into it — one ring, not two. */
        outline: none;
    }

    .stage.dragging {
        cursor: grabbing;
    }

    .film {
        width: 100%;
        height: 100%;
        transform-origin: 0 0;
    }

    .facts {
        display: flex;
        gap: 4px;
        margin: 0;
        color: var(--text-dim);
        font-size: 11px;
    }

    .facts .name {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
    }

    .column {
        display: flex;
        flex: 0 0 64px;
        flex-direction: column;
        gap: 4px;
        padding: 6px 4px;
        overflow-y: auto;
        /* A wheel that reaches the end of the column stops there instead of scrolling the page. */
        overscroll-behavior: contain;
        background: var(--surface-2);
    }

    .thumb {
        /*
            Never shrink. A flex column squeezes its items to fit, and an `aspect-ratio` box is no
            exception — forty images would be forty slivers instead of a column that scrolls, which
            is the one thing this column has to do.
        */
        flex: 0 0 auto;
        width: 100%;
        aspect-ratio: 1;
        padding: 0;
        overflow: hidden;
        border: 1px solid var(--border);
        border-radius: 6px;
        background: none;
        cursor: pointer;
    }

    .thumb.active {
        border-color: var(--accent);
        box-shadow: 0 0 0 2px var(--accent-soft);
    }

    .middle {
        display: flex;
        flex: 0 0 240px;
        flex-direction: column;
        gap: 10px;
        padding: 10px;
        border-inline: 1px solid var(--border);
        background: var(--surface);
        font-size: 12px;
        overflow-y: auto;
    }

    .close {
        align-self: flex-end;
        border: 0;
        background: transparent;
        color: var(--text-dim);
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
    }

    .note,
    .summary,
    .mismatch {
        margin: 0;
    }

    .summary {
        color: var(--text-dim);
        white-space: pre-wrap;
    }

    .foot {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin-top: auto;
    }

    .mismatch {
        color: var(--text);
        font-size: 11px;
    }

    .sync {
        padding: 4px 8px;
        border: 1px solid var(--border);
        border-radius: 6px;
        background: var(--surface-2);
        color: var(--text);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
    }
</style>
