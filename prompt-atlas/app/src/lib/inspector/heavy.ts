import {
    parseImageMetadata,
    type AtlasImage,
    type ParsedMetadata,
} from "prompt-atlas-shared";
import { API_PREFIX } from "../api/prefix";

/**
 * The two members a digest deliberately leaves out.
 *
 * A scanned image arrives with everything grouping and the badges read, and without `raw` or
 * `comfyNodes` — those two are what would turn a scan of a thousand files into a 29 MB
 * response, and exactly one expanded section of the inspector ever wants them. When it does,
 * this fetches the bytes the browser never held and parses them with the same parser that
 * produced the rest of the metadata.
 *
 * Cheap in practice, and for a reason worth knowing: the cover for the same asset has usually
 * just been fetched from the same URL, so the network call is a cache hit and only the parse
 * is real work (~5.5 ms per image, measured).
 *
 * Cached for the life of the page, by hash. A parsed ComfyUI graph is large, and moving
 * between the images of one batch should not read it again.
 */
export type HeavyMetadata =
    | { ok: true; metadata: ParsedMetadata }
    /** The bytes could not be had: the asset has gone, or the backend is not there. */
    | { ok: false };

const parsed = new Map<string, ParsedMetadata>();

export async function loadHeavyMetadata(
    image: AtlasImage,
): Promise<HeavyMetadata> {
    const { hash } = image.asset;

    const cached = parsed.get(hash);
    if (cached) return { ok: true, metadata: cached };

    let response: Response;
    try {
        response = await fetch(`${API_PREFIX}/asset/${hash}`);
    } catch {
        return { ok: false };
    }
    if (!response.ok) return { ok: false };

    const metadata = await parseImageMetadata(
        new Uint8Array(await response.arrayBuffer()),
    );
    parsed.set(hash, metadata);
    return { ok: true, metadata };
}
