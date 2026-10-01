/**
 * Prompt diffing at tag granularity.
 *
 * Stable Diffusion prompts are comma-separated tag lists, so `,` is the
 * meaningful unit of change — a word-level diff over the raw string produces
 * noise that no one can read.
 *
 * A tag is compared **as written, weight included**: `(masterpiece:1.2)` and
 * `masterpiece` are different tags, because they mean different things to the
 * sampler. Reordering alone is NOT reported — it does change the result
 * slightly, but flagging it would drown out the changes the user actually made.
 */

export interface TagDiff {
  /** Tags present in `after` that were not in `before`, in order of appearance. */
  added: string[];
  /** Tags present in `before` that are gone from `after`, in order of appearance. */
  removed: string[];
}

export function splitPromptTags(text: string): string[] {
  return text
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

export function diffPromptTags(before: string, after: string): TagDiff {
  const beforeCounts = countTags(splitPromptTags(before));
  const afterCounts = countTags(splitPromptTags(after));

  const added: string[] = [];
  for (const [tag, count] of afterCounts) {
    const alreadyThere = beforeCounts.get(tag) ?? 0;
    for (let index = alreadyThere; index < count; index += 1) added.push(tag);
  }

  const removed: string[] = [];
  for (const [tag, count] of beforeCounts) {
    const stillThere = afterCounts.get(tag) ?? 0;
    for (let index = stillThere; index < count; index += 1) removed.push(tag);
  }

  return { added, removed };
}

export function isTagDiffEmpty(diff: TagDiff): boolean {
  return diff.added.length === 0 && diff.removed.length === 0;
}

/**
 * Multiset of tags. Insertion order is the order of first appearance, which is
 * what makes `added`/`removed` read naturally.
 */
function countTags(tags: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return counts;
}
