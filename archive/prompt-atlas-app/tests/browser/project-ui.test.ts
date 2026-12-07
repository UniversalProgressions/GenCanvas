import { afterEach, describe, expect, test } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { userEvent } from 'vitest/browser';
import {
    PROJECT_FORMAT,
    PROJECT_SUFFIX,
    PROJECT_VERSION,
    hashBytes,
    type AtlasProjectRecord,
} from '../../src/domain';
import App from '../../src/App.svelte';
import type { FolderHandle, Fsa } from '../../src/lib/fsa/surface';
import { t } from '../../src/lib/i18n/index.svelte';
import {
    projectSession,
    type Budgets,
    type ProjectSession,
} from '../../src/lib/project-session.svelte';
import { fakeFs, type FakeFs } from '../fake-fs';
import {
    button,
    findButton,
    namedPng,
    nodeCount,
    nodeIds,
    pressImport,
    pressOpenFolder,
    pressSave,
    pressTidy,
    PROJECT_FILE,
    putPictures,
    text,
} from './harness';

/**
 * The half of the project work the logic lane cannot see: the buttons.
 *
 * Everything here is wiring — whether the entry a user presses is the call that runs, whether a row
 * appears when it should and goes when it is done, whether the flag on the wire is the one the
 * button meant. Each of those is a one-line mistake the typecheck is happy with.
 *
 * The session is the real module and the shell is the real shell; what is scripted is nothing at all.
 * The seam used to be a `ProjectSource` this file wrote answers for, and it is now the File System
 * Access surface — so the fixture is a folder, and every button presses the code a person would run.
 */

/** Long enough that no ordinary operation here runs out of time; short enough to fail fast. */
const BUDGETS: Budgets = { open: 5_000, save: 5_000 };

/** Hashes a record can name with nothing behind them: a linked file, an unwritten one, a lost one. */
const LINKED = 'b'.repeat(64);
const UPLOADED = 'c'.repeat(64);
const LOST = 'd'.repeat(64);

let host: HTMLElement | undefined;
let mounted: ReturnType<typeof mount> | undefined;

afterEach(() => {
    if (mounted) unmount(mounted);
    host?.remove();
    mounted = undefined;
    host = undefined;
});

function record(
    overrides: Partial<AtlasProjectRecord> = {},
): AtlasProjectRecord {
    return {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        // The folder's name, as the app writes it: `root` is documentation now, and the thing the
        // user pointed at is what decides where a project lives (§4).
        root: 'picked',
        name: 'picked',
        savedAt: '2026-10-02T09:00:00.000Z',
        assets: [],
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        ...overrides,
    };
}

/**
 * A picture in the folder, and what was actually written there.
 *
 * The hash is computed from the bytes rather than made up, because `readAsset` hashes the file it
 * finds and compares the two — a decorative hash would read as `changed`, which is a different test.
 */
async function picture(
    fake: FakeFs,
    name: string,
    at: string,
): Promise<{ hash: string; size: number }> {
    const bytes = namedPng(name);
    fake.picked.put(at, bytes);

    return { hash: await hashBytes(bytes), size: bytes.byteLength };
}

/** A project whose record names one node, and the pictures that node holds. */
async function putProjectWith(fake: FakeFs, count = 1): Promise<string[]> {
    const assets: AtlasProjectRecord['assets'] = [];

    for (let index = 1; index <= count; index += 1) {
        const name = `render-${index}.png`;
        const at = `assets/${name}`;
        const { hash, size } = await picture(fake, name, at);
        assets.push({ hash, name, size, path: at });
    }

    fake.picked.put(
        PROJECT_FILE,
        JSON.stringify(
            record({
                assets,
                nodes: [
                    {
                        id: 'n_1',
                        x: 5,
                        y: 6,
                        images: assets.map((asset) => asset.hash),
                    },
                ],
            }),
        ),
    );

    return assets.map((asset) => asset.hash);
}

/**
 * A project with one file of every kind the housekeeping panel has a row for.
 *
 * `home` is inside the folder, `linked` is an absolute path a pre-FSA import left behind, `uploaded`
 * has no location recorded at all, and `lost` is recorded but not in the folder — and the folder has
 * a file nothing refers to. Four assets, four questions, one answer each.
 */
