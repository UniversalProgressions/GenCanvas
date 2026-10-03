import {
    createId,
    type AtlasAsset,
    type AtlasBatch,
    type AtlasImage,
    type AtlasIssue,
    type AtlasProjectRecord,
    type ParsedMetadata,
    type ProjectViewport,
} from 'prompt-atlas-shared';
import { localFile, markUnavailable, ownLocal, setCoverHash } from './canvas/assets';
import {
    EDGE_TYPE_DERIVED,
    NODE_TYPE_GENERATION,
    type AtlasEdge,
    type AtlasNode,
} from './canvas/types';
import { lightMetadata } from './light-metadata';
import type { OpenedImage, PendingUpload } from './project-source';

/**
 * The canvas and a project file, in both directions.
 *
 * Two conversions, and the rules they follow are the design's rather than this file's. A record's
 * nodes hold hashes and are **frozen**: opening rebuilds the graph from `nodes[].images` and never
 * re-derives a batch, because a batch is derivable from parameters and re-deriving one on open
 * would let a parser improvement quietly reshape a journal written months ago. And a record's
 * asset table is the project's, not the canvas's: `path` and `mtime` are the server's record of
 * where a file lives, so they are carried through rather than recomputed here.
 *
 * The images themselves keep the asset hash as their identity in both directions. It is what the
 * nodes refer to, what duplicate detection is keyed by, and what a saved project is indexed by.
 */

/** The record as the canvas currently has it. */
export function recordFromGraph(
    previous: AtlasProjectRecord,
    graph: {
        nodes: AtlasNode[];
        edges: AtlasEdge[];
        viewport: ProjectViewport;
    },
): AtlasProjectRecord {
    const known = new Map<string, AtlasAsset>(
        previous.assets.map((asset) => [asset.hash, asset]),
    );

    const nodes = graph.nodes.map((node) => {
        const batch = node.data.batch;
        for (const image of batch.images) {
            if (!known.has(image.asset.hash)) {
                known.set(image.asset.hash, assetOf(image));
            }
        }

        return {
            id: node.id,
            x: node.position.x,
            y: node.position.y,
            note: node.data.note,
            pivot: node.data.pivot,
            cover: node.data.cover,
            images: batch.images.map((image) => image.asset.hash),
        };
    });

    // Only what the graph still refers to. An asset whose last node was deleted leaves the record,
    // and its file becomes an orphan — which is the whole reason the record lists assets apart
    // from the nodes that point at them, and what the housekeeping panel offers to clean up.
    const referenced = new Set(nodes.flatMap((node) => node.images));

    return {
        ...previous,
        assets: [...known.values()].filter((asset) =>
            referenced.has(asset.hash),
        ),        nodes,
        edges: graph.edges.map((edge) => ({
            id: edge.id,
            source: edge.source,
            target: edge.target,
            note: edge.data?.note,
        })),
        viewport: graph.viewport,
    };
}

/**
 * The record with one asset's home written into it.
 *
 * Called after each upload, and it is the whole reason a second save is cheap: `path` being there is
 * what "this image is on disk" means, so a record that omits it — even though the bytes were just
 * written — looks exactly like an image that has never been uploaded, and the next save sends it
 * again. The entry is added when the image is new to the table, which happens the first time a
 * dropped image is written anywhere.
 */
export function withWritten(
    record: AtlasProjectRecord,
    written: {
        hash: string;
        name: string;
        size: number;
        path: string;
        mtime: number;
    },
): AtlasProjectRecord {
    const known = record.assets.some((asset) => asset.hash === written.hash);

    // Only the location is written into an entry that already exists: the rest of it — the original
    // name, the size the record was given — is not this call's to change.
    const assets = known
        ? record.assets.map((asset) =>
              asset.hash === written.hash
                  ? { ...asset, path: written.path, mtime: written.mtime }
                  : asset,
          )
        : [...record.assets, written];

    return { ...record, assets };
}

