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
        params: digest.params,
        detail: digest.detail,
    };
}
