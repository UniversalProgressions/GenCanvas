import type { MangaPanel, MangaPanelLayer } from '@sdtoolbox/shared'

const loaded = new Map<string, Promise<void>>()
const failed = new Set<string>()

/** Font family to put in canvas/Fabric styles. The subset wins when it exists. */
export function fontFamilyForLayer(layer: MangaPanelLayer, preferSubset = true): string {
    const hash = preferSubset ? (layer.fontSubsetHash ?? layer.fontHash) : layer.fontHash
    if (hash) {
        const family = `sdtoolbox-font-${hash}`
        if (!failed.has(family)) return family
    }
    return layer.fontFamily ?? 'sans-serif'
}

/**
 * Load a custom font with the FontFace API.
 *
 * `preferSubset` is true for page/export rendering (the server supplies a glyph-complete woff2)
 * and false for the Studio, which needs the full font so newly typed characters exist.
 */
export async function ensureLayerFont(
    layer: MangaPanelLayer,
    assetUrl: (hash: string) => string,
    preferSubset = true,
): Promise<string> {
    const hash = preferSubset ? (layer.fontSubsetHash ?? layer.fontHash) : layer.fontHash
    if (!hash) return layer.fontFamily ?? 'sans-serif'
    const family = `sdtoolbox-font-${hash}`
    let pending = loaded.get(family)
    if (!pending) {
        pending = (async () => {
            const face = new FontFace(family, `url("${assetUrl(hash)}")`)
            await face.load()
            document.fonts.add(face)
        })()
        loaded.set(family, pending)
    }
    try {
        await pending
        failed.delete(family)
        return family
    } catch {
        loaded.delete(family)
        failed.add(family)
        return layer.fontFamily ?? 'sans-serif'
    }
}

export async function ensurePanelFonts(
    panel: MangaPanel,
    assetUrl: (hash: string) => string,
    preferSubset = true,
): Promise<void> {
    await Promise.all(
        (panel.layers ?? []).map((layer) =>
            layer.fontHash ? ensureLayerFont(layer, assetUrl, preferSubset) : Promise.resolve(''),
        ),
    )
}
