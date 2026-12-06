/**
 * Tag text normalization, shared by the importer, annotation save and search.
 *
 * Danbooru/e621 canonical tags are lowercase, underscore-separated, NFKC. The same rule is applied
 * to aliases so a lookup is a plain string comparison.
 */
export function normalizeTag(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
}

export function normalizeTags(values: readonly string[]): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const tag = normalizeTag(value)
    if (tag.length === 0 || seen.has(tag)) continue
    seen.add(tag)
    result.push(tag)
  }
  return result
}

/** Escape a user term for a SQLite `LIKE ... ESCAPE '\'`. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`)
}
