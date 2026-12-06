import type {
    DropItem,
    FileBytes,
    FileHandle,
    FileInfo,
    FolderHandle,
    Fsa,
    Permission,
    Picked,
    RememberedFolder,
    Support,
} from './surface';
import { allFolders, forgetFolder, putFolder } from './store';

/**
 * The File System Access API, in the browser.
 *
 * The only module here that touches a global. It is deliberately thin — every member is a
 * pass-through with the API's own permission semantics intact — because thin is what makes the
 * manual checklist short enough to actually be run.
 *
 * ## Two of its members are not in `lib.dom`
 *
 * `move()` is declared in some versions of TypeScript's DOM library and not in others, and
 * Chromium's `FileSystemHandle.remove()` is not declared at all. The types below are therefore
 * **written out** rather than taken from `lib.dom`: a structural type naming exactly the calls this
 * module makes is a shorter list to audit than a handle interface with OPFS, sync access and
 * `isSameEntry` on it, and it is the only way to say "this member may not be there" in one place.
 * The casts happen once, at the boundary, where the raw handle is wrapped.
 *
 * ## What this module cannot do
 *
 * Nothing here can be tested off a real disk, which is why `tests/fake-fs.ts` exists and why §6 of
 * the design keeps the surface this narrow. The picker is native; no driver can click it.
 */

/** What the browser's own folder handle offers, as far as this module is concerned. */
interface RawFolder {
    readonly name: string;
    getFileHandle(
        name: string,
        options?: { create?: boolean },
    ): Promise<RawFile>;
    getDirectoryHandle(
        name: string,
        options?: { create?: boolean },
    ): Promise<RawFolder>;
    removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
    keys(): AsyncIterable<string>;
    queryPermission?(descriptor?: { mode?: string }): Promise<Permission>;
    requestPermission?(descriptor?: { mode?: string }): Promise<Permission>;
}

/** The same, for a file. `move` is optional here because it is optional in the API. */
interface RawFile {
    readonly name: string;
    getFile(): Promise<File>;
    createWritable(): Promise<FileSystemWritableFileStream>;
    move?(into: RawFolder, name: string): Promise<void>;
}

/** The wrapper, back to the handle it wraps. Needed by `move`, which takes a folder we handed out. */
const raws = new WeakMap<object, RawFolder | RawFile>();

function rawOf(handle: FolderHandle): RawFolder;
function rawOf(handle: FileHandle): RawFile;
function rawOf(handle: FolderHandle | FileHandle): RawFolder | RawFile {
    const raw = raws.get(handle);
    // Unreachable through the surface — every handle the app holds came out of `folderHandle`
    // below, and the fake is a separate implementation — but a `!` here would make the day it stops
    // being true a crash somewhere else entirely.
    //
    // That day arrived on 2026-10-03, and the reason is worth keeping: **this map is keyed by the
    // wrapper's identity, and a Svelte `$state` proxy is a different object.** A handle stored in
    // deep-proxied state worked for everything that closes over its raw — listing, reading, writing a
    // file — and failed only where it had to be recognised again: `move()`'s destination, which is the
    // atomic save, so the first save into a real folder died here with this message in a notice. All
    // three places that hold a handle use `$state.raw` for exactly this reason, and a fourth one that
    // does not is a save that fails with no obvious cause.
    if (raw === undefined) throw new Error(`${handle.name} is not a handle from this module`);
    return raw;
}

/**
 * The picker, if this browser has it.
 *
 * Reached through `globalThis` rather than called by name, and that is what `supported()` answers:
 * on Firefox and Safari the member is simply absent, and `local-files.md` §5.3 says the app has to
 * say so rather than throw.
 *
 * **The options are in the type on purpose.** They were missing from it, and that is how this call
 * lost them: `() => Promise<RawFolder>` has no parameter list, so passing `{ mode: 'readwrite' }`
 * was a type error and omitting it was invisible — the comment at the call site promised one prompt
 * while the code asked for read only, and the user answered twice. Nothing in the app could see the
 * difference, because the picker is native. The type now permits the argument; what makes omitting
 * it a failure is `tests/logic/fsa-browser.test.ts`, since an optional parameter cannot be required
 * by its own type.
 */
