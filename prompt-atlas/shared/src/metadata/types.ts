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
export interface GenerationParams {
  prompt: string;
  negativePrompt: string;
  model?: ModelSettings;
  sampling: SamplingSettings;
  hires?: HiresSettings;
  upscale?: UpscaleSettings;
  width: number;
  height: number;
}

export interface ParsedMetadata {
  status: MetadataStatus;
  container: ContainerFormat;
  /** Which tool produced the image; only present when `status === 'parsed'`. */
  software?: GenerationSoftware;
  /** Only present when `status === 'parsed'`. */
  params?: GenerationParams;
  /** ComfyUI-format API graph, when the source tool embeds one. */
  comfyNodes?: ComfyNodeGraph;
  /** Original untouched metadata, for anything the normalized form drops. */
  raw?: RawMetadata;
  /** Extra human-readable context (C2PA vendor, decoder error, ...). */
  detail?: string;
}
