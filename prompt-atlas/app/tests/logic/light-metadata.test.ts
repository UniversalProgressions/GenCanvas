import { describe, expect, test } from 'vitest';
import type { GenerationParams } from 'prompt-atlas-shared';
import { lightMetadata } from '../../src/lib/light-metadata';

/**
 * The second door a params object comes through.
 *
 * `parse.ts` is the first: it reads a file and defaults the sampling section, because the library that
 * produces one declares it optional. This module reads a digest, and the digest inside an opened
 * project came off a disk — so it was written by whatever version wrote that file, and it does not get
 * to decide what shape the rest of the app may assume.
 */
describe('lightMetadata', () => {
    test('fills in a sampling section the digest did not carry', () => {
        const digest = {
            status: 'parsed' as const,
            container: 'png' as const,
            // The cast is the gap between the two types, on purpose: this is a value the
            // runtime can hold (the library's own `sampling` is optional) and ours denies.
            params: {
                prompt: 'a',
                negativePrompt: '',
                width: 512,
                height: 512,
            } as unknown as GenerationParams,
        };

        expect(lightMetadata(digest).params?.sampling).toEqual({});
    });

    test('leaves the rest of the params alone', () => {
        // A new object, but not a rewritten one: the members that were there are the ones that were
        // there, and nothing downstream can tell the difference except that the section now exists.
        const params: GenerationParams = {
            prompt: 'a girl',
            negativePrompt: 'blurry',
            sampling: { sampler: 'Euler a', steps: 24 },
            width: 512,
            height: 768,
        };

        const light = lightMetadata({
            status: 'parsed',
            container: 'png',
            params,
        });

        expect(light.params).toEqual(params);
    });

    test('says nothing about params it was not given', () => {
        expect(
            lightMetadata({ status: 'no-metadata', container: 'png' }).params,
        ).toBeUndefined();
    });
});
