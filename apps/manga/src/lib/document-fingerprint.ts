import { hashBytes, type MangaDocument } from '@gencanvas/shared'

/**
 * Stable JSON for fingerprinting: object keys are sorted recursively, arrays keep their order.
 *
 * Two documents with the same values but different construction order must hash the same; otherwise
 * a no-op (or an undo back to the saved state) would look like a change. `undefined` object
 * properties are omitted exactly as `JSON.stringify` would omit them.
 */
export function canonicalJson(value: unknown): string {
    if (value === null) return 'null'
    if (typeof value === 'number') {
        return Number.isFinite(value) ? JSON.stringify(value) : 'null'
    }
    if (typeof value === 'string' || typeof value === 'boolean') {
        return JSON.stringify(value)
    }
    if (typeof value !== 'object') return 'null'
    if (Array.isArray(value)) {
        return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`
    }
    const record = value as Record<string, unknown>
    const entries = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    return `{${entries.join(',')}}`
}

/** SHA-256 of the canonical document, used to skip no-op autosaves. */
export async function fingerprintDocument(document: MangaDocument): Promise<string> {
    const canonical = canonicalJson(document)
    if (!globalThis.crypto?.subtle) {
        // Non-secure contexts have no Web Crypto. Saves must still work; keep the canonical
        // string as the fingerprint rather than failing the whole save path.
        return `json:${canonical}`
    }
    return hashBytes(new TextEncoder().encode(canonical) as Uint8Array<ArrayBuffer>)
}
