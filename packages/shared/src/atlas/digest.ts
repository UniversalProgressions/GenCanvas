import type { GenerationSoftware } from '@enslo/sd-metadata';
import type { ContainerFormat } from '../metadata/container';
import { parseImageMetadata } from '../metadata/parse';
import type { GenerationParams, MetadataStatus } from '../metadata/types';
import { hashBytes } from './hash';

/**
 * What a file's *bytes* say, before anything about where the file sits.
 *
 * This is the part of reading an image that has no opinion about the world around it: hash the
 * bytes, parse them, report what came out. The other half of a digest — the name, the size, the
 * modification time, the path — is a statement about a **file in a place**, and the two places this
 * tool reads from could hardly be less alike: a server walking a directory with `readdir`, and a
 * browser that has been handed one folder by a person. What they agree on is the bytes.
 *
 * Which is why it lives here rather than beside either caller. `local-files.md` §4 is the
 * consequence: with parameters never stored, *opening a project* means re-reading every asset, and
 * that re-read is this function, on whichever side the bytes happen to be.
 */
export interface BytesDigest {
  /** SHA-256 of the bytes — the identity, and the same value the browser computes for a drop. */
  hash: string;
  status: MetadataStatus;
  container: ContainerFormat;
  /** Absent when nothing readable was found. The digest still describes the file. */
  params?: GenerationParams | undefined;
  /**
   * Which tool wrote it. Not derivable from `params`, and the node card shows it.
   *
   * Everything a *dropped* image gets from a full parse is here except the two heavy members —
   * `raw` and `comfyNodes` — so a node can answer for itself without a second read of the bytes.
   * Those two are wanted by exactly one expanded section of the inspector.
   */
  software?: GenerationSoftware | undefined;
  /** A C2PA vendor, a decoder error: whatever the parser had to say in words. */
  detail?: string | undefined;
}

/** Read one file's bytes. Never throws: an image nothing can be read out of is a status, not a fault. */
export async function describeBytes(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<BytesDigest> {
  const metadata = await parseImageMetadata(bytes);

  return {
    hash: await hashBytes(bytes),
    status: metadata.status,
    container: metadata.container,
    params: metadata.params,
    software: metadata.software,
    detail: metadata.detail,
  };
}
