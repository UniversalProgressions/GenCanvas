import {
  type AtlasBatch,
  type AtlasImage,
  type SkippedFile,
  buildBatches,
  createId,
  hashBytes,
  parseImageMetadata,
} from 'prompt-atlas-shared';
import { ownLocal } from './assets';

export interface IngestResult {
  batches: AtlasBatch[];
  skipped: SkippedFile[];
}

const IMAGE_EXTENSION = /\.(png|jpe?g|webp|avif|heic|heif|gif|bmp|tiff?)$/i;

/**
 * Some drag sources hand over files with an empty MIME type, so fall back to
 * the extension before declaring something "not an image".
 */
function looksLikeImage(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_EXTENSION.test(file.name);
}

/**
 * Turn dropped files into batches.
 *
 * `alreadySeen` holds the content hashes already present in the atlas, so
 * re-dropping a file is reported instead of silently creating a duplicate node.
 * The same file appearing twice within one drop is caught too, since `seen`
 * grows as we go.
 */
export async function ingestFiles(
  files: File[],
  alreadySeen: ReadonlySet<string>,
): Promise<IngestResult> {
  const skipped: SkippedFile[] = [];
  const images: AtlasImage[] = [];
  const seen = new Set(alreadySeen);

  for (const file of files) {
    if (!looksLikeImage(file)) {
      skipped.push({ fileName: file.name, reason: 'not-an-image' });
      continue;
    }

    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      skipped.push({ fileName: file.name, reason: 'read-failed' });
      continue;
    }

    // SHA-256 of the bytes we already read for parsing. Async, and therefore the
    // one identity a file ever has: the same value the server computes from the
    // same bytes, so a file already in a saved project is recognised here and now
    // rather than after a round trip.
    const fileHash = await hashBytes(bytes);
    if (seen.has(fileHash)) {
      skipped.push({ fileName: file.name, reason: 'duplicate' });
      continue;
    }
    seen.add(fileHash);

    // Never throws: unsupported or corrupt files come back as a status.
    const metadata = await parseImageMetadata(bytes);
    const image: AtlasImage = {
      id: createId('img'),
      // Only what is known so far: a dropped file has bytes and a name, but no
      // location of its own. `path` and `mtime` are filled in when it is saved.
      asset: { hash: fileHash, name: file.name, size: file.size },
      metadata,
      params: metadata.params,
      seed: metadata.params?.sampling.seed,
    };
    ownLocal(image, file);
    images.push(image);
  }

  return { batches: buildBatches(images), skipped };
}

/** Content hashes of everything already in the atlas, for duplicate detection. */
export function seenHashes(batches: AtlasBatch[]): Set<string> {
  const hashes = new Set<string>();
  for (const batch of batches) {
    for (const image of batch.images) hashes.add(image.asset.hash);
  }
  return hashes;
}

/**
 * Compact seed list: `1011–1014` when consecutive, `1, 5, 9` when short,
 * bracketed elision when long.
 */
export function formatSeeds(seeds: number[]): string {
  if (seeds.length === 0) return '';
  const first = seeds[0] as number;
  if (seeds.length === 1) return String(first);

  const consecutive = seeds.every(
    (seed, index) => index === 0 || seed === (seeds[index - 1] as number) + 1,
  );
  if (consecutive) return `${first}–${seeds[seeds.length - 1]}`;

  if (seeds.length <= 4) return seeds.join(', ');
  return `${first}, ${seeds[1]}, … ${seeds[seeds.length - 1]}`;
}