async function putTidyProject(fake: FakeFs): Promise<void> {
    const home = await picture(fake, 'a.png', 'assets/a.png');
    // Nothing refers to it: the one file the panel offers to delete.
    await picture(fake, 'left-over.png', 'assets/left-over.png');

    fake.picked.put(
        PROJECT_FILE,
        JSON.stringify(
            record({
                assets: [
                    {
                        hash: home.hash,
                        name: 'a.png',
                        size: home.size,
                        path: 'assets/a.png',
                    },
                    {
                        hash: LINKED,
                        name: 'b.png',
                        size: 20,
                        path: '/renders/b.png',
                    },
                    { hash: UPLOADED, name: 'c.png', size: 30 },
                    {
                        hash: LOST,
                        name: 'd.png',
                        size: 40,
                        path: 'assets/d.png',
                    },
                ],
                nodes: [
                    {
                        id: 'n_1',
                        x: 5,
                        y: 6,
                        images: [home.hash, LINKED, UPLOADED, LOST],
                    },
                ],
            }),
        ),
    );
}

interface Mounted {
    fake: FakeFs;
    /** The surface both props were handed. A test that needs another door swaps a member on *this*. */
    fs: Fsa;
    projects: ProjectSession;
}

/**
 * The app over a folder that answers without a disk, with the session built from the same one.
 *
 * `overrides` is for a test that needs a door to answer differently from the start — a browser
 * without the API — and what it produces is returned as `fs`, because a test that swaps a member
 * afterwards has to swap it on the object the app is holding rather than on the fake.
 */
function mountShell(
    overrides: Partial<Fsa> = {},
    budgets: Budgets = BUDGETS,
): Mounted {
    window.scrollTo(0, 0);

    host = document.createElement('div');
    host.style.width = '1200px';
    host.style.height = '800px';
    document.body.append(host);

    // With `move()`, because that is what every browser this app runs in has: the rename is §5.1's
    // normal path and the plain write is the downgrade. This lane ran against a folder with no
    // `move()` until 2026-10-03, and that is why it could not see a save that was impossible — with
    // no `move()` there is no call that has to hand the *same* folder object back to the surface, and
    // the folder the session holds is a proxy of the one the surface registered. `rawOf` in
    // `fsa/browser.ts` has the whole of it. The downgrade itself is covered in
    // `tests/logic/fsa.test.ts`, which asks for both.
    const fake = fakeFs({ move: true });
    const fs: Fsa = { ...fake.fs, ...overrides };
    const projects = projectSession(fs, budgets);

    mounted = mount(App, { target: host, props: { fs, projects } });
    flushSync();

    return { fake, fs, projects };
}

/**
 * A folder whose files answer only after a wait.
 *
 * The one thing the fake cannot do for itself, and the reason it is written here rather than in
 * `fake-fs.ts`: what these tests need is a folder that is *slow*, not a folder that lies. The
 * subfolders are wrapped rather than the root so that the project file itself still reads at once —
 * an open that is stuck on its record is a different case from one stuck on a picture.
 */
function slowFolder(fake: FakeFs, waitMs: number): FakeFs['picked'] {
    return {
        ...fake.picked,
        async folder(name: string) {
            const inner = await fake.picked.folder(name);
            if (inner === undefined) return undefined;

            return {
                ...inner,
                async file(leaf: string) {
                    await new Promise((resolve) => setTimeout(resolve, waitMs));
                    return inner.file(leaf);
                },
            };
        },
    };
}

/**
 * A folder whose subfolders answer only when the test says so.
 *
 * A stop is checked *between* assets, so what a test needs is a read that is still in flight when the
 * button is pressed — and a delay long enough to be reliable would be a guess that gets slower the
 * more reliable it is. A gate is the same thing with the guesswork taken out.
 */
function heldFolder(fake: FakeFs): {
    folder: FolderHandle;
    release: () => void;
} {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });

    return {
        folder: {
            ...fake.picked,
            async folder(name: string) {
                const inner = await fake.picked.folder(name);
                if (inner === undefined) return undefined;

                return {
                    ...inner,
                    async file(leaf: string) {
                        await held;
                        return inner.file(leaf);
                    },
                };
            },
        },
        release,
    };
}