type Picker = (options?: { mode?: 'read' | 'readwrite' }) => Promise<RawFolder>;

function picker(): Picker | undefined {
    const candidate = (
        globalThis as unknown as { showDirectoryPicker?: unknown }
    ).showDirectoryPicker;
    return typeof candidate === 'function'
        ? (candidate as Picker)
        : undefined;
}

/** One file, wrapped. */
function fileHandle(raw: RawFile): FileHandle {
    const handle: FileHandle = {
        get name() {
            return raw.name;
        },

        async blob(): Promise<Blob> {
            // A `File`, which is a `Blob` — and a reference to the bytes rather than the bytes. Handed
            // straight out: wrapping it would only add a layer between the browser and its own cache.
            return raw.getFile();
        },

        async info(): Promise<FileInfo> {
            const file = await raw.getFile();
            return { size: file.size, lastModified: file.lastModified };
        },

        async read(): Promise<FileBytes> {
            const file = await raw.getFile();
            return {
                bytes: new Uint8Array(await file.arrayBuffer()),
                lastModified: file.lastModified,
                size: file.size,
            };
        },

        async write(bytes): Promise<void> {
            // No `keepExistingData`, and that is the point: this call replaces the file. The stream
            // is what the API hands out, so a failure has to be *discarded* rather than left open —
            // an aborted stream writes nothing, which is the guarantee the caller is asking for.
            const stream = await raw.createWritable();
            try {
                await stream.write(bytes);
                await stream.close();
            } catch (error) {
                await stream.abort().catch(() => undefined);
                throw error;
            }
        },
    };

    raws.set(handle, raw);

    // Attached only where the browser has it. `exactOptionalPropertyTypes` is not the reason —
    // `undefined` would be legal there — the reason is that every caller asks
    // `typeof handle.move === 'function'`, and a member that is always present but sometimes
    // `undefined` is the shape that makes that check easy to forget.
    if (typeof raw.move === 'function') {
        const move = raw.move.bind(raw);
        handle.move = (into, name) => move(rawOf(into), name);
    }

    return handle;
}

/** One folder, wrapped. */
function folderHandle(raw: RawFolder): FolderHandle {
    const handle: FolderHandle = {
        get name() {
            return raw.name;
        },

        async permission() {
            return (await raw.queryPermission?.({ mode: 'readwrite' })) ?? 'prompt';
        },

        async request() {
            return (
                (await raw.requestPermission?.({ mode: 'readwrite' })) ?? 'denied'
            );
        },

        async file(name) {
            const found = await raw
                .getFileHandle(name)
                .catch((error: unknown) => {
                    if (isMissing(error)) return undefined;
                    throw error;
                });
            return found === undefined ? undefined : fileHandle(found);
        },

        async createFile(name) {
            return fileHandle(await raw.getFileHandle(name, { create: true }));
        },

        async folder(name) {
            const found = await raw
                .getDirectoryHandle(name)
                .catch((error: unknown) => {
                    if (isMissing(error)) return undefined;
                    throw error;
                });
            return found === undefined ? undefined : folderHandle(found);
        },

        async createFolder(name) {
            return folderHandle(
                await raw.getDirectoryHandle(name, { create: true }),
            );
        },

        async remove(name) {
            // `removeEntry` rather than Chromium's own `handle.remove()`: the standard call, on the
            // folder that already knows the name, and no second optional member in the surface.
            await raw.removeEntry(name, { recursive: true });
        },

        async files() {
            const names: string[] = [];
            for await (const name of raw.keys()) {
                if ((await raw.getFileHandle(name).catch(() => undefined)) !== undefined) {
                    names.push(name);
                }
            }
            return names.sort();
        },

        async folders() {
            const names: string[] = [];
            for await (const name of raw.keys()) {
                if (
                    (await raw.getDirectoryHandle(name).catch(() => undefined)) !==
                    undefined
                ) {
                    names.push(name);
                }
            }
            return names.sort();
        },
    };

    raws.set(handle, raw);
    return handle;
}

