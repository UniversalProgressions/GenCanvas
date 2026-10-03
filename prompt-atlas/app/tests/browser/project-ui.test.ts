import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { userEvent } from 'vitest/browser';
import {
    PROJECT_FORMAT,
    PROJECT_VERSION,
    type AtlasProjectRecord,
} from 'prompt-atlas-shared';
import App from '../../src/App.svelte';
import type { DirectorySource } from '../../src/lib/directory-source';
import { t } from '../../src/lib/i18n/index.svelte';
import {
    projectSession,
    type ProjectSession,
} from '../../src/lib/project-session.svelte';
import { recents } from '../../src/lib/recents.svelte';
import type {
    OpenedProject,
    ProjectFailure,
    ProjectSaveRequest,
    ProjectSource,
    SavedProject,
} from '../../src/lib/project-source';

/**
 * The half of the project work the logic lane cannot see: the buttons.
 *
 * Everything here is wiring — whether the entry a user presses is the call that runs, whether a row
 * appears when it should and goes when it is done, whether the flag on the wire is the one the
 * button meant. Each of those is a one-line mistake the typecheck is happy with.
 *
 * The session is the real module and the shell is the real shell; only the source is scripted,
 * which is the seam the injection was put there for. A hand-written `ProjectSession` would test a
 * second description of the interface, which is the thing that would drift first.
 */
const HASH = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const THIRD = 'c'.repeat(64);
const FOURTH = 'd'.repeat(64);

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
        root: '/proj',
        name: 'proj',
        savedAt: '2026-10-02T09:00:00.000Z',
        assets: [],
        nodes: [],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        ...overrides,
    };
}

function opened(overrides: Partial<OpenedProject> = {}): OpenedProject {
    return {
        token: 'token-1',
        record: record(),
        images: [],
        files: [],
        alreadyOpen: false,
        ...overrides,
    };
}

/** A project with one image in it, on disk: nothing to upload, one node to place. */
function projectWith(nodeId: string): OpenedProject {
    return opened({
        record: record({
            assets: [
                { hash: HASH, name: 'a.png', size: 12, path: 'assets/a.png' },
            ],
            nodes: [{ id: nodeId, x: 5, y: 6, images: [HASH] }],
        }),
        images: [{ hash: HASH, state: 'unchanged' }],
    });
}

type OpenAnswer = { ok: true; project: OpenedProject } | ProjectFailure;
type SaveAnswer = { ok: true; saved: SavedProject } | ProjectFailure;

/**
 * A project with one image of every kind the housekeeping panel has a row for.
 *
 * `a` is home inside the folder, `b` is linked from outside it, `c` has no location recorded at all,
 * and `d` is recorded but not in the folder — and the folder has a file nothing refers to. Four
 * assets, four questions, one answer each.
 */
function projectWithFiles(): OpenedProject {
    return opened({
        record: record({
            assets: [
                { hash: HASH, name: 'a.png', size: 12, path: 'assets/a.png' },
                {
                    hash: OTHER,
                    name: 'b.png',
                    size: 20,
                    path: '/renders/b.png',
                },
                { hash: THIRD, name: 'c.png', size: 30 },
                {
                    hash: FOURTH,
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
                    images: [HASH, OTHER, THIRD, FOURTH],
                },
            ],
        }),
        images: [
            { hash: HASH, state: 'unchanged' },
            { hash: OTHER, state: 'unchanged' },
            { hash: THIRD, state: 'missing' },
            { hash: FOURTH, state: 'missing' },
        ],
        files: [
            { path: 'assets/a.png', size: 12, mtime: 1 },
            { path: 'assets/left-over.png', size: 44, mtime: 2 },
        ],
    });
}

/** What a save answers with when it collected nothing and removed nothing. */
function saved(
    record: AtlasProjectRecord,
    overrides: Partial<SavedProject> = {},
): SavedProject {
    return { record, collected: [], removed: [], ...overrides };
}

interface Script {
    open?: (path: string, signal?: AbortSignal) => OpenAnswer | Promise<OpenAnswer>;
    save?: (request: ProjectSaveRequest) => SaveAnswer | Promise<SaveAnswer>;
}

