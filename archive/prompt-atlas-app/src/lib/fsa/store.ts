/**
 * The folders this browser has been given, kept where a reload cannot lose them.
 *
 * `local-files.md` §4 is the reason this exists at all: a `FileSystemHandle` is structured-cloneable,
 * so an `IndexedDB` record can hold one, and "open the last project" survives a page reload without
 * anybody clicking a picker again. The prototype in this repository kept its handles in memory and
 * has to be re-picked after every reload (§1) — this is the part that was worth doing differently.
 *
 * What it deliberately does **not** keep is permission. A stored handle comes back as `prompt`, no
 * matter what it was when the tab closed: the API only holds a grant while a tab of this origin is
 * open, and the next visit asks again. That is not a limitation to work around — it is the reason
 * the button that offers a recent project has to be a button, and not something that runs on load.
 *
 * None of these calls are allowed to fail a save or an open. Storage can be refused outright (a
 * private window, a disabled cookie store, an origin the user blocked) and a project is on disk
 * regardless; the list is a convenience, exactly as `recents.svelte.ts` already says about its own.
 * So every function here answers with something usable or with nothing, and none of them throw.
 */

/** Where the handles live. Named after the tool, like the old `localStorage` key was. */
const DB_NAME = 'prompt-atlas';
const STORE = 'folders';

/** One row: the name is the key, because a folder named twice is one folder (§10). */
export interface StoredFolder {
    name: string;
    at: number;
    /** The browser's own handle, stored as it is. Structured clone, not a path. */
    handle: unknown;
}

function open(): Promise<IDBDatabase | undefined> {
    return new Promise((resolve) => {
        try {
            const request = indexedDB.open(DB_NAME, 1);
            request.onupgradeneeded = () => {
                request.result.createObjectStore(STORE, { keyPath: 'name' });
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => resolve(undefined);
        } catch {
            resolve(undefined);
        }
    });
}

/** Run one transaction, and answer with nothing at all when storage says no. */
async function withStore<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T> | undefined,
): Promise<T | undefined> {
    const db = await open();
    if (db === undefined) return undefined;

    return new Promise((resolve) => {
        try {
            const transaction = db.transaction(STORE, mode);
            const request = run(transaction.objectStore(STORE));
            // Resolved on the *transaction*, not on the request: a write is done when the
            // transaction commits, and answering earlier would let a caller believe a handle was
            // kept that a quota failure is about to drop.
            transaction.oncomplete = () => {
                db.close();
                resolve(request?.result);
            };
            transaction.onerror = () => {
                db.close();
                resolve(undefined);
            };
            transaction.onabort = () => {
                db.close();
                resolve(undefined);
            };
        } catch {
            db.close();
            resolve(undefined);
        }
    });
}

/**
 * Every remembered folder, newest first.
 *
 * The rows are rebuilt rather than trusted, for the reason `parseRecord` rebuilds a project: this is
 * `IndexedDB` in someone's browser, it outlives versions of this code, and a hand-edited or
 * half-written row should cost the list and nothing else. A row whose `handle` is no longer a handle
 * is dropped here rather than at the call that would have used it.
 */
export async function allFolders(): Promise<StoredFolder[]> {
    const rows = await withStore<StoredFolder[]>(
        'readonly',
        (store) => store.getAll() as IDBRequest<StoredFolder[]>,
    );
    if (rows === undefined) return [];

    return rows
        .filter((row) => isStored(row))
        .sort((left, right) => right.at - left.at);
}

function isStored(row: unknown): boolean {
    if (typeof row !== 'object' || row === null) return false;
    const { name, at, handle } = row as Record<string, unknown>;

    return (
        typeof name === 'string' &&
        typeof at === 'number' &&
        typeof handle === 'object' &&
        handle !== null
    );
}

/** Put one at the front. The name is the key, so a folder opened twice is one row, moved up. */
export async function putFolder(folder: StoredFolder): Promise<void> {
    await withStore('readwrite', (store) => store.put(folder));
}

/** Drop one. A folder that no longer opens is not worth offering. */
export async function forgetFolder(name: string): Promise<void> {
    await withStore('readwrite', (store) => store.delete(name));
}
