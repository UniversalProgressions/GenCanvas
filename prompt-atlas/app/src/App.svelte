<script lang="ts">
    import type { SkippedFile } from "prompt-atlas-shared";
    import AtlasCanvas from "./lib/canvas/AtlasCanvas.svelte";
    import { releaseBatches } from "./lib/canvas/assets";
    import { seenHashes } from "./lib/canvas/ingest";
    import { SKIPPED_REASON_KEYS } from "./lib/canvas/issues";
    import type {
        AtlasEdge,
        AtlasNode,
        AtlasSelection,
    } from "./lib/canvas/types";
    import type {
        DirectoryImportCode,
        DirectoryImportFailure,
        DirectorySource,
    } from "./lib/directory-source";
    import { i18n, setLocale, t } from "./lib/i18n/index.svelte";
    import type { MessageKey } from "./lib/i18n/messages";
    import Inspector from "./lib/inspector/Inspector.svelte";

    interface Props {
        /**
         * How to ask for a directory. Injected by the entry point rather than imported, for
         * the reason in `directory-source.ts`: this component renders the outcome and is not
         * allowed to know there is a server. A test can therefore hand it one that answers
         * without a server at all.
         */
        importDirectory: DirectorySource;
    }

    let { importDirectory }: Props = $props();

    /**
     * `$state.raw` for the graph arrays: Svelte Flow syncs bound arrays by
     * reassigning them, and the nodes carry File-backed batches we do not want
     * deep-proxied.
     */
    let nodes = $state.raw<AtlasNode[]>([]);
    let edges = $state.raw<AtlasEdge[]>([]);
    let skipped = $state<SkippedFile[]>([]);
    let selection = $state<AtlasSelection | null>(null);

    /**
     * Door B's half of the app: a path, the request, and what came back.
     *
     * The canvas is driven through its own little API rather than by building nodes here,
     * because placing a node needs the viewport transform and this file has no business
     * knowing about viewports. `seenHashes` is the one thing borrowed from the canvas, and
     * it is a pure function about the graph this file already owns.
     */
    let canvas = $state<ReturnType<typeof AtlasCanvas>>();
    let dirPath = $state("");
    let importing = $state(false);
    let importError = $state<DirectoryImportFailure | null>(null);

    const IMPORT_ERROR_KEYS: Record<DirectoryImportCode, MessageKey> = {
        DIR_UNREADABLE: "import.error.unreadable",
        DIR_TOO_LARGE: "import.error.tooLarge",
        REQUEST_FAILED: "import.error.refused",
        UNREACHABLE: "import.error.unreachable",
    };

    async function handleImport(event: SubmitEvent) {
        event.preventDefault();
        const dir = dirPath.trim();
        if (dir === "" || importing) return;

        importing = true;
        importError = null;
        try {
            const result = await importDirectory(
                dir,
                seenHashes(nodes.map((node) => node.data.batch)),
            );

            if (!result.ok) {
                importError = result;
                return;
            }

            // This component renders the canvas, so the reference is set long before a user
            // can submit the form; the optional chain is there for the type, not for a case
            // that happens — a silent no-op here is what the browser test would catch.
            canvas?.addBatches(result.batches);
            if (result.skipped.length > 0) handleSkipped(result.skipped);
        } finally {
            importing = false;
        }
    }

    function handleSkipped(files: SkippedFile[]) {
        skipped = [...skipped, ...files];
    }

    function handleNote(edgeId: string, note: string) {
        edges = edges.map((edge) =>
            edge.id === edgeId
                ? { ...edge, data: { ...edge.data, note } }
                : edge,
        );
    }

    /**
     * Node annotations. Both spread the existing `data` so `batch` keeps its
     * identity — a new reference there would re-derive every image in the card
     * and the inspector on each keystroke.
     */
    function handleNodeNote(nodeId: string, note: string) {
        nodes = nodes.map((node) =>
            node.id === nodeId
                ? { ...node, data: { ...node.data, note } }
                : node,
        );
    }

    function handleNodePivot(nodeId: string, pivot: boolean) {
        nodes = nodes.map((node) =>
            node.id === nodeId
                ? { ...node, data: { ...node.data, pivot } }
                : node,
        );
    }

    function handleDeleteEdge(edgeId: string) {
        edges = edges.filter((edge) => edge.id !== edgeId);
        selection = null;
    }

    /**
     * Deleting a node takes its edges with it: an edge with a missing endpoint is
     * not a smaller graph, it is a broken one. Svelte Flow applies the same rule
     * when the keyboard deletes a node (`getElementsToRemove` asks for the
     * connected edges too), so both ways of deleting agree on what a node is.
     *
     * The batch's object URLs go with it — they are owned by whoever created the
     * images, and nothing else holds a reference to them.
     */
    function handleDeleteNode(nodeId: string) {
        const node = nodes.find((item) => item.id === nodeId);
        if (node) releaseBatches([node.data.batch]);

        nodes = nodes.filter((item) => item.id !== nodeId);
        edges = edges.filter(
            (edge) => edge.source !== nodeId && edge.target !== nodeId,
        );
        selection = null;
    }

    function clear() {
        releaseBatches(nodes.map((node) => node.data.batch));
        nodes = [];
        edges = [];
        skipped = [];
        selection = null;
    }
