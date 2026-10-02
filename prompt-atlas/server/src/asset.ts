import { assetPath } from "./registry";

export type AssetLookup =
    | { ok: true; file: Blob; path: string }
    | { ok: false; code: "ASSET_UNKNOWN" | "ASSET_MISSING" };

/**
 * The bytes behind a hash, or why there are none.
 *
 * The two refusals are kept apart on purpose. A hash this session has never been told
 * about is a wiring mistake, while one whose file has since gone is something the user
 * did — and only the second is worth telling them about.
 */
export async function findAsset(hash: string): Promise<AssetLookup> {
    const path = assetPath(hash);
    if (path === undefined) return { ok: false, code: "ASSET_UNKNOWN" };

    const file = Bun.file(path);
    if (!(await file.exists())) return { ok: false, code: "ASSET_MISSING" };

    return { ok: true, file, path };
}
