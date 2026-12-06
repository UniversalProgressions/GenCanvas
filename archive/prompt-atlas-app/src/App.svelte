<script lang="ts">
    import type { AtlasProjectRecord, SkippedFile } from "./domain";
    import { PROJECT_SUFFIX } from "./domain";
    import AtlasCanvas from "./lib/canvas/AtlasCanvas.svelte";
    import { releaseBatches } from "./lib/canvas/assets";
    import { ingestFolder, seenHashes } from "./lib/canvas/ingest";
    import { SKIPPED_REASON_KEYS } from "./lib/canvas/issues";
    import type {
        AtlasEdge,
        AtlasNode,
        AtlasSelection,
    } from "./lib/canvas/types";
    import type {
        FolderHandle,
        Fsa,
        RememberedFolder,
    } from "./lib/fsa/surface";

    /**
     * The one way the import door can refuse to run at all.
     *
     * It was five, and **four of them were the server's** — deleted 2026-10-04 at the user's
     * instruction, with the four sentences they named and the four `i18n` keys under them.
     * `DIR_TOO_LARGE` capped a walk that has no cap now, `REQUEST_FAILED` and `UNREACHABLE` were wire
     * errors, and `ABORTED` was a fetch the user stopped: there is no wire and no signal.
     *
     * So what is left is the one thing a walk over a folder a person picked can really hit — the
     * folder will not list — and it is a union of one on purpose: the shell asks *what did it say*
     * rather than assuming the single answer, which is what `IMPORT_ERROR_KEYS` needs to keep being a
     * `Record` over the union. Vocabulary the app can never produce reads as capability it has, which
     * is the same reason twenty `i18n` keys were deleted the day before.
     */
    type DirectoryImportCode = "DIR_UNREADABLE";

    interface DirectoryImportFailure {
        ok: false;
        code: DirectoryImportCode;
        message: string;
    }
    import { housekeeping } from "./lib/housekeeping";
    import CompareWindow from "./lib/compare/CompareWindow.svelte";
    import { i18n, setLocale, t } from "./lib/i18n/index.svelte";
    import type { MessageKey } from "./lib/i18n/messages";
    import { formatBytes } from "./lib/inspector/format";
    import { pendingUploads, recordFromGraph } from "./lib/project";
    import {
        failureKey,
        type ProjectSession,
    } from "./lib/project-session.svelte";
    import Inspector from "./lib/inspector/Inspector.svelte";

    interface Props {
        /**
         * The browser's File System Access surface. Injected by the entry point rather than imported,
         * and the rule is the one `main.ts` states: this component renders the outcome of a folder
         * being picked or dropped, and the single module that touches `showDirectoryPicker` is
         * `lib/fsa/browser.ts`. A test can therefore hand it a folder with no disk behind it.
         */
        fs: Fsa;
        /** This tab's project: which folder is open, what is running, what to tell the user. */
        projects: ProjectSession;
    }

    let { fs, projects }: Props = $props();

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
    let importing = $state(false);
    let importError = $state<DirectoryImportFailure | null>(null);

    const IMPORT_ERROR_KEYS: Record<DirectoryImportCode, MessageKey> = {
        DIR_UNREADABLE: "import.error.unreadable",
    };

    /**
     * Import a folder: pick one, then read every image in it that the atlas does not already hold.
     *
     * A second folder rather than the project's own, which is the point of the door — "my renders are
     * in the ComfyUI output folder" — and what it reads is **written into the project's `assets/`** on
     * the next save rather than linked, because a link is an absolute path and FSA cannot reach one
     * (§5.2). The walk and the parsing are `ingestFolder`'s; what is here is the picking.
     */
    async function importFolder() {
        if (importing) return;

        importing = true;
        importError = null;
        try {
            const folder = await fs.pickFolder();
            if (folder === "cancelled") return;

            const result = await ingestFolder(
                folder,
                seenHashes(nodes.map((node) => node.data.batch)),
            );

            // This component renders the canvas, so the reference is set long before a user can press
            // the button; the optional chain is there for the type, not for a case that happens — a
            // silent no-op here is what the browser test would catch.
            canvas?.addBatches(result.batches);
            if (result.skipped.length > 0) handleSkipped(result.skipped);
        } catch (error) {
            importError = {
                ok: false,
                code: "DIR_UNREADABLE",
                message: String(error),
            };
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
     * Two doors in and one entry behind them: a folder from the picker and a folder from a drop are
     * the same thing, and `projects.open` cannot tell them apart (§4). What is left in the shell is
     * the part the session has no view of — the question "this replaces what is on screen", and the
     * canvas that has to be rebuilt afterwards.
     */
    /**
     * A folder the user asked for, waiting on the answer to "this replaces what is on screen".
     *
     * `$state.raw` because a folder handle is an identity rather than data: the surface keeps a map
     * from the handles it hands out to the browser's own objects, and a `$state` proxy is a different
     * object — which is the difference between a save that renames and one that fails with "… is not a
     * handle from this module". `fsa/browser.ts`'s `rawOf` is where that was learned.
     */
    let confirming = $state.raw<FolderHandle>();

    /**
     * A sentence the shell owes the user that the session has no code for.
     *
     * One case so far: a folder picked for a save that already holds a project. The session's notices
     * are about the folder it has open; this one is about a folder it never opened, and about the
     * button that asked.
     */
    let said = $state<{ key: MessageKey; detail?: string | undefined }>();

    const projectBusy = $derived(projects.busy !== undefined);

    /**
     * What this browser has of the File System Access API (§5.4), asked once and rendered as sentences.
     *
     * Two sets rather than one warning, because the difference decides whether the app *runs*: without the
     * picker or the permission members nothing can be opened or written at all, and without `move()` or
     * `getAsFileSystemHandle()` the app works in a documentedly worse way — a save that is a plain write
     * rather than a rename (§5.1), and a folder that can be picked but not dropped (§4). The user's
     * instruction (2026-10-03) was to say so up front and recommend Chrome, which is why this is derived
     * at load rather than discovered when a button fails.
     */
    const support = $derived(projects.support);
    const usable = $derived(support.picker && support.permission);
    /** The members whose absence stops the app, named as the API names them — a detail, not a sentence. */
    const missingRequired = $derived(
        [
            !support.picker ? "showDirectoryPicker" : undefined,
            !support.permission ? "requestPermission" : undefined,
        ].filter((name): name is string => name !== undefined),
    );
    /** The members the app has a fallback for, each one a sentence about what will not work. */
    const missingOptional = $derived(
        [
            !support.atomic ? "project.capability.atomic" : undefined,
            !support.dragFolder ? "project.capability.dragFolder" : undefined,
        ].filter((key): key is MessageKey => key !== undefined),
    );
    /** Read once, and the bar stays away: it is information, and the app works without what it names. */
    let capabilityRead = $state(false);

    /**
     * Open a folder, after deciding what the canvas does with it.
     *
     * A journal is not a document that was saved a moment ago: what is on the canvas may be a drop
     * nobody has written down yet, and replacing it silently is the one thing here that loses work
     * with no way back. So the canvas is only ever replaced after a question — but the question is
     * only worth asking when there is something to replace the canvas **with**:
     *
     * - nothing on the canvas: open it, and the canvas is whatever the folder holds;
     * - something on the canvas, and the folder already holds a project: ask. This is the only case
     *   where anything is replaced;
     * - something on the canvas, and the folder holds no project of its own: **adopt** it. A folder
     *   with no project file in it *is* a new project (§4), and the work on the canvas is what it is
     *   being made for. Asking "this replaces what is on the canvas" about a folder that has nothing
     *   to replace it with was a question with one answer — and the answer threw the work away.
     */
    async function openInto(folder: FolderHandle) {
        if (nodes.length === 0) {
            await openFolder(folder, false);
            return;
        }

        const presence = await projects.hasProject(folder);
        // A folder nobody can look at, or one whose candidates are ambiguous, is the open's to report:
        // it fails, says why, and nothing was touched on the way there.
        if (presence.ok && !presence.existing) {
            await openFolder(folder, true);
            return;
        }

        confirming = folder;
    }

    /**
     * Pick a project folder, and open it through `openInto` so a canvas with work on it asks first.
     *
     * The picking is here rather than in the session because the *confirmation* is here: the question
     * is about this canvas, and the session knows nothing about it.
     */
    async function openPicked() {
        if (projectBusy) return;

        const picked = await fs.pickFolder();
        if (picked === "cancelled") return;

        await openInto(picked);
    }

    /**
     * A folder dropped on the page (§4) — the second door, and the one that needs no dialog.
     *
     * The items are read **in the handler**, because that is the only moment the drag interface makes
     * them readable: anything slower than this and there is nothing left to take a handle from. It is
     * the same shape of mistake as calling the picker after the slow work (§6), in a second place.
     */
    async function dropFolder(event: DragEvent) {
        event.preventDefault();

        // **Read in the handler, before anything slow**, because a drag's data is readable only while
        // the drop is being handled — the folder question below awaits, and the files would be gone by
        // then. Their *names* are all this needs; the folder is taken by handle.
        const dragged = [...(event.dataTransfer?.files ?? [])].map(
            (file) => file.name,
        );
        const items = event.dataTransfer?.items;
        if (items === undefined || items.length === 0) return;

        const dropped = await fs.acceptDrop([...items]);
        if (dropped !== "cancelled") {
            await openInto(dropped);
            return;
        }

        // No folder in this drag, so the canvas has already had whatever else it carried. The one
        // thing left worth a sentence is a project *file*: it is what a person reasonably expects to
        // open something, and it cannot — the pictures are in the `assets/` beside it, and a file
        // handle has no parent (§4, §5.3).
        if (dragged.some((name) => name.endsWith(PROJECT_SUFFIX))) {
            said = { key: "project.notice.projectIsAFolder" };
        }
    }

    /**
     * Open first, keep-or-replace second.
     *
     * The other order would empty the canvas before finding out whether the project can be read at
     * all, so a folder that cannot be opened would cost the atlas that was already there. `keep` is
     * the difference §4 draws, and it is decided by the caller because the caller is what asked: a
     * folder with no project file of its own adopts the canvas, and the canvas is already it.
     */
    async function openFolder(folder: FolderHandle, keep: boolean) {
        confirming = undefined;

        const graph = await projects.open(folder);
        if (graph === undefined) return;
        if (keep) return;

        clear();
        canvas?.showProject(graph);
        // Nothing ticked for a project that is no longer open: the decision in the panel belongs to
        // the project it was made about, and so does which image of which node was on screen — node
        // ids are the file's, and another project's could collide with them.
        removing = [];
        indices = {};
        // And so does the window: it is about two nodes of the graph that is going away, and a slot
        // left pointing at a node id that is no longer in the graph has no image to show.
        compare = undefined;
        // The folder is written down by the session, and written down when the open *works* rather
        // than when it was asked for: a folder that failed is not one to offer again, and there is
        // nowhere else a reload could reopen from (§4).
    }

    /**
     * Open one from the list.
     *
     * The same route a pick takes, because it is the same thing: a folder that worked once. It goes
     * through `openInto` for the same reason a pick does — a list is not a licence to replace a
     * canvas without asking.
     *
     * The handle comes back out of IndexedDB without its grant, so this can ask again; that is why
     * the list's entries are buttons rather than something that happens on load (§4).
     */
    function openRecent(item: RememberedFolder) {
        void openInto(item.handle);
    }

    /**
     * The housekeeping panel: whether it is showing, and the two decisions it carries.
     *
     * Neither decision touches the disk when it is made — both are arguments to the next save,
     * which is what the panel says and why ticking a file changes nothing on its own.
     */
    let tidying = $state(false);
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
        // No folder yet: the folder comes first (§4), and the canvas becomes its new project.
        if (projects.project === undefined) {
            void startProject();
            return;
        }

        void writeProject(false);
    }

    /**
     * 「保存」 with no folder open: pick one, and the canvas becomes its new project (§4).
     *
     * The same picker as Open, and the same `readwrite`, because a project is read and written and one
     * prompt covers both (§4). A folder that already holds a project is **refused** rather than
     * adopted — saving into it would write over a journal this tab has never read — and that refusal
     * is the one sentence here. Nothing is written when it refuses, and the canvas is not touched.
     */
    async function startProject() {
        if (projectBusy) return;

        const picked = await fs.pickFolder();
        if (picked === "cancelled") return;

        const presence = await projects.hasProject(picked);
        if (presence.ok && presence.existing) {
            said = { key: "project.notice.hasProject", detail: presence.file };
            return;
        }

        // An empty canvas has nothing to adopt — that is the ordinary new-project path — while a
        // canvas with work on it is adopted rather than replaced, which is the whole point of this
        // door.
        await openFolder(picked, nodes.length > 0);

        // The open failed, and the session has already said why. With no folder there is nowhere to
        // write, so this stops rather than reporting a second failure on top of the first.
        if (projects.project === undefined) return;

        await writeProject(false);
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
        const open = projects.project;
        if (open === undefined) return;
        void openInto(open.folder);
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

<div
    class="app"
    role="application"
    ondragover={(event) => event.preventDefault()}
    ondrop={dropFolder}
>
    {#if !usable}
        <!--
            Chromium only (§5.4), and said **before anything is attempted** rather than after a button
            that does nothing — the first thing on the page, above the header (2026-10-03, at the user's
            insistence: a warning that arrives after somebody has started working is a warning they have
            already wasted their time ignoring). It names the browser to use instead and, underneath, the
            members this one does not have, so that "not supported" is not all the user is left with.

            Not dismissible: it is a fact about where the page is running rather than a message about
            something that happened, and a page that cannot save anything has no use for a "got it"
            button. Amber rather than red for the reason the header's old sentence was: this is not a
            fault in the tool, it is a door that is not in this browser.
        -->
        <div class="bar unsupported" role="alert">
            <strong>{t("project.unsupported")}</strong>
            <span class="detail">{missingRequired.join(" · ")}</span>
        </div>
    {:else if missingOptional.length > 0 && !capabilityRead}
        <!--
            The half of this the user asked for on 2026-10-03: a browser that has *some* of the API is
            not a browser that cannot run the app, and the person using it still deserves to know what
            will not work here — "支持的功能不够完善". Dismissible, unlike the bar above: the app works,
            the sentences are information, and there is nothing to decide.
        -->
        <div class="bar unsupported" role="status">
            <strong>{t("project.capability.title")}</strong>
            {#each missingOptional as key (key)}
                <span class="detail">{t(key)}</span>
            {/each}
            <button
                onclick={() => (capabilityRead = true)}
                aria-label={t("notice.dismiss")}
            >
                ×
            </button>
        </div>
    {/if}

    <header>
        <div class="brand">
            <h1>Prompt Atlas</h1>
            <p>{t("app.tagline")}</p>
        </div>

        <!--
            Import. The other door is the drop zone the canvas owns, for files; this one is for a
            folder that is already on the disk, which is the shape of "my renders are in the ComfyUI
            output folder and I do not want a second copy" — what it reads is copied into the project
            on the next save, so the second copy is made once rather than linked forever (§5.2).
        -->
        <div class="project">
            <!--
                One door for the project, and it is a folder rather than a name or a path: FSA hands
                out no parent for a file handle, so a project opened from a file would have the record
                and no way to reach the `assets/` beside it (§5.3). An empty folder is a new project —
                the picker's own "New folder" button is where one comes from (§4).

                Named for what it leaves you with, **not for the gesture**: this entry and the import
                entry under it both pick a folder, so calling them "a folder" twice made them read as
                one action (measured 2026-10-03, by the user who then asked why there were two). One is
                the project; the other is only a place to read pictures from (§5.2).
            -->
            <button
                class="entry"
                onclick={() => void openPicked()}
                disabled={projectBusy || !usable}
            >
                {t("project.action.openProject")}
            </button>
            <button
                class="entry"
                onclick={() => void importFolder()}
                disabled={projectBusy || importing || !usable}
            >
                {importing ? t("import.working") : t("project.action.import")}
            </button>
            <!--
                Save is enabled with no folder open, and that click is what asks for one: the canvas
                may be work nobody has given a home to yet, which is the state this app invites (§4).
                So it is disabled only when there is nothing to write — no folder *and* an empty
                canvas — or while an operation is running.
            -->
            <button
                class="entry"
                onclick={handleSave}
                disabled={projectBusy ||
                    (projects.project === undefined && nodes.length === 0)}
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
                        name: projects.project.name,
                    })}</span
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

    {#if projects.recent.length > 0}
        <div class="recently">
            <!--
                What this browser has been given before. The list lives in IndexedDB rather than on a
                server, and the reason it can exist at all is that a `FileSystemHandle` is
                structured-cloneable (§4). Opening one asks again for permission, because a grant
                does not survive the session — which is why these are buttons and not something that
                happens on load.

                The entry this tab has open is marked, which is the one thing the list could not say
                before (2026-10-03): the recents are keyed by the folder's **name**, so two rows read
                alike, and "which project am I in" was answered by looking at the canvas.
            -->
            <div class="recents">
                <span class="label">{t("recent.title")}</span>
                {#each projects.recent as item (item.name)}
                    {@const here = item.name === projects.project?.name}
                    <span class="recent" class:current={here}>
                        <button
                            type="button"
                            class="pick"
                            title={item.name}
                            aria-current={here ? "true" : undefined}
                            onclick={() => openRecent(item)}>{item.name}</button
                        >
                        <button
                            type="button"
                            class="drop"
                            aria-label={t("recent.forget")}
                            onclick={() => void projects.forget(item.name)}
                            >×</button
                        >
                    </span>
                {/each}
            </div>
        </div>
    {/if}

    {#if said !== undefined}
        <!--
            The shell's own sentence: the case the session has no code for, because it is about a
            folder the session never opened. Dismissible rather than a question — there is nothing to
            answer, and the button that would answer it is in the header, right beside this notice.
        -->
        <div class="notice" role="alert">
            <strong>{t(said.key)}</strong>
            {#if said.detail !== undefined}
                <span class="detail">{said.detail}</span>
            {/if}
            <button
                onclick={() => (said = undefined)}
                aria-label={t("notice.dismiss")}
            >
                ×
            </button>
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
            <span class="detail">{confirming.name}</span>
            <button
                onclick={() => {
                    const path = confirming;
                    if (path !== undefined) void openFolder(path, false);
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
            {#if projects.notice.key === "project.error.changedOnDisk"}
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
                        <span class="reason">{t(failureKey(refusal.code))}</span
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

    /*
     * What has worked before. Not part of a form, which is why it is its own strip — a button in a
     * form is a submit button unless it says otherwise, and these have to open a project.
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

    /* The project this tab has open. Colour and weight rather than a border: the row already has one,
       and a second would read as a different kind of thing. */
    .recent.current {
        border-color: var(--accent);
    }

    .recent.current .pick {
        color: var(--accent);
        background: var(--accent-soft);
        font-weight: 600;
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

    /*
     * A bar about the page rather than about something that happened. The same shape as `.notice` and
     * deliberately not the same class: a standing fact about the browser is not an outcome the app is
     * reporting, and the difference is read by a person *and* by the tests — three of which ask for
     * `.notice` meaning "the app has just told me something", and one of them was reading this bar
     * instead the moment it existed (2026-10-03).
     */
    .bar {
        display: flex;
        align-items: center;
        gap: 10px;
        flex: none;
        padding: 7px 16px;
        font-size: 13px;
        border-bottom: 1px solid var(--border);
    }

    .bar .detail {
        min-width: 0;
        font-family: var(--mono);
        font-size: 11px;
        color: var(--text-dim);
    }

    .bar button {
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
     * The browser's own two bars: amber, because this is not a fault in the tool — it is a door that is
     * not in this browser. Above the header, so it is the first thing read.
     *
     * This is where the old `.warn` rule went: it coloured a sentence in the header that said the same
     * thing, and the sentence is now the bar.
     */
    .bar.unsupported {
        color: var(--warn);
        background: var(--warn-soft);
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

    .house .tick {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
    }

    .house input {
        flex: none;
        margin: 0;
    }
</style>