describe('the project entries', () => {
    test('a picked folder is opened, and the project is on screen', async () => {
        const { fake, projects } = mountShell();
        await putProjectWith(fake);

        await pressOpenFolder();

        await expect.poll(nodeIds).toEqual(['n_1']);
        expect(projects.project?.name).toBe('picked');
        expect(projects.project?.existing).toBe(true);
        // The name reaches the header, so which project this is takes no memory.
        await expect
            .poll(() => text('.actions'))
            .toContain(t('project.current', { name: 'picked' }));
    });

    test('a cancelled picker opens nothing, and is not an error', async () => {
        const { fake, projects } = mountShell();
        fake.cancelPicks();
        await putProjectWith(fake);
        await pressOpenFolder();

        // §4: a cancelled picker is not a failure, and saying nothing is the whole assertion — a
        // notice here would be the app reporting the user's own decision back to them as a fault.
        expect(projects.project).toBeUndefined();
        expect(document.querySelector('.notice')).toBeNull();
        expect(nodeCount()).toBe(0);
    });

    test('opening over a canvas with something on it asks before replacing it', async () => {
        const { fake, projects } = mountShell();
        // Something on the canvas: an imported picture, which is what a journal nobody has written
        // down yet looks like.
        putPictures(fake, ['render-0001.png']);
        await pressImport();
        await expect.poll(nodeCount).toBe(1);

        await putProjectWith(fake);
        await pressOpenFolder();

        // The question is asked *instead of* opening. That is the ordering the shell was written
        // for: a folder chosen wrongly should not cost the atlas that is already on the canvas, and
        // the only way to guarantee that is not to have touched it yet.
        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.confirm.replace'));
        // And it names the folder, which is the one thing the user can check.
        expect(text('.notice')).toContain('picked');
        expect(projects.project).toBeUndefined();
        expect(nodeCount()).toBe(1);

        await userEvent.click(button(t('project.confirm.no')));
        flushSync();
        expect(document.querySelector('.notice')).toBeNull();
        expect(nodeCount()).toBe(1);

        await pressOpenFolder();
        await userEvent.click(button(t('project.confirm.yes')));

        await expect.poll(nodeIds).toEqual(['n_1']);
    });

    test('a tab on its way out lets go of the project', async () => {
        const { fake, projects } = mountShell();
        await putProjectWith(fake);
        await pressOpenFolder();
        await expect.poll(nodeIds).toEqual(['n_1']);

        window.dispatchEvent(new Event('pagehide'));

        // Nothing is given back — a folder is not a lease — but the handle stays in the browser's
        // own store, which is what makes the next visit one click (§4).
        expect(projects.project).toBeUndefined();
        expect((await fake.fs.recents()).map((item) => item.name)).toEqual([
            'picked',
        ]);
    });

    test('a browser without the API says so at load, and offers nothing that needs it', async () => {
        mountShell({
            support: () => ({
                picker: false,
                permission: false,
                atomic: false,
                dragFolder: false,
            }),
        });

        // The sentence is the first thing on the page, above the header, and it stays there: a warning
        // that arrives after somebody has started working is a warning they have already spent time
        // ignoring (2026-10-03, at the user's insistence).
        const bar = document.querySelector('.bar.unsupported');
        expect(text('.bar.unsupported')).toContain(t('project.unsupported'));
        // Asserted by its parts, because naming them is the whole job of the sentence: what is
        // missing, and what to open instead. "Not supported" alone sends a user looking for a
        // setting that does not exist.
        expect(t('project.unsupported')).toContain('File System Access API');
        expect(t('project.unsupported')).toContain('Chrome');
        // Above the header, and therefore the first thing on the page: asserted by position rather
        // than trusted to the ordering of the markup, since the whole point of the move was *where*
        // the sentence sits.
        const header = document.querySelector('header')!;
        expect(
            (bar!.compareDocumentPosition(header) &
                Node.DOCUMENT_POSITION_FOLLOWING) !==
                0,
        ).toBe(true);

        // Disabled rather than absent: the entry is where a user looks for it, and a button that did
        // nothing would read as a fault in the tool rather than as a fact about the browser. **Both**
        // folder entries — the import door used to stay enabled and do nothing at all when pressed,
        // which is worse than either answer.
        const entries = [
            ...document.querySelectorAll<HTMLButtonElement>('.project button'),
        ];
        expect(entries[0]?.disabled).toBe(true);
        expect(entries[1]?.disabled).toBe(true);
        // And the detail names what is missing, in the API's own words: "not supported" on its own
        // leaves a user looking for a setting that does not exist.
        expect(text('.bar.unsupported')).toContain('showDirectoryPicker');
    });

    test('a browser missing only part of the API is told what will not work, and keeps working', async () => {
        const { fake } = mountShell({
            support: () => ({
                picker: true,
                permission: true,
                // The one member §5.1 has a fallback for: the save still lands, written in place.
                atomic: false,
                dragFolder: true,
            }),
        });

        // A sentence rather than a refusal, and about the *feature* rather than the member: a user
        // cannot act on "no `move()`" but can on "saving overwrites the file directly".
        await expect
            .poll(() => text('.bar.unsupported'))
            .toContain(t('project.capability.atomic'));
        expect(text('.bar.unsupported')).not.toContain(
            t('project.capability.dragFolder'),
        );

        // Still a working app: both folder entries are offered, and a project opens and saves. The bar
        // says what is degraded; it does not close the doors.
        const entries = [
            ...document.querySelectorAll<HTMLButtonElement>('.project button'),
        ];
        expect(entries[0]?.disabled).toBe(false);
        expect(entries[1]?.disabled).toBe(false);
        await putProjectWith(fake);
        await pressOpenFolder();
        await expect.poll(nodeIds).toEqual(['n_1']);
        await pressSave();
        await expect.poll(() => fake.picked.has(PROJECT_FILE)).toBe(true);

        // Read once, and it goes: unlike the bar above, this one is information about a browser the
        // user cannot change from here, and there is nothing to decide.
        await userEvent.click(
            document.querySelector<HTMLButtonElement>(
                `.bar.unsupported button[aria-label="${t('notice.dismiss')}"]`,
            )!,
        );
        expect(document.querySelector('.bar.unsupported')).toBeNull();
    });
});

