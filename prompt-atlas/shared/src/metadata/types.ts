import type {
  ComfyNodeGraph,
  GenerationSoftware,
  HiresSettings,
  ModelSettings,
  RawMetadata,
  SamplingSettings,
  UpscaleSettings,
} from '@enslo/sd-metadata';
import type { ContainerFormat } from './container';

/**
 * What we were able to make of a dropped file.
 *
 * `unsupported` and `corrupt` are deliberately distinct: sd-metadata calls both
 * of them `invalid`, but "this is an AVIF, I can't read it" and "this PNG is
 * broken" deserve very different messages in the UI.
 */
export type MetadataStatus =
  | 'parsed'
  | 'provenance-only'
  | 'no-metadata'
  | 'unrecognized'
  | 'unsupported'
  | 'corrupt';

/**
 * The generation parameters we compare and display, normalized across tools.
 *
 * This is `GenerationMetadata` minus the tool-specific parts: `software` lives
 * on `ParsedMetadata`, and ComfyUI's node graph on `ParsedMetadata.comfyNodes`.
 */
/**
 * Why the optional members in this file are written `?: T | undefined`:
 *
 * These types are assembled by the parser, where "we found nothing" and "there is
 * nothing" are the same fact. `exactOptionalPropertyTypes` distinguishes them, and
 * would make writing one as the other an error — a distinction no consumer here
 * cares about, and one that JSON cannot represent either.
 */
export interface GenerationParams {
  prompt: string;
  negativePrompt: string;
  model?: ModelSettings | undefined;
  sampling: SamplingSettings;
  hires?: HiresSettings | undefined;
  upscale?: UpscaleSettings | undefined;
  width: number;
  height: number;
}

export interface ParsedMetadata {
  status: MetadataStatus;
  container: ContainerFormat;
  /** Which tool produced the image; only present when `status === 'parsed'`. */
  software?: GenerationSoftware | undefined;
  /** Only present when `status === 'parsed'`. */
  params?: GenerationParams | undefined;
  /** ComfyUI-format API graph, when the source tool embeds one. */
  comfyNodes?: ComfyNodeGraph | undefined;
  /** Original untouched metadata, for anything the normalized form drops. */
  raw?: RawMetadata | undefined;
  /** Extra human-readable context (C2PA vendor, decoder error, ...). */
  detail?: string | undefined;
}