/**
 * A name that is not there is not an error.
 *
 * `NotFoundError` is the API's word for it, and the app asks for files by name all the time — the
 * project file itself, `assets/`, a temporary. Turning that one case into `undefined` here is what
 * keeps every caller from writing the same `try`/`catch`.
 */
function isMissing(error: unknown): boolean {
    return error instanceof DOMException && error.name === 'NotFoundError';
}

/** The browser as this app reaches it. */
export function fsa(): Fsa {
    const pick = picker();

    return {
        support: supportOf,

        async pickFolder(): Promise<Picked> {
            if (pick === undefined) return 'cancelled';

            try {
                // `readwrite` at the picker rather than at the first write, so one prompt covers
                // reading the project and saving it back (§4). The folder is going to be written
                // to anyway, and asking twice is asking about something already decided.
                //
                // This argument is the whole of that promise. Omitting it is not a visible failure,
                // it is a second dialog, which is why `tests/logic/fsa-browser.test.ts` asserts the
                // argument rather than trusting the sentence above.
                return folderHandle(await pick({ mode: 'readwrite' }));
            } catch (error) {
                // `AbortError` is the user closing the picker, which is an answer rather than a
                // failure. Anything else — `SecurityError` when the gesture was spent — is also
                // reported as a cancelled pick, and deliberately: there is no second picker to
                // offer, and the caller's choice is the same either way.
                if (isCancelled(error)) return 'cancelled';
                throw error;
            }
        },

        async acceptDrop(items): Promise<Picked> {
            // The first item that is a folder, in the order the platform listed them. A dropped
            // *file* is skipped rather than refused: a file cannot open a project (§5.3), and a drag
            // that carries one file and one folder is not ambiguous about which one is meant.
            for (const item of items) {
                // The member's own name — `getAsFileSystemHandle` — and the `?.` is the presence
                // check: a drag from another application, or a browser that never had this call,
                // answers `undefined` here. It is also what a *misspelled* member answers, which is
                // how this loop once returned "cancelled" for every folder in total silence; the
                // surface's `DropItem` carries that story.
                const handle = await item
                    .getAsFileSystemHandle?.()
                    .catch(() => undefined);
                const folder = asFolder(handle);
                if (folder !== undefined) return folderHandle(folder);
            }

            return 'cancelled';
        },

        async recents(): Promise<RememberedFolder[]> {
            const kept: RememberedFolder[] = [];

            for (const entry of await allFolders()) {
                const handle = asFolder(entry.handle);
                // A row whose handle is no longer a handle is dropped here rather than at the call
                // that would have used it. What comes back out of IndexedDB is input, like anything
                // else that outlives a version of this code — the same reason `allFolders` checks
                // the row before this ever sees it.
                if (handle === undefined) continue;

                kept.push({
                    name: entry.name,
                    at: entry.at,
                    handle: folderHandle(handle),
                });
            }

            return kept;
        },

        async remember(handle) {
            await putFolder({
                name: handle.name,
                at: Date.now(),
                handle: rawOf(handle),
            });
        },

        async forget(name) {
            await forgetFolder(name);
        },
    };
}

/**
 * A value out of IndexedDB, as a folder handle — or nothing, when it is not one.
 *
 * The check is by shape rather than by `instanceof`, and it has to be: a handle that comes back
 * from the store is a *fresh* structured clone, so it is a new object that no `instanceof` this
 * module could have written would recognise. It is also what answers "is a dropped item a folder",
 * where the drag interface's `kind` deliberately cannot: a file handle has no `getDirectoryHandle`,
 * no `keys` and no `removeEntry`, so the members only a folder answers are the whole test.
 */
