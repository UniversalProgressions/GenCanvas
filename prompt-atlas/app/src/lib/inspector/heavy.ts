import {
    parseImageMetadata,
    type AtlasImage,
    type ParsedMetadata,
} from "prompt-atlas-shared";
import { localFile } from "../canvas/assets";

/**
 * The two members a digest deliberately leaves out.
 *
 * An image read from a folder arrives with everything grouping and the badges read, and without `raw`
 * or `comfyNodes` — those two are what would turn a project of a thousand pictures into a 29 MB
 * answer, and exactly one expanded section of the inspector ever wants them. When it does, this reads
 * the bytes the tab is holding and parses them with the same parser that produced the rest of the
 * metadata.
 *
 * **There is no request here any more, and that is the whole change.** This used to fetch
 * `GET /asset/<hash>` — the bytes the browser never had — and the note above it said the network call
 * was usually a cache hit because the cover had just been fetched from the same URL. The bytes are now
 * in hand by construction: `getFile()` handed them to the canvas as a claim when the folder was read,
 * and `localFile()` is where the canvas keeps them. So a heavy section costs one parse (~5.5 ms per
 * image, measured) and nothing else.
 *
 * Cached for the life of the page, by hash. A parsed ComfyUI graph is large, and moving
 * between the images of one batch should not read it again.
 */
export type HeavyMetadata =
    | { ok: true; metadata: ParsedMetadata }
    /** The bytes are not here: the asset has gone, or this tab never read it. */
    | { ok: false };

const parsed = new Map<string, ParsedMetadata>();

export async function loadHeavyMetadata(
    image: AtlasImage,
): Promise<HeavyMetadata> {
    const { hash } = image.asset;

    const cached = parsed.get(hash);
    if (cached) return { ok: true, metadata: cached };

    const file = localFile(image);
    if (file === undefined) return { ok: false };

    let bytes: Uint8Array<ArrayBuffer>;
    try {
        bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
        // A handle whose file has gone since it was read. §5.4: a `File` stops being readable when the
        // bytes under it change, and nothing here can say more than "not this one".
        return { ok: false };
    }

    const metadata = await parseImageMetadata(bytes);
    parsed.set(hash, metadata);
    return { ok: true, metadata };
}