/**
 * A server that answers from a script, and remembers what it was asked.
 *
 * `saves` keeps the record *and* the request, because two different things are worth asserting:
 * that the canvas is what built the record, and that the button was what set the flag.
 */
function scripted(script: Script = {}) {
    const calls = {
        open: [] as string[],
        saves: [] as { record: AtlasProjectRecord; request: ProjectSaveRequest }[],
        closes: [] as string[],
        uploads: 0,
    };

    const source: ProjectSource = {
        async open(path, signal) {
            calls.open.push(path);
            if (script.open) return script.open(path, signal);
            return { ok: true, project: opened() };
        },
        async upload() {
            calls.uploads += 1;
            return { ok: true, path: 'assets/a.png', mtime: 1 };
        },
        async save(_token, next, request) {
            calls.saves.push({ record: next, request });
            if (script.save) return script.save(request);
            return { ok: true, saved: saved({ ...next, savedAt: 'later' }) };
        },
        close(token) {
            calls.closes.push(token);
        },
    };

    return { source, calls };
}

/** The default door B: answers, and never reaches a server. */
const noImport: DirectorySource = async () => ({
    ok: false,
    code: 'UNREACHABLE',
    message: '',
});

function mountShell(source: ProjectSource): ProjectSession {
    window.scrollTo(0, 0);

    host = document.createElement('div');
    host.style.width = '1200px';
    host.style.height = '800px';
    document.body.append(host);

    const projects = projectSession(source);
    mounted = mount(App, {
        target: host,
        props: { importDirectory: noImport, projects },
    });
    flushSync();

    return projects;
}

/**
 * Buttons by the words on them, which is what a user has to go on.
 *
 * The translated string rather than the key: a test that pressed the button knowing a key it is not
 * allowed to use on screen would be asserting a property of the source, not of the app.
 */
function findButton(label: string): HTMLButtonElement | undefined {
    return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
        (candidate) => candidate.textContent?.trim() === label,
    );
}

function button(label: string): HTMLButtonElement {
    const found = findButton(label);
    if (found === undefined) throw new Error(`no button saying ${label}`);
    return found;
}

/** Press an entry, type a path, submit — the three steps of asking for a project. */
async function askFor(kind: 'new' | 'open', path: string): Promise<void> {
    await userEvent.click(
        button(
            kind === 'new'
                ? t('project.action.new')
                : t('project.action.open'),
        ),
    );
    flushSync();

    const field = document.querySelector<HTMLInputElement>('.field input');
    if (field === null) throw new Error('no field appeared');
    await userEvent.fill(field, path);
    document.querySelector<HTMLFormElement>('.field')!.requestSubmit();
    flushSync();
}

/** One row's text, whitespace collapsed so an assertion can contain it. */
function text(selector: string): string {
    return (
        document
            .querySelector(selector)
            ?.textContent?.replace(/\s+/g, ' ')
            .trim() ?? ''
    );
}

function nodeIds(): string[] {
    return [
        ...document.querySelectorAll<HTMLElement>('.svelte-flow__node'),
    ].map((node) => node.dataset.id ?? '');
}

/** Answers only once the call is aborted — the shape a stalled call has. */
async function neverAnswers(signal?: AbortSignal): Promise<void> {
    await new Promise<void>((resolve) => {
        signal?.addEventListener('abort', () => resolve());
    });
}

