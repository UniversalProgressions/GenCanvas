<script lang="ts">
    import type { AtlasProjectRecord, SkippedFile } from "prompt-atlas-shared";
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
    import { housekeeping } from "./lib/housekeeping";
    import CompareWindow from "./lib/compare/CompareWindow.svelte";
    import { i18n, setLocale, t } from "./lib/i18n/index.svelte";
    import type { MessageKey } from "./lib/i18n/messages";
    import { formatBytes } from "./lib/inspector/format";
    import { folderOf } from "./lib/paths";
    import { pendingUploads, recordFromGraph } from "./lib/project";
    import {
        projectFailureKey,
        type ProjectSession,
    } from "./lib/project-session.svelte";
    import {
        forget,
        recents,
        remember,
        type Recent,
    } from "./lib/recents.svelte";
    import Inspector from "./lib/inspector/Inspector.svelte";

    interface Props {
        /**
         * How to ask for a directory. Injected by the entry point rather than imported, for
         * the reason in `directory-source.ts`: this component renders the outcome and is not
         * allowed to know there is a server. A test can therefore hand it one that answers
         * without a server at all.
         */
        importDirectory: DirectorySource;
        /**
         * This tab's project: which one is open, what is running, what to tell the user.
         *
         * Injected for the same reason, and it is the same rule: `project-session.svelte.ts` is
         * compiled on this side of the guard, so it may be named here — the client that talks to the
         * server may not, and the entry point is what joins them.
         */
        projects: ProjectSession;
    }

    let { importDirectory, projects }: Props = $props();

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
        ABORTED: "import.error.aborted",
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

    /**
     * Pin one of a node's images as its cover.
     *
     * The hash, not an index: `covers.md` §2 — the batch's order is the record's, and an index would be
     * a promise about it that nothing else in the format makes. Spreading `data` keeps `batch`'s
     * identity, as the note and pivot handlers do, or every image in the card would be re-derived.
     */
    function handleNodeCover(nodeId: string, cover: string) {
        nodes = nodes.map((node) =>
            node.id === nodeId
                ? { ...node, data: { ...node.data, cover } }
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

        // The image that node was showing goes with it: a later node that reused the id would
        // otherwise open on an index that meant nothing to it.
        const { [nodeId]: _forgotten, ...rest } = indices;
        indices = rest;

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
        compare = undefined;
    }

    /**
     * The project half.
     *
     * Three entries and one field, because "new" and "open" are the same call: a relative path is a
     * name under the server's projects root (`docs/api-wiring.md`), an absolute one is a path. They
     * differ only in what the field means to the person typing in it, so the field says which one it
     * is and the call does not care.
     */
    let asking = $state<"new" | "open" | undefined>();
    let field = $state("");
    /** A path the user asked for, waiting on the answer to "this replaces what is on screen". */
    let confirming = $state<string>();
    /**
     * The path the last open was about.
     *
     * Kept for the one offer that needs it back: `ROOT_MISSING` is a refusal, so there is no project
     * left to ask where the files are, and the folder the file is in is the answer.
     */
    let triedPath = $state<string>();

    const projectBusy = $derived(projects.busy !== undefined);

    function ask(kind: "new" | "open") {
        asking = asking === kind ? undefined : kind;
        field = "";
    }

    function handleProject(event: SubmitEvent) {
        event.preventDefault();

        const wanted = field.trim();
        if (wanted === "" || asking === undefined) return;

        asking = undefined;
        field = "";
        void openInto(wanted);
    }

    /**
     * Ask before replacing a canvas that has something on it.
     *
     * A journal is not a document that was saved a moment ago: what is on the canvas may be a drop
     * nobody has written down yet, and replacing it silently is the one thing here that loses work
     * with no way back.
     */
    async function openInto(path: string) {
        if (nodes.length > 0) {
            confirming = path;
            return;
        }

        await replaceWith(path);
    }

    /**
     * Open first, clear second.
     *
     * The other order would empty the canvas before finding out whether the project can be read at
     * all, so a path typed wrong would cost the atlas that was already there.
     */
    async function replaceWith(path: string) {
        confirming = undefined;
        triedPath = path;

        const graph = await projects.open(path);
        if (graph === undefined) return;

        clear();
        canvas?.showProject(graph);
        // Nothing ticked and nothing asked of a project that is no longer open: the two decisions in
        // the panel belong to the project they were made about, and so does which image of which node
        // was on screen — node ids are the file's, and another project's could collide with them.
        collecting = false;
        removing = [];
        indices = {};
        // And so does the window: it is about two nodes of the graph that is going away, and a slot
        // left pointing at a node id that is no longer in the graph has no image to show.
        compare = undefined;
        // Written down now that it worked rather than when it was asked for — a path that failed is
        // not one to offer again. This is what a reload reopens from; there is nowhere else.
        remember(path, projects.project?.record.name ?? path);
    }

    /**
     * Open one from the list.
     *
     * The same route the field takes, because it is the same thing: a path that worked once. It
     * goes through `openInto` for the same reason the field does — a list is not a licence to
     * replace a canvas without asking.
     */
    function pick(item: Recent) {
        asking = undefined;
        field = "";
        void openInto(item.path);
    }

    /** The folder the failed open's path is in, when there is one to point at. */
    const folder = $derived(
        projects.notice?.key === "project.error.rootMissing"
            ? folderOf(triedPath ?? "")
            : undefined,
    );

    /**
     * The way out of `ROOT_MISSING`.
     *
     * Not this app's invention: the server takes the folder a project sits in as its location when
     * the folder is what was pointed at, rather than believing the record — which is what makes a
     * moved project openable at all. It goes through `openInto` because it opens a project, and an
     * open can replace a canvas.
     */
    function useFolder() {
        if (folder === undefined) return;
        void openInto(folder);
    }

    /**
     * The housekeeping panel: whether it is showing, and the two decisions it carries.
     *
     * Neither decision touches the disk when it is made — both are arguments to the next save,
     * which is what the panel says and why ticking a file changes nothing on its own.
     */
    let tidying = $state(false);
    let collecting = $state(false);
    /** Orphan paths the user ticked, exactly as the panel showed them. */
    let removing = $state<string[]>([]);

    /**
     * Which image of each node is on screen.
     *
     * In the shell because the inspector remounts on every selection, and this is the one piece of a
     * node's state that has to survive that: coming back to a node should find the image you were
     * looking at, not the first one again. Keyed by node id, and forgotten when the node goes.
     */
    let indices = $state<Record<string, number>>({});

    /**
     * The comparison window: which two nodes it is looking at, and which image of each.
     *
     * In the shell rather than in the sidebar because it covers the canvas, and covering the canvas
     * is what turns the canvas's delete keys off (`canDelete` below) — a fact the canvas has to hear
     * about, so the shell is the lowest place it can live.
     */
    let compare = $state<{
        left: { nodeId: string; index: number };
        right: { nodeId: string; index: number };
    }>();

    /**
     * Open the window on the node being inspected and one of its neighbours.
     *
     * Both halves start on the image the sidebar is showing for them, because "compare *this* picture
     * with that node" is the request — starting again at the first image of each batch would throw
     * away the one thing the user had just chosen.
     */
    function compareWith(here: string, otherId: string) {
        compare = {
            left: { nodeId: here, index: indices[here] ?? 0 },
            right: { nodeId: otherId, index: indices[otherId] ?? 0 },
        };
    }

    /**
     * The record as the canvas currently has it.
     *
     * One function because two callers need the same answer: a save writes it, and the panel diffs
     * it against the folder. Built here rather than in the session for the reason the session gives
     * — only the shell has the canvas.
     */
    function currentRecord(): AtlasProjectRecord | undefined {
        const project = projects.project;
        if (project === undefined) return undefined;

        return recordFromGraph(project.record, {
            nodes,
            edges,
            viewport: canvas?.viewport() ?? { x: 0, y: 0, zoom: 1 },
        });
    }

    /**
     * The four questions about this project's files, answered from what is already here.
     *
     * Derived rather than stored, which is the whole point: it follows the canvas, so deleting a node
     * puts its images in the orphan list immediately and a fresh drop appears as something to upload
     * immediately — and it follows the session, whose listing a save keeps up to date.
     */
    const house = $derived.by(() => {
        const record = currentRecord();
        if (record === undefined) return undefined;
        return housekeeping(record, projects.project?.files ?? []);
    });

    /**
     * Write the canvas down.
     *
     * `force` is the answer to "the file on disk is not the one this tab read": the user was told,
     * and chose this tab's version over it. Nothing else may set it — a retry that skipped the check
     * is the one way a save can lose the work the check exists to protect.
     */
    async function writeProject(force: boolean) {
        const record = currentRecord();
        if (record === undefined || projectBusy) return;

        // What the panel is showing and the user confirmed, not what it once showed: a path that was
        // ticked and has since become a file the record refers to is no longer on screen as something
        // to delete, so it is not sent.
        const remove = (house?.orphans ?? [])
            .filter((file) => removing.includes(file.path))
            .map((file) => file.path);

        const saved = await projects.save(record, pendingUploads(nodes), {
            force,
            collect: collecting,
            removeAssets: remove,
        });

        // The files it deleted are gone, so nothing is ticked any more. The toggle stays where the
        // user put it: collecting is a preference — keep this folder self-contained — and not a
        // one-off, while a ticked file is about one file that is no longer there.
        if (saved) removing = [];
    }

    // Neither of these takes an argument, deliberately: the Save button passes its click event as
    // the first one, and a `force` that is sometimes a MouseEvent is a bug waiting for a careless
    // edit. `writeProject` is the only thing that decides it.
    function handleSave() {
        void writeProject(false);
    }

    function overwrite() {
        void writeProject(true);
    }

    /**
     * Look at the file again, rather than at what this tab remembers of it.
     *
     * The other answer to "the file changed", and the one that cannot throw anything away by
     * accident: it goes through the same confirmation an Open does, so the canvas is replaced only
     * after the user has said so — and only if the file can be read at all.
     */
    function reload() {
        const path = projects.project?.path;
        if (path === undefined) return;
        void openInto(path);
    }

    /**
     * Give the token back on the way out.
     *
     * `pagehide` rather than `beforeunload`, which does not fire reliably once a page is kept for
     * back/forward navigation. It is best effort either way: a tab that crashes never sends it, and
     * what a lost release costs is a warning in some later tab.
     */
    $effect(() => {
        const leaving = () => projects.release();
        window.addEventListener("pagehide", leaving);
        return () => window.removeEventListener("pagehide", leaving);
    });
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
            <button type="submit" disabled={importing || dirPath.trim() === ""}>
                {importing ? t("import.working") : t("import.button")}
            </button>
        </form>

        <div class="project">
            {#each [{ kind: "new", key: "project.action.new" }, { kind: "open", key: "project.action.open" }] as entry (entry.kind)}
                <button
                    class="entry"
                    class:active={asking === entry.kind}
                    disabled={projectBusy}
                    onclick={() => ask(entry.kind as "new" | "open")}
                >
                    {t(entry.key as MessageKey)}
                </button>
            {/each}
            <button
                class="entry"
                onclick={handleSave}
                disabled={projects.project === undefined || projectBusy}
            >
                {t("project.action.save")}
            </button>
            <button
                class="entry"
                class:active={tidying}
                onclick={() => (tidying = !tidying)}
                disabled={projects.project === undefined}
            >
                {t("house.action")}
            </button>
        </div>

        <div class="actions">
            {#if projects.project}
                <span class="count"
                    >{t("project.current", {
                        name: projects.project.record.name,
                    })}{#if projects.project.alreadyOpen}
                        <span class="warn">· {t("project.alreadyOpen")}</span
                        >{/if}</span
                >
            {/if}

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

    {#if asking}
        <form class="field" onsubmit={handleProject}>
            <input
                type="text"
                bind:value={field}
                placeholder={t(
                    asking === "new"
                        ? "project.field.name"
                        : "project.field.path",
                )}
                aria-label={t(
                    asking === "new"
                        ? "project.field.name"
                        : "project.field.path",
                )}
                spellcheck="false"
                autocomplete="off"
            />
            <button type="submit" disabled={field.trim() === ""}
                >{t("project.field.go")}</button
            >
        </form>

        <div class="recently">
            {#if asking === "new"}
                <!--
                    The field takes a name or a path, and which one it is is what the two entries
                    differ by — so "save elsewhere" is not a second action but the same one with an
                    absolute path. The app cannot say where a name lands, because that is the
                    server's projects root and deliberately not something the app knows.
                -->
                <p class="hint">{t("project.field.newHint")}</p>
            {/if}

            {#if recents.items.length > 0}
                <!--
                    What this browser has opened before. The list lives here rather than on the
                    server, and the reason it can exist at all is that a project has a path — a
                    dropped image does not.
                -->
                <div class="recents">
                    <span class="label">{t("recent.title")}</span>
                    {#each recents.items as item (item.path)}
                        <span class="recent">
                            <button
                                type="button"
                                class="pick"
                                title={item.path}
                                onclick={() => pick(item)}>{item.name}</button
                            >
                            <button
                                type="button"
                                class="drop"
                                aria-label={t("recent.forget")}
                                onclick={() => forget(item.path)}>×</button
                            >
                        </span>
                    {/each}
                </div>
            {/if}
        </div>
    {/if}

    {#if confirming !== undefined}
        <!--
            Opening replaces the atlas, and a canvas with something on it may be a drop nobody has
            written down yet. This is the one place in the shell that asks a question rather than
            reporting an answer, which is why it has two buttons instead of a dismissal.
        -->
        <div class="notice" role="alert">
            <strong>{t("project.confirm.replace")}</strong>
            <span class="detail">{confirming}</span>
            <button
                onclick={() => {
                    const path = confirming;
                    if (path !== undefined) void replaceWith(path);
                }}>{t("project.confirm.yes")}</button
            >
            <button onclick={() => (confirming = undefined)}
                >{t("project.confirm.no")}</button
            >
        </div>
    {/if}

    {#if projects.busy}
        <!--
            What is running, and the way out of it. Deliberately not the notice's danger tone: a
            save in flight is not a failure, and the colour would say it was. Stopping is the
            client's deadline spent early — the same ending as running out of time, which is why
            the notice afterwards is the thing that says which of the two it was.
        -->
        <div class="notice busy" role="status">
            <strong
                >{projects.busy.kind === "open"
                    ? t("project.busy.open")
                    : t("project.busy.save", {
                          done: projects.busy.done,
                          total: projects.busy.total,
                      })}</strong
            >
            <button class="action" onclick={() => projects.stop()}
                >{t("project.stop")}</button
            >
        </div>
    {/if}

    {#if projects.notice}
        <div class="notice" role="alert">
            <strong>{t(projects.notice.key)}</strong>
            {#if projects.notice.detail}
                <span class="detail">{projects.notice.detail}</span>
            {/if}
            {#if projects.notice.key === "project.error.rootMissing"}
                <!--
                    A project file whose recorded folder has gone. The open is refused rather than
                    half-done — nothing relative can be resolved — and the way out is to point at
                    the folder the file is in: the server lets the folder that was pointed at
                    decide where the project lives.

                    Not offered when the path was a bare name: that is resolved under the server's
                    projects root, so the folder it is in is the one part this side cannot spell.
                -->
                <span class="ways">
                    {#if folder !== undefined}
                        <button class="action" onclick={useFolder}
                            >{t("project.action.folder")}</button
                        >
                    {/if}
                    <button
                        onclick={() => projects.dismiss()}
                        aria-label={t("notice.dismiss")}
                    >
                        ×
                    </button>
                </span>
            {:else if projects.notice.key === "project.error.changedOnDisk"}
                <!--
                    The two answers to a file that changed under this tab, and the app cannot tell
                    which one is right: the change may be another tab's save, an edit in a text
                    editor, or this tab's own save that timed out after the budget and landed
                    anyway. So it asks.

                    Reload first, because it is the one that cannot lose anything by accident:
                    overwrite writes immediately, while reload goes through the confirmation an
                    Open does and is the way to look at what is there before deciding again.
                -->
                <span class="ways">
                    <button class="action" onclick={reload}
                        >{t("project.action.reload")}</button
                    >
                    <button class="action" onclick={overwrite}
                        >{t("project.action.overwrite")}</button
                    >
                </span>
            {:else}
                <button
                    onclick={() => projects.dismiss()}
                    aria-label={t("notice.dismiss")}
                >
                    ×
                </button>
            {/if}
        </div>
    {/if}

    {#if projects.refused.length > 0}
        <!-- One row per image the server would not take, named: a save that dropped one of forty
             has to say which, or the user is left counting. -->
        <div class="notice" role="alert">
            <strong
                >{t("project.refused.title", {
                    count: projects.refused.length,
                })}</strong
            >
            <ul class="refused">
                {#each projects.refused as refusal, index (index)}
                    <li>
                        <span class="name" title={refusal.name}
                            >{refusal.name}</span
                        >
                        <span class="reason"
                            >{t(projectFailureKey(refusal.code))}</span
                        >
                    </li>
                {/each}
            </ul>
            <button
                onclick={() => projects.dismiss()}
                aria-label={t("notice.dismiss")}
            >
                ×
            </button>
        </div>
    {/if}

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
                canDelete={compare === undefined}
                onskipped={handleSkipped}
                onselect={(next) => (selection = next)}
            />
        </main>

        {#if selection}
            {@const selected = selection.id}
            <Inspector
                {selection}
                {nodes}
                {edges}
                imageIndex={indices[selected] ?? 0}
                onimageindex={(index) =>
                    (indices = { ...indices, [selected]: index })}
                onselect={(next) => (selection = next)}
                oncompare={(otherId) => compareWith(selected, otherId)}
                onnote={handleNote}
                onnodenote={handleNodeNote}
                onpivot={handleNodePivot}
                oncover={handleNodeCover}
                ondelete={handleDeleteEdge}
                onnodedelete={handleDeleteNode}
            />
        {/if}
    </div>

    {#if tidying && house}
        <!--
            What is in the folder and what is not, as a diff rather than a report: the four lists come
            from the record the canvas currently describes, against the listing `open` returned. So
            deleting a node puts its images in the orphan list at once, and a fresh drop appears as
            something to upload at once — which is the difference between a panel and a log.

            Nothing here acts on disk. The two decisions it carries — copy the linked files in,
            delete these files — are arguments to the next save, and that is what the hint says.
        -->
        <aside class="house">
            <div class="house-head">
                <strong>{t("house.title")}</strong>
                <button
                    onclick={() => (tidying = false)}
                    aria-label={t("house.close")}>×</button
                >
            </div>

            <p class="hint">{t("house.hint")}</p>

            {#if house.toUpload.length === 0 && house.outside.length === 0 && house.orphans.length === 0 && house.gone.length === 0}
                <p class="hint">{t("house.tidy")}</p>
            {/if}

            <section>
                <h4>{t("house.upload", { count: house.toUpload.length })}</h4>
                {#if house.toUpload.length > 0}
                    <ul>
                        <!-- Keyed by hash: an asset is one image, and its name need not be unique. -->
                        {#each house.toUpload as asset (asset.hash)}
                            <li>
                                <span class="name" title={asset.name}
                                    >{asset.name}</span
                                >
                                <span class="reason"
                                    >{formatBytes(asset.size)}</span
                                >
                            </li>
                        {/each}
                    </ul>
                {/if}
            </section>

            <section>
                <h4>{t("house.outside", { count: house.outside.length })}</h4>
                {#if house.outside.length > 0}
                    <label class="toggle">
                        <input type="checkbox" bind:checked={collecting} />
                        {t("house.collect")}
                    </label>
                    <ul>
                        {#each house.outside as asset (asset.hash)}
                            <li>
                                <span class="name" title={asset.path}
                                    >{asset.path}</span
                                >
                                <span class="reason"
                                    >{formatBytes(asset.size)}</span
                                >
                            </li>
                        {/each}
                    </ul>
                {/if}
            </section>

            <section>
                <h4>{t("house.orphans", { count: house.orphans.length })}</h4>
                {#if house.orphans.length > 0}
                    {#if removing.length > 0}
                        <p class="hint">
                            {t("house.remove", {
                                count: removing.length,
                            })}
                        </p>
                    {/if}
                    <ul>
                        {#each house.orphans as file (file.path)}
                            <li>
                                <label class="tick">
                                    <input
                                        type="checkbox"
                                        value={file.path}
                                        bind:group={removing}
                                    />
                                    <span class="name" title={file.path}
                                        >{file.path}</span
                                    >
                                </label>
                                <span class="reason"
                                    >{formatBytes(file.size)}</span
                                >
                            </li>
                        {/each}
                    </ul>
                {/if}
            </section>

            <section>
                <h4>{t("house.gone", { count: house.gone.length })}</h4>
                {#if house.gone.length > 0}
                    <ul>
                        {#each house.gone as path (path)}
                            <li>
                                <span class="name" title={path}>{path}</span>
                            </li>
                        {/each}
                    </ul>
                {/if}
            </section>
        </aside>
    {/if}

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

    {#if compare}
        <!--
            The window, last in the markup and fixed over everything. It owns its own slots, indices
            and transforms once it is open: the shell is what decides that it *is* open and which two
            nodes it starts on, and nothing beyond that has any business in here.
        -->
        <CompareWindow
            left={compare.left}
            right={compare.right}
            {nodes}
            {edges}
            {indices}
            onclose={() => (compare = undefined)}
        />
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

    .project {
        display: flex;
        align-items: center;
        gap: 6px;
    }

    .entry {
        padding: 4px 10px;
        font-size: 12px;
        background: var(--surface-2);
        border: 1px solid var(--border);
        border-radius: 7px;
        cursor: pointer;
    }

    .entry.active {
        background: var(--accent-soft);
        border-color: var(--accent);
        color: var(--accent);
    }

    .entry:disabled {
        opacity: 0.45;
        cursor: not-allowed;
    }

    .field {
        display: flex;
        gap: 8px;
        padding: 8px 16px;
        background: var(--surface);
        border-bottom: 1px solid var(--border);
        flex: none;
    }

    .field input {
        flex: 1;
        padding: 5px 9px;
        font-size: 13px;
        font-family: inherit;
        color: var(--text);
        background: var(--surface-2);
        border: 1px solid var(--border);
        border-radius: 7px;
    }

    .field button {
        padding: 5px 12px;
        font-size: 12px;
        background: var(--surface-2);
        border: 1px solid var(--border);
        border-radius: 7px;
        cursor: pointer;
    }

    .field button:disabled {
        opacity: 0.45;
        cursor: not-allowed;
    }

    /*
     * Under the field: what it means, and what has worked before. Neither is part of the form, which
     * is why they are outside it — a button in a form is a submit button unless it says otherwise,
     * and these have to open a project rather than submit the path that happens to be typed.
     */
    .recently {
        flex: none;
        display: flex;
        flex-direction: column;
        gap: 5px;
        padding: 6px 16px 8px;
        background: var(--surface);
        border-bottom: 1px solid var(--border);
        font-size: 12px;
    }

    .recently .hint {
        margin: 0;
        color: var(--text-dim);
    }

    .recents {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
    }

    .recents .label {
        flex: none;
        color: var(--text-dim);
    }

    .recent {
        display: flex;
        align-items: center;
        border: 1px solid var(--border);
        border-radius: 7px;
        overflow: hidden;
    }

    .recent .pick,
    .recent .drop {
        padding: 3px 8px;
        font: inherit;
        color: var(--text);
        background: var(--surface-2);
        border: 0;
        cursor: pointer;
    }

    .recent .pick {
        max-width: 220px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .recent .drop {
        padding: 3px 6px;
        line-height: 1;
        color: var(--text-dim);
        border-left: 1px solid var(--border);
    }

    .recent .pick:hover,
    .recent .drop:hover {
        color: var(--accent);
    }

    .refused {
        margin: 4px 0 0;
        padding: 0;
        list-style: none;
        display: flex;
        flex-direction: column;
        gap: 2px;
        max-height: 30vh;
        overflow: auto;
    }

    .refused li {
        display: flex;
        gap: 8px;
        justify-content: space-between;
    }

    .refused .name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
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

    /*
     * Something is running. Same shape as the notice above and deliberately not the same colour:
     * a save in flight is not a failure.
     */
    .notice.busy {
        color: var(--text-dim);
        background: var(--surface-2);
    }
    /* The way out of it, which is a real button rather than the × the others wear. */
    .notice .action {
        flex: none;
        padding: 3px 10px;
        font-size: 12px;
        line-height: normal;
        color: var(--text);
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 7px;
        cursor: pointer;
    }

    /* Two of them: the row's own gap separates them, and together they take the ×'s place. */
    .ways {
        flex: none;
        margin-left: auto;
        display: flex;
        gap: 6px;
    }

    .ways .action {
        margin-left: 0;
    }

    .warn {
        color: var(--warn);
    }

    /*
     * The housekeeping panel, in the corner the skipped-files one does not use, so both can be
     * open at once. Anchored to the viewport's bottom rather than the header's: the header is where
     * the button that opens it is, and a panel that covers its own button is a trap.
     */
    .house {
        position: absolute;
        left: 16px;
        bottom: 16px;
        width: 360px;
        max-height: 60vh;
        display: flex;
        flex-direction: column;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 10px;
        box-shadow: var(--shadow);
        overflow: auto;
        font-size: 12px;
    }

    .house-head {
        position: sticky;
        top: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 8px 10px;
        border-bottom: 1px solid var(--border);
        background: var(--surface-2);
    }

    .house-head button {
        background: transparent;
        border: 0;
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        color: inherit;
    }

    .house .hint {
        margin: 0;
        padding: 6px 10px;
        color: var(--text-dim);
    }

    .house section {
        border-top: 1px solid var(--border);
    }

    .house h4 {
        margin: 0;
        padding: 6px 10px 4px;
        font-size: 12px;
        font-weight: 600;
        color: var(--text-dim);
    }

    .house ul {
        margin: 0;
        padding: 0 0 6px;
        list-style: none;
    }

    .house li {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 2px 10px;
    }

    .house .toggle,
    .house .tick {
        display: flex;
        align-items: center;
        gap: 6px;
    }

    .house .toggle {
        padding: 2px 10px 4px;
    }

    .house .tick {
        min-width: 0;
    }

    .house input {
        flex: none;
        margin: 0;
    }
</style>
