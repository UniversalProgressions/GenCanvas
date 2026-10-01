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

const OPENERS: ReadonlySet<string> = new Set(['(', '[', '{']);
const CLOSERS: ReadonlySet<string> = new Set([')', ']', '}']);

/**
 * Split a prompt into tags on commas, ignoring commas that sit inside brackets.
 *
 * `(masterpiece, best quality:1.2)` is one weighted group, not two tags. A real
 * sample prompt — `(pixel art, dithering, pixelate, …)` — is what exposed the
 * naive comma split as wrong, so grouping is tracked rather than assumed away.
 */
export function splitPromptTags(text: string): string[] {
  // A stray `(` would otherwise swallow every following comma into one tag, so
  // bracket tracking only kicks in when the brackets actually balance.
  const trackGroups = hasBalancedBrackets(text);

  const tags: string[] = [];
  let current = '';
  let depth = 0;
  let escaped = false;

  for (const char of text) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      current += char;
      continue;
    }

    if (trackGroups) {
      if (OPENERS.has(char)) depth += 1;
      else if (CLOSERS.has(char)) depth -= 1;
      else if (char === ',' && depth > 0) {
        current += char;
        continue;
      }
    }

    if (char === ',') {
      pushTag(tags, current);
      current = '';
      continue;
    }

    current += char;
  }

  pushTag(tags, current);
  return tags;
}

function pushTag(tags: string[], raw: string): void {
  const tag = raw.trim();
  if (tag.length > 0) tags.push(tag);
}

function hasBalancedBrackets(text: string): boolean {
  let depth = 0;
  let escaped = false;
  for (const char of text) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (OPENERS.has(char)) depth += 1;
    else if (CLOSERS.has(char)) depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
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
