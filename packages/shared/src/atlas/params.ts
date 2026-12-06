import type { GenerationParams } from '../metadata/types';
import type { ParamDifference } from './types';

/**
 * Parameters that are *expected* to differ between images of the same batch.
 *
 * Two images that agree on everything except these keys were produced by one
 * generation run, so they belong to the same node.
 */
export const VOLATILE_PARAM_KEYS: ReadonlySet<string> = new Set([
  'sampling.seed',
]);

export interface FlatParam {
  key: string;
  label: string;
  /** `undefined` when the parameter is absent — see `flattenParams` below. */
  value?: string | undefined;
}

/**
 * Flatten parameters into a stable, comparable key/value list.
 *
 * Absent values are reported as `undefined` rather than being skipped, so a
 * parameter that is missing on one side shows up as a difference.
 *
 * That includes a whole absent section: `sampling` is required by this package's
 * `GenerationParams` and optional in the library that produces it, so a params
 * object which never passed through `parse.ts` can have none — and this function is
 * called during the inspector's render, where a throw takes every section below it
 * out of the panel rather than being caught anywhere.
 */
export function flattenParams(params: GenerationParams | undefined): FlatParam[] {
  if (!params) return [];

  const flat: FlatParam[] = [];
  const push = (key: string, label: string, value: unknown) => {
    flat.push({ key, label, value: formatValue(value) });
  };

  push('prompt', 'Prompt', params.prompt || undefined);
  push('negativePrompt', 'Negative prompt', params.negativePrompt || undefined);
  push('model.name', 'Model', params.model?.name);
  push('model.hash', 'Model hash', params.model?.hash);
  push('model.vae', 'VAE', params.model?.vae);
  push('sampling.sampler', 'Sampler', params.sampling?.sampler);
  push('sampling.scheduler', 'Schedule type', params.sampling?.scheduler);
  push('sampling.steps', 'Steps', params.sampling?.steps);
  push('sampling.cfg', 'CFG scale', params.sampling?.cfg);
  push('sampling.seed', 'Seed', params.sampling?.seed);
  push('sampling.clipSkip', 'Clip skip', params.sampling?.clipSkip);
  push('sampling.denoise', 'Denoise', params.sampling?.denoise);
  push('hires.scale', 'Hires upscale', params.hires?.scale);
  push('hires.upscaler', 'Hires upscaler', params.hires?.upscaler);
  push('hires.steps', 'Hires steps', params.hires?.steps);
  push('hires.denoise', 'Denoising strength', params.hires?.denoise);
  push('upscale.upscaler', 'Upscaler', params.upscale?.upscaler);
  push('upscale.scale', 'Upscale', params.upscale?.scale);
  push(
    'size',
    'Size',
    params.width && params.height ? `${params.width}x${params.height}` : undefined,
  );

  return flat;
}

/**
 * Identity of a generation run: everything except the volatile keys.
 *
 * Two images share a fingerprint exactly when they should share a node.
 */
export function paramsFingerprint(params: GenerationParams | undefined): string {
  if (!params) return '';
  return flattenParams(params)
    .filter((param) => !VOLATILE_PARAM_KEYS.has(param.key))
    .map((param) => `${param.key}\u0000${param.value ?? ''}`)
    .join('\u0001');
}

/**
 * Compare two parameter sets.
 *
 * By default volatile keys (seeds) are ignored, because a seed difference is
 * what *defines* a batch. Pass `includeVolatile` when diffing two different
 * nodes — on an edge, a seed change is exactly the kind of thing worth seeing.
 */
export function diffParams(
  before: GenerationParams | undefined,
  after: GenerationParams | undefined,
  options?: { includeVolatile?: boolean },
): ParamDifference[] {
  const includeVolatile = options?.includeVolatile ?? false;

  const left = new Map(flattenParams(before).map((param) => [param.key, param]));
  const right = new Map(flattenParams(after).map((param) => [param.key, param]));

  const keys = [...new Set([...left.keys(), ...right.keys()])].sort();

  const differences: ParamDifference[] = [];
  for (const key of keys) {
    if (!includeVolatile && VOLATILE_PARAM_KEYS.has(key)) continue;
    const from = left.get(key);
    const to = right.get(key);
    if (from?.value === to?.value) continue;
    differences.push({
      key,
      label: from?.label ?? to?.label ?? key,
      before: from?.value,
      after: to?.value,
    });
  }
  return differences;
}

function formatValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value === '' ? undefined : value;
  return String(value);
}
