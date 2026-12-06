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

/** Brand sets for the ISO base media file format (AVIF and HEIC). */
const AVIF_BRANDS: ReadonlySet<string> = new Set(['avif', 'avis']);
const HEIF_BRANDS: ReadonlySet<string> = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
]);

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
  if (matchesAscii(bytes, 4, 'ftyp')) return detectIsoBmff(bytes);
  return 'unknown';
}

/**
 * Tell AVIF from HEIC inside an ISO base media file.
 *
 * The major brand alone is not enough: `mif1` is a generic HEIF brand, and
 * encoders that write an AVIF with `mif1` as the major brand keep `avif` in the
 * compatible brands. Reading only the major brand would report such a file as
 * HEIC. AVIF wins when both appear, since it is the more specific claim.
 */
function detectIsoBmff(bytes: Uint8Array): ContainerFormat {
  // `ftyp` box: size(4) type(4) majorBrand(4) minorVersion(4) compatibleBrands(4n)
  const declaredSize = readUint32(bytes, 0);
  // A size of 0 means "to end of file"; so does a size past the buffer, which is
  // what a truncated download looks like.
  const boxEnd = Math.min(
    declaredSize >= 16 ? declaredSize : bytes.length,
    bytes.length,
  );

  const brands: string[] = [ascii(bytes, 8, 4)];
  for (let at = 16; at + 4 <= boxEnd; at += 4) {
    brands.push(ascii(bytes, at, 4));
  }

  if (brands.some((brand) => AVIF_BRANDS.has(brand))) return 'avif';
  if (brands.some((brand) => HEIF_BRANDS.has(brand))) return 'heic';
  return 'unknown';
}

function readUint32(bytes: Uint8Array, offset: number): number {
  const a = bytes[offset] ?? 0;
  const b = bytes[offset + 1] ?? 0;
  const c = bytes[offset + 2] ?? 0;
  const d = bytes[offset + 3] ?? 0;
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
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