describe('the project entries', () => {
    test('a name typed into New is the path the server is asked for', async () => {
        const { source, calls } = scripted({
            // What the server does with a relative path: resolves it under the projects root and
            // names the record after it, which is why "new" and "open" can be one call.
            open: (path) => ({
                ok: true,
                project: opened({ record: record({ name: path }) }),
            }),
        });
        const projects = mountShell(source);

        await askFor('new', 'my journal');

        await expect.poll(() => calls.open).toEqual(['my journal']);
        expect(projects.project?.path).toBe('my journal');
        // The question is answered, so the field goes.
        expect(document.querySelector('.field')).toBeNull();
        await expect.poll(() => text('.actions')).toContain('my journal');
    });

    test('opening over a canvas with something on it asks before replacing it', async () => {
        let call = 0;
        const { source, calls } = scripted({
            open: () => {
                call += 1;
                return {
                    ok: true,
                    project: projectWith(call === 1 ? 'n_1' : 'n_2'),
                };
            },
        });
        mountShell(source);

        await askFor('open', '/first');
        await expect.poll(nodeIds).toEqual(['n_1']);

        await askFor('open', '/second');

        // The question is asked *instead of* opening. That is the ordering the shell was written
        // for: a path typed wrong should not cost the atlas that is already on the canvas, and the
        // only way to guarantee that is not to have touched it yet.
        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.confirm.replace'));
        expect(calls.open).toEqual(['/first']);

        await userEvent.click(button(t('project.confirm.no')));
        flushSync();
        expect(document.querySelector('.notice')).toBeNull();
        expect(nodeIds()).toEqual(['n_1']);

        await askFor('open', '/second');
        await userEvent.click(button(t('project.confirm.yes')));

        await expect.poll(nodeIds).toEqual(['n_2']);
        expect(calls.open).toEqual(['/first', '/second']);
    });

    test('a tab on its way out gives the token back', async () => {
        const { source, calls } = scripted();
        mountShell(source);
        await askFor('open', '/proj');
        await expect.poll(() => calls.open).toEqual(['/proj']);

        window.dispatchEvent(new Event('pagehide'));

        // Best effort by design — what a lost release costs is a warning in some later tab — but
        // the listener is either wired up or it is not, and this is the only place that shows.
        expect(calls.closes).toEqual(['token-1']);
    });
});

describe('a save', () => {
    test('sends the record the canvas built', async () => {
        const { source, calls } = scripted({
            open: () => ({ ok: true, project: projectWith('n_1') }),
        });
        mountShell(source);

        await askFor('open', '/proj');
        await expect.poll(nodeIds).toEqual(['n_1']);

        await userEvent.click(button(t('project.action.save')));

        await expect.poll(() => calls.saves.length).toBe(1);
        // The nodes on the canvas are the record's nodes: the shell builds it, because only the
        // shell has both halves — the graph and the viewport.
        expect(calls.saves[0]?.record.nodes.map((node) => node.id)).toEqual([
            'n_1',
        ]);
        // Nothing to upload — the image has a home on disk — and nothing asked for an overwrite.
        // `false` rather than absent, because the shell always passes a boolean: the decision is
        // made at the button, and what arrives here is the answer.
        expect(calls.uploads).toBe(0);
        expect(calls.saves[0]?.request.force).toBe(false);
    });

    test('says how far it has got, and the row goes when it is done', async () => {
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        const { source } = scripted({
            open: () => ({ ok: true, project: projectWith('n_1') }),
            save: async () => {
                await held;
                return { ok: true, saved: saved(record()) };
            },
        });
        mountShell(source);

        await askFor('open', '/proj');
        await expect.poll(nodeIds).toEqual(['n_1']);

        await userEvent.click(button(t('project.action.save')));

        // One step, because there is nothing to upload and the write is the last one counted. A
        // bar that promised a total it never reached would read as a hang.
        await expect
            .poll(() => text('.notice.busy'))
            .toContain(t('project.busy.save', { done: 0, total: 1 }));

        release();
        await expect
            .poll(() => document.querySelector('.notice.busy'))
            .toBeNull();
    });

    test('a file that changed offers both answers, and Overwrite carries the flag', async () => {
        let first = true;
        const { source, calls } = scripted({
            open: () => ({ ok: true, project: projectWith('n_1') }),
            save: () => {
                if (first) {
                    first = false;
                    return {
                        ok: false,
                        code: 'PROJECT_CHANGED_ON_DISK',
                        message: '/proj/proj.atlas.json',
                    };
                }
                return { ok: true, saved: saved(record()) };
            },
        });
        mountShell(source);

        await askFor('open', '/proj');
        await expect.poll(nodeIds).toEqual(['n_1']);
        await userEvent.click(button(t('project.action.save')));

        // Both answers and no ×: this row is a question, and dismissing it would leave the tab
        // believing it had saved when the server had refused.
        await expect
            .poll(() => findButton(t('project.action.overwrite')) !== undefined)
            .toBe(true);
        expect(findButton(t('project.action.reload'))).not.toBeUndefined();
        expect(
            document.querySelector(`[aria-label="${t('notice.dismiss')}"]`),
        ).toBeNull();

        await userEvent.click(button(t('project.action.overwrite')));

        // The flag reaches the wire, which is the whole point of the button: the refused request is
        // sent again, and the only difference between the two is this.
        await expect.poll(() => calls.saves.length).toBe(2);
        expect(calls.saves[1]?.request.force).toBe(true);
    });

    test('Reload asks before it replaces the canvas, then reads the file again', async () => {
        const { source, calls } = scripted({
            open: () => ({ ok: true, project: projectWith('n_1') }),
            save: () => ({
                ok: false,
                code: 'PROJECT_CHANGED_ON_DISK',
                message: '/proj/proj.atlas.json',
            }),
        });
        mountShell(source);

        await askFor('open', '/proj');
        await expect.poll(nodeIds).toEqual(['n_1']);
        await userEvent.click(button(t('project.action.save')));
        await expect
            .poll(() => findButton(t('project.action.reload')) !== undefined)
            .toBe(true);

        await userEvent.click(button(t('project.action.reload')));

        // A reload throws the canvas away and replaces it with what is on disk, so it goes through
        // the same question an ordinary open does — and the path it asks about is the one this tab
        // opened, which is the whole reason the session keeps it.
        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.confirm.replace'));
        expect(calls.open).toEqual(['/proj']);

        await userEvent.click(button(t('project.confirm.yes')));

        await expect.poll(() => calls.open).toEqual(['/proj', '/proj']);
        await expect.poll(nodeIds).toEqual(['n_1']);
    });

    test('the way out is a button in the row that says what is running', async () => {
        const { source } = scripted({
            open: async (_path, signal) => {
                await neverAnswers(signal);
                return { ok: false, code: 'ABORTED', message: 'stopped' };
            },
        });
        mountShell(source);

        await askFor('open', '/slow');
        await expect
            .poll(() => text('.notice.busy'))
            .toContain(t('project.busy.open'));

        await userEvent.click(button(t('project.stop')));

        // Stopping is the deadline spent early, and the only thing that says which of the two
        // endings it was is the sentence afterwards. `toContain`: the row carries a dismissal as
        // well as its words.
        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.notice.stopped'));
        await expect
            .poll(() => document.querySelector('.notice.busy'))
            .toBeNull();
    });
});

