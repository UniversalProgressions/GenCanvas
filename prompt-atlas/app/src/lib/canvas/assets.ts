import type { AtlasBatch, AtlasImage } from "prompt-atlas-shared";
import { API_PREFIX } from "../api/prefix";

/**
 * The browser's own handles on an image: the object URL that renders it, and the
 * `File` it came from while the bytes still have no home on disk.
 *
 * Deliberately not on `AtlasImage`. That type describes what is on disk, and a
 * project opened from a file has a path and *no bytes in the browser at all* — so
 * the browser's half is kept here, keyed by image id, with one lifecycle instead of
 * a URL and a `File` leaking into a model that has to be serialisable.
 *
 * An image with no entry is one the backend can serve, and its URL is derived from
 * the asset hash instead.
 */
interface LocalImage {
    /** `URL.createObjectURL` handle. Owning it means revoking it. */
    url: string;
    /** The dropped file, kept so a save can upload bytes that have no home yet. */
    file: File;
}

const locals = new Map<string, LocalImage>();

/**
 * The hash to fetch an image's bytes under, when it is not the asset's own.
 *
 * A project opened from disk reports two hashes per image: the one the record carries, which is
 * the image's identity and what its nodes refer to, and the one the file has *now*. They differ
 * when the file changed since the project was written — and then nothing is served under the
 * recorded hash any more, so the cover has to be asked for by the new one.
 *
 * A second table rather than a field on `AtlasAsset`, for the rule this module already exists
 * for: the shared model holds only what can be written to a project file, and a browser's
 * choice of URL cannot be.
 */
const covers = new Map<string, string>();

/** Point this image's cover at a hash other than its asset's. The asset's own removes the entry. */
export function setCoverHash(image: AtlasImage, hash: string): void {
    if (hash === image.asset.hash) covers.delete(image.id);
    else covers.set(image.id, hash);
}

/** Take ownership of the bytes of a freshly ingested image. */
export function ownLocal(image: AtlasImage, file: File): void {
    locals.set(image.id, { url: URL.createObjectURL(file), file });
}

/**
 * What to point an `<img>` at.
 *
 * A dropped image is rendered from a blob URL. Anything else is served by the
 * backend under the asset's hash, which is also what lets a cover stream in lazily
 * without the app ever holding the bytes. (That route arrives with the backend;
 * today every image in the atlas is a local one.)
 */
export function displayUrl(image: AtlasImage): string {
    return (
        locals.get(image.id)?.url ??
        `${API_PREFIX}/asset/${covers.get(image.id) ?? image.asset.hash}`
    );
}

/**
 * The bytes behind an image, when this session still has them.
 *
 * The inspector is its first reader, and it reads exactly this to tell the two doors apart:
 * bytes here mean the metadata was parsed in full when the image arrived, and bytes absent
 * mean the heavy members have to be fetched before they can be shown. Saving will be the
 * second reader, to upload an image that has never been written anywhere.
 */
export function localFile(image: AtlasImage): File | undefined {
    return locals.get(image.id)?.file;
}

/**
 * Images whose bytes nobody can fetch.
 *
 * A third table, for the reason the other two exist: "this image cannot be shown" is a fact about
 * this session rather than about the project file, and `AtlasAsset` holds only what can be written
 * to one. Two moments fill it — `open` reporting an asset `missing`, and an `<img>` failing to load
 * what it was pointed at — and everything that renders an image asks it first, so a cover with
 * nothing to show says so rather than drawing the browser's broken-image glyph.
 */
const unavailable = new Set<string>();

/** Record that this image has no bytes anyone can fetch. */
export function markUnavailable(image: AtlasImage): void {
    unavailable.add(image.id);
}

/** Whether it is one of those: the question every render of an image asks first. */
export function isUnavailable(image: AtlasImage): boolean {
    return unavailable.has(image.id);
}

/**
 * Let go of every image in the given batches.
 *
 * Revoking the URL is what releases the bytes: while it exists, the browser holds
 * the blob in memory for it, so an unrevoked URL is a leak that no profiler will
 * attribute to the atlas.
 */
export function releaseBatches(batches: AtlasBatch[]): void {
    for (const batch of batches) {
        for (const image of batch.images) {
            covers.delete(image.id);
            unavailable.delete(image.id);

            const local = locals.get(image.id);
            if (!local) continue;
            URL.revokeObjectURL(local.url);
            locals.delete(image.id);
        }
    }
}
