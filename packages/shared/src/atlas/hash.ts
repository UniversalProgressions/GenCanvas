/**
 * Content identity for an image: its SHA-256, as lowercase hex.
 *
 * Content-based rather than name/timestamp-based on purpose. A file keeps its
 * bytes across renames and re-downloads but not its mtime, and the same image
 * dropped twice in one drop can carry two different `lastModified` values.
 *
 * SHA-256 because **both sides of this codebase have it natively** — the browser's
 * Web Crypto and Bun's — so one implementation runs everywhere and the two cannot
 * disagree about what a file is. A hand-rolled hash cannot promise that, and the
 * disagreement is not academic: it silently breaks "have I already got this file?"
 * across sessions. That it is also a standard anyone can check with `sha256sum` is
 * the second reason, and speed was not among them (see the persistence notes).
 *
 * This is the *durable* identity — what a saved project stores, and what the asset
 * filename is built from — so it is deliberately not something invented here.
 *
 * Async because `crypto.subtle.digest` is. Bun's native hasher is synchronous and
 * about 20% faster, but a single implementation is worth more than that.
 *
 * The parameter is `Uint8Array<ArrayBuffer>` rather than a bare `Uint8Array` on
 * purpose: a view over a `SharedArrayBuffer` cannot be hashed by Web Crypto, so the
 * type says so instead of leaving it to a runtime error.
 */
export async function hashBytes(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    // A browser only exposes Web Crypto in a secure context, and without it the
    // failure would otherwise surface as `undefined is not an object`.
    throw new Error(
      'SHA-256 needs Web Crypto, which a browser only exposes in a secure context (https, or localhost).',
    );
  }

  const digest = await subtle.digest('SHA-256', bytes);

  let hex = '';
  for (const byte of new Uint8Array(digest)) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}
