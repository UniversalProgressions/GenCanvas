import type { FileHandle, FolderHandle } from './surface';

/**
 * Writing a project file so that a crash cannot leave half of one behind.
 *
 * `persistence.md` §3 makes the promise — "written atomically (temp file + rename), so a crash
 * mid-save cannot corrupt a project" — and `local-files.md` §5.1 is where it was re-established for
 * a file written by a browser. The steps are the same in both:
 *
 * 1. write the whole document to a temporary beside the target, and close it;
 * 2. **read it back and check it** — a document that cannot be read is not published;
 * 3. put it in place, by `move()` where the browser has it and by writing the target where it does
 *    not;
 * 4. delete nothing until the target's own read-back passes.
 *
 * **The check is a parameter rather than an import.** This module is about durability and knows
 * nothing about what a project *is*: the caller passes the reader that must accept the bytes —
 * `parseRecord`, once it lives in this app rather than in the server — and a test passes its own.
 * That keeps the dependency pointing one way, and it is what lets the truncation test below be about
 * the write rather than about the project format.
 *
 * ## Why the temporary is not simply `name.tmp`
 *
 * The server's own writer used a random suffix (`atomic.ts`: "so two writers of one target cannot
 * collide in the temp file and end up with the halves of different writes renamed over each other").
 * A fixed name would be more discoverable and strictly less safe, and here it is *less* safe in a
 * way that has a name: two tabs of this app can hold handles to one folder, and there is no longer a
 * registry that could tell them about each other (§5.3). So the temporary keeps the unique part and
 * buys discoverability back a different way — `temporaryNames` below is how a project that did not
 * finish saving is found again, and "the next open offers it" is a listing rather than a fixed
 * filename.
 */

/** The suffix that marks a file as this writer's temporary. */
const TEMPORARY_SUFFIX = '.tmp';

/** How much of the random part to keep. Enough to separate two tabs; short enough to read. */
const TOKEN_LENGTH = 8;

/** The name a temporary is written under, for one target and one write. */
export function temporaryFor(target: string, token: string): string {
    return `${target}.${token}${TEMPORARY_SUFFIX}`;
}

/**
 * Which of the names in a folder are half-finished writes of this target.
 *
 * The recovery door, and the reason the temporary has a shape rather than a constant: `open` can
 * ask the folder for its file names and see, without opening anything, that a previous save did not
 * finish. Sorted so the answer is stable — a listing's order is not a promise anyone made.
 */
export function temporaryNames(
    target: string,
    names: readonly string[],
): string[] {
    return names
        .filter(
            (name) =>
                name.startsWith(`${target}.`) && name.endsWith(TEMPORARY_SUFFIX),
        )
        .sort();
}

export type WriteProblem =
    /**
     * The browser refused the write for permission — the one failure asking again can fix.
     *
     * Its own code rather than a flavour of `WRITE_FAILED` (2026-10-03, at the user's suggestion): a
     * quota error and a grant that was not renewed arrive as the same kind of exception, and the
     * caller that wants to *ask and retry* has to be able to tell them apart. `NotAllowedError` is
     * what `createWritable()` throws when the permission is not granted, and `SecurityError` is what
     * the same refusal looks like from the picker's side.
     */
    | 'NOT_ALLOWED'
    /** The disk refused the write: quota, or a folder the browser will not write to. */
    | 'WRITE_FAILED'
    /** The temporary went down but did not read back as the document. The target was not touched. */
    | 'NOT_VERIFIED'
    /** It went into place and *still* does not read back. The one case with nothing to fall back on. */
    | 'TARGET_UNVERIFIED';

export interface WriteResult {
    ok: boolean;
    /**
     * Whether the file reached the target by a rename.
     *
     * Reported rather than kept private because it is the difference between the promise and the
     * fallback. **On 2026-10-03 there is no notice that says so**, and there will not be: the string
     * meant for it, `project.notice.notAtomic`, was among the dead keys deleted that day, so the
     * interface that would have said "that save was not atomic" is dropped rather than pending —
     * `local-files.md` §5.1 and `TODO.md` carry the decision and the symptom that would reverse it.
     * The value is still returned, and a test is what reads it now: the two paths are asserted
     * against each other in `tests/logic/fsa.test.ts` rather than inferred from a browser version.
     */
    atomic: boolean;
    code?: WriteProblem | undefined;
    message?: string | undefined;
    /**
     * A temporary still on disk, by name, when one is.
     *
     * Present on `NOT_VERIFIED` (the whole point: the save is recoverable by hand) and on a
     * `WRITE_FAILED` that got far enough to leave a file. Absent after a rename, because there is
     * nothing left: the temporary *became* the target.
     */
    leftover: string | undefined;
}

