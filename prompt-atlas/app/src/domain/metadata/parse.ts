import { read as readMetadata } from '@enslo/sd-metadata';
import type {
  ComfyNodeGraph,
  GenerationMetadata,
  ParseResult,
} from '@enslo/sd-metadata';
import type { ContainerFormat } from './container';
import { detectContainer, isReadableContainer } from './container';
import type { GenerationParams, ParsedMetadata } from './types';

/**
 * Read generation metadata out of an image.
 *
 * Uses the synchronous `read()` entry point. The stealth fallback (recovering
 * PNGInfo from pixel LSBs) only exists on the library's unreleased `main`
 * branch — the published 3.3.0 we depend on has no `parse()`. Once that ships,
 * this is the place to add "chunk read produced nothing → await parse()".
 *
 * Never throws — every failure mode is reported as a `MetadataStatus`.
 */
export async function parseImageMetadata(
  input: Uint8Array | ArrayBuffer,
): Promise<ParsedMetadata> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const container = detectContainer(bytes);

  if (container === 'unknown') {
    // Not a container we recognise at all — a text file renamed to .png, a
    // truncated download. That is corruption, not an unsupported format.
    return { status: 'corrupt', container, detail: 'Unrecognized image container' };
  }

  if (!isReadableContainer(container)) {
    // A real image format, just not one sd-metadata can read (AVIF, HEIC, ...).
    return { status: 'unsupported', container };
  }

  let result: ParseResult;
  try {
    result = readMetadata(bytes);
  } catch (error) {
    return { status: 'corrupt', container, detail: errorMessage(error) };
  }

  return toParsedMetadata(result, container);
}

function toParsedMetadata(
  result: ParseResult,
  container: ContainerFormat,
): ParsedMetadata {
  switch (result.status) {
    case 'success':
      return {
        status: 'parsed',
        container,
        software: result.metadata.software,
        params: toParams(result.metadata),
        comfyNodes: comfyNodes(result.metadata),
        raw: result.raw,
      };
    case 'c2pa':
      return {
        status: 'provenance-only',
        container,
        detail: result.c2pa.vendor,
      };
    case 'empty':
      return { status: 'no-metadata', container };
    case 'unrecognized':
      return {
        status: 'unrecognized',
        container,
        raw: result.raw,
      };
    case 'invalid':
      // We already rejected containers sd-metadata cannot sniff, so reaching
      // here means the file really is malformed.
      return { status: 'corrupt', container, detail: result.message };
  }
}

function toParams(metadata: GenerationMetadata): GenerationParams {
  return {
    prompt: metadata.prompt,
    negativePrompt: metadata.negativePrompt,
    model: metadata.model,
    sampling: metadata.sampling ?? {},
    hires: metadata.hires,
    upscale: metadata.upscale,
    width: metadata.width,
    height: metadata.height,
  };
}

/**
 * Pull the ComfyUI-format graph out of the metadata union.
 *
 * `nodes` is required for ComfyUI/TensorArt/Stability Matrix and optional for
 * SwarmUI (PNG only), hence the `in` check rather than a `software` switch.
 */
function comfyNodes(metadata: GenerationMetadata): ComfyNodeGraph | undefined {
  return 'nodes' in metadata ? metadata.nodes : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
