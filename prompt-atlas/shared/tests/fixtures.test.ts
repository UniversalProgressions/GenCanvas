import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import {
  buildBatches,
  compareParams,
  diffPromptTags,
  parseImageMetadata,
  splitPromptTags,
} from '../src/index';
import { readFileSync } from 'node:fs';
import {
  IMAGE_EXTENSIONS,
  filesIn,
  loadImage,
  subdirectories,
  summarize,
} from './summarize';

/**
 * Tests over `test-fixtures/` — real files collected from an actual workflow.
 *
 * See `test-fixtures/README.md` for what each folder is meant to contain. Every
 * suite skips when its folder is empty, so the pure-logic suites stay useful
 * before the data lands.
 */
const FIXTURES = path.join(import.meta.dir, '../test-fixtures');
const isImage = (name: string) => IMAGE_EXTENSIONS.test(name);

describe('fixture: batches', () => {
  const batches = subdirectories(path.join(FIXTURES, 'batches'));

  if (batches.length === 0) {
    test.skip('no batch fixtures yet', () => {});
  }

  for (const name of batches) {
    const dir = path.join(FIXTURES, 'batches', name);

    test(`${name}: every image is readable`, async () => {
      const files = filesIn(dir, isImage);
      expect(files.length).toBeGreaterThanOrEqual(3);

      for (const file of files) {
        const metadata = await parseImageMetadata(readFileSync(path.join(dir, file)));
        expect(metadata.status).toBe('parsed');
      }
    });

    test(`${name}: the seeds actually differ`, async () => {
      const images = await Promise.all(
        filesIn(dir, isImage).map((file) => loadImage(path.join(dir, file))),
      );
      const seeds = images.map((image) => image.seed);
      expect(seeds.every((seed) => seed !== undefined)).toBe(true);
      expect(new Set(seeds).size).toBe(seeds.length);
    });

    test(`${name}: parsed shape of every image`, async () => {
      // Records what each image in the batch actually carries, so a change in
      // how the tool writes batch metadata shows up as a reviewable diff.
      const summaries = await Promise.all(
        filesIn(dir, isImage).map(async (file) => ({
          file,
          ...summarize(
            await parseImageMetadata(readFileSync(path.join(dir, file))),
          ),
        })),
      );
      expect(summaries).toMatchSnapshot();
    });

    test(`${name}: forms exactly one node`, async () => {
      const images = await Promise.all(
        filesIn(dir, isImage).map((file) => loadImage(path.join(dir, file))),
      );
      const nodes = buildBatches(images);

      // The whole premise of the atlas: a batch differs by seed and nothing
      // else. If this fails, `nodes` carries a `params-differ` issue naming the
      // parameters that moved, and that is a finding about the tool, not a bug
      // in the fixture.
      if (nodes.length !== 1) {
        const detail = nodes
          .map(
            (node) =>
              `  ${node.images.length} image(s) ${JSON.stringify(node.issues)}`,
          )
          .join('\n');
        throw new Error(
          `expected one node, got ${nodes.length}:\n${detail}`,
        );
      }
    });
  }
});

describe('fixture: prompts', () => {
  const prompts = filesIn(path.join(FIXTURES, 'prompts'), (name) =>
    name.endsWith('.txt'),
  );

  if (prompts.length === 0) {
    test.skip('no prompt fixtures yet', () => {});
  }

  for (const name of prompts) {
    const text = readFileSync(path.join(FIXTURES, 'prompts', name), 'utf8');

    test(`${name}: splitting loses nothing but separators and whitespace`, () => {
      // Commas are separators, so a dropped trailing comma is not a loss. What
      // must survive is every non-separator character, in order.
      const tags = splitPromptTags(text);
      expect(tags.join(',').replace(/[\s,]+/g, '')).toBe(
        text.replace(/[\s,]+/g, ''),
      );
    });

    test(`${name}: no empty or whitespace-only tags`, () => {
      for (const tag of splitPromptTags(text)) {
        expect(tag).toBe(tag.trim());
        expect(tag.length).toBeGreaterThan(0);
      }
    });

    test(`${name}: comparing the prompt with itself finds nothing`, () => {
      expect(diffPromptTags(text, text)).toEqual({ added: [], removed: [] });
    });

    test(`${name}: tag split`, () => {
      expect(splitPromptTags(text)).toMatchSnapshot();
    });
  }
});

describe('fixture: unreadable', () => {
  const files = filesIn(path.join(FIXTURES, 'unreadable'), isImage);

  if (files.length === 0) {
    test.skip('no unreadable fixtures yet', () => {});
  }

  for (const file of files) {
    test(`${file}: yields no generation parameters`, async () => {
      // These are files whose metadata should NOT survive — re-encoded, stripped
      // by a messenger, screenshotted. If one of them parses anyway, that is a
      // finding worth knowing about, so the test is allowed to fail.
      const metadata = await parseImageMetadata(
        readFileSync(path.join(FIXTURES, 'unreadable', file)),
      );
      expect(metadata.status).not.toBe('parsed');
      expect(summarize(metadata)).toMatchSnapshot();
    });
  }
});

describe('fixture: other tools and heavy workflows', () => {
  interface Case {
    label: string;
    filePath: string;
  }

  const cases: Case[] = [];

  for (const tool of subdirectories(path.join(FIXTURES, 'tools'))) {
    const dir = path.join(FIXTURES, 'tools', tool);
    for (const file of filesIn(dir, isImage)) {
      cases.push({ label: `tools/${tool}/${file}`, filePath: path.join(dir, file) });
    }
  }

  for (const dirName of ['heavy', 'unsorted']) {
    const dir = path.join(FIXTURES, dirName);
    for (const file of filesIn(dir, isImage)) {
      cases.push({ label: `${dirName}/${file}`, filePath: path.join(dir, file) });
    }
  }

  if (cases.length === 0) {
    test.skip('no tool/heavy fixtures yet', () => {});
  }

  for (const { label, filePath } of cases) {
    test(`${label}`, async () => {
      const metadata = await parseImageMetadata(readFileSync(filePath));
      expect(summarize(metadata)).toMatchSnapshot();
    });
  }
});

describe('fixture: comparison of two nodes', () => {
  // Nothing to assert without fixtures; this placeholder keeps the suite list
  // visible so it is obvious where cross-batch comparisons will go.
  test.skip('cross-batch comparison', () => {
    expect(typeof compareParams).toBe('function');
  });
});