/** Write a document, or leave the target exactly as it was. */
export async function writeDocument(
    folder: FolderHandle,
    target: string,
    bytes: Uint8Array<ArrayBuffer>,
    verify: (bytes: Uint8Array<ArrayBuffer>) => boolean,
    token: string = temporaryToken(),
): Promise<WriteResult> {
    const temporary = temporaryFor(target, token);

    // 1. The document, beside the target. Nothing here is allowed to touch the target yet.
    try {
        const handle = await folder.createFile(temporary);
        await handle.write(bytes);
    } catch (error) {
        return failure('WRITE_FAILED', String(error), await present(folder, temporary), error);
    }

    // 2. Read it back. A file this writer cannot read is not a file to publish, and the target is
    //    still the previous version — so this is the failure that costs a save and not a journal.
    const temporaryHandle = await folder.file(temporary);
    if (temporaryHandle === undefined) {
        return failure(
            'WRITE_FAILED',
            `${temporary} went down and is not there`,
            undefined,
        );
    }
    if (!(await reads(temporaryHandle, verify))) {
        return failure(
            'NOT_VERIFIED',
            `${temporary} did not read back as the document`,
            temporary,
        );
    }

    // 3. Into place. The rename where the browser has one — it is the whole reason step 1 exists —
    //    and a plain write where it does not, which is §5.1's stated downgrade and not an oversight.
    const atomic = typeof temporaryHandle.move === 'function';
    try {
        if (atomic) {
            await temporaryHandle.move?.(folder, target);
        } else {
            const handle = await folder.createFile(target);
            await handle.write(bytes);
        }
    } catch (error) {
        return failure('WRITE_FAILED', String(error), await present(folder, temporary), error);
    }

    // 4. The target's own read-back, in both paths, before anything is cleaned up. After a rename
    //    the bytes are the ones that were verified a moment ago; reading them again is what notices
    //    a disk that does not do what it said, and it is cheap enough to be worth not assuming.
    const published = await folder.file(target);
    if (published === undefined || !(await reads(published, verify))) {
        return {
            ok: false,
            atomic,
            code: 'TARGET_UNVERIFIED',
            message: `${target} is in place and does not read back as the document`,
            leftover: atomic ? undefined : await present(folder, temporary),
        };
    }

    if (!atomic) await folder.remove(temporary).catch(() => undefined);

    return { ok: true, atomic, leftover: undefined };
}

/** Does this file read back as the document? A file that will not open is a file that did not land. */
async function reads(
    handle: FileHandle,
    verify: (bytes: Uint8Array<ArrayBuffer>) => boolean,
): Promise<boolean> {
    try {
        return verify((await handle.read()).bytes);
    } catch {
        return false;
    }
}

/** A temporary by name, when it is there — so a failure can say where the save went. */
async function present(
    folder: FolderHandle,
    name: string,
): Promise<string | undefined> {
    return (await folder.file(name).catch(() => undefined)) === undefined
        ? undefined
        : name;
}

function failure(
    code: WriteProblem,
    message: string,
    leftover: string | undefined,
    error?: unknown,
): WriteResult {
    return {
        ok: false,
        // Nothing reached the target on any path that comes through here, which is the one fact
        // `atomic` carries on a failure: the target is the version it was.
        atomic: false,
        // A write the browser refused for permission is that, and not "the write failed": the caller
        // that can ask again needs the difference, and a caller that cannot still gets a sentence.
        code: refusedForPermission(error) ? 'NOT_ALLOWED' : code,
        message,
        leftover,
    };
}

/**
 * Whether the browser refused for permission rather than for any other reason.
 *
 * Exported because `project.ts` writes an image through the surface directly rather than through
 * this module, and it asks the same question: the two paths down to the disk should not disagree
 * about which failures are worth a prompt.
 */
export function refusedForPermission(error: unknown): boolean {
    if (!(error instanceof DOMException)) return false;
    return error.name === 'NotAllowedError' || error.name === 'SecurityError';
}

/**
 * The random part of a temporary's name — one per write, and **one per retried write**.
 *
 * Named rather than inlined because the retry needs it: a save that was refused for permission is
 * written again from the top, and a second token would leave the first attempt's temporary in the
 * folder beside a copy of itself.
 */
export function temporaryToken(): string {
    return crypto.randomUUID().slice(0, TOKEN_LENGTH);
}
