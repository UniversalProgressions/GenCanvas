/**
 * Container sniffing.
 *
 * `@enslo/sd-metadata` only understands PNG / JPEG / WebP, and reports anything
 * else as `status: 'invalid'` ("Unknown image format") — indistinguishable from
 * a genuinely corrupt file. We sniff the container ourselves so the UI can say
 * *which* format it refused instead of blaming the user's file.
 */

export type ContainerFormat =
  | 'png'
  | 'jpeg'
  | 'webp'
  | 'avif'
  | 'heic'
  | 'gif'
  | 'bmp'
  | 'tiff'
  | 'unknown';

/** Containers `@enslo/sd-metadata` can actually read metadata from. */
export const READABLE_CONTAINERS = ['png', 'jpeg', 'webp'] as const;

export type ReadableContainer = (typeof READABLE_CONTAINERS)[number];

export function isReadableContainer(
  container: ContainerFormat,
): container is ReadableContainer {
  return (
    container === 'png' || container === 'jpeg' || container === 'webp'
  );
}

/** Detect the image container from its magic bytes. */
export function detectContainer(bytes: Uint8Array): ContainerFormat {
  if (matchesAscii(bytes, 0, '\x89PNG\r\n\x1a\n')) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (matchesAscii(bytes, 0, 'GIF87a') || matchesAscii(bytes, 0, 'GIF89a')) {
    return 'gif';
  }
  if (matchesAscii(bytes, 0, 'BM')) return 'bmp';
  if (matchesAscii(bytes, 0, 'II*\0') || matchesAscii(bytes, 0, 'MM\0*')) {
    return 'tiff';
  }
  if (matchesAscii(bytes, 0, 'RIFF') && matchesAscii(bytes, 8, 'WEBP')) {
    return 'webp';
  }
  // ISO base media file format: AVIF and HEIC are distinguished by their
  // major brand, which sits right after the `ftyp` box type.
  if (matchesAscii(bytes, 4, 'ftyp')) {
    const brand = ascii(bytes, 8, 4);
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (
      brand.startsWith('heic') ||
      brand.startsWith('heix') ||
      brand.startsWith('hevc') ||
      brand === 'mif1' ||
      brand === 'msf1'
    ) {
      return 'heic';
    }
  }
  return 'unknown';
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    const byte = bytes[offset + i];
    if (byte === undefined) return out;
    out += String.fromCharCode(byte);
  }
  return out;
}

function matchesAscii(
  bytes: Uint8Array,
  offset: number,
  expected: string,
): boolean {
  return ascii(bytes, offset, expected.length) === expected;
}