</script>

<div class="app">
    <header>
        <div class="brand">
            <h1>Prompt Atlas</h1>
            <p>{t("app.tagline")}</p>
        </div>

        <!--
            Door B. The other door is the drop zone the canvas owns; this one asks the
            server to read a directory that is already on the disk, which is the shape of
            "my renders are in the ComfyUI output folder and I do not want a second copy".
            A form rather than a button, so Enter submits.
        -->
        <form class="import" onsubmit={handleImport}>
            <input
                type="text"
                bind:value={dirPath}
                placeholder={t("import.placeholder")}
                aria-label={t("import.label")}
                spellcheck="false"
                autocomplete="off"
            />
            <button
                type="submit"
                disabled={importing || dirPath.trim() === ""}
            >
                {importing ? t("import.working") : t("import.button")}
            </button>
        </form>

        <div class="actions">
            <span class="count"
                >{t("app.nodeCount", {
                    count: nodes.length,
                })}{#if edges.length > 0}
                    · {t("app.edgeCount", { count: edges.length })}{/if}</span
            >

            <div class="locale">
                <button
                    class:active={i18n.locale === "zh"}
                    onclick={() => setLocale("zh")}>中文</button
                >
                <button
                    class:active={i18n.locale === "en"}
                    onclick={() => setLocale("en")}>EN</button
                >
            </div>

            <button
                class="clear"
                onclick={clear}
                disabled={nodes.length === 0 && edges.length === 0}
            >
                {t("app.clear")}
            </button>
        </div>
    </header>

    {#if importError}
        <!--
            Nothing was imported, so this is not the skipped-files panel: that one lists
            files that were read and refused, one row each. This is one answer about the
            whole request.
        -->
        <div class="notice" role="alert">
            <strong>{t(IMPORT_ERROR_KEYS[importError.code])}</strong>
            {#if importError.message}
                <span class="detail">{importError.message}</span>
            {/if}
            <button
                onclick={() => (importError = null)}
                aria-label={t("notice.dismiss")}
            >
                ×
            </button>
        </div>
    {/if}

    <div class="body">
        <main>
            <AtlasCanvas
                bind:this={canvas}
                bind:nodes
                bind:edges
                onskipped={handleSkipped}
                onselect={(next) => (selection = next)}
            />
        </main>

        {#if selection}
            <Inspector
                {selection}
                {nodes}
                {edges}
                onselect={(next) => (selection = next)}
                onnote={handleNote}
                onnodenote={handleNodeNote}
                onpivot={handleNodePivot}
                ondelete={handleDeleteEdge}
                onnodedelete={handleDeleteNode}
            />
        {/if}
    </div>

    {#if skipped.length > 0}
        <aside class="skipped">
            <div class="skipped-head">
                <strong>{t("skipped.title", { count: skipped.length })}</strong>
                <button
                    onclick={() => (skipped = [])}
                    aria-label={t("skipped.dismiss")}
                >
                    ×
                </button>
            </div>
            <ul>
                {#each skipped as file, index (index)}
                    <li>
                        <span class="name" title={file.fileName}
                            >{file.fileName}</span
                        >
                        <span class="reason"
                            >{t(SKIPPED_REASON_KEYS[file.reason])}</span
                        >
                    </li>
                {/each}
            </ul>
        </aside>
    {/if}
</div>

<style>
    .app {
        display: flex;
        flex-direction: column;
        height: 100%;
        overflow: hidden;
    }

    header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: 10px 16px;
        background: var(--surface);
        border-bottom: 1px solid var(--border);
        flex: none;
    }

    h1 {
        margin: 0;
        font-size: 15px;
        font-weight: 600;
        letter-spacing: 0.2px;
    }

    .brand p {
        margin: 1px 0 0;
        font-size: 12px;
        color: var(--text-dim);
    }

    .actions {
        display: flex;
        align-items: center;
        gap: 10px;
    }

    .count {
        font-size: 12px;
        color: var(--text-dim);
    }

    .locale {
        display: flex;
        border: 1px solid var(--border);
        border-radius: 7px;
        overflow: hidden;
    }

    .locale button {
        padding: 3px 9px;
        font-size: 12px;
        background: transparent;
        border: 0;
        cursor: pointer;
        color: var(--text-dim);
    }

    .locale button.active {
        background: var(--accent-soft);
        color: var(--accent);
    }

    .clear {
        padding: 4px 10px;
        font-size: 12px;
        background: var(--surface-2);
        border: 1px solid var(--border);
        border-radius: 7px;
        cursor: pointer;
    }

    .clear:disabled {
        opacity: 0.45;
        cursor: not-allowed;
    }

    .body {
        display: flex;
        flex: 1;
        min-height: 0;
    }

    main {
        position: relative;
        flex: 1;
        min-width: 0;
        min-height: 0;
    }

    .skipped {
        position: absolute;
        right: 16px;
        bottom: 16px;
        width: 300px;
        max-height: 40vh;
        display: flex;
        flex-direction: column;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 10px;
        box-shadow: var(--shadow);
        overflow: hidden;
        font-size: 12px;
    }

    .skipped-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 8px 10px;
        border-bottom: 1px solid var(--border);
        background: var(--warn-soft);
        color: var(--warn);
    }

    .skipped-head button {
        background: transparent;
        border: 0;
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        color: inherit;
    }

    .skipped ul {
        margin: 0;
        padding: 4px 0;
        list-style: none;
        overflow-y: auto;
    }

    .skipped li {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 3px 10px;
    }

    .name {
        font-family: var(--mono);
        font-size: 11px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .reason {
        flex: none;
        color: var(--text-dim);
    }

    /*
     * Door B's field. Flexible but capped: a long path should be readable, and the
     * header should still have room for the count and the buttons at its right.
     */
    .import {
        display: flex;
        flex: 1 1 auto;
        gap: 6px;
        min-width: 0;
        max-width: 520px;
    }

    .import input {
        flex: 1 1 auto;
        min-width: 0;
        padding: 5px 8px;
        font: inherit;
        font-size: 13px;
        font-family: var(--mono);
        color: inherit;
        background: var(--surface-2);
        border: 1px solid var(--border);
        border-radius: 6px;
    }

    .import input::placeholder {
        font-family: var(--sans);
        color: var(--text-dim);
    }

    .import button {
        flex: none;
        padding: 5px 12px;
        font: inherit;
        font-size: 13px;
        color: var(--text);
        background: var(--surface-2);
        border: 1px solid var(--border);
        border-radius: 6px;
        cursor: pointer;
    }

    .import button:hover:not(:disabled) {
        border-color: var(--accent);
        color: var(--accent);
    }

    .import button:disabled {
        color: var(--text-dim);
        cursor: default;
    }

    /*
     * One answer about a whole request, as opposed to the panel below, which lists
     * files. Wears the danger tone because nothing arrived.
     */
    .notice {
        display: flex;
        align-items: center;
        gap: 10px;
        flex: none;
        padding: 7px 16px;
        font-size: 13px;
        color: var(--danger);
        background: var(--danger-soft);
        border-bottom: 1px solid var(--border);
    }

    .notice .detail {
        flex: 1 1 auto;
        min-width: 0;
        font-family: var(--mono);
        font-size: 11px;
        color: var(--text-dim);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .notice button {
        flex: none;
        margin-left: auto;
        padding: 0 4px;
        font: inherit;
        font-size: 16px;
        line-height: 1;
        color: inherit;
        background: none;
        border: none;
        cursor: pointer;
    }
</style>
