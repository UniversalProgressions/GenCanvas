import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  type AtlasImage,
  type ParsedMetadata,
  parseImageMetadata,
  splitPromptTags,
} from '../src/index';

/**
 * The comparable essence of a parse: stable, small enough to review in a diff,
 * and broad enough that a regression anywhere shows up.
 */
export function summarize(metadata: ParsedMetadata) {
  const params = metadata.params;
  return {
    status: metadata.status,
    container: metadata.container,
    software: metadata.software,
    detail: metadata.detail,
    size: params ? `${params.width}x${params.height}` : undefined,
    model: params?.model?.name,
    sampler: params?.sampling.sampler,
    scheduler: params?.sampling.scheduler,
    steps: params?.sampling.steps,
    cfg: params?.sampling.cfg,
    seed: params?.sampling.seed,
    // Counts and a short prefix rather than whole prompts: long enough to catch
    // prompt-parsing regressions, short enough to read in a snapshot.
    positiveTags: params ? splitPromptTags(params.prompt).length : undefined,
    negativeTags: params
      ? splitPromptTags(params.negativePrompt).length
      : undefined,
    promptHead: params?.prompt.slice(0, 48),
    comfyNodes: metadata.comfyNodes
      ? Object.keys(metadata.comfyNodes).length
      : undefined,
    hasRaw: metadata.raw !== undefined,
  };
}

/** Parse a file into the shape `buildBatches` consumes. */
export async function loadImage(filePath: string): Promise<AtlasImage> {
  const fileName = path.basename(filePath);
  const metadata = await parseImageMetadata(readFileSync(filePath));
  return {
    id: fileName,
    fileName,
    fileSize: 0,
    lastModified: 0,
    fileHash: fileName,
    objectUrl: '',
    params: metadata.params,
    seed: metadata.params?.sampling.seed,
    metadata,
  };
}

export const IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|avif|heic|heif|gif|bmp|tiff?)$/i;

/** Immediate subdirectories of `dir`, sorted; empty when `dir` is missing. */
export function subdirectories(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/** Files directly inside `dir`, optionally filtered, sorted; empty if missing. */
export function filesIn(dir: string, filter: (name: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => filter(name))
    .sort();
}
