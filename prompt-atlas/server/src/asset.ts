import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { hashBytes, isImageFileName } from "prompt-atlas-shared";
import { assetPath, rememberAsset } from "./registry";

export type AssetLookup =
    | { ok: true; file: Blob; path: string }
    | { ok: false; code: "ASSET_UNKNOWN" | "ASSET_MISSING" };

/**
 * The bytes behind a hash, or why there are none.
 *
 * The two refusals are kept apart on purpose. A hash this session has never been told
 * about is a wiring mistake, while one whose file has since gone is something the user
 * did — and only the second is worth telling them about.
 */
export async function findAsset(hash: string): Promise<AssetLookup> {
    const path = assetPath(hash);
    if (path === undefined) return { ok: false, code: "ASSET_UNKNOWN" };

    const file = Bun.file(path);
    if (!(await file.exists())) return { ok: false, code: "ASSET_MISSING" };

    return { ok: true, file, path };
}

/** Where a written asset landed, as the project file will record it. */
export type AssetWrite =
    | { ok: true; path: string; size: number; mtime: number }
    | { ok: false; code: "NOT_AN_IMAGE" | "HASH_MISMATCH" };

/** The subfolder every collected image lives in — and the only one pruning may touch. */
const ASSETS_DIR = "assets";

/**
 * Write uploaded bytes into a project's `assets/`, and say where they landed.
 *
 * The bytes are hashed again here and checked against the hash the caller claimed. That
 * check is the whole reason the hash crosses the wire: the identity in the project file was
 * computed on the *other* side, and the only thing that makes the two agree is reading the
 * same bytes twice. A mismatch is refused rather than repaired — it means corruption in
 * transit or a bug in the browser — and writing the file anyway under the server's own hash
 * would hide both.
 *
 * The name is `<original>-<first 8 hex><ext>`, which is readable in a folder a person may
 * open, and unique enough for its purpose: two different files would have to share a name
 * *and* a hash prefix. The full hash is in the project file either way, and `path` — not the
 * name — is what a record is keyed by.
 */
export async function writeAsset(
    root: string,
    bytes: Uint8Array<ArrayBuffer>,
    name: string,
    claimedHash: string,
): Promise<AssetWrite> {
    // Only ever a basename. A name that walked out of the folder would put a file somewhere
    // the project does not own, and nothing above this would notice.
    const fileName = basename(name);
    if (!isImageFileName(fileName)) return { ok: false, code: "NOT_AN_IMAGE" };

    const hash = await hashBytes(bytes);
    if (hash !== claimedHash) return { ok: false, code: "HASH_MISMATCH" };

    const relative = `${ASSETS_DIR}/${storedName(fileName, hash)}`;
    const target = join(root, relative);

    await mkdir(join(root, ASSETS_DIR), { recursive: true });

    // The same asset arriving twice — a save retried after a failure — is not a reason to
    // write it again, and the name is the same string both times.
    if (!(await Bun.file(target).exists())) {
        await writeAtomically(target, bytes);
    }

    const info = await stat(target);

    // Written bytes are bytes under a hash, so they are servable from here on. Registering
    // them is what a project opened later would do anyway; skipping it would leave a save
    // that just happened unreadable — the inspector's heavy sections fetch this very URL —
    // until the project was reopened.
    rememberAsset(hash, target);

    return {
        ok: true,
        path: relative,
        size: info.size,
        // Read *after* the write. A copy has a new mtime, and recording anything else would
        // make every written asset look changed the moment it was written.
        mtime: Math.round(info.mtimeMs),
    };
}

/**
 * A temp file and a rename, the rule the project file gets for the same reason: a partly
 * written image is not a smaller image, it is a corrupt one whose name claims a hash it does
 * not have. The suffix is unique so two uploads of one asset cannot collide.
 */
async function writeAtomically(
    target: string,
    bytes: Uint8Array<ArrayBuffer>,
): Promise<void> {
    const temporary = `${target}.${crypto.randomUUID()}.part`;
    try {
        await writeFile(temporary, bytes);
        await rename(temporary, target);
    } catch (error) {
        await rm(temporary, { force: true });
        throw error;
    }
}

/** `render-0001.png` and `71c480df…` → `render-0001-71c480df.png`. */
function storedName(fileName: string, hash: string): string {
    const extension = extname(fileName);
    const stem = fileName.slice(0, fileName.length - extension.length);
    return `${stem}-${hash.slice(0, 8)}${extension}`;
}

/** One file as it arrived: the name and the hash the browser says it has, plus the bytes. */
export interface UploadedAsset {
    name: string;
    hash: string;
    bytes: Uint8Array<ArrayBuffer>;
}

/**
 * What became of one uploaded asset.
 *
 * The hash is carried back so a caller can match a result to the thing it sent. Nothing else
 * identifies it: an index would make the caller depend on this side keeping its order, and the
 * hash is the one name for those bytes both sides already agree on.
 *
 * `BODY_TOO_LARGE` is decided before the writer ever sees the bytes — how big a request may be
 * is not something a writer has an opinion about — so it appears here as one of the answers an
 * uploaded file can come back with, and never in what `writeAssets` returns.
 */
export type UploadResult =
    | { ok: true; hash: string; path: string; size: number; mtime: number }
    | {
          ok: false;
          hash: string;
          code: "NOT_AN_IMAGE" | "HASH_MISMATCH" | "BODY_TOO_LARGE";
      };

/**
 * Write a batch of uploads into one project, one at a time, and report each.
 *
 * One at a time because the work is disk: the reads in a scan are sequential for the same
 * reason, and interleaving them would not make the disk faster. Every asset gets its own
 * result rather than failing the batch, because one unreadable image in a hundred is a thing to
 * report about that image, not a reason to discard the other ninety-nine.
 */
export async function writeAssets(
    root: string,
    files: UploadedAsset[],
): Promise<UploadResult[]> {
    const results: UploadResult[] = [];

    for (const file of files) {
        const written = await writeAsset(root, file.bytes, file.name, file.hash);
        results.push(
            written.ok
                ? { ...written, hash: file.hash }
                : { ok: false, hash: file.hash, code: written.code },
        );
    }

    return results;
}
