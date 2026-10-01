import type { GenerationSoftware } from '@enslo/sd-metadata';
import type { ContainerFormat } from '../metadata/container';
import type { GenerationParams, ParsedMetadata } from '../metadata/types';

/** One image that has been dropped into the atlas. */
export interface AtlasImage {
  id: string;
  fileName: string;
  fileSize: number;
  lastModified: number;
  /** Content hash, used to recognise a file that was already dropped. */
  fileHash: string;
  /** `URL.createObjectURL` handle, owned by whoever created the image. */
  objectUrl: string;
  metadata: ParsedMetadata;
  /** Convenience copy of `metadata.params`, so grouping reads cleanly. */
  params?: GenerationParams;
  /** Convenience copy of `metadata.params.sampling.seed`. */
  seed?: number;
}

/**
 * Something worth telling the user about a node.
 *
 * These render as badges on the node card; the `params-differ` payload is the
 * same shape the edge annotations will use later.
 */
export type AtlasIssue =
  | { code: 'no-metadata' }
  | { code: 'provenance-only'; detail?: string }
  | { code: 'unsupported-format'; container: ContainerFormat }
  | { code: 'unrecognized-metadata' }
  | { code: 'corrupt'; detail?: string }
  /** Images we could not verify belong together, because params are missing. */
  | { code: 'unverified-batch' }
  /** This group differs from the rest of the drop; see `differences`. */
  | { code: 'params-differ'; differences: ParamDifference[] };

export type AtlasIssueCode = AtlasIssue['code'];

export interface ParamDifference {
  /** Canonical parameter path, e.g. `sampling.steps`. */
  key: string;
  /** English fallback label, e.g. `Steps`. */
  label: string;
  before?: string;
  after?: string;
}

/**
 * A node in the atlas: one generation run, plus every image that shares its
 * parameters (differing only by seed).
 */
export interface AtlasBatch {
  id: string;
  software?: GenerationSoftware;
  /** Undefined when nothing in the batch carried readable parameters. */
  params?: GenerationParams;
  images: AtlasImage[];
  issues: AtlasIssue[];
}

/** A dropped file we did not turn into an image. */
export interface SkippedFile {
  fileName: string;
  reason: 'not-an-image' | 'duplicate' | 'read-failed';
}
