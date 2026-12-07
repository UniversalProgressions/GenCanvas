const ALPHABET =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Bytes as base64, by hand.
 *
 * Every alternative is a bet on one environment, and this app runs in two. `btoa` exists in the
 * browser and not in the node-ish one the logic tests run in; `Buffer` is the other way round;
 * `Uint8Array.prototype.toBase64()` is new enough that the app's TypeScript library does not
 * declare it, so it would be a cast and a runtime assumption. Twenty lines and two vectors in a
 * test are cheaper than any of those.
 *
 * It is needed at all because bytes travel as text: the server takes JSON and nothing else, which
 * is what keeps a foreign page from reaching a route that writes files (`docs/platform/api-wiring.md`).
 * `charAt` rather than an index, because the app typechecks with `noUncheckedIndexedAccess` and
 * every index here is in range by construction.
 */
export function toBase64(bytes: Uint8Array): string {
    let encoded = '';

    for (let index = 0; index < bytes.length; index += 3) {
        const a = bytes[index] as number;
        const b = bytes[index + 1];
        const c = bytes[index + 2];

        encoded += ALPHABET.charAt(a >> 2);
        encoded += ALPHABET.charAt(((a & 0b11) << 4) | ((b ?? 0) >> 4));
        encoded +=
            b === undefined
                ? '='
                : ALPHABET.charAt(((b & 0b1111) << 2) | ((c ?? 0) >> 6));
        encoded += c === undefined ? '=' : ALPHABET.charAt(c & 0b111111);
    }

    return encoded;
}
