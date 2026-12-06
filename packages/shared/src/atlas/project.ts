import type { AtlasAsset } from './types';

/**
 * The project file: a journal written down.
 *
 * See `prompt-atlas/docs/persistence.md` §3 for the file itself, and §9 for the line
 * this module draws — what is stored here against what is parsed again on open.
 * Everything that can be re-derived from the bytes (parameters, prompts, seeds,
 * issues, prompt tags, parameter diffs) is deliberately absent: a stored copy could
 * drift from the files, a re-derived one cannot.
 *
 * One thing to notice about the shape: `assets` is `AtlasAsset[]`. That type was
 * written to be the only shape a project file stores for an image, so the record does
 * not restate it.
 */

/** The value the `format` field must carry. An unrelated JSON is refused, not half-read. */
export const PROJECT_FORMAT = 'prompt-atlas';

/** The two project kinds the platform stores. */
export type ProjectKind = 'atlas' | 'manga';

/**
 * The extension a project file carries, and how it is found inside its folder.
 *
 * In one place because both sides need it: the server to recognise a project file, and the app to
 * build a path from the name the user gave.
 */
export const PROJECT_SUFFIX = '.atlas.json';

/** The format this code writes. A higher one on disk is refused rather than guessed at. */
export const PROJECT_VERSION = 1;

/**
 * One batch's place on the canvas.
 *
 * `images` holds **hashes**, and they are frozen: a batch is derivable from parameters,
 * but re-deriving it on open would let a parser improvement quietly reshape a journal
 * written months ago. The hashes are the batch.
 */
export interface ProjectNode {
  id: string;
  x: number;
  y: number;
  /** The user's own words about this node. Absent means they wrote none. */
  note?: string | undefined;
  /** A node the user marked as a starting point. Absent means they did not. */
  pivot?: boolean | undefined;
  /**
   * Which image of this batch represents the node: an asset hash from `images`.
   *
   * Absent means the first image, which is what every project written before this field existed says.
   * A hash rather than an index: `images` is frozen, but an index into it would be a promise about its
   * *order* that nothing else in this format makes, while a hash is already how an image is identified
   * everywhere else — it is what a node refers to, what the asset table is keyed by, and what
   * duplicate detection uses.
   *
   * The version is deliberately not bumped (`persistence.md` §3): an older build drops this key and
   * reads everything else, so the file still means what it meant. `covers.md` has the reasoning.
   */
  cover?: string | undefined;
  images: string[];
}

/** A connection the user drew. What changed along it is parsed from the endpoints. */
export interface ProjectEdge {
  id: string;
  source: string;
  target: string;
  note?: string | undefined;
}

/** Where the canvas was looking, so opening lands where the user left off. */
export interface ProjectViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface AtlasProjectRecord {
  format: typeof PROJECT_FORMAT;
  version: number;
  /**
   * The folder collected assets are relative to, absolute.
   *
   * Stored even when every asset is collected, where it looks redundant: a
   * `*.atlas.json` dragged into the window arrives as bytes with no path of its own, so
   * the file has to say what its relative paths are relative to. It also makes a moved
   * folder detectable instead of silently breaking every reference.
   */
  root: string;
  name: string;
  /**
   * When this was last written, by the clock of whichever server wrote it.
   *
   * **Empty means never written.** A project that has just been created has no time to report,
   * and an empty string is the one value that cannot be mistaken for a real one — which is what
   * lets a first save go ahead without a baseline instead of having to invent one.
   */
  savedAt: string;
  /** Every referenced image, once each. */
  assets: AtlasAsset[];
  nodes: ProjectNode[];
  edges: ProjectEdge[];
  viewport: ProjectViewport;
}