describe('a save', () => {
    test('writes the record the canvas built, and collects what has no home', async () => {
        const { fake, projects } = mountShell();

        // A folder with no project file in it *is* a new project (§4), and opening one is how a
        // project is made. It is not the only way any more — Save asks for a folder when there is
        // none (see "a canvas with no folder yet" below) — but it is the way that is a button of its
        // own, and it is what this test is about.
        await pressOpenFolder();
        await expect.poll(() => projects.project?.existing).toBe(false);

        // Then a picture with no home: an import reads the bytes and records no path for them.
        putPictures(fake, ['render-0001.png']);
        await pressImport();
        await expect.poll(nodeCount).toBe(1);

        await pressSave();

        await expect.poll(() => projects.project?.existing).toBe(true);
        const written = JSON.parse(
            fake.picked.text(PROJECT_FILE) ?? '{}',
        ) as AtlasProjectRecord;

        // The nodes on the canvas are the record's nodes: the shell builds it, because only the
        // shell has both halves — the graph and the viewport.
        expect(written.nodes.map((node) => node.id)).toEqual(nodeIds());

        // The imported picture has no home, so the save writes it into `assets/` and records where.
        // That is the whole of what "collect" became: importing copies, and this is the copying.
        expect(written.assets.map((asset) => asset.name)).toEqual([
            'render-0001.png',
        ]);
        const asset = written.assets[0];
        expect(asset?.path).toMatch(/^assets\/render-0001-[0-9a-f]{8}\.png$/);
        expect(fake.picked.has(asset?.path ?? '')).toBe(true);
        // And the node refers to it by the hash the file was written under.
        expect(written.nodes[0]?.images).toEqual([asset?.hash]);
    });

    test('says how far it has got, and the row goes when it is done', async () => {
        const { fake, fs } = mountShell();
        await putProjectWith(fake);

        // A folder whose files cannot be created until the test says so — the only way to look at a
        // save that is still running, because everything else here answers in the same tick.
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        fs.pickFolder = async () => ({
            ...fake.picked,
            async createFile(name: string) {
                await held;
                return fake.picked.createFile(name);
            },
        });

        await pressOpenFolder();
        await expect.poll(nodeIds).toEqual(['n_1']);

        await pressSave();

        // One step, because there is nothing to upload and the write is the last one counted. A bar
        // that promised a total it never reached would read as a hang.
        await expect
            .poll(() => text('.notice.busy'))
            .toContain(t('project.busy.save', { done: 0, total: 1 }));

        release();
        await expect
            .poll(() => document.querySelector('.notice.busy'))
            .toBeNull();
    });

    test('a file that changed offers both answers, and Overwrite replaces it', async () => {
        const { fake } = mountShell();
        await putProjectWith(fake);
        await pressOpenFolder();
        await expect.poll(nodeIds).toEqual(['n_1']);

        // Another tab, or an editor. What is on disk is now something this tab never read — and it
        // is not a record at all, which is how the overwrite is visible: it puts this tab's version
        // back, and a save that merely retried would refuse again.
        fake.touch(PROJECT_FILE, 'not a record any more');

        await pressSave();

        // Both answers and no ×: this row is a question, and dismissing it would leave the tab
        // believing it had saved when the file on disk had refused.
        await expect
            .poll(() => findButton(t('project.action.overwrite')) !== undefined)
            .toBe(true);
        expect(findButton(t('project.action.reload'))).not.toBeUndefined();
        expect(
            document.querySelector(`[aria-label="${t('notice.dismiss')}"]`),
        ).toBeNull();

        await userEvent.click(button(t('project.action.overwrite')));

        // The checkbox is the whole point of the button: the same save sent again with the freshness
        // check stepped over. What notices is that the file is a record once more.
        await expect
            .poll(() => {
                try {
                    return JSON.parse(
                        fake.picked.text(PROJECT_FILE) ?? '',
                    ).format as unknown;
                } catch {
                    return '';
                }
            })
            .toBe(PROJECT_FORMAT);
        await expect
            .poll(() => document.querySelector('.notice'))
            .toBeNull();
    });

    test('Reload asks before it replaces the canvas, then reads the file again', async () => {
        const { fake } = mountShell();
        await putProjectWith(fake);
        await pressOpenFolder();
        await expect.poll(nodeIds).toEqual(['n_1']);

        // Somebody else's version, with a node of its own — so "read the file again" is something
        // this test can see rather than something it infers from a timestamp.
        const other = await picture(fake, 'other.png', 'assets/other.png');
        fake.touch(
            PROJECT_FILE,
            JSON.stringify(
                record({
                    assets: [
                        {
                            hash: other.hash,
                            name: 'other.png',
                            size: other.size,
                            path: 'assets/other.png',
                        },
                    ],
                    nodes: [
                        { id: 'n_2', x: 5, y: 6, images: [other.hash] },
                    ],
                }),
            ),
        );

        await pressSave();
        await expect
            .poll(() => findButton(t('project.action.reload')) !== undefined)
            .toBe(true);

        await userEvent.click(button(t('project.action.reload')));

        // A reload throws the canvas away and replaces it with what is on disk, so it goes through
        // the same question an ordinary open does — which is what stops it being the answer that
        // loses work by accident.
        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.confirm.replace'));

        await userEvent.click(button(t('project.confirm.yes')));

        await expect.poll(nodeIds).toEqual(['n_2']);
    });

    test('the way out is a button in the row that says what is running', async () => {
        // Nothing can be aborted mid-call any more, so what the deadline bounds is the loop over a
        // project's assets — and the check is *between* them, which is why this needs two pictures
        // rather than one.
        const { fake, fs } = mountShell();
        await putProjectWith(fake, 2);

        const { folder, release } = heldFolder(fake);
        fs.pickFolder = async () => folder;

        await pressOpenFolder();
        await expect
            .poll(() => text('.notice.busy'))
            .toContain(t('project.busy.open'));

        await userEvent.click(button(t('project.stop')));
        // Let the read that is already running finish. The loop then stops where it can: before the
        // second picture, which is the only place a stop leaves nothing half-done.
        release();

        // Stopping is the deadline spent early, and the only thing that says which of the two
        // endings it was is the sentence afterwards. `toContain`: the row carries a dismissal as
        // well as its words.
        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.notice.stopped'));
        await expect
            .poll(() => document.querySelector('.notice.busy'))
            .toBeNull();
        expect(nodeCount()).toBe(0);
    });

    test('gives up when the budget runs out, and says that is what happened', async () => {
        // The other ending, and the one no button can cause. 30 ms is not enough for one picture, so
        // the budget is what ends this — and the notice is the only thing that can tell the two
        // apart, which is why `deadline.ts` remembers which signal fired.
        const { fake, fs } = mountShell(
            {},
            { open: 30, save: 5_000 },
        );
        await putProjectWith(fake, 2);
        fs.pickFolder = async () => slowFolder(fake, 200);

        await pressOpenFolder();

        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.notice.timedOut'));
        expect(nodeCount()).toBe(0);
    });
});

