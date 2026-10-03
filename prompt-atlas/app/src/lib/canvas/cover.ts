import type { AtlasImage } from 'prompt-atlas-shared';
import type { AtlasNodeData } from './types';

/**
 * The image that stands for a node: the pinned one, or the first.
 *
 * One function because four places ask this question — the card's cover, the sidebar's context rows, an
 * edge's two ends, and the comparison window's node picker — and four answers to it would eventually
 * disagree. A card showing one picture while the sidebar names another picture's file is worse than
 * having no pin at all, and `covers.md` §5 is where that was decided.
 *
 * The fallback is not a failure path. A batch of one image has nothing to choose, and no node in any
 * project written before this field existed has a pin — so "the first image" is the ordinary answer, not
 * the recovery from one.
 *
 * Deliberately *not* used by the two places that ask a different question: the panel's own picture and
 * each half of the comparison window show the image the user is looking at, which is a different thing
 * from the image that represents the node.
 */
export function coverImage(data: AtlasNodeData): AtlasImage | undefined {
    const images = data.batch.images;
    if (data.cover === undefined) return images[0];

    // A pin that names an image the batch does not hold falls back rather than refusing: the record path
    // drops those on the way in, so this is the second of the two places that have to be sure, and the
    // cost of being wrong here is an empty card.
    return images.find((image) => image.asset.hash === data.cover) ?? images[0];
}
