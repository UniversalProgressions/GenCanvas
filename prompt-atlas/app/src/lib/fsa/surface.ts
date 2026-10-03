/**
 * The File System Access surface this app uses, and nothing else.
 *
 * One module owns every call into the API (`local-files.md` §6), and this is the shape it owns:
 * handles, not globals. Two things follow, and both are why the module exists at all.
 *
 * **The pickers cannot be driven in a test.** Chromium's file and folder pickers are native, so no
 * driver can click them — measured once already in this repository, where the prototype's only
 * end-to-end run was done by hand (`local-files.md` §1). A layer written against
 * `window.showDirectoryPicker` can therefore not be exercised off a real disk at all; a layer
 * written against this interface can, by handing it the fake in `tests/fake-fs.ts`.
 *
 * **Every member is smaller than the API's own.** `FileSystemHandle` carries a great deal this tool
 * has no business with — the OPFS entry points, `isSameEntry`, sync access handles — and a member
 * nobody calls is a member nobody has thought about. What is not here is not available by accident.
 *
 * One member is **optional, and that is the design rather than a convenience**: `FileSystemFileHandle
 * .move()` is the one call §5.1's atomic save needs, the reference in `docs/` says it is flag-gated
 * for files outside the OPFS, and a measurement on the user's own Chromium says it is not. So the
 * app detects it per handle — `move` is `undefined` where the browser has none — instead of
 * assuming either answer. Every other FSA call this app needs is standard, including deleting a
 * file: `FolderHandle.remove` goes through `removeEntry`, so Chromium's own `FileSystemHandle
 * .remove()` is not needed and is not part of the surface.
 */

/** What the browser says about a handle, in the three states the API has. */
export type Permission = 'granted' | 'denied' | 'prompt';

/** A file's bytes, and what the disk says about them. */
export interface FileBytes {
    bytes: Uint8Array<ArrayBuffer>;
    /**
     * The disk's own timestamp for the file.
     *
     * Read for exactly one purpose: §5.3's freshness check. `PROJECT_CHANGED_ON_DISK` used to be
     * decided by asking a server that held a session token; with no server, the only thing left
     * that can notice another tab's save, an edit by hand or a sync client is this number.
     */
    lastModified: number;
    size: number;
}

/** A file inside a folder this session holds. */
export interface FileHandle {
    readonly name: string;
    /** The bytes as they are on disk right now. */
    read(): Promise<FileBytes>;
    /**
     * Replace the file's whole contents, and only report success once they are committed.
     *
     * There is no partial write and no `keepExistingData`: a project file is written as one
     * document, and the ability to write half of one is exactly the failure mode §5.1 exists to
     * close.
     */
    write(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
    /**
     * Move this file into a folder this session holds, under a new name — where the browser has it.
     *
     * `undefined` elsewhere, and the caller must then write the target directly: §5.1's atomic step
     * *is* the rename, and the plan degrades to verify-then-write without it. Optional because the
     * API is present in some browsers and not others — see the note at the top — not because a
     * caller is free to ignore it. A caller that wants to know asks
     * `typeof handle.move === 'function'`.
     *
     * The destination is a **folder**, not a file, and one this session already holds. That is not
     * an incidental detail: a rename needs write access to the directory the file ends up in, so
     * the only shape in which this means anything is "move it, by name, into a folder you have
     * permission over".
     */
    move?(into: FolderHandle, name: string): Promise<void>;
}

/** A folder this session has been given. */
export interface FolderHandle {
    readonly name: string;
    /** What may be done with it now, without asking anybody. Never prompts. */
    permission(): Promise<Permission>;
    /**
     * Ask for write access, and only ever from something the user did.
     *
     * The API insists on a gesture, and it is right to: a page that could ask on load would train
     * people to approve without reading. `local-files.md` §4 adds the second half of the rule —
     * ask for *read and write* at the picker, so the one prompt covers both.
     */
    request(): Promise<Permission>;
    /** The file of this name, or `undefined` when the folder has none. */
    file(name: string): Promise<FileHandle | undefined>;
    /** The same file, created when it is not there yet. */
    createFile(name: string): Promise<FileHandle>;
    /** The subfolder of this name, or `undefined`. */
    folder(name: string): Promise<FolderHandle | undefined>;
    /** The same subfolder, created when it is not there yet. */
    createFolder(name: string): Promise<FolderHandle>;
    /** Delete a file or a subfolder by name. The only destructive call in the surface. */
    remove(name: string): Promise<void>;
    /** The names of the files directly inside. Never recurses. */
    files(): Promise<string[]>;
    /** The names of the subfolders directly inside. Never recurses. */
    folders(): Promise<string[]>;
}

/** A folder the browser can offer again next visit. */
export interface RememberedFolder {
    /** Names the entry, and is what `forget` takes. A handle has no path, so this is all a list has. */
    name: string;
    /** When it was last opened, so the order survives a reload. */
    at: number;
    /**
     * The folder itself, brought back out of IndexedDB.
     *
     * Its permission does **not** survive the session (§4): the handle comes back as `prompt`, and
     * using it means asking again, from a gesture. A remembered folder is worth remembering; it is
     * not worth assuming.
     */
    handle: FolderHandle;
}

/** A folder the user gave, or the fact that they said no. A cancelled picker is not a failure. */
export type Picked = FolderHandle | 'cancelled';

/** Everything this app does with the File System Access API. */
export interface Fsa {
    /** Whether the API is here at all. Chromium only (§5.3); elsewhere the app has to say so first. */
    supported(): boolean;
    /**
     * Ask the user for a folder, with read *and* write access in one prompt.
     *
     * A folder rather than a file, and the reason is a platform fact worth writing down: a flow that
     * started from `showOpenFilePicker` would hold the project file and *not* the folder around it —
     * FSA hands out no parent for a file handle — so the `assets/` beside it would be unreachable
     * and a project with images in it could not be opened at all. Picking the folder gives the file
     * and the images in one gesture.
     */
    pickFolder(): Promise<Picked>;
    /** The folders given before, newest first. Empty when the browser keeps nothing, or refuses. */
    recents(): Promise<RememberedFolder[]>;
    /** Put a folder at the front of that list, or move it there. */
    remember(handle: FolderHandle): Promise<void>;
    /** Drop one by name. */
    forget(name: string): Promise<void>;
}
