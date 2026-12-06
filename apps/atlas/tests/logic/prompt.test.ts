import { describe, expect, test } from 'vitest';
import { diffPromptTags, splitPromptTags } from '../../src/domain';

describe('splitPromptTags', () => {
  test('splits on commas and trims each tag', () => {
    expect(splitPromptTags('a, b ,c')).toEqual(['a', 'b', 'c']);
  });

  test('drops empty entries', () => {
    expect(splitPromptTags('')).toEqual([]);
    expect(splitPromptTags('   ')).toEqual([]);
    expect(splitPromptTags(',,')).toEqual([]);
    expect(splitPromptTags(',, a, ,')).toEqual(['a']);
  });

  test('keeps a comma inside a weighted group with that group', () => {
    // This is the case real sample data exposed: one group, not three tags.
    expect(splitPromptTags('(pixel art, dithering, pixelate), 1girl')).toEqual([
      '(pixel art, dithering, pixelate)',
      '1girl',
    ]);
  });

  test('tracks all three bracket kinds', () => {
    expect(splitPromptTags('[a, b], {c, d}, (e, f)')).toEqual([
      '[a, b]',
      '{c, d}',
      '(e, f)',
    ]);
  });

  test('handles nesting', () => {
    expect(splitPromptTags('((a, b):1.2), c')).toEqual(['((a, b):1.2)', 'c']);
  });

  test('a backslash-escaped bracket does not open a group', () => {
    // `\(` is a literal paren, so the following comma still separates tags.
    expect(splitPromptTags('\\(a, b')).toEqual(['\\(a', 'b']);
  });

  test('ignores a closer that has no opener', () => {
    expect(splitPromptTags('a), b')).toEqual(['a)', 'b']);
  });

  test('falls back to plain splitting when brackets do not balance', () => {
    // Otherwise one missing `)` would swallow the rest of the prompt into a
    // single enormous tag, which is worse than splitting slightly wrong.
    expect(splitPromptTags('(a, b, c')).toEqual(['(a', 'b', 'c']);
  });

  test('keeps newlines inside a tag', () => {
    expect(splitPromptTags('a,\nmulti\nline, b')).toEqual([
      'a',
      'multi\nline',
      'b',
    ]);
  });

  test('keeps CJK text and LoRA syntax intact', () => {
    expect(splitPromptTags('テスト, <lora:name:0.8>, 中文')).toEqual([
      'テスト',
      '<lora:name:0.8>',
      '中文',
    ]);
  });

  test('drops no content beyond whitespace', () => {
    const prompt = 'a, (b, c:1.2), [d:0.8], {e}, <lora:f:0.5>';
    const rejoined = splitPromptTags(prompt).join(',');
    expect(rejoined.replace(/\s+/g, '')).toBe(prompt.replace(/\s+/g, ''));
  });
});

describe('diffPromptTags', () => {
  test('reports additions and removals', () => {
    expect(diffPromptTags('a, b, c', 'a, c, d')).toEqual({
      added: ['d'],
      removed: ['b'],
    });
  });

  test('a changed weight is a removal plus an addition', () => {
    // Weights are part of the tag: `masterpiece` and `(masterpiece:1.3)` mean
    // different things to the sampler.
    expect(diffPromptTags('masterpiece, 1girl', '(masterpiece:1.3), 1girl')).toEqual({
      added: ['(masterpiece:1.3)'],
      removed: ['masterpiece'],
    });
  });

  test('reordering alone is not a difference', () => {
    expect(diffPromptTags('a, b, c', 'c, b, a')).toEqual({
      added: [],
      removed: [],
    });
  });

  test('treats duplicate tags as a multiset', () => {
    expect(diffPromptTags('a, a, b', 'a, b, b')).toEqual({
      added: ['b'],
      removed: ['a'],
    });
  });

  test('handles empty prompts on either side', () => {
    expect(diffPromptTags('', 'a')).toEqual({ added: ['a'], removed: [] });
    expect(diffPromptTags('a', '')).toEqual({ added: [], removed: ['a'] });
    expect(diffPromptTags('', '')).toEqual({ added: [], removed: [] });
  });

  test('returns tags in the order they appear', () => {
    expect(diffPromptTags('x', 'b, a, c')).toEqual({
      added: ['b', 'a', 'c'],
      removed: ['x'],
    });
  });

  test('compares tags case sensitively', () => {
    expect(diffPromptTags('Cat', 'cat')).toEqual({
      added: ['cat'],
      removed: ['Cat'],
    });
  });

  test('a comma inside a group never reads as a change', () => {
    const prompt = '(masterpiece, best quality:1.2), 1girl';
    expect(diffPromptTags(prompt, prompt)).toEqual({ added: [], removed: [] });
  });
});