function asFolder(value: unknown): RawFolder | undefined {
    if (typeof value !== 'object' || value === null) return undefined;

    const candidate = value as Partial<RawFolder>;
    return typeof candidate.name === 'string' &&
        typeof candidate.getFileHandle === 'function' &&
        typeof candidate.getDirectoryHandle === 'function' &&
        typeof candidate.keys === 'function'
        ? (candidate as RawFolder)
        : undefined;
}

/**
 * Whether a drag carried a folder — the question that decides **which door owns a drop** (§4).
 *
 * `kind` cannot answer it: it says `"file"` for files *and* folders. So this asks the item for its
 * handle, and applies the same test `asFolder` applies. It is a function of its own because two places
 * need the same answer from opposite sides — this module's `acceptDrop`, which *takes* the folder, and
 * the canvas, which has to **step aside** for one. A folder dropped over the canvas used to be read as
 * pictures, and reported as a file that "is not an image".
 *
 * An error is an answer here rather than a failure: a drag from another application has no handle to
 * give, and neither has a browser that never had the call.
 */
export async function carriesFolder(
    items: readonly DropItem[],
): Promise<boolean> {
    for (const item of items) {
        const handle = await item
            .getAsFileSystemHandle?.()
            .catch(() => undefined);
        if (asFolder(handle) !== undefined) return true;
    }

    return false;
}

/** The browser's own constructors, as far as this module needs them to answer `support()`. */
interface Prototypes {
    showDirectoryPicker?: unknown;
    FileSystemHandle?: { prototype?: Record<string, unknown> };
    FileSystemFileHandle?: { prototype?: Record<string, unknown> };
    DataTransferItem?: { prototype?: Record<string, unknown> };
}

/**
 * What this browser has of the API — asked before anything is attempted, not after.
 *
 * It is a check of **the four members the app actually calls**, rather than of the API's name, because
 * what the user needs to be told is what will not work here: a browser with a picker and without
 * `move()` saves differently (§5.1), and one without `getAsFileSystemHandle()` cannot have a folder
 * dropped into it (§4).
 *
 * ## Where each member lives, measured rather than assumed
 *
 * In Chromium (`HeadlessChrome/153.0.8010.12`, 2026-10-03, in this lane): `queryPermission` and
 * `requestPermission` are on `FileSystemHandle.prototype`, and **`move` is not** — it is on
 * `FileSystemFileHandle.prototype`, and a *directory* handle has none at all. That is consistent with
 * this module's own use: the only `move()` the app calls renames a *file*. Both prototypes are still
 * checked, because a browser that moves the member up the chain is a browser whose rename works, and
 * reading that as "no `move()`" would send the user a warning about a browser that is fine.
 *
 * Everything is read through optional chaining and `typeof`: this is the one function that runs in a
 * browser which may have none of these names at all, and a probe that throws would take the app down
 * with the very browser it is trying to describe.
 */
function supportOf(): Support {
    const globals = globalThis as unknown as Prototypes;

    const handle = globals.FileSystemHandle?.prototype;
    const file = globals.FileSystemFileHandle?.prototype;
    const item = globals.DataTransferItem?.prototype;

    return {
        picker: typeof globals.showDirectoryPicker === 'function',
        permission:
            typeof handle?.queryPermission === 'function' &&
            typeof handle?.requestPermission === 'function',
        atomic:
            typeof file?.move === 'function' ||
            typeof handle?.move === 'function',
        dragFolder: typeof item?.getAsFileSystemHandle === 'function',
    };
}

/** `AbortError` and `SecurityError` both mean "there is no folder", by different routes. */
function isCancelled(error: unknown): boolean {
    if (!(error instanceof DOMException)) return false;
    return error.name === 'AbortError' || error.name === 'SecurityError';
}
