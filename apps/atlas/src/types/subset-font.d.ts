declare module 'subset-font' {
    export interface SubsetFontOptions {
        targetFormat?: 'woff2' | 'woff' | 'truetype' | 'opentype'
        preserveNameIds?: number[]
        keepFeatures?: string[]
        noHinting?: boolean
    }

    /** HarfBuzz/hb-subset (WASM) subsetter; server-only, returns an ArrayBuffer-like buffer. */
    export default function subsetFont(
        font: Uint8Array,
        text: string,
        options?: SubsetFontOptions,
    ): Promise<Uint8Array>
}
