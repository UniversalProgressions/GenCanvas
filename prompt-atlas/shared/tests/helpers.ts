import type {
  AtlasImage,
  ContainerFormat,
  GenerationParams,
  MetadataStatus,
  ParsedMetadata,
  SamplingSettings,
} from '../src/index';

/**
 * Builders for the hand-written cases. Tests should read as differences in the
 * values that matter, not as deeply nested object literals.
 */

interface ParamsOptions {
  prompt?: string;
  negativePrompt?: string;
  seed?: number;
  steps?: number;
  cfg?: number;
  sampler?: string;
  model?: string;
  width?: number;
  height?: number;
}

export function makeParams(options: ParamsOptions = {}): GenerationParams {
  const sampling: SamplingSettings = {
    sampler: 'Euler a',
    steps: 20,
    cfg: 7,
    seed: 1,
  };

  // Only fields that were explicitly passed override the defaults, so
  // `makeParams({ seed: undefined })` can express "this image has no seed"
  // instead of silently falling back to 1.
  if ('sampler' in options) sampling.sampler = options.sampler;
  if ('steps' in options) sampling.steps = options.steps;
  if ('cfg' in options) sampling.cfg = options.cfg;
  if ('seed' in options) sampling.seed = options.seed;

  return {
    prompt: options.prompt ?? 'a cat',
    negativePrompt: options.negativePrompt ?? '',
    model: options.model ? { name: options.model } : undefined,
    sampling,
    width: options.width ?? 512,
    height: options.height ?? 768,
  };
}

export function makeMetadata(
  options: {
    status?: MetadataStatus;
    container?: ContainerFormat;
    params?: GenerationParams;
    detail?: string;
  } = {},
): ParsedMetadata {
  const status = options.status ?? 'parsed';
  return {
    status,
    container: options.container ?? 'png',
    params: options.params,
    detail: options.detail,
  };
}

export function makeImage(
  options: {
    id?: string;
    fileName?: string;
    seed?: number;
    params?: GenerationParams;
    status?: MetadataStatus;
    container?: ContainerFormat;
    detail?: string;
  } = {},
): AtlasImage {
  const params = options.params;
  return {
    id: options.id ?? options.fileName ?? 'image',
    fileName: options.fileName ?? 'image.png',
    fileSize: 1024,
    lastModified: 0,
    fileHash: options.fileName ?? 'image',
    objectUrl: '',
    params,
    seed: options.seed ?? params?.sampling.seed,
    metadata: makeMetadata({
      status: options.status,
      container: options.container,
      params,
      detail: options.detail,
    }),
  };
}

/** An image that carries no readable parameters, for a given reason. */
export function makeUnparsedImage(
  status: MetadataStatus,
  options: { id?: string; container?: ContainerFormat; detail?: string } = {},
): AtlasImage {
  const id = options.id ?? `unparsed-${status}`;
  return makeImage({
    id,
    fileName: `${id}.png`,
    status,
    container: options.container,
    detail: options.detail,
  });
}
