import type { MetadataStatus } from '../metadata/types';
import { diffParams, paramsFingerprint } from './params';
import type { AtlasBatch, AtlasImage, AtlasIssue } from './types';

/**
 * Split a drop into nodes.
 *
 * Images that agree on every non-volatile parameter become one node. Anything
 * that cannot be verified — images with no readable parameters — still becomes
 * a node, but carries an `unverified-batch` issue so the user knows the grouping
 * is a guess rather than a checked fact.
 */
export function buildBatches(images: AtlasImage[]): AtlasBatch[] {
  const parsed = images.filter((image) => image.params !== undefined);
  const unparsed = images.filter((image) => image.params === undefined);

  const batches = groupParsed(parsed);
  reportSplits(batches);
  batches.push(...groupUnparsed(unparsed));

  return batches;
}

/** One bucket per distinct non-volatile parameter set. */
function groupParsed(images: AtlasImage[]): AtlasBatch[] {
  const buckets = new Map<string, AtlasImage[]>();
  for (const image of images) {
    const key = paramsFingerprint(image.params);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(image);
    else buckets.set(key, [image]);
  }

  return [...buckets.values()].map((bucket) => ({
    id: createId('batch'),
    software: bucket[0]?.metadata.software,
    params: bucket[0]?.params,
    images: sortBySeed(bucket),
    issues: [],
  }));
}

/**
 * Explain why a single drop produced more than one node.
 *
 * Differences are measured against the biggest group, which is the one the user
 * most likely considers "the batch they meant".
 */
function reportSplits(batches: AtlasBatch[]): void {
  if (batches.length < 2) return;

  const reference = batches.reduce((largest, batch) =>
    batch.images.length > largest.images.length ? batch : largest,
  );

  for (const batch of batches) {
    if (batch === reference) continue;
    batch.issues.push({
      code: 'params-differ',
      differences: diffParams(reference.params, batch.params),
    });
  }
}

/** Images without parameters, bucketed by why we could not read them. */
function groupUnparsed(images: AtlasImage[]): AtlasBatch[] {
  const buckets = new Map<MetadataStatus, AtlasImage[]>();
  for (const image of images) {
    const status = image.metadata.status;
    const bucket = buckets.get(status);
    if (bucket) bucket.push(image);
    else buckets.set(status, [image]);
  }

  return [...buckets.entries()].map(([status, bucket]) => ({
    id: createId('batch'),
    software: undefined,
    params: undefined,
    images: sortBySeed(bucket),
    issues: unparsedIssues(status, bucket),
  }));
}

function unparsedIssues(
  status: MetadataStatus,
  bucket: AtlasImage[],
): AtlasIssue[] {
  const first = bucket[0];
  const issues: AtlasIssue[] = [];

  switch (status) {
    case 'unsupported':
      issues.push({
        code: 'unsupported-format',
        container: first?.metadata.container ?? 'unknown',
      });
      break;
    case 'provenance-only':
      issues.push({ code: 'provenance-only', detail: first?.metadata.detail });
      break;
    case 'unrecognized':
      issues.push({ code: 'unrecognized-metadata' });
      break;
    case 'corrupt':
      issues.push({ code: 'corrupt', detail: first?.metadata.detail });
      break;
    default:
      issues.push({ code: 'no-metadata' });
  }

  // With no parameters to compare, "these are one batch" is an assumption.
  if (bucket.length > 1) issues.push({ code: 'unverified-batch' });

  return issues;
}

/** Oldest seed first; images without a seed sink to the end. */
function sortBySeed(images: AtlasImage[]): AtlasImage[] {
  return [...images].sort((a, b) => {
    if (a.seed === undefined && b.seed === undefined) return 0;
    if (a.seed === undefined) return 1;
    if (b.seed === undefined) return -1;
    return a.seed - b.seed;
  });
}

let counter = 0;

export function createId(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`;
}
