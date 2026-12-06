import type { GenerationParams } from '../metadata/types';
import { diffParams } from './params';
import { diffPromptTags, isTagDiffEmpty, type TagDiff } from './prompt';
import type { ParamDifference } from './types';

/**
 * How two nodes differ.
 *
 * Not comparable and identical are distinct outcomes: a node carrying no
 * metadata (an AVIF, a screenshot) has nothing to compare, which is a different
 * story from "you changed nothing".
 */
export type ParamsComparison =
  | { comparable: false; reason: 'missing-params' }
  | {
      comparable: true;
      identical: boolean;
      /** Scalar changes, prompts excluded — they get a tag diff instead. */
      scalars: ParamDifference[];
      prompt: TagDiff;
      negativePrompt: TagDiff;
    };

/** Handled as tag diffs, so they are kept out of `scalars`. */
const PROMPT_KEYS: ReadonlySet<string> = new Set(['prompt', 'negativePrompt']);

/**
 * Compare two generation runs.
 *
 * Unlike `diffParams` (which ignores seeds because a seed difference is what
 * *defines* a batch), this includes every parameter: on an edge, a seed change
 * is exactly the kind of thing worth seeing.
 */
export function compareParams(
  before: GenerationParams | undefined,
  after: GenerationParams | undefined,
): ParamsComparison {
  if (!before || !after) {
    return { comparable: false, reason: 'missing-params' };
  }

  const scalars = diffParams(before, after, { includeVolatile: true }).filter(
    (difference) => !PROMPT_KEYS.has(difference.key),
  );
  const prompt = diffPromptTags(before.prompt, after.prompt);
  const negativePrompt = diffPromptTags(
    before.negativePrompt,
    after.negativePrompt,
  );

  return {
    comparable: true,
    identical:
      scalars.length === 0 &&
      isTagDiffEmpty(prompt) &&
      isTagDiffEmpty(negativePrompt),
    scalars,
    prompt,
    negativePrompt,
  };
}
