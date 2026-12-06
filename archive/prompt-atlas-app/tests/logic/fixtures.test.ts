/// <reference types="node" />
import { describe, expect, test } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildBatches,
  compareParams,
  diffPromptTags,
  isTagDiffEmpty,
  parseImageMetadata,
  splitPromptTags,
  type TagDiff,
} from '../../src/domain';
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
const FIXTURES = fileURLToPath(
  new URL('../../test-fixtures', import.meta.url),
);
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
  /** One representative image per folder of real data. */
  function representatives(): { label: string; filePath: string }[] {
    const found: { label: string; filePath: string }[] = [];

    for (const name of subdirectories(path.join(FIXTURES, 'batches'))) {
      const dir = path.join(FIXTURES, 'batches', name);
      const first = filesIn(dir, isImage)[0];
      if (first) {
        found.push({ label: `batches/${name}`, filePath: path.join(dir, first) });
      }
    }

    for (const tool of subdirectories(path.join(FIXTURES, 'tools'))) {
      const dir = path.join(FIXTURES, 'tools', tool);
      for (const file of filesIn(dir, isImage)) {
        found.push({
          label: `tools/${tool}/${file}`,
          filePath: path.join(dir, file),
        });
      }
    }

    for (const dirName of ['heavy', 'unreadable']) {
      const dir = path.join(FIXTURES, dirName);
      for (const file of filesIn(dir, isImage)) {
        found.push({ label: `${dirName}/${file}`, filePath: path.join(dir, file) });
      }
    }

    return found;
  }

  const nodes = representatives();

  if (nodes.length < 2) {
    test.skip('no comparable fixtures yet', () => {});
    return;
  }

  test('cross-batch comparison', async () => {
    // Two batches from one session, different tools: the real thing an edge in
    // the atlas would carry, and a snapshot of every scalar that moved.
    const batchDirs = subdirectories(path.join(FIXTURES, 'batches'));
    const beforeDir = path.join(FIXTURES, 'batches', batchDirs[0] as string);
    const afterDir = path.join(FIXTURES, 'batches', batchDirs[1] as string);

    const before = await loadImage(
      path.join(beforeDir, filesIn(beforeDir, isImage)[0] as string),
    );
    const after = await loadImage(
      path.join(afterDir, filesIn(afterDir, isImage)[0] as string),
    );

    const comparison = compareParams(before.params, after.params);
    expect(comparison.comparable).toBe(true);
    if (!comparison.comparable) return;

    expect(comparison.identical).toBe(false);
    expect(
      comparison.prompt.added.length + comparison.prompt.removed.length,
    ).toBeGreaterThan(0);

    expect(comparison).toMatchSnapshot();
  });

  test('any two real nodes compare consistently', async () => {
    const images = await Promise.all(
      nodes.map((node) => loadImage(node.filePath)),
    );
    const failures: string[] = [];

    // Every ordered pair, so each direction of each prompt diff is checked.
    for (const before of images) {
      for (const after of images) {
        const label = `${before.asset.name} -> ${after.asset.name}`;
        const comparison = compareParams(before.params, after.params);

        if (!before.params || !after.params) {
          // A node with no metadata has nothing to compare — which is a
          // different story from "you changed nothing", and must not be
          // reported as the latter.
          if (comparison.comparable) {
            failures.push(`${label}: no params, but reported comparable`);
          }
          continue;
        }

        if (!comparison.comparable) {
          failures.push(`${label}: has params on both sides, but not comparable`);
          continue;
        }

        // `identical` has to agree with its own parts. A false "identical" is
        // the dangerous direction: the UI would report no change at all.
        const partsSayIdentical =
          comparison.scalars.length === 0 &&
          isTagDiffEmpty(comparison.prompt) &&
          isTagDiffEmpty(comparison.negativePrompt);
        if (comparison.identical !== partsSayIdentical) {
          failures.push(
            `${label}: identical=${comparison.identical}, but the parts say ${partsSayIdentical}`,
          );
        }

        // Prompts are reported as tag diffs, never as scalars.
        const leaked = comparison.scalars.filter(
          (difference) =>
            difference.key === 'prompt' || difference.key === 'negativePrompt',
        );
        if (leaked.length > 0) {
          failures.push(
            `${label}: prompts leaked into scalars (${leaked.map((d) => d.key).join(', ')})`,
          );
        }

        failures.push(
          ...reconstructionFailures(
            `${label} prompt`,
            before.params.prompt,
            after.params.prompt,
            comparison.prompt,
          ),
          ...reconstructionFailures(
            `${label} negative prompt`,
            before.params.negativePrompt,
            after.params.negativePrompt,
            comparison.negativePrompt,
          ),
        );
      }
    }

    if (failures.length > 0) {
      throw new Error(`\n${failures.join('\n')}\n`);
    }
  });
});

/**
 * `removed` and `added` are multiset differences, so peeling them off `before`
 * has to land exactly on `after`. This is what catches a diff that reads
 * plausibly but quietly drops a tag — the failure mode that forced the
 * bracket-aware split in the first place, and one a snapshot cannot see because
 * it would simply record the wrong answer.
 */
function reconstructionFailures(
  label: string,
  before: string,
  after: string,
  diff: TagDiff,
): string[] {
  const projected = counts(splitPromptTags(before));
  for (const tag of diff.removed) projected.set(tag, (projected.get(tag) ?? 0) - 1);
  for (const tag of diff.added) projected.set(tag, (projected.get(tag) ?? 0) + 1);

  const expected = counts(splitPromptTags(after));
  const mismatched = [...new Set([...projected.keys(), ...expected.keys()])]
    .filter((tag) => (projected.get(tag) ?? 0) !== (expected.get(tag) ?? 0))
    .sort();

  if (mismatched.length === 0) return [];

  return [
    `${label}: diff does not reconstruct the result`,
    ...mismatched.map(
      (tag) =>
        `      ${JSON.stringify(tag)}: diff says ${projected.get(tag) ?? 0}, prompt says ${expected.get(tag) ?? 0}`,
    ),
  ];
}

/** Tag multiset: counts, not presence, because prompts repeat tags. */
function counts(tags: string[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const tag of tags) result.set(tag, (result.get(tag) ?? 0) + 1);
  return result;
}

