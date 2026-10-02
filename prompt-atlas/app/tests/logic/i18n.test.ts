import { describe, expect, test } from 'vitest';
import { messages, type MessageKey } from '../../src/lib/i18n/messages';

/**
 * Both locales say the same thing with the same holes in it.
 *
 * TypeScript already guarantees the two objects have the same *keys* — `en` is typed as
 * `Record<MessageKey, string>`, so a missing translation is a compile error. It cannot
 * see inside the strings, so nothing stops a translation from dropping its `{count}`;
 * `t()` then substitutes what it finds and renders the sentence with the number simply
 * absent, which reads as prose rather than as a bug.
 */
const PLACEHOLDER = /\{(\w+)\}/g;

/** The placeholder names in a template, sorted, braces included. */
function placeholders(template: string): string[] {
  return (template.match(PLACEHOLDER) ?? []).sort();
}

const KEYS = Object.keys(messages.zh) as MessageKey[];

describe('locale messages', () => {
  test('every pair of translations has the same placeholders', () => {
    const mismatched = KEYS.map((key) => ({
      key,
      zh: placeholders(messages.zh[key]),
      en: placeholders(messages.en[key]),
    })).filter(({ zh, en }) => zh.join(' ') !== en.join(' '));

    expect(mismatched).toEqual([]);
  });

  test('the locales hold the same keys', () => {
    // The types enforce this too; asserted because a cast anywhere upstream would
    // silence the type without silencing the runtime.
    expect(Object.keys(messages.en).sort()).toEqual(KEYS.slice().sort());
  });
});