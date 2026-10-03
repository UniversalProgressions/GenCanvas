import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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

  test('every key is said somewhere', () => {
    // **A source scan, which is unusual here and worth the reason.** Every other test in this
    // file is about the strings; this one is about whether anything *asks* for them, and that
    // question cannot be answered by rendering: a sentence nobody renders looks exactly like a
    // sentence that was rendered and matched. It is not a hypothetical either — auditing the copy
    // on 2026-10-03 found **twenty** keys left from the server era and from promises that were
    // dropped, and the cost of them is not the bytes: a key that exists reads as a feature that
    // exists, which is how a document came to say a leftover was offered when nothing offered it.
    //
    // What it can prove is narrow, and said out loud so nobody reads more into it: a key named by
    // *some* module is not necessarily reachable. The import door's error map was the example when this
    // test was written — four of its five codes could never happen, so four sentences were alive only
    // because the map named them — and that hole was closed the next day by deleting the codes rather
    // than by widening this test: dead *vocabulary* is its own audit, and it is recorded in `TODO.md`.
    const roots = [srcDir('src'), srcDir('tests')];
    const files = roots.flatMap(walk).filter((file) => !file.endsWith('i18n/messages.ts'));

    const orphans = KEYS.filter(
      (key) =>
        !files.some((file) => {
          const text = readFileSync(file, 'utf8');
          return text.includes(`'${key}'`) || text.includes(`"${key}"`);
        }),
    );

    expect(orphans).toEqual([]);
  });
});

/** `app/` — the file lives two levels below it, which is the one thing to keep in step. */
function srcDir(name: string): string {
  return resolve(fileURLToPath(new URL('../..', import.meta.url)), name);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}