describe('a canvas with no folder yet', () => {
    /**
     * The state the app's own front door produces: a picture is in the journal, and there is nowhere
     * it could be written. The drop zone and the import door both lead here — the pictures arrive
     * through the same pipeline either way — and what used to happen was a grey Save button and no
     * sentence about it.
     */
    async function workOnTheCanvas(fake: FakeFs): Promise<void> {
        putPictures(fake, ['render-0001.png']);
        await pressImport();
        await expect.poll(nodeCount).toBe(1);
    }

    /** The Save entry, by the position the harness presses. */
    function save(): HTMLButtonElement {
        return document.querySelector<HTMLButtonElement>(
            '.project button:nth-of-type(3)',
        )!;
    }

    test('Save is grey only when there is nothing to write', async () => {
        const { fake } = mountShell();

        // No folder, and nothing on the canvas: there is nothing a save could do.
        expect(save().disabled).toBe(true);

        await workOnTheCanvas(fake);

        // Work and no folder is the one state that needs the button *live*, because the click is what
        // asks for the folder.
        expect(save().disabled).toBe(false);
    });

    test('a click on Save asks for a folder, and that folder adopts the canvas', async () => {
        const { fake, projects } = mountShell();
        await workOnTheCanvas(fake);
        expect(projects.project).toBeUndefined();

        await pressSave();

        // The picker answered with `picked`, it held no project, and the canvas became its project —
        // not the other way round: the two nodes are still here, and they are what was written.
        await expect.poll(() => projects.project?.existing).toBe(true);
        expect(nodeCount()).toBe(1);
        // And it went down the way a save does in a browser that has `move()`: a rename, which is
        // the one call that has to recognise the folder the session is holding.
        expect(fake.renames()).toBeGreaterThan(0);

        const written = JSON.parse(
            fake.picked.text(PROJECT_FILE) ?? '{}',
        ) as AtlasProjectRecord;
        expect(written.nodes.map((node) => node.id)).toEqual(nodeIds());
        expect(written.assets.map((asset) => asset.name)).toEqual([
            'render-0001.png',
        ]);
    });

    test('a folder with no project file of its own adopts the canvas, and asks nothing', async () => {
        const { fake, projects } = mountShell();
        await workOnTheCanvas(fake);

        await pressOpenFolder();

        // No question. A folder with no project file in it is a new project (§4), and the work on the
        // canvas is what it is being made for — there was nothing to replace it *with*, so the old
        // "this replaces what is on the canvas" was a question whose only answer lost the work.
        expect(document.querySelector('.notice')).toBeNull();
        await expect.poll(() => projects.project?.existing).toBe(false);
        expect(nodeCount()).toBe(1);
    });

    test('a folder that already holds a project is refused, and nothing is written', async () => {
        const { fake, projects } = mountShell();
        await workOnTheCanvas(fake);

        // The same folder, now with a project of its own in it.
        await putProjectWith(fake);
        const before = fake.picked.text(PROJECT_FILE);

        await pressSave();

        // Refused with a sentence rather than adopted: `保存` writing over a journal this tab has not
        // read is the one thing it must not do, and opening *that* folder is the other button.
        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.notice.hasProject'));
        expect(projects.project).toBeUndefined();
        expect(fake.picked.text(PROJECT_FILE)).toBe(before);
        expect(nodeCount()).toBe(1);

        // And the sentence goes when the user has read it. Found by its label rather than its
        // words, because the word on it is a multiplication sign.
        const dismiss = document.querySelector<HTMLButtonElement>(
            `button[aria-label="${t('notice.dismiss')}"]`,
        )!;
        await userEvent.click(dismiss);
        flushSync();
        expect(document.querySelector('.notice')).toBeNull();
    });
});

