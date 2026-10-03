import { rename, rm, writeFile } from "node:fs/promises";

/**
 * Writing a file so that a crash cannot leave half of one behind.
 *
 * The temp file matters for the same reason the *name* of the file does: a partly written image
 * is not a smaller image, and a partly written project is not a smaller project. Both would be
 * found later under a name that claims to be complete — an image whose name carries a hash the
 * bytes do not have, or a project file that is not JSON at all.
 *
 * The suffix is unique rather than a fixed `.part`, so two writers of one target cannot collide
 * in the temp file and end up with the halves of different writes renamed over each other.
 */
export async function writeAtomically(
    target: string,
    bytes: Uint8Array<ArrayBuffer>,
): Promise<void> {
    const temporary = `${target}.${crypto.randomUUID()}.part`;
    try {
        await writeFile(temporary, bytes);
        await rename(temporary, target);
    } catch (error) {
        // Leaves the target as it was: either the whole thing, or nothing.
        await rm(temporary, { force: true });
        throw error;
    }
}
