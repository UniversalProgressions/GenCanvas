import { describe, expect, test } from 'bun:test';
import { hashBytes } from '../src/index';

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (value: string) => new TextEncoder().encode(value);

describe('hashBytes', () => {
  test('matches the published vectors', async () => {
    // Checked against `printf 'abc' | sha256sum`, not against our own output: if
    // this ever disagrees with a standard tool, every saved asset's identity is
    // wrong, in a way that only shows up when a project is opened again.
    expect(await hashBytes(text('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(await hashBytes(text(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(await hashBytes(text('abcdefghijklmnopqrstuvwxyz'))).toBe(
      '71c480df93d6ae2f1efad1447c66c9525e316218cf51fc8d9ed832f2daf18b73',
    );
  });

  test('agrees with the platform hasher', async () => {
    // The reason SHA-256 was chosen: the browser's Web Crypto and Bun's own
    // implementation produce the same value, so hashing wherever the bytes happen
    // to be cannot split an asset's identity in two.
    const payload = bytes(1, 2, 3, 4, 250);
    expect(await hashBytes(payload)).toBe(
      new Bun.CryptoHasher('sha256').update(payload).digest('hex'),
    );
  });

  test('is 64 lowercase hex characters', async () => {
    expect(await hashBytes(bytes(1, 2, 3, 4))).toMatch(/^[0-9a-f]{64}$/);
  });

  test('is stable for the same content', async () => {
    const content = bytes(1, 2, 3, 4);
    expect(await hashBytes(content)).toBe(await hashBytes(bytes(1, 2, 3, 4)));
  });

  test('differs when content differs', async () => {
    expect(await hashBytes(bytes(1, 2, 3))).not.toBe(
      await hashBytes(bytes(1, 2, 4)),
    );
  });

  test('differs when the trailing bytes differ, not just the length', async () => {
    // Two files of equal size are the interesting case for a duplicate check.
    expect(await hashBytes(bytes(1, 2, 3, 4))).not.toBe(
      await hashBytes(bytes(1, 2, 3, 5)),
    );
  });

  test('differs when only the length differs', async () => {
    expect(await hashBytes(bytes(1, 2, 3))).not.toBe(
      await hashBytes(bytes(1, 2, 3, 0)),
    );
  });

  test('handles empty input', async () => {
    expect(await hashBytes(bytes())).toBe(await hashBytes(new Uint8Array([])));
  });
});
