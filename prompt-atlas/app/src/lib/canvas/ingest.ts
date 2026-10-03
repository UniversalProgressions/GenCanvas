import {
  type AtlasBatch,
  type AtlasImage,
  type SkippedFile,
  buildBatches,
  createId,
  hashBytes,
  isImageFileName,
  parseImageMetadata,
} from 'prompt-atlas-shared';
import type { FileHandle, FolderHandle } from '../fsa/surface';
import { ownLocal } from './assets';

export interface IngestResult {
  batches: AtlasBatch[];
  skipped: SkippedFile[];
}

/**
 * Some drag sources hand over files with an empty MIME type, so fall back to the
 * name — the same rule the server applies when it walks a directory.
 */
function looksLikeImage(file: File): boolean {
  return file.type.startsWith('image/') || isImageFileName(file.name);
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

/**
 * Turn a **folder the user picked** into batches — the other door, under FSA.
 *
 * It is not a new pipeline. What a picked folder has that a drop does not is a *listing*, so the only
 * work here is the walk; everything after it is `ingestFiles`, which means an imported image and a
 * dropped one arrive in the atlas through the same code and cannot drift apart. That is deliberate:
 * the server-era import door had its own scan, its own digest and its own way of building an
 * `AtlasImage`, and it was the source of most of the differences between the two doors.
 *
 * Three rules, all of them the server's, kept because each one was learned:
 *
 * - **recursive**, because a renders folder is full of dated subfolders;
 * - **dot-entries skipped**, because those are caches, sync droppings and thumbnail folders;
 * - **only names that look like images are read**, so pointing at a folder of notes costs a listing
 *   rather than a decode per file. A name that merely looks like an image still goes through
 *   `ingestFiles`'s own checks, and a file that turns out to be unreadable is reported there rather
 *   than here.
 *
 * The bytes are read lazily — `blob()` hands back a reference, so building the list costs nothing and
 * `ingestFiles` is what actually reads, hashes and parses each one. Which also means the count is
 * known before the reading starts, and the progress the shell shows can be honest.
 */
export async function ingestFolder(
  folder: FolderHandle,
  alreadySeen: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<IngestResult> {
  const files: File[] = [];
  await collectImages(folder, files, signal, true);

  return ingestFiles(files, alreadySeen);
}

/** Every image at or under a folder, as `File`s, sorted so two runs agree. */
async function collectImages(
  folder: FolderHandle,
  into: File[],
  signal: AbortSignal | undefined,
  isRoot = false,
): Promise<void> {
  try {
    for (const name of await folder.files()) {
      if (signal?.aborted === true) return;
      if (name.startsWith('.') || !isImageFileName(name)) continue;

      const handle = await folder.file(name);
      if (handle !== undefined) into.push(await asFile(handle));
    }

    for (const name of await folder.folders()) {
      if (signal?.aborted === true) return;
      if (name.startsWith('.')) continue;

      const next = await folder.folder(name);
      if (next !== undefined) await collectImages(next, into, signal);
    }
  } catch (error) {
    // A folder that cannot be listed is the user's mistake to hear about when it is the one they
    // picked, and one buried inside it is not worth failing the whole import for.
    if (isRoot) throw error;
  }
}

/** A handle as a `File`, which is what `ingestFiles` reads and what `ownLocal` keeps. */
async function asFile(handle: FileHandle): Promise<File> {
  const [blob, info] = await Promise.all([handle.blob(), handle.info()]);

  return new File([blob], handle.name, {
    lastModified: info.lastModified,
    type: blob.type,
  });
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
