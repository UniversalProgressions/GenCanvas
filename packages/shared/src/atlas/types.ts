import type { GenerationSoftware } from '@enslo/sd-metadata';
import type { ContainerFormat } from '../metadata/container';
import type { GenerationParams, ParsedMetadata } from '../metadata/types';

/**
 * What is recorded about an image on disk: its identity, and where it lives.
 *
 * This is the only shape a project file stores for an image, so it is the one
 * thing here that has to survive a round trip through JSON — which is why there is
 * no `File`, no object URL and no parse result in it. Parameters, issues and batches
 * are all derived from the bytes and are rebuilt when a project is opened.
 */
export interface AtlasAsset {
  /** SHA-256 of the bytes: the identity, and the key a project's assets are indexed by. */
  hash: string;
  /** The file's own name, for display. */
  name: string;
  /** Size on disk. A cheap "has this changed?" signal alongside `mtime`. */
  size: number;
  /**
   * Relative to the project root, or absolute when the file lives outside it.
   * Absent until the image has been given a home on disk — a freshly dropped file
   * is bytes in the browser with no location of its own.
   */
  path?: string | undefined;
  /** Modification time where `path` points. A change detector, never an identity. */
  mtime?: number | undefined;
}

/** One image in the atlas, as this session is currently holding it. */
export interface AtlasImage {
  id: string;
  /** Where the image is and what it is: the part that outlives the session. */
  asset: AtlasAsset;
  metadata: ParsedMetadata;
  /** Convenience copy of `metadata.params`, so grouping reads cleanly. */
  params?: GenerationParams | undefined;
  /** Convenience copy of `metadata.params.sampling.seed`. */
  seed?: number | undefined;
}

/**
 * Something worth telling the user about a node.
 *
 * These render as badges on the node card; the `params-differ` payload is the
 * same shape the edge annotations will use later.
 */
export type AtlasIssue =
  | { code: 'no-metadata' }
  | { code: 'provenance-only'; detail?: string | undefined }
  | { code: 'unsupported-format'; container: ContainerFormat }
  | { code: 'unrecognized-metadata' }
  | { code: 'corrupt'; detail?: string | undefined }
  /** Images we could not verify belong together, because params are missing. */
  | { code: 'unverified-batch' }
  /** This group differs from the rest of the drop; see `differences`. */
  | { code: 'params-differ'; differences: ParamDifference[] }
  /**
   * The file this batch's images point at is not there.
   *
   * `detail` is the **path**, not a sentence about it: the badge is rendered in whatever
   * language the user is reading, and the server's own note about the failure is English.
   */
  | { code: 'asset-missing'; detail?: string | undefined }
  /**
   * The file is there, but it is not the image the project was saved with.
   *
   * The chart still shows what the file holds now — parameters are re-read from the bytes —
   * so this is a badge rather than a failure. `detail` is again the path.
   */
  | { code: 'asset-changed'; detail?: string | undefined };

export type AtlasIssueCode = AtlasIssue['code'];

export interface ParamDifference {
  /** Canonical parameter path, e.g. `sampling.steps`. */
  key: string;
  /** English fallback label, e.g. `Steps`. */
  label: string;
  before?: string | undefined;
  after?: string | undefined;
}

/**
 * A node in the atlas: one generation run, plus every image that shares its
 * parameters (differing only by seed).
 */
export interface AtlasBatch {
  id: string;
  software?: GenerationSoftware | undefined;
  /** Undefined when nothing in the batch carried readable parameters. */
  params?: GenerationParams | undefined;
  images: AtlasImage[];
  issues: AtlasIssue[];
}

/** A dropped file we did not turn into an image. */
export interface SkippedFile {
  fileName: string;
  reason: 'not-an-image' | 'duplicate' | 'read-failed';
}