describe('the housekeeping panel', () => {
    test('answers the four questions, and what is ticked reaches the save', async () => {
        const { source, calls } = scripted({
            open: () => ({ ok: true, project: projectWithFiles() }),
            // The server really deleted it, which is the half the tab cannot see for itself: the
            // reply is what keeps the listing — and so this panel — straight afterwards.
            save: () => ({
                ok: true,
                saved: saved(record(), { removed: ['assets/left-over.png'] }),
            }),
        });
        mountShell(source);

        await askFor('open', '/proj');
        await expect.poll(nodeIds).toEqual(['n_1']);

        await userEvent.click(button(t('house.action')));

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

        // Tick the orphan, and ask for the linked files to be copied in.
        await userEvent.click(
            document.querySelector<HTMLInputElement>('.house .tick input')!,
        );
        await userEvent.click(
            document.querySelector<HTMLInputElement>('.house .toggle input')!,
        );
        flushSync();

        await userEvent.click(button(t('project.action.save')));

        // Neither decision touches the disk when it is made. They are arguments to this call, which
        // is the whole reason the panel says so and the reason this assertion is here.
        await expect.poll(() => calls.saves.length).toBe(1);
        expect(calls.saves[0]?.request.collect).toBe(true);
        expect(calls.saves[0]?.request.removeAssets).toEqual([
            'assets/left-over.png',
        ]);

        // And afterwards the panel has caught up with the disk: the file it deleted is not on offer
        // any more, and nothing is ticked.
        await expect
            .poll(() => text('.house'))
            .toContain(t('house.orphans', { count: 0 }));
        expect(document.querySelector('.house .tick input')).toBeNull();
    });

    test('follows the canvas, rather than what the folder was when it opened', async () => {
        const { source } = scripted({
            open: () => ({ ok: true, project: projectWithFiles() }),
        });
        mountShell(source);

        await askFor('open', '/proj');
        await expect.poll(nodeIds).toEqual(['n_1']);
        await userEvent.click(button(t('house.action')));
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
    beforeEach(() => {
        // `localStorage` is real in this lane and shared by every test in the page, so a project
        // opened by an earlier one would be on offer here. Empty it, and the module's view of it.
        localStorage.removeItem('prompt-atlas.recent');
        recents.items = [];
    });

    test('offers what this browser has opened, and opens it again', async () => {
        const { source, calls } = scripted({
            open: (path) => ({
                ok: true,
                project: opened({ record: record({ name: path }) }),
            }),
        });
        mountShell(source);

        await askFor('new', 'my journal');
        await expect.poll(() => calls.open).toEqual(['my journal']);

        // The list is written when the open *worked*, not when it was asked for.
        expect(recents.items.map((item) => item.path)).toEqual(['my journal']);

        await userEvent.click(button(t('project.action.open')));
        await expect.poll(() => text('.recents')).toContain('my journal');

        // Clicking an entry is the same call the field makes. Not the same *code path* — the field
        // submits a form and this does not — which is exactly why it is worth asserting.
        await userEvent.click(button('my journal'));
        await expect.poll(() => calls.open).toEqual(['my journal', 'my journal']);

        // And forgetting one takes it off the list and out of the browser, which is the half a
        // reload would see. The field is opened again first: picking an entry is a way of answering
        // the question the field was asking, so it closes it.
        await userEvent.click(button(t('project.action.open')));
        await userEvent.click(
            document.querySelector<HTMLButtonElement>('.recents .drop')!,
        );
        await expect.poll(() => document.querySelector('.recents')).toBeNull();
        expect(
            JSON.parse(localStorage.getItem('prompt-atlas.recent') ?? '[]'),
        ).toEqual([]);
    });

    test('does not offer a path that failed', async () => {
        const { source, calls } = scripted({
            open: () => ({
                ok: false,
                code: 'NOT_A_PROJECT',
                message: 'format is undefined',
            }),
        });
        mountShell(source);

        await askFor('open', '/elsewhere/notes.json');

        await expect.poll(() => calls.open).toEqual(['/elsewhere/notes.json']);
        // A list of paths that do not open is worse than no list: it is the only thing this app
        // offers as a way back to a project.
        expect(recents.items).toEqual([]);
    });
});

describe('a project whose folder has gone', () => {
    test('offers the folder the file is in, and opens that', async () => {
        const { source, calls } = scripted({
            open: (path) =>
                path.endsWith('.atlas.json')
                    ? {
                          ok: false,
                          code: 'ROOT_MISSING',
                          message: `${path} puts its files in /old/place, and that is not a folder`,
                      }
                    : {
                          ok: true,
                          project: opened({
                              record: record({ name: 'moved' }),
                          }),
                      },
        });
        mountShell(source);

        await askFor('open', '/new/place/moved.atlas.json');
        await expect
            .poll(() => findButton(t('project.action.folder')) !== undefined)
            .toBe(true);

        await userEvent.click(button(t('project.action.folder')));

        // The folder rather than the file, which is the whole offer: the server lets the folder
        // someone *pointed at* decide where the project lives, rather than the record that says it
        // lives somewhere that no longer exists.
        await expect.poll(() => calls.open).toEqual([
            '/new/place/moved.atlas.json',
            '/new/place',
        ]);
        await expect.poll(() => text('.actions')).toContain('moved');
    });

    test('offers nothing when the path was only a name', async () => {
        const { source } = scripted({
            open: () => ({
                ok: false,
                code: 'ROOT_MISSING',
                message: 'it puts its files somewhere that is not a folder',
            }),
        });
        mountShell(source);

        await askFor('open', 'myproj');
        await expect
            .poll(() => text('.notice'))
            .toContain(t('project.error.rootMissing'));

        // A name is resolved under the server's projects root, so the folder it is in is exactly the
        // part this side cannot spell — and an offer that guessed would open, or start, a project
        // somewhere the user never mentioned.
        expect(findButton(t('project.action.folder'))).toBeUndefined();
    });
});
