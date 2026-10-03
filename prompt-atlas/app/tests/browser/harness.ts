import { flushSync } from 'svelte';
import { userEvent } from 'vitest/browser';
import type { FakeFs } from '../fake-fs';

/**
 * What the two browser test files both need to drive the app.
 *
 * Not a mount: the lane that can see layout mounts its own host and unmounts it again, and one of
 * these files mounts three different components. What is shared is everything below that — the
 * pictures the app reads, the buttons a user presses, and the questions one asks the DOM.
 *
 * The buttons are found by position inside `.project`, never by their words: those are translated,
 * and a test that pressed a button by a string it is not allowed to see on screen would be asserting
 * a property of the source rather than of the app. The order is the app's own — open, import, save,
 * tidy — and `nth-of-type` is what says so.
 */

/** A 1x1 PNG, as bytes: a real image the parser can recognise as a container. */
const PIXEL_PNG_BASE64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/**
 * The pixel, plus `extra` zero bytes.
 *
 * `Uint8Array<ArrayBuffer>` rather than a bare `Uint8Array` on purpose: the default type argument is
 * `ArrayBufferLike`, which `File` refuses because it could be a `SharedArrayBuffer`.
 */
export function pixelPngBytes(extra = 0): Uint8Array<ArrayBuffer> {
    const binary = atob(PIXEL_PNG_BASE64);
    const bytes = new Uint8Array(binary.length + extra);
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
}

/**
 * The same picture, carrying its own name after the end-of-image chunk.
 *
 * Identity is the content hash, so the padding is what makes two fixtures two files — and padding
 * after the end-of-image chunk is invisible to a reader that walks chunks by length, which is why it
 * can hold the name rather than a mark a person has to keep track of.
 */
export function namedPng(name: string): Uint8Array<ArrayBuffer> {
    const base = pixelPngBytes();
    const tail = new TextEncoder().encode(`\n${name}`);
    const bytes = new Uint8Array(base.length + tail.length);
    bytes.set(base);
    bytes.set(tail, base.length);
    return bytes;
}

/** Put pictures in the folder the picker answers with, each one its own bytes. */
export function putPictures(fake: FakeFs, names: readonly string[]): void {
    for (const name of names) fake.picked.put(name, namedPng(name));
}

/**
 * The project file's name inside the picked folder.
 *
 * A folder with no project file in it *is* a new project, and the name it would be written under is
 * the folder's own — so this is what a test puts a record in, and what it reads back afterwards.
 */
export const PROJECT_FILE = 'picked.atlas.json';

/** One of the four entries in the header, in the order the app puts them. */
function entry(position: number): HTMLButtonElement {
    return document.querySelector<HTMLButtonElement>(
        `.project button:nth-of-type(${position})`,
    )!;
}

async function press(position: number): Promise<void> {
    await userEvent.click(entry(position));
    flushSync();
}

/** Import a folder — the second picker, whose pictures are copied in at the next save. */
export const pressImport = (): Promise<void> => press(2);

/** Open the project in the picked folder. */
export const pressOpenFolder = (): Promise<void> => press(1);

/** Write the canvas down. */
export const pressSave = (): Promise<void> => press(3);

/** Show the housekeeping panel. */
export const pressTidy = (): Promise<void> => press(4);

/** The cards on the canvas, in DOM order. */
export function cards(): HTMLElement[] {
    return [
        ...document.querySelectorAll<HTMLElement>('.svelte-flow__node'),
    ];
}

export function nodeCount(): number {
    return cards().length;
}

export function nodeIds(): string[] {
    return cards().map((node) => node.dataset.id ?? '');
}

/**
 * Select one card, among however many there are.
 *
 * Not `userEvent.click(card)` directly, and the reason is not style. `userEvent.click(element)` hands
the element to the provider's *simple* selector generator, which picks a strategy — a role is one of
them — without checking that its answer is unique. Two cards are two `article` elements, so the click
then dies as a Playwright strict-mode violation, and whether it does is not stable: measured, this
passed in a full-file run and failed three times in a row when the same test was run alone.
 *
 * An id is the one strategy that cannot be ambiguous, and the element belongs to the test that is
 * about to click it — nothing in the app styles or queries an id.
 */
export async function clickCard(index: number): Promise<void> {
    const card = cards()[index]?.querySelector<HTMLElement>('.card');
    if (card === null || card === undefined) {
        throw new Error(`no card at ${index}`);
    }

    card.id = `atlas-probe-card-${index}`;
    await userEvent.click(card);
    flushSync();
}

/** One element's text, whitespace collapsed so an assertion can contain it. */
export function text(selector: string): string {
    return (
        document
            .querySelector(selector)
            ?.textContent?.replace(/\s+/g, ' ')
            .trim() ?? ''
    );
}

/** A button by the words on it, which is what a user has to go on. */
export function findButton(label: string): HTMLButtonElement | undefined {
    return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
        (candidate) => candidate.textContent?.trim() === label,
    );
}

/** The same, for a test that has already asserted it is there. */
export function button(label: string): HTMLButtonElement {
    const found = findButton(label);
    if (found === undefined) throw new Error(`no button saying ${label}`);
    return found;
}