/** A record's nodes and edges, as the canvas holds them. */
export function graphFromProject(
    record: AtlasProjectRecord,
    images: OpenedImage[],
): { nodes: AtlasNode[]; edges: AtlasEdge[] } {
    const recorded = new Map(record.assets.map((asset) => [asset.hash, asset]));
    const opened = new Map(images.map((image) => [image.hash, image]));

    const nodes: AtlasNode[] = record.nodes.map((node) => {
        const batchImages: AtlasImage[] = [];
        const issues: AtlasIssue[] = [];

        for (const hash of node.images) {
            const asset = recorded.get(hash);
            if (asset === undefined) {
                // The record lists an image its own asset table does not. There is nothing to
                // fetch and nothing to show; the node keeps its place with the one badge that
                // says so, and the id makes the inconsistency visible.
                issues.push({ code: 'asset-missing', detail: hash });
                continue;
            }

            const state = opened.get(hash);
            const image = imageFromProject(asset, state);
            batchImages.push(image);

            if (state?.file !== undefined) {
                // The bytes are in this tab: an object URL serves them, and the browser reads behind it
                // when something actually shows the picture. No hash to redirect either — this file
                // *is* the file as it is now, changed or not, which is why the branch below is only
                // for the other kind of answer.
                ownLocal(image, state.file);
            } else if (state?.digest !== undefined && state.digest.hash !== hash) {
                // A changed file is served under *its own* hash, because nothing lives under the
                // recorded one any more. Kept as a side table rather than a field on the image, so
                // the shared model stays writable to a project file.
                setCoverHash(image, state.digest.hash);
            }

            if (state?.state === 'missing') {
                // Nothing to fetch, so nothing should try: the card and the sidebar ask this before
                // rendering an image, and show the placeholder instead of letting an `<img>` fail.
                markUnavailable(image);
                issues.push({
                    code: 'asset-missing',
                    // The path, not the server's sentence about it: see `AtlasIssue`.
                    detail: asset.path ?? hash,
                });
            }
            if (state?.state === 'changed') {
                issues.push({ code: 'asset-changed', detail: asset.path ?? hash });
            }
        }

        /*
         * A pin naming an image this node does not hold is dropped here rather than carried: a record is
         * untrusted input — hand-edited, or written by a build this one has not met — and everything
         * below reads the pin as a promise that the image is really in the batch. Dropping a broken one
         * has the same visible outcome as the fallback it protects, which is the first image.
         */
        const cover =
            node.cover !== undefined && node.images.includes(node.cover)
                ? node.cover
                : undefined;

        return {
            id: node.id,
            type: NODE_TYPE_GENERATION,
            position: { x: node.x, y: node.y },
            data: {
                batch: batchFrom(node.id, batchImages, issues),
                note: node.note,
                pivot: node.pivot,
                cover,
            },
        };
    });

    return {
        nodes,
        edges: record.edges.map((edge) => ({
            id: edge.id,
            source: edge.source,
            target: edge.target,
            type: EDGE_TYPE_DERIVED,
            data: { note: edge.note },
        })),
    };
}

/**
 * The images a save has to upload first.
 *
 * Both halves are needed. `path` absent is what "no home on disk yet" means — §7's rule, and the
 * server's own, rather than a flag kept on this side — and the `File` is what makes an upload
 * possible at all: an image that came from a project has neither, and there is nothing to send.
 */
export function pendingUploads(nodes: AtlasNode[]): PendingUpload[] {
    const pending: PendingUpload[] = [];

    for (const node of nodes) {
        for (const image of node.data.batch.images) {
            if (image.asset.path !== undefined) continue;

            const file = localFile(image);
            if (file !== undefined) pending.push({ image, file });
        }
    }

    return pending;
}

/**
 * A batch from a project, which is *not* a grouping decision.
 *
 * The images are already grouped: they are the hashes the record froze, in the order it froze
 * them, and nothing here looks at a parameter. What the batch still needs is the summary the card
 * and the minimap read — software, parameters — and that is taken from the first image that has
 * one, which is what a batch is by definition.
 */
function batchFrom(
    id: string,
    images: AtlasImage[],
    issues: AtlasIssue[],
): AtlasBatch {
    const parsed = images.find((image) => image.metadata.params !== undefined);

    return {
        id,
        software: parsed?.metadata.software,
        params: parsed?.params,
        images,
        issues,
    };
}

function imageFromProject(
    asset: AtlasAsset,
    opened: OpenedImage | undefined,
): AtlasImage {
    const digest = opened?.digest;
    const metadata: ParsedMetadata =
        digest === undefined
            ? // A placeholder, and it never becomes a badge: the issue list for a restored batch
              // is computed in `graphFromProject` rather than derived from metadata, so a file
              // that is not there to have a status cannot claim one. `no-metadata` is the status
              // that says the least about it.
              { status: 'no-metadata', container: 'unknown' }
            : lightMetadata(digest);

    return {
        id: createId('img'),
        asset,
        metadata,
        params: metadata.params,
        seed: metadata.params?.sampling.seed,
    };
}

/**
 * An asset for an image the record has not seen before: one that was dropped into this session.
 *
 * Its `path` is absent unless it came from a scan — a dropped file has bytes and no location, and
 * a save is what gives it one. `size` comes from the bytes in the browser when they are still
 * here, and otherwise from what the image already carries.
 */
function assetOf(image: AtlasImage): AtlasAsset {
    const file = localFile(image);

    return {
        hash: image.asset.hash,
        name: image.asset.name,
        size: file?.size ?? image.asset.size,
        path: image.asset.path,
        mtime: image.asset.mtime,
    };
}
