import type {
    FileBytes,
    FileHandle,
    FolderHandle,
    Fsa,
    Picked,
    RememberedFolder,
} from '../src/lib/fsa/surface';

/**
 * The File System Access API, over an in-memory tree.
 *
 * `local-files.md` §6 asks for exactly this and gives the reason: the pickers are native, so nothing
 * that starts at `showDirectoryPicker` can be tested at all. A fake that implements the same surface
 * puts every decision *after* the picker back under test — which is where all of them are.
 *
 * It is a fake and not a mock: no call is stubbed, and the tree behaves like a folder. Four things it
 * can do that a real folder cannot, and each exists to make a promise testable:
 *
 * - **keep less than it was given, and report success** — `truncateWrites(n)`. A disk that lies,
 *   which is the only way to show that the read-back in the save is doing any work at all;
 * - **fail part-way** — `failWrites(n)`. The crash at the worst moment, which is what shows the
 *   target is still the previous version and the temporary is still there to be recovered;
 * - **refuse permission** — `setPermission('denied')`, and `refuseRequests()`, which is the two
 *   different refusals the API has: a folder the browser will not write to, and a grant the user
 *   declines to renew;
 * - **move a file's `lastModified`** — `touch()`, which is what §5.3's freshness check reads, and
 *   the only way to write a test for a change made by another tab or by hand.
 *
 * There is a fourth, subtler thing here, and it is the reason the file is in `tests/`: `put()` writes
 * bytes *without* going through the API the app uses. A test that sets the scene through the code
 * under test is a test that cannot tell the two apart.
 */

interface MemFile {
    bytes: Uint8Array<ArrayBuffer>;
    lastModified: number;
}

interface MemDir {
    name: string;
    files: Map<string, MemFile>;
    dirs: Map<string, MemDir>;
}

/** A folder, plus the handles a test needs on the scene it is setting. */
export interface MemoryFolder extends FolderHandle {
    /**
     * Write a file without going through the app's own path. Slashes create the folders above it.
     *
     * Text or bytes: a project file is JSON, and a render is a PNG — and a fixture that could only
     * hold text could only ever test one of the two.
     */
    put(path: string, content: string | Uint8Array<ArrayBuffer>): void;
    /** The text of a file, or `undefined` when there is no such file. */
    text(path: string): string | undefined;
    /** Whether a file is there at all — for "no temporary was left behind". */
    has(path: string): boolean;
    /** The names of the files directly inside, sorted. */
    names(): string[];
}

export interface FakeFs {
    /** What the app is handed. */
    readonly fs: Fsa;
    /** The folder the picker answers with. */
    readonly picked: MemoryFolder;
    /** A second folder, so "a handle is not another folder" is something a test can check. */
    readonly second: MemoryFolder;
    /** Make the picker answer `cancelled`. */
    cancelPicks(cancelled?: boolean): void;
    /**
     * Keep only the first this many bytes of every write, **and report success**.
     *
     * Deliberately not a throw: a thrown write is a different case, and an app can handle it by
     * accident. This is the one that cannot be handled without reading the file back.
     */
    truncateWrites(after: number | undefined): void;
    /** Make every write fail. This many bytes are kept before it does — the half-written temporary. */
    failWrites(keep?: number): void;
    /** What `permission()` reports, and whether a write is refused because of it. */
    setPermission(state: 'granted' | 'prompt' | 'denied'): void;
    /** Make `request()` answer `denied` — the user declining to renew a grant. */
    refuseRequests(refused?: boolean): void;
    /**
     * Refuse the next this many writes for permission, while `permission()` still says `granted`.
     *
     * The grant that lapses *between* the check and the write. It is the one case the app cannot see
     * coming — by the time the write throws, the check that would have caught it has already said yes —
     * and the case where asking again is what saves the save, so the fake has to be able to produce it.
     * A count rather than a flag because the interesting assertion is that the retry happened *once*.
     */
    refuseWrites(count?: number): void;
    /** Bump a file's `lastModified`, and replace its bytes, as another tab or an editor would. */
    touch(path: string, content?: string | Uint8Array<ArrayBuffer>): void;
    /** How many times the picker was asked. One prompt, not two (§4). */
    picks(): number;
    /** How many files were moved into place by a rename — the atomic path, counted. */
    renames(): number;
    /**
     * How many times write permission was *asked for* — the prompt count, as far as a folder can know.
     *
     * Here because "one prompt" is a claim a save makes (§4) and a file cannot be read to check: a
     * save of thirty pictures that asks once per picture is thirty dialogs, and the difference is
     * invisible in the result — both end with everything written.
     */
    requests(): number;
    /**
     * How many files were opened and read right through.
     *
     * Here so that "a listing does not read the images" is something a test can assert: `info()`
     * exists precisely so that listing a folder of three hundred pictures costs three hundred
     * timestamps rather than three hundred decodes, and a count is the only way to see the difference
     * from the outside.
     */
    reads(): number;
    /**
     * How many files were asked for as a `Blob` — a claim on the bytes rather than the bytes.
     *
     * The distinction the pair of counts draws: listing a folder and opening a project ask for
     * *claims*, and only what is actually decoded is read. Which is how "a project of three hundred
     * pictures costs one listing" stops being a hope about `getFile()` and becomes an assertion.
     */
    blobs(): number;
}