describe('one drag, one door', () => {
    /**
     * Make the drag interface answer "a folder" for the length of one test.
     *
     * A synthetic `DataTransfer` cannot carry a directory handle the way the file manager does — that
     * seam needs a real drag, which is what `docs/archive/fsa-checklist.md` §1 is for. Patching the
     * **prototype** is the only lever a page has, and it is not a matter of taste: a patched *item* is
     * useless, because the list hands out a fresh `DataTransferItem` on every access and the app would
     * never see the property. Returns the undo.
     */
    function pretendTheDragCarriesAFolder(name: string): () => void {
        const original = Object.getOwnPropertyDescriptor(
            DataTransferItem.prototype,
            'getAsFileSystemHandle',
        );
        Object.defineProperty(DataTransferItem.prototype, 'getAsFileSystemHandle', {
            configurable: true,
            writable: true,
            value: async () => ({
                kind: 'directory',
                name,
                getFileHandle: async () => undefined,
                getDirectoryHandle: async () => undefined,
                async *keys() {},
            }),
        });

        return () => {
            if (original === undefined) {
                delete (
                    DataTransferItem.prototype as {
                        getAsFileSystemHandle?: unknown;
                    }
                ).getAsFileSystemHandle;
            } else {
                Object.defineProperty(
                    DataTransferItem.prototype,
                    'getAsFileSystemHandle',
                    original,
                );
            }
        };
    }

    /** A drag carrying one entry that is not a picture: a folder, or a project file. */
    function dragCarrying(name: string, type = ''): DataTransfer {
        const transfer = new DataTransfer();
        transfer.items.add(new File([new Uint8Array(0)], name, { type }));
        return transfer;
    }

    /** A drop, dispatched at an element so that it bubbles to the shell's door as a real one does. */
    function dropOn(target: Element, transfer: DataTransfer): void {
        const box = target.getBoundingClientRect();
        target.dispatchEvent(
            new DragEvent('drop', {
                bubbles: true,
                cancelable: true,
                dataTransfer: transfer,
                clientX: box.x + 40,
                clientY: box.y + 40,
            }),
        );
    }

    test('a folder dropped on the canvas is not read as pictures', async () => {
        const { fake } = mountShell();
        void fake;

        const restore = pretendTheDragCarriesAFolder('test');
        try {
            dropOn(document.querySelector('.stage')!, dragCarrying('test'));
            // Ingesting is asynchronous; a skip row would arrive after it.
            await new Promise((resolve) => setTimeout(resolve, 50));
            flushSync();

            // Before this rule the canvas read the folder as files, could not parse it, and left a row
            // saying the folder "is not an image" — while the shell's door opened it as a project at the
            // same time. One drop, two answers, decided by where the cursor happened to be.
            expect(document.querySelector('.skipped')).toBeNull();
            expect(nodeCount()).toBe(0);
        } finally {
            restore();
        }
    });

    test('a project file dropped alone is answered with a sentence', async () => {
        const { fake } = mountShell();
        void fake;

        const transfer = dragCarrying(`x${PROJECT_SUFFIX}`, 'application/json');
        dropOn(document.querySelector('.stage')!, transfer);
        // The same modelling as `canvas.test.ts`'s `dropImages`: a real browser stops handing the drag's
        // data out once the event is over, so reading it after an `await` sees nothing — which is exactly
        // why the sentence never appeared in a real drag (measured 2026-10-03) while this test passed.
        transfer.items.clear();

        // A file cannot open a project: the pictures are in the `assets/` beside it, and a file handle
        // has no parent (§5.3). That is worth saying — it is the one file a person expects to open
        // something — and it is said instead of the canvas's "not an image", which was true and useless.
        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.notice.projectIsAFolder'));
    });
});

