/// <reference types="node" />
import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseImageMetadata } from '../../src/domain';
import { summarize } from './summarize';

/**
 * End-to-end regression net over the samples vendored with `@enslo/sd-metadata`.
 *
 * 95 real images across 18+ tools and all three containers. The expectations are
 * snapshots rather than hand-written values: the point is that any change in
 * parsing shows up as a reviewable diff, not that I guessed every field right.
 */
const SAMPLES_DIR = fileURLToPath(
  new URL('../../../../repos/sd-metadata/samples', import.meta.url),
);

const SAMPLE_DIRS = ['png', 'jpg', 'webp', 'c2pa/png'];

function sampleFiles(): string[] {
  if (!existsSync(SAMPLES_DIR)) return [];
  const files: string[] = [];
  for (const dir of SAMPLE_DIRS) {
    const full = path.join(SAMPLES_DIR, dir);
    if (!existsSync(full)) continue;
    for (const name of readdirSync(full).sort()) {
      files.push(`${dir}/${name}`);
    }
  }
  return files;
}

const files = sampleFiles();

describe('vendored samples', () => {
  if (files.length === 0) {
    test.skip('samples are vendored at repos/sd-metadata/samples', () => {});
    return;
  }

  test(`found ${files.length} sample files`, () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    test(file, async () => {
      const metadata = await parseImageMetadata(
        readFileSync(path.join(SAMPLES_DIR, file)),
      );
      expect(summarize(metadata)).toMatchSnapshot();
    });
  }
});
