/**
 * Where the bytes behind a hash are, for this session.
 *
 * Keyed by content hash and deliberately not scoped to a project: two paths under one
 * hash hold identical bytes, so it makes no difference which one answers a request. That
 * is what lets `GET /api/asset/<hash>` take no project token — which is in turn what lets
 * a plain `<img src>` use it.
 *
 * Only paths this server has itself read are ever stored, so a request cannot name a
 * path: it can only name a hash we were already told about.
 */
const paths = new Map<string, string>();

/** Record that these bytes live here, so they can be served under this hash. */
export function rememberAsset(hash: string, path: string): void {
    paths.set(hash, path);
}

/** The path for a hash, or undefined when this session has never heard of it. */
export function assetPath(hash: string): string | undefined {
    return paths.get(hash);
}