describe('the housekeeping panel', () => {
    test('answers the four questions, and what is ticked reaches the save', async () => {
        const { fake } = mountShell();
        await putTidyProject(fake);

        await pressOpenFolder();
        await expect.poll(nodeIds).toEqual(['n_1']);

        await pressTidy();

        // Four counts, four different comparisons: a record with no location, a record whose
        // location is outside the folder, a file in the folder nothing names, and a recorded file
        // the folder does not have.
        await expect
            .poll(() => text('.house'))
            .toContain(t('house.upload', { count: 1 }));
        expect(text('.house')).toContain(t('house.outside', { count: 1 }));
        expect(text('.house')).toContain(t('house.orphans', { count: 1 }));
        expect(text('.house')).toContain(t('house.gone', { count: 1 }));
        // The paths themselves, because a count is not something a user can act on.
        expect(text('.house')).toContain('assets/left-over.png');
        expect(text('.house')).toContain('assets/d.png');

        // Tick the orphan. Nothing touches the disk when it is ticked — it is an argument to the
        // next save, which is what the panel's own hint says and why this is a button away from
        // anything happening.
        await userEvent.click(
            document.querySelector<HTMLInputElement>('.house .tick input')!,
        );
        flushSync();

        await pressSave();

        // The file really went, and the folder is the witness rather than the panel.
        await expect
            .poll(() => fake.picked.has('assets/left-over.png'))
            .toBe(false);

        // And afterwards the panel has caught up with the disk: the file it deleted is not on offer
        // any more, and nothing is ticked.
        await expect
            .poll(() => text('.house'))
            .toContain(t('house.orphans', { count: 0 }));
        expect(document.querySelector('.house .tick input')).toBeNull();
    });

    test('follows the canvas, rather than what the folder was when it opened', async () => {
        const { fake } = mountShell();
        await putTidyProject(fake);

        await pressOpenFolder();
        await expect.poll(nodeIds).toEqual(['n_1']);
        await pressTidy();
        await expect
            .poll(() => text('.house'))
            .toContain(t('house.orphans', { count: 1 }));

        // Clearing the canvas takes away the only thing that referred to any of those files —
        // nothing is saved, nothing is re-read, and the panel knows.
        await userEvent.click(button(t('app.clear')));

        await expect
            .poll(() => text('.house'))
            .toContain(t('house.orphans', { count: 2 }));
        expect(text('.house')).toContain(t('house.upload', { count: 0 }));
        expect(text('.house')).toContain(t('house.outside', { count: 0 }));
    });
});

