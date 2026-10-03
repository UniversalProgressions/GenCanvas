import type { AtlasBatch, AtlasImage } from "prompt-atlas-shared";

/**
 * The browser's own handles on an image: the object URL that renders it, and the
 * `File` it came from while the bytes still have no home on disk.
 *
 * Deliberately not on `AtlasImage`. That type describes what is on disk, and a
 * project opened from a folder has a path and a `File` that is a *claim* on the bytes
 * rather than the bytes themselves — so the browser's half is kept here, keyed by image
 * id, with one lifecycle instead of a URL and a `File` leaking into a model that has to
 * be serialisable.
 *
 * An image with no entry is one nothing can be shown for, and `isUnavailable` is the
 * question every render asks first. There used to be a second kind of entry here — a
 * hash to redirect a cover at, for a file that had changed under the record — and it is
 * gone with the route that served it: the bytes are in hand now, so the file *is* the
 * file as it is, changed or not.
 */
interface LocalImage {
    /** `URL.createObjectURL` handle. Owning it means revoking it. */
    url: string;
    /** The file behind it, kept so a save can write bytes that have no home yet. */
    file: File;
}

const locals = new Map<string, LocalImage>();

/** Take ownership of the bytes of a freshly ingested image. */
export function ownLocal(image: AtlasImage, file: File): void {
    locals.set(image.id, { url: URL.createObjectURL(file), file });
}

/**
 * What to point an `<img>` at.
 *
 * An object URL, always: the bytes are this tab's, whether they were dropped on it or read from a
 * folder the user gave it. The URL is made in one pass over a listing and the browser reads behind it
 * when a picture is actually shown (§4), which is what the server's `GET /asset/<hash>` used to buy.
 *
 * Empty for an image nothing can be shown for — the caller is expected to have asked
 * `isUnavailable` first, and an empty `src` draws nothing rather than the browser's broken-image
 * glyph.
 */
export function displayUrl(image: AtlasImage): string {
    return locals.get(image.id)?.url ?? "";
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
            unavailable.delete(image.id);

            const local = locals.get(image.id);
            if (!local) continue;
            URL.revokeObjectURL(local.url);
            locals.delete(image.id);
        }
    }
}
