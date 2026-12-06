import { hashBytes, type MangaDocument, type MangaPanelLayer } from '@sdtoolbox/shared'
import subsetFont from 'subset-font'
import { getAsset, linkProjectAsset, upsertAsset } from '../db/repository'
import { AssetStore } from '../storage/assets'

const store = new AssetStore()

/** Cache by full-font hash + sorted glyph set; avoids re-subsetting on every autosave. */
const subsets = new Map<string, string>()

/**
 * Add derived woff2 subsets for every custom font layer.
 *
 * The full font stays on the layer (`fontHash`) for editing and future characters; the subset is
 * fitted to the document's current glyphs and is what page/export rendering loads. Subsetting is
 * derived data: if it fails, the full font remains a valid fallback.
 */
export async function attachFontSubsets(projectId: string, document: MangaDocument): Promise<void> {
    const groups = new Map<string, { glyphs: Set<string>; layers: MangaPanelLayer[] }>()
    for (const page of document.pages) {
        for (const panel of page.panels) {
            for (const layer of panel.layers ?? []) {
                if (!layer.fontHash) continue
                const group = groups.get(layer.fontHash) ?? { glyphs: new Set<string>(), layers: [] }
                for (const glyph of layer.text ?? '') group.glyphs.add(glyph)
                group.layers.push(layer)
                groups.set(layer.fontHash, group)
            }
        }
    }

    for (const [fontHash, group] of groups) {
        if (group.glyphs.size === 0) {
            for (const layer of group.layers) layer.fontSubsetHash = undefined
            continue
        }
        const text = [...group.glyphs].sort().join('')
        const key = `${fontHash}:${await hashBytes(new TextEncoder().encode(text))}`
        try {
            let subsetHash = subsets.get(key)
            if (!subsetHash) {
                const asset = getAsset(fontHash)
                if (!asset || !asset.mime.startsWith('font/')) {
                    throw new Error(`font asset ${fontHash} is missing or not a font`)
                }
                const bytes = new Uint8Array(await store.file(fontHash).arrayBuffer())
                const output = new Uint8Array(
                    await subsetFont(Buffer.from(bytes), text, { targetFormat: 'woff2' }),
                )
                subsetHash = await hashBytes(output)
                store.write(subsetHash, output)
                upsertAsset({
                    hash: subsetHash,
                    mime: 'font/woff2',
                    size: output.byteLength,
                    storageKey: store.storageKey(subsetHash),
                })
                linkProjectAsset({
                    projectId,
                    hash: subsetHash,
                    name: `font-subset-${fontHash.slice(0, 8)}.woff2`,
                    size: output.byteLength,
                    mtime: Date.now(),
                })
                subsets.set(key, subsetHash)
            }
            for (const layer of group.layers) layer.fontSubsetHash = subsetHash
        } catch (error) {
            console.warn(`font subset failed for ${fontHash}:`, error)
            for (const layer of group.layers) layer.fontSubsetHash = undefined
        }
    }
}
