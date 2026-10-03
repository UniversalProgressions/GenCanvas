/**
 * Where a written image goes, and what it is called there.
 *
 * Two facts about a project folder that both sides of the format need and neither owns:
 *
 * - **`assets/`** is the subfolder every collected image lives in, and — see `save`'s removal list —
 *   the only one pruning may touch. It is a constant here rather than in the writer because deleting
 *   files is the one thing a save does that cannot be undone, so the check that keeps a removal
 *   inside it has to use the same string the writes do;
 * - **the stored name** is `<original>-<first 8 hex><ext>`, which is readable in a folder a person
 *   may open, and unique enough for its purpose: two different files would have to share a name *and*
 *   a hash prefix. The full hash is in the project file either way, and `path` — not the name — is
 *   what a record is keyed by.
 *
 * Which folder gets written, and whether a write happens at all, is the writer's business: this
 * module is the naming rule and nothing else, so it can be the same rule on a server that has a
 * filesystem and in a browser that has a folder handle.
 */

/** The subfolder a project's images live in, relative to the project's own folder. */
export const ASSETS_DIR = 'assets';

/** `render-0001.png` and `71c480df…` → `render-0001-71c480df.png`. */
export function storedName(fileName: string, hash: string): string {
  const extension = extensionOf(fileName);
  const stem = fileName.slice(0, fileName.length - extension.length);

  return `${stem}-${hash.slice(0, 8)}${extension}`;
}

/**
 * The last `.something` of a name, or an empty string.
 *
 * Written out rather than taken from `node:path`: this package is compiled for the browser too, and
 * what is wanted here is a **string** rule rather than a path rule — by the time a name reaches this
 * module it is a basename, because every caller has already made it one. The leading-dot case is
 * spelled out because a name that is *only* an extension (`.gitignore`) has none, which is what
 * `node:path` says and the surprising thing to get wrong.
 */
function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');

  return dot <= 0 ? '' : fileName.slice(dot);
}
