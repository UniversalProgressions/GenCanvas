import { describe, expect, test } from 'vitest';
import type { AtlasBatch, AtlasIssue } from 'prompt-atlas-shared';
import { batchTone, issueTone } from '../../src/lib/canvas/issues';

/**
 * Tones drive two things at once: the badge colour on a card, and — through
 * `batchTone` — the minimap square's fill. A batch that quietly loses its
 * warning colour is a problem the user only notices when they needed it, so the
 * mapping is worth pinning down.
 */
function batch(issues: AtlasIssue[]): AtlasBatch {
  return { id: 'batch', images: [], issues };
}

const AVIF: AtlasIssue = { code: 'unsupported-format', container: 'avif' };
const NEUTRAL_ISSUES = [
  { code: 'no-metadata' },
  { code: 'unverified-batch' },
  { code: 'provenance-only' },
] satisfies AtlasIssue[];

describe('issueTone', () => {
  test('a file that cannot be read at all is the dangerous one', () => {
    expect(issueTone({ code: 'corrupt' })).toBe('danger');
  });

  test('a file we can read but not fully understand is a warning', () => {
    expect(issueTone(AVIF)).toBe('warn');
    expect(issueTone({ code: 'unrecognized-metadata' })).toBe('warn');
    expect(issueTone({ code: 'params-differ', differences: [] })).toBe('warn');
  });

  test('the rest stay neutral', () => {
    for (const issue of NEUTRAL_ISSUES) {
      expect(issueTone(issue)).toBe('neutral');
    }
  });
});

describe('batchTone', () => {
  test('is neutral when nothing is wrong', () => {
    expect(batchTone(batch([]))).toBe('neutral');
  });

  test('reports the worst issue, not the first one listed', () => {
    expect(batchTone(batch([{ code: 'no-metadata' }, { code: 'corrupt' }])))
      .toBe('danger');
    expect(batchTone(batch([{ code: 'corrupt' }, { code: 'no-metadata' }])))
      .toBe('danger');
    expect(batchTone(batch([{ code: 'no-metadata' }, AVIF]))).toBe('warn');
  });

  test('several neutral issues are still neutral', () => {
    expect(batchTone(batch(NEUTRAL_ISSUES))).toBe('neutral');
  });

  test('escalates one step at a time', () => {
    expect(batchTone(batch([AVIF, { code: 'corrupt' }]))).toBe('danger');
  });
});