describe('the recents list', () => {
    test('offers what this browser has been given, and opens it again', async () => {
        const { fake } = mountShell();

        // A second folder with a project of its own, remembered before anything is opened — so
        // "the entry was pressed" is something this test can *see*, as a different project, rather
        // than something it infers from the same one twice.
        fake.second.put(
            'second.atlas.json',
            JSON.stringify(
                record({ nodes: [{ id: 'n_2', x: 5, y: 6, images: [] }] }),
            ),
        );
        await fake.fs.remember(fake.second);

        await putProjectWith(fake);
        await pressOpenFolder();
        await expect.poll(nodeIds).toEqual(['n_1']);

        // Written when the open *worked*, not when it was asked for: a folder that failed is not
        // one to offer again.
        await expect.poll(() => text('.recents')).toContain('picked');
        expect(text('.recents')).toContain('second');

        const entry = (name: string) =>
            [
                ...document.querySelectorAll<HTMLButtonElement>(
                    '.recents .pick',
                ),
            ].find((candidate) => candidate.textContent?.trim() === name)!;

        await userEvent.click(entry('second'));

        // A handle comes back out of the browser's store without its grant, and a folder that has
        // never been opened in this tab is a folder to ask about: the entry goes through the same
        // question an open always does, which is why the list is buttons and not something that
        // runs on load (§4).
        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.confirm.replace'));
        await userEvent.click(button(t('project.confirm.yes')));

        await expect.poll(nodeIds).toEqual(['n_2']);

        // Forgetting one takes it off the list and out of the store, which is the half a reload
        // would see.
        const forget = (name: string) =>
            [
                ...document.querySelectorAll<HTMLElement>('.recents .recent'),
            ]
                .find(
                    (row) =>
                        row.querySelector('.pick')?.textContent?.trim() === name,
                )!
                .querySelector<HTMLButtonElement>('.drop')!;

        await userEvent.click(forget('picked'));

        await expect
            .poll(() => document.querySelectorAll('.recents .recent').length)
            .toBe(1);
        expect((await fake.fs.recents()).map((item) => item.name)).toEqual([
            'second',
        ]);
    });

    test('says which of them this tab has open', async () => {
        const { fake } = mountShell();
        fake.second.put(
            'second.atlas.json',
            JSON.stringify(
                record({ nodes: [{ id: 'n_2', x: 5, y: 6, images: [] }] }),
            ),
        );
        await fake.fs.remember(fake.second);

        await putProjectWith(fake);
        await pressOpenFolder();
        await expect.poll(nodeIds).toEqual(['n_1']);
        await expect.poll(() => text('.recents')).toContain('second');

        // The list is keyed by the folder's **name** (§10), so two rows can read alike, and "which
        // project am I in" was answered by looking at the canvas instead. Exactly one row says it now,
        // and it is the open one.
        const pick = (name: string) =>
            [
                ...document.querySelectorAll<HTMLButtonElement>(
                    '.recents .pick',
                ),
            ].find((candidate) => candidate.textContent?.trim() === name)!;
        const marked = () =>
            [
                ...document.querySelectorAll<HTMLButtonElement>(
                    '.recents .pick',
                ),
            ]
                .filter((button) => button.getAttribute('aria-current') === 'true')
                .map((button) => button.textContent?.trim());

        expect(marked()).toEqual(['picked']);
        // The class and the attribute are the two halves of the same fact: `aria-current` is what a
        // screen reader is told, the class is what a person sees.
        expect(
            pick('picked').closest('.recent')?.classList.contains('current'),
        ).toBe(true);

        // And it follows the tab: opening another one moves the mark rather than adding a second.
        await userEvent.click(pick('second'));
        await userEvent.click(button(t('project.confirm.yes')));
        await expect.poll(nodeIds).toEqual(['n_2']);
        expect(marked()).toEqual(['second']);
    });

    test('does not offer a folder that failed', async () => {
        const { fake } = mountShell();
        // A file that is not one of ours: the open refuses, and the list stays empty — which is the
        // point, because a list of folders that do not open is worse than no list at all.
        fake.picked.put(PROJECT_FILE, '{ "format": "something-else" }');

        await pressOpenFolder();

        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.error.notAProject'));
        expect(document.querySelector('.recents')).toBeNull();
        expect(await fake.fs.recents()).toEqual([]);
    });
});

describe('a folder that cannot be read', () => {
    test('says so, rather than opening something empty', async () => {
        const { fake, fs, projects } = mountShell();

        // What a remembered handle whose folder has gone does: the listing throws. §5.4 — the way
        // out is the second door, and not a crash.
        const broken = { ...fake.picked };
        broken.files = async () => {
            throw new DOMException('picked: not found', 'NotFoundError');
        };
        fs.pickFolder = async () => broken;

        await pressOpenFolder();

        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.error.folderGone'));
        expect(projects.project).toBeUndefined();
        expect(nodeCount()).toBe(0);
    });

    test('says so when the browser will not give this page write access', async () => {
        const { fake, projects } = mountShell();
        // A grant the user declines: the folder is perfectly readable and the app still refuses it,
        // because a project somebody can edit and not save is a trap (§4).
        fake.setPermission('denied');
        await putProjectWith(fake);

        await pressOpenFolder();

        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.error.notAllowed'));
        expect(projects.project).toBeUndefined();
        expect(nodeCount()).toBe(0);
    });
});
