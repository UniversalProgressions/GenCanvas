import { describe, expect, test } from 'vitest';
import { detectContainer, isReadableContainer } from '../../src/domain';

const bytes = (...values: number[]): Uint8Array => new Uint8Array(values);
const ascii = (text: string): Uint8Array =>
  new Uint8Array([...text].map((char) => char.charCodeAt(0)));
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0);
const RIFF = ascii('RIFF');
const WEBP = concat(RIFF, bytes(0, 0, 0, 0), ascii('WEBP'));

/** An `ftyp` box with the given major brand and no compatible brands. */
const ftyp = (brand: string) =>
  concat(bytes(0, 0, 0, 16), ascii('ftyp'), ascii(brand), bytes(0, 0, 0, 0));

/** An `ftyp` box whose real format is declared as a compatible brand. */
const ftypWithCompatible = (major: string, ...compatible: string[]) => {
  const boxSize = 16 + compatible.length * 4;
  return concat(
    bytes(0, 0, 0, boxSize),
    ascii('ftyp'),
    ascii(major),
    bytes(0, 0, 0, 0),
    ...compatible.map((brand) => ascii(brand)),
  );
};

describe('detectContainer', () => {
  test('recognises the containers the parser can read', () => {
    expect(detectContainer(PNG)).toBe('png');
    expect(detectContainer(JPEG)).toBe('jpeg');
    expect(detectContainer(WEBP)).toBe('webp');
  });

  test('recognises containers the parser cannot read', () => {
    // These must not be mistaken for corrupt files: the file is fine, we simply
    // have no parser for it.
    expect(detectContainer(ftyp('avif'))).toBe('avif');
    expect(detectContainer(ftyp('avis'))).toBe('avif');
    expect(detectContainer(ftyp('heic'))).toBe('heic');
    expect(detectContainer(ftyp('heix'))).toBe('heic');
    expect(detectContainer(ftyp('hevc'))).toBe('heic');
    expect(detectContainer(ascii('GIF87a'))).toBe('gif');
    expect(detectContainer(ascii('GIF89a'))).toBe('gif');
    expect(detectContainer(concat(ascii('BM'), bytes(0, 0)))).toBe('bmp');
    expect(detectContainer(bytes(0x49, 0x49, 0x2a, 0x00))).toBe('tiff');
    expect(detectContainer(bytes(0x4d, 0x4d, 0x00, 0x2a))).toBe('tiff');
  });

  test('reads the compatible brands, not just the major brand', () => {
    // `mif1` is a generic HEIF brand, and encoders that write an AVIF with it as
    // the major brand declare `avif` as a compatible brand. Going by the major
    // brand alone would call this file HEIC.
    expect(detectContainer(ftypWithCompatible('mif1', 'mif1', 'avif'))).toBe(
      'avif',
    );
    expect(detectContainer(ftypWithCompatible('mif1', 'mif1', 'heic'))).toBe(
      'heic',
    );
    // A bare `mif1` is a HEIF brand on its own.
    expect(detectContainer(ftyp('mif1'))).toBe('heic');
    // Neither brand is one we know.
    expect(detectContainer(ftypWithCompatible('zzzz', 'miaf'))).toBe('unknown');
  });

  test('an unknown major brand is still classified by its compatible brands', () => {
    expect(detectContainer(ftypWithCompatible('zzzz', 'avif'))).toBe('avif');
  });

  test('a box size that lies does not run past the buffer', () => {
    // The declared size says 4096 bytes; only 20 were downloaded.
    const truncated = concat(
      bytes(0, 0, 0x10, 0x00),
      ascii('ftyp'),
      ascii('mif1'),
      bytes(0, 0, 0, 0),
      ascii('avif'),
    );
    expect(detectContainer(truncated)).toBe('avif');
  });

  test('reports unknown for anything else', () => {
    expect(detectContainer(bytes(1, 2, 3, 4))).toBe('unknown');
    expect(detectContainer(bytes())).toBe('unknown');
    expect(detectContainer(ascii('not an image'))).toBe('unknown');
  });

  test('does not throw on truncated headers', () => {
    expect(detectContainer(bytes(0x89, 0x50, 0x4e))).toBe('unknown');
    expect(detectContainer(bytes(0xff, 0xd8))).toBe('unknown');
    expect(detectContainer(RIFF)).toBe('unknown');
    // `ftyp` reached, but the brand bytes were never downloaded.
    expect(detectContainer(concat(bytes(0, 0, 0, 16), ascii('ftyp')))).toBe(
      'unknown',
    );
  });

  test('a RIFF container that is not WebP is unknown', () => {
    expect(detectContainer(concat(RIFF, bytes(0, 0, 0, 0), ascii('WAVE')))).toBe(
      'unknown',
    );
  });
});

describe('isReadableContainer', () => {
  test('accepts exactly what the metadata library can parse', () => {
    expect(isReadableContainer('png')).toBe(true);
    expect(isReadableContainer('jpeg')).toBe(true);
    expect(isReadableContainer('webp')).toBe(true);
  });

  test('rejects real-but-unsupported containers', () => {
    for (const container of [
      'avif',
      'heic',
      'gif',
      'bmp',
      'tiff',
      'unknown',
    ] as const) {
      expect(isReadableContainer(container)).toBe(false);
    }
  });
});
