/**
 * The projects this browser has opened, so the next visit can offer them.
 *
 * Browser state rather than server state — the design says so (§8), and it is the only reason a
 * reload is survivable at all: a page that loses its canvas has nothing else to reopen from. What
 * is stored is the `path` that worked, exactly as it was given to `open`, plus the record's name so
 * the list is readable.
 *
 * Deliberately *not* the `root` the record carries, although that is the durable thing about a
 * project and the reason this list can exist at all. `open` takes a path, and a folder is not always
 * enough of one: a project file may be named anything, and a folder with no project in it is how a
 * *new* project starts. The argument that worked last time is the one that works next time.
 */
export interface Recent {
    /** The argument `open` was given, exactly as it worked. */
    path: string;
    /** The record's name, for the list. */
    name: string;
    /** When it was last opened, so the order survives a reload. */
    at: number;
}

const STORAGE_KEY = 'prompt-atlas.recent';

/**
 * How many to keep.
 *
 * Past a handful this stops being "recent" and becomes a directory listing, which is a different
 * feature with a different shape — a file browser, and the design says one of those can come later.
 */
const KEEP = 8;

export const recents = $state<{ items: Recent[] }>({
    items: parse(stored()),
});

/**
 * The stored list, checked rather than trusted.
 *
 * A store this module writes is still input: it is plain JSON in someone's browser, it outlives
 * versions of this code, and a hand-edited one should cost the list and nothing else. Rebuilt item
 * by item rather than cast, for the same reason `parseRecord` is.
 */
export function parse(raw: string | null): Recent[] {
    if (raw === null) return [];

    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        return [];
    }
    if (!Array.isArray(value)) return [];

    const items: Recent[] = [];
    for (const entry of value) {
        const recent = read(entry);
        if (recent !== undefined) items.push(recent);
        if (items.length === KEEP) break;
    }
    return items;
}

/** One entry, if it is one. */
function read(value: unknown): Recent | undefined {
    if (typeof value !== 'object' || value === null) return undefined;

    const { path, name, at } = value as Record<string, unknown>;
    if (
        typeof path !== 'string' ||
        typeof name !== 'string' ||
        typeof at !== 'number'
    ) {
        return undefined;
    }
    return { path, name, at };
}

function stored(): string | null {
    if (typeof localStorage === 'undefined') return null;

    try {
        return localStorage.getItem(STORAGE_KEY);
    } catch {
        // A browser can refuse storage outright — a private window, a disabled cookie store — and
        // the recents are not worth failing anything over. The list is a convenience; the project
        // is on disk.
        return null;
    }
}

/**
 * Write a project into the list, or move it to the front.
 *
 * Keyed by the path, because opening a project again is not a second project. The name is taken
 * from the newest open rather than kept: a project that was renamed should be listed under the name
 * it has.
 */
export function remember(path: string, name: string): void {
    const items = [
        { path, name, at: Date.now() },
        ...recents.items.filter((item) => item.path !== path),
    ].slice(0, KEEP);

    recents.items = items;
    write(items);
}

/** Drop one, for a path that no longer opens — or one the user is done with. */
export function forget(path: string): void {
    const items = recents.items.filter((item) => item.path !== path);

    recents.items = items;
    write(items);
}

function write(items: Recent[]): void {
    if (typeof localStorage === 'undefined') return;

    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
        // The same refusal as reading: the list stays right for this session, and is not worth
        // reporting. Quota is the usual reason, and a project file is megabytes away from filling
        // it.
    }
}
