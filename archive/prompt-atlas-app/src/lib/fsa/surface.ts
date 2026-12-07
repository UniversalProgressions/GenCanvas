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
 *
 * There are two ways in and not one. `pickFolder` is a dialog; `acceptDrop` is a folder dragged onto
 * the page, which is what the recents list makes necessary rather than nice — a remembered handle
 * whose permission is gone, or whose folder has moved, is a project the user can see and the app
 * cannot reach, and "find it again in a native dialog" is a poor answer to that (§4). The reference
 * is explicit that a dragged directory comes back as a `FileSystemDirectoryHandle`, so a drop and a
 * picker produce the same thing and nothing downstream of either can tell them apart.
 */

/** What the browser says about a handle, in the three states the API has. */
export type Permission = 'granted' | 'denied' | 'prompt';

/** A file's size and timestamp, which is all a listing needs of it. */
export interface FileInfo {
    size: number;
    /** The disk's own timestamp, the same number `read()` reports. */
    lastModified: number;
}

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
    /**
     * The bytes as a **reference**, which is what an image needs and what nothing else can give.
     *
     * This is the member that makes a project of three hundred pictures showable: `URL.createObjectURL`
     * wants a `Blob`, a `Blob` from `getFile()` is a claim on the bytes rather than the bytes, and the
     * browser reads behind the URL when an `<img>` actually asks. So the atlas can point every cover at
     * a URL it made in one pass over the folder's listing, and only the pictures a person scrolls to
     * get read — which is exactly what the server's `GET /asset/<hash>` used to buy, without a server.
     */
    blob(): Promise<Blob>;
    /**
     * What the disk says about the file, **without reading it**.
     *
     * Its own member because of how often it is wanted and how expensive the other one is: every open
     * lists the project's `assets/` (the housekeeping panel's four questions are answered from that
     * listing), and a listing that read the files would read every image in the project.
     */
    info(): Promise<FileInfo>;
    /** The bytes, read right through. */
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

/**
 * One item a drag carried.
 *
 * **The member is named the way the drag interface names it, and that is a correction.** This type
 * used to call it `handle()`, above a comment claiming that `DataTransferItem` "satisfies this as it
 * stands". It does not, and it could not complain: the member is *optional*, so an item with `kind`
 * and no `handle` satisfied the type by having nothing where the app expected a function — and every
 * drag of a folder came back as "cancelled" in silence. No lane could see it either, because the
 * browser lane hands `App` a fake `Fsa` and the real `acceptDrop` is reachable only by a real drag.
 * Found 2026-10-03, by dragging a folder onto the app and then reading the probe: in Chrome the handle
 * **is** there (`handle: directory`, `name: test`) and the permission is `granted`, so the door was
 * implementable the whole time and the app was asking for the wrong name.
 */
export interface DropItem {
    /**
     * The drag interface's own word for what was dragged.
     *
     * `"file"` for files **and** for folders, which the reference calls out because it is the trap
     * here: this member cannot answer "is it a folder". Only the handle can.
     */
    readonly kind: string;
    /**
     * The item as a handle: `DataTransferItem.getAsFileSystemHandle()`.
     *
     * Optional because the drag interface and this call did not arrive together — a browser can have
     * `dataTransfer.items` and no `getAsFileSystemHandle`, in which case `kind` is all there is.
     * `null` is the call's own answer for something it could not map: a drag from another
     * application, which is a thing a page cannot refuse to receive.
     */
    getAsFileSystemHandle?(): Promise<unknown>;
}

/**
 * What this browser has, as the four questions the app can act on.
 *
 * `supported()` was one boolean, and the user's objection to it was right: "this browser has no File
 * System Access API" and "this browser has an older half of it" are different things, and only one of
 * them means the app cannot run. So the answer is a report rather than a flag, and the shell decides
 * what to say from it (2026-10-03). The split is the code's own: two members are **required** —
 * without them a folder cannot be opened or written at all — and two are members the app has a
 * documented fallback for, which is what makes them worth a warning rather than a refusal.
 */
export interface Support {
    /** `showDirectoryPicker`. Required: it is the door. */
    readonly picker: boolean;
    /**
     * `queryPermission` and `requestPermission` on a handle. Required.
     *
     * Not a nicety: `writable()` asks rather than assumes, and the surface reads absence as `prompt`
     * and then as `denied` (`browser.ts`) — so a browser with the picker and without these would
     * refuse every open and every save with "the browser will not give this page write access",
     * which is a false statement about a browser that simply never learned to be asked.
     */
    readonly permission: boolean;
    /**
     * `move()` on a file handle: whether a save can be a rename rather than a plain write.
     *
     * Optional — §5.1's downgrade is exactly this member being absent, and the save still lands.
     */
    readonly atomic: boolean;
    /**
     * `getAsFileSystemHandle()` on a drag item: whether a folder can be **dropped** in as well as
     * picked. Optional — the picker is the other door (§4).
     */
    readonly dragFolder: boolean;
}

/** Everything this app does with the File System Access API. */
export interface Fsa {
    /**
     * What this browser has of the API, asked **before** anything is attempted.
     *
     * Chromium only (§5.3), and told to the user at load rather than after a button that does
     * nothing — which is what this member exists for.
     */
    support(): Support;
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
    /**
     * Take a folder that was dropped on the page — the second door in (§4).
     *
     * The **items** are passed in rather than the event, so the surface stays free of DOM types and
     * the fake can answer without fabricating one. Two things the caller has to get right, and both
     * are properties of the drag interface rather than of this module:
     *
     * - **it must be called from the drop handler.** The items are only readable while the drop is
     *   being handled; anything slower than that and there is nothing to take a handle from. It is
     *   the same shape of mistake as the picker trap in §6 — ask first, do the slow work afterwards;
     * - **a file is not a folder.** A dropped file cannot open a project (§5.3), so an item whose
     *   handle is not a directory is skipped rather than refused. Whether a *second* folder should be
     *   is a question a drop answers by taking the first one, in the order the platform listed them,
     *   which is what makes two folders dropped together deterministic instead of arbitrary.
     *
     * What comes back is a handle with **whatever permission the browser gave it**, which is the one
     * thing about this door that has to be measured rather than assumed: see
     * `docs/archive/fsa-checklist.md`. This call does not ask on the caller's behalf — permission is the open
     * flow's business, because that is where the sentence to the user lives.
     */
    acceptDrop(items: readonly DropItem[]): Promise<Picked>;
    /** The folders given before, newest first. Empty when the browser keeps nothing, or refuses. */
    recents(): Promise<RememberedFolder[]>;
    /** Put a folder at the front of that list, or move it there. */
    remember(handle: FolderHandle): Promise<void>;
    /** Drop one by name. */
    forget(name: string): Promise<void>;
}
