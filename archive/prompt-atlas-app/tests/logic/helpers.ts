import type {
  AtlasImage,
  ContainerFormat,
  GenerationParams,
  MetadataStatus,
  ParsedMetadata,
  SamplingSettings,
} from '../../src/domain';

/**
 * Builders for the hand-written cases. Tests should read as differences in the
 * values that matter, not as deeply nested object literals.
 *
 * Their options are `?: T | undefined` throughout, because these builders forward what
 * they are given — and in `makeParams` the difference between an absent key and an
 * explicitly undefined one is the entire point (see below).
 */

interface ParamsOptions {
  prompt?: string | undefined;
  negativePrompt?: string | undefined;
  seed?: number | undefined;
  steps?: number | undefined;
  cfg?: number | undefined;
  sampler?: string | undefined;
  model?: string | undefined;
  width?: number | undefined;
  height?: number | undefined;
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
  // instead of silently falling back to 1. Under `exactOptionalPropertyTypes` an
  // absent key is what "absent" *is*, so an explicitly undefined value removes the
  // key rather than being written as undefined.
  if ('sampler' in options) assign(sampling, 'sampler', options.sampler);
  if ('steps' in options) assign(sampling, 'steps', options.steps);
  if ('cfg' in options) assign(sampling, 'cfg', options.cfg);
  if ('seed' in options) assign(sampling, 'seed', options.seed);

  return {
    prompt: options.prompt ?? 'a cat',
    negativePrompt: options.negativePrompt ?? '',
    model: options.model ? { name: options.model } : undefined,
    sampling,
    width: options.width ?? 512,
    height: options.height ?? 768,
  };
}

/** Set one field, or drop the key entirely when the value is explicitly undefined. */
function assign<K extends keyof SamplingSettings>(
  target: SamplingSettings,
  key: K,
  value: SamplingSettings[K] | undefined,
): void {
  if (value === undefined) delete target[key];
  else target[key] = value;
}

export function makeMetadata(
  options: {
    status?: MetadataStatus | undefined;
    container?: ContainerFormat | undefined;
    params?: GenerationParams | undefined;
    detail?: string | undefined;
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
    id?: string | undefined;
    fileName?: string | undefined;
    seed?: number | undefined;
    params?: GenerationParams | undefined;
    status?: MetadataStatus | undefined;
    container?: ContainerFormat | undefined;
    detail?: string | undefined;
  } = {},
): AtlasImage {
  const params = options.params;
  const name = options.fileName ?? 'image.png';
  return {
    id: options.id ?? options.fileName ?? 'image',
    asset: { hash: options.fileName ?? 'image', name, size: 1024 },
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
