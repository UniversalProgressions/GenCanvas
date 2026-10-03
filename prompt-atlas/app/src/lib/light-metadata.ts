import type {
    ContainerFormat,
    GenerationParams,
    GenerationSoftware,
    MetadataStatus,
    ParsedMetadata,
} from 'prompt-atlas-shared';

/**
 * The fields a digest carries, which is everything a node card and its badges read.
 *
 * Structural rather than the Eden type on purpose: this module sits on the guard's side of the
 * boundary (`docs/api-wiring.md`), so it must not name anything that comes from the server.
 */
export interface DigestFields {
    status: MetadataStatus;
    container: ContainerFormat;
    params?: GenerationParams | undefined;
    software?: GenerationSoftware | undefined;
    detail?: string | undefined;
}

/**
 * A digest, as the light `ParsedMetadata` the app runs on.
 *
 * Shared by the two ways an image can arrive without the browser ever holding its bytes — a
 * directory the server scanned, and a project it opened — because the reason is the same both
 * times. A digest carries everything grouping and the badges read and nothing else, because the
 * two heavy members (`raw`, `comfyNodes`) are wanted by exactly one expanded section of the
 * inspector, which fetches the bytes and parses them itself. Sending them would make opening a
 * hundred-image project a 2.8 MB response instead of 0.12 MB (§10 of the design).
 *
 * One function rather than two, so that the light shape is described in one place: a second copy
 * would be a second answer to "what does a digest carry", and the first time the two drifted the
 * difference would show up as a section of the inspector that never has anything in it.
 */
export function lightMetadata(digest: DigestFields): ParsedMetadata {
    return {
        status: digest.status,
        container: digest.container,
        software: digest.software,
        params: withSamplingSection(digest.params),
        detail: digest.detail,
    };
}

/**
 * A params object with the sampling section present, even when the digest had none.
 *
 * `parse.ts` applies the same default on the way in from a file, and this is the same rule at the
 * second door. A digest is the parser's output in the ordinary case, but the one that arrives with an
 * opened project comes off the disk, and was written by whatever version wrote the file.
 *
 * It matters more than it looks: every reader downstream treats `params.sampling` as a section that
 * exists, and `flattenParams` dereferenced it unconditionally. That throw happened in the middle of the
 * inspector's render, so the panel lost the picture above it along with every section below it — a
 * panel whose contents depended on what could be read out of the image, which is exactly how it was
 * reported.
 */
function withSamplingSection(
    params: GenerationParams | undefined,
): GenerationParams | undefined {
    if (params === undefined || params.sampling !== undefined) return params;
    return { ...params, sampling: {} };
}