/** A clock that only moves when this file tells it to, so `lastModified` is never a race. */
interface Clock {
    now: number;
}

export function fakeFs(options: { move?: boolean } = {}): FakeFs {
    const clock: Clock = { now: 1_700_000_000_000 };
    const root = directory('picked');
    const other = directory('second');
    /**
     * Where each handle's folder is, and where each file is now.
     *
     * A rename is a move *out of* one listing and *into* another, so `move` needs both, and a file
     * handle made before a rename cannot still know its parent from what it was created with.
     */
    const parents = new WeakMap<FolderHandle, MemDir>();
    const held = new WeakMap<MemFile, MemDir>();
    /** Every folder handle this fake has handed out, which is how `acceptDrop` tells a folder from
     * a file: a file handle is never in here. */
    const known = new WeakSet<object>();

    let pick = true;
    let truncate: number | undefined;
    let failure: { keep: number | undefined } | undefined;
    let permission: 'granted' | 'prompt' | 'denied' = 'granted';
    let refuse = false;
    /** Writes to refuse for permission one at a time, by the counter `refuseWrites()` sets. */
    let refusedWrites = 0;
    let picks = 0;
    let renames = 0;
    let requests = 0;
    let reads = 0;
    let blobs = 0;
    const remembered: RememberedFolder[] = [];

    /**
     * The permission check every write makes before it writes.
     *
     * One place, so that the one-shot refusal below cannot be honoured by some writes and not others:
     * a fake that refuses a `createFile` but lets the `write` through is a fake that models nothing.
     */
    function writableOrThrow(name: string): void {
        if (refusedWrites > 0) {
            refusedWrites -= 1;
            throw notAllowed(name);
        }
        if (permission !== 'granted') throw notAllowed(name);
    }

    /** A handle over one directory, given the name it answers to. */
    function open(dir: MemDir, name: string): MemoryFolder {
        const handle: MemoryFolder = {
            name,

            async permission() {
                return permission;
            },

            async request() {
                requests += 1;
                if (refuse || permission === 'denied') return 'denied';
                permission = 'granted';
                return 'granted';
            },

            async file(name) {
                const found = dir.files.get(name);
                if (found === undefined) return undefined;

                held.set(found, dir);
                return fileHandle(name, found);
            },

            async createFile(name) {
                writableOrThrow(name);

                const found = dir.files.get(name) ?? {
                    bytes: new Uint8Array(0) as Uint8Array<ArrayBuffer>,
                    lastModified: (clock.now += 1),
                };
                dir.files.set(name, found);
                held.set(found, dir);

                return fileHandle(name, found);
            },

            async folder(name) {
                const found = dir.dirs.get(name);
                return found === undefined ? undefined : open(found, name);
            },

            async createFolder(name) {
                writableOrThrow(name);
                const found = dir.dirs.get(name) ?? directory(name);
                dir.dirs.set(name, found);
                return open(found, name);
            },

            async remove(name) {
                writableOrThrow(name);
                dir.files.delete(name);
                dir.dirs.delete(name);
            },

            async files() {
                return [...dir.files.keys()].sort();
            },

            async folders() {
                return [...dir.dirs.keys()].sort();
            },

            put(path, content) {
                const { at, name } = walk(dir, path, true);
                const entry: MemFile = {
                    bytes: bytesOf(content),
                    lastModified: (clock.now += 1),
                };
                at.files.set(name, entry);
                held.set(entry, at);
            },

            text(path) {
                const found = find(root, path);
                return found === undefined ? undefined : decode(found.bytes);
            },

            has(path) {
                return find(root, path) !== undefined;
            },

            names() {
                return [...dir.files.keys()].sort();
            },
        };

        parents.set(handle, dir);
        known.add(handle);
        return handle;
    }

    /** A file handle over one entry. `move` is present only when this fake was built with it. */
    function fileHandle(name: string, entry: MemFile): FileHandle {
        const handle: FileHandle = {
            name,

            async blob() {
                blobs += 1;

                // A real `Blob` over a copy, so a caller can hand it to `URL.createObjectURL` and so
                // that editing the tree afterwards cannot change what an already-made URL serves.
                return new Blob([new Uint8Array(entry.bytes) as Uint8Array<ArrayBuffer>]);
            },

            async read(): Promise<FileBytes> {
                reads += 1;

                // The same rule the API has, and the one §5.3 leans on: a handle read after the
                // bytes changed underneath it fails. Copied out, so a caller cannot edit the tree
                // by writing into the array it was handed.
                return {
                    bytes: new Uint8Array(entry.bytes) as Uint8Array<ArrayBuffer>,
                    lastModified: entry.lastModified,
                    size: entry.bytes.byteLength,
                };
            },

            async info() {
                // Deliberately not counted above: `info()` exists so that listing a folder costs
                // timestamps rather than decodes, and the count is how a test sees the difference.
                return {
                    size: entry.bytes.byteLength,
                    lastModified: entry.lastModified,
                };
            },

            async write(bytes) {
                writableOrThrow(name);

                if (failure !== undefined) {
                    // What the disk took before it gave up. Nothing at all when `keep` is not given,
                    // which is the other half of the same story: a write that changed no bytes.
                    if (failure.keep !== undefined) {
                        entry.bytes = bytes.slice(0, failure.keep) as Uint8Array<ArrayBuffer>;
                        entry.lastModified = clock.now += 1;
                    }
                    throw new Error(`${name}: the write failed`);
                }

                if (truncate !== undefined && bytes.byteLength > truncate) {
                    // The store said yes and kept less — and the file's own timestamp does move, so
                    // nothing about this is visible from outside except the bytes themselves.
                    entry.bytes = bytes.slice(0, truncate) as Uint8Array<ArrayBuffer>;
                    entry.lastModified = clock.now += 1;
                    return;
                }

                entry.bytes = new Uint8Array(bytes) as Uint8Array<ArrayBuffer>;
                entry.lastModified = clock.now += 1;
            },
        };

        if (options.move === true) {
            handle.move = async (into, target) => {
                writableOrThrow(name);

                const from = held.get(entry);
                const to = parents.get(into);
                if (from === undefined || to === undefined) {
                    throw new Error(`${name} is not a file in a folder this fake knows`);
                }

                from.files.delete(name);
                to.files.set(target, entry);
                held.set(entry, to);
                renames += 1;
            };
        }

        return handle;
    }

    /** The folder a path names, creating the way there when asked. */
    function walk(
        from: MemDir,
        path: string,
        create: boolean,
    ): { at: MemDir; name: string } {
        const parts = path.split('/').filter((part) => part !== '');
        const name = parts.pop() ?? '';
        let at = from;

        for (const part of parts) {
            let next = at.dirs.get(part);
            if (next === undefined) {
                if (!create) return { at, name };
                next = directory(part);
                at.dirs.set(part, next);
            }
            at = next;
        }

        return { at, name };
    }

    /** The bytes a path names, or nothing. */
    function find(from: MemDir, path: string): MemFile | undefined {
        const { at, name } = walk(from, path, false);
        return at.files.get(name);
    }

    const picked = open(root, 'picked');
    const second = open(other, 'second');

    return {
        fs: {
            support: () => ({
                // A folder that answers without a disk has the members the app calls, and `move()`
                // only where the test asked for a browser that has it — the same option that decides
                // whether a save renames or writes in place (§5.1).
                picker: true,
                permission: true,
                atomic: options.move === true,
                dragFolder: true,
            }),

            async pickFolder(): Promise<Picked> {
                picks += 1;
                return pick ? picked : 'cancelled';
            },

            async acceptDrop(items): Promise<Picked> {
                for (const item of items) {
                    const handle = await item
                        .getAsFileSystemHandle?.()
                        .catch(() => undefined);
                    if (
                        typeof handle === 'object' &&
                        handle !== null &&
                        known.has(handle)
                    ) {
                        return handle as FolderHandle;
                    }
                }

                return 'cancelled';
            },

            async recents() {
                return [...remembered].sort((left, right) => right.at - left.at);
            },

            async remember(handle) {
                const at = clock.now += 1;
                const kept = remembered.filter((item) => item.name !== handle.name);
                kept.push({ name: handle.name, at, handle });
                remembered.splice(0, remembered.length, ...kept);
            },

            async forget(name) {
                const at = remembered.findIndex((item) => item.name === name);
                if (at >= 0) remembered.splice(at, 1);
            },
        },
        picked,
        second,
        cancelPicks(cancelled = true) {
            pick = !cancelled;
        },
        truncateWrites(after) {
            truncate = after;
        },
        failWrites(keep) {
            failure = { keep };
        },
        setPermission(state) {
            permission = state;
        },
        refuseRequests(refused = true) {
            refuse = refused;
        },
        refuseWrites(count = 1) {
            refusedWrites = count;
        },
        touch(path, content) {
            const found = find(root, path);
            if (found === undefined) return;

            if (content !== undefined) found.bytes = bytesOf(content);
            found.lastModified = clock.now += 1;
        },
        picks: () => picks,
        renames: () => renames,
        requests: () => requests,
        reads: () => reads,
        blobs: () => blobs,
    };
}

function directory(name: string): MemDir {
    return { name, files: new Map(), dirs: new Map() };
}

/** The API's own refusal, so a caller that checks `name` sees what a browser would give it. */
function notAllowed(name: string): DOMException {
    return new DOMException(`${name}: write permission is not granted`, 'NotAllowedError');
}

function encode(text: string): Uint8Array<ArrayBuffer> {
    return new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
}

/**
 * What a fixture handed us, as bytes. A copy either way, so a test cannot edit the tree by writing
 * into the array it passed in — the same rule `read()` keeps on the way out.
 */
function bytesOf(content: string | Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
    return typeof content === 'string'
        ? encode(content)
        : (new Uint8Array(content) as Uint8Array<ArrayBuffer>);
}

function decode(bytes: Uint8Array<ArrayBuffer>): string {
    return new TextDecoder().decode(bytes);
}
