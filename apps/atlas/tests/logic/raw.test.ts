import { describe, expect, test } from 'vitest';
import { rawEntries } from '../../src/domain';
import type { RawMetadata } from '../../src/domain';

const pngWith = (keyword: string, text: string): RawMetadata => ({
  format: 'png',
  chunks: [{ type: 'tEXt', keyword, text }],
});

describe('rawEntries', () => {
  test('labels each PNG chunk by its keyword', () => {
    const raw: RawMetadata = {
      format: 'png',
      chunks: [
        { type: 'tEXt', keyword: 'parameters', text: 'Steps: 20' },
        { type: 'tEXt', keyword: 'prompt', text: '{"1":{}}' },
      ],
    };
    expect(rawEntries(raw).map((entry) => entry.label)).toEqual([
      'parameters',
      'prompt',
    ]);
  });

  test('pretty-prints JSON, which is what makes ComfyUI workflows readable', () => {
    const raw = pngWith('prompt', '{"3":{"class_type":"KSampler","inputs":{"seed":1}}}');
    const entries = rawEntries(raw);
    expect(entries[0]?.text).toBe(
      [
        '{',
        '  "3": {',
        '    "class_type": "KSampler",',
        '    "inputs": {',
        '      "seed": 1',
        '    }',
        '  }',
        '}',
      ].join('\n'),
    );
  });

  test('pretty-prints JSON arrays too', () => {
    expect(rawEntries(pngWith('x', '[1,2]'))[0]?.text).toBe('[\n  1,\n  2\n]');
  });

  test('leaves plain text exactly as stored', () => {
    // A1111 `parameters` chunks are text, not JSON.
    const raw = pngWith('parameters', 'a cat\nNegative prompt: blurry\nSteps: 20');
    expect(rawEntries(raw)[0]?.text).toBe(
      'a cat\nNegative prompt: blurry\nSteps: 20',
    );
  });

  test('leaves malformed JSON-looking text alone rather than throwing', () => {
    const raw = pngWith('prompt', '{"broken": ');
    expect(rawEntries(raw)[0]?.text).toBe('{"broken": ');
  });

  test('names JPEG and WebP segments by where they came from', () => {
    const raw: RawMetadata = {
      format: 'jpeg',
      segments: [
        { source: { type: 'exifUserComment' }, data: 'Steps: 20' },
        { source: { type: 'jpegCom' }, data: 'hello' },
        { source: { type: 'xmpPacket' }, data: '<x:xmpmeta/>' },
      ],
    };
    expect(rawEntries(raw).map((entry) => entry.label)).toEqual([
      'Exif UserComment',
      'JPEG COM',
      'XMP',
    ]);
  });

  test('handles WebP segments the same way', () => {
    const raw: RawMetadata = {
      format: 'webp',
      segments: [{ source: { type: 'exifMake' }, data: 'workflow:...' }],
    };
    expect(rawEntries(raw).map((entry) => entry.label)).toEqual(['Exif Make']);
  });

  test('returns nothing when there are no chunks', () => {
    expect(rawEntries({ format: 'png', chunks: [] })).toEqual([]);
  });
});
