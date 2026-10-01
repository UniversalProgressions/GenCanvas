/**
 * Content identity for a dropped file.
 *
 * Content-based rather than name/timestamp-based on purpose. A file keeps its
 * bytes across renames and re-downloads but not its mtime, and the same image
 * dropped twice in one drop can carry two different `lastModified` values. The
 * caller has already read the bytes for parsing, so hashing them is nearly free.
 *
 * Two independent 32-bit hashes (FNV-1a and djb2) are combined with the byte
 * length to make accidental collisions implausible at this scale.
 */
export function hashBytes(bytes: Uint8Array): string {
  let fnv = 0x811c9dc5;
  let djb = 5381;

  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index] as number;
    fnv = Math.imul(fnv ^ byte, 0x01000193);
    djb = (Math.imul(djb, 33) + byte) | 0;
  }

  return `${bytes.length.toString(36)}-${(fnv >>> 0).toString(36)}-${(djb >>> 0).toString(36)}`;
}
