import { afterEach, describe, expect, test } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { AtlasBatch, AtlasImage, GenerationParams } from 'prompt-atlas-shared';
import { ownLocal } from '../../src/lib/canvas/assets';
import { NODE_TYPE_GENERATION, type AtlasNode } from '../../src/lib/canvas/types';
import NodeDetails from '../../src/lib/inspector/NodeDetails.svelte';

/**
 * The picture area in the node panel, for both kinds of image.
 *
 * Written because somebody looking at a real project reported the opposite of what the markup says: the
 * panel showed a place for the image when the image had no readable parameters, and none when it had
 * them. `{#if image}` does not know about metadata, so either the report is about something else or
 * something below this component is deciding it — and either way the answer has to be a measurement
 * rather than a reading of the template.
 *
 * The two fixtures are the two halves of what was reported, kept as close to it as this lane can get:
 * an image with no metadata and no fetchable bytes, and one that loads with parameters beside it.
 */

const PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function pixelPngBytes(): Uint8Array<ArrayBuffer> {
  const binary = atob(PIXEL_PNG_BASE64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** An image the browser has the bytes for: it loads, and there is nothing to fetch. */
function loadedImage(): AtlasImage {
  const name = 'loaded.png';
  const image: AtlasImage = {
    id: 'loaded',
    asset: { hash: 'loaded', name, size: 1024 },
    metadata: { status: 'no-metadata', container: 'png' },
  };
  ownLocal(image, new File([pixelPngBytes()], name, { type: 'image/png' }));
  return image;
}

/** An image whose bytes are the server's to serve, which in this lane means nobody's. */
function unloadableImage(): AtlasImage {
  return {
    id: 'scanned-1',
    asset: {
      hash: '1'.padStart(64, '0'),
      name: 'render-1.png',
      size: 4096,
      path: '/renders/render-1.png',
      mtime: 1_700_000_000_000,
    },
    metadata: { status: 'parsed', container: 'png', software: 'comfyui' },
  };
}

function nodeOf(id: string, batch: Partial<AtlasBatch>): AtlasNode {
  return {
    id,
    type: NODE_TYPE_GENERATION,
    position: { x: 0, y: 0 },
    data: {
      batch: {
        id,
        software: 'comfyui',
        images: [],
        issues: [],
        ...batch,
      },
    },
  };
}

let host: HTMLElement | undefined;
let mounted: ReturnType<typeof mount> | undefined;

afterEach(() => {
  if (mounted) unmount(mounted);
  mounted = undefined;
  host?.remove();
  host = undefined;
});

function mountPanel(node: AtlasNode): void {
  window.scrollTo(0, 0);
  host = document.createElement('div');
  // The panel's own content width: 340px less its 12px of padding on both sides.
  host.style.width = '316px';
  host.style.height = '800px';
  document.body.append(host);

  mounted = mount(NodeDetails, {
    target: host,
    props: {
      node,
      nodes: [node],
      edges: [],
      imageIndex: 0,
      onimageindex: () => {},
      onselect: () => {},
      onnote: () => {},
      onpivot: () => {},
      ondelete: () => {},
      oncompare: () => {},
    },
  });
  flushSync();
}

/** The picture area, and how big the thing in it is. */
function picture():
  | { box: DOMRect; inside: Element | null; insideBox: DOMRect | undefined }
  | undefined {
  const main = document.querySelector<HTMLElement>('.main');
  if (main === null) return undefined;
  const inside = main.querySelector('img, .placeholder');
  return {
    box: main.getBoundingClientRect(),
    inside,
    insideBox: inside?.getBoundingClientRect(),
  };
}

/**
 * The frame is the panel's content width — 316, not 314: that is the *picture* inside it, which is one
 * pixel in from the frame on each side.
 */
function expectArea(area: ReturnType<typeof picture>): void {
  expect(area).toBeDefined();
  expect(area!.box.width).toBeCloseTo(316, 0);
  expect(area!.box.height).toBeCloseTo(316, 0);
  expect(area!.inside).not.toBeNull();
  // And the thing in it fills it: a picture with no height of its own would leave the frame empty,
  // which is what "there is no area for the image" would look like from the outside.
  expect(area!.insideBox?.width).toBeCloseTo(314, 0);
  expect(area!.insideBox?.height).toBeCloseTo(314, 0);
}

describe('the node panel', () => {
  test('shows the picture area for an image whose parameters cannot be read', () => {
    const node = nodeOf('plain', { images: [loadedImage()] });
    mountPanel(node);

    expectArea(picture());
  });

  test('shows it just the same when the parameters are readable', () => {
    // The normal case: a parsed image with parameters beside it. `params` is what makes the rest of
    // the panel long — a parameters block, the prompt and the negative prompt — and the claim to test
    // is that the picture appears above all of that rather than being squeezed out by it.
    const node = nodeOf('rich', {
      images: [loadedImage()],
      params: { prompt: '', negativePrompt: '', sampling: {}, width: 512, height: 512 },
    });
    mountPanel(node);

    expectArea(picture());

    // And the sections the parameters add really are there, so this test is not passing by measuring
    // a panel that quietly rendered the short version.
    expect(document.querySelectorAll('.field').length).toBeGreaterThan(3);
  });

  test('keeps the picture when a project file came without a sampler', () => {
    /*
     * The shape that matters, and the one this test was written to find.
     *
     * `@enslo/sd-metadata` declares `sampling` optional and its ComfyUI parser returns `undefined` for
     * a workflow it cannot name a sampler in; our own `GenerationParams` declares it required. Both
     * doors into the app fill it in — `parse.ts` when a file is read, and `light-metadata.ts` when an
     * opened project's digest is read — so this shape reaches the panel only from a project file
     * written by an older version, or edited by hand. The fixture is cast on purpose: a cast is
     * exactly that gap, and the only way to write down a value the runtime can hold and the type
     * denies.
     *
     * What it used to do was throw inside the render, which left the panel with no picture and no
     * sections after the parameters — a panel whose contents depended on what could be read out of
     * the image, which is how it was reported.
     */
    const node = nodeOf('partial', {
      images: [loadedImage()],
      params: {
        prompt: '',
        negativePrompt: '',
        width: 512,
        height: 512,
      } as unknown as GenerationParams,
    });

    // The throw is caught rather than allowed out of `flushSync`, because the question is not whether
    // something went wrong — it did — but what is left on screen afterwards, which is what somebody
    // looking at a real project reports.
    let threw = false;
    try {
      mountPanel(node);
    } catch {
      threw = true;
    }

    // The screen comes first, and the throw second, because the screen is the answer to the report:
    // what somebody looking at a real project *sees* is this panel's leftover DOM, not the exception.
    expectArea(picture());
    expect(threw, 'the panel rendered without throwing').toBe(false);
  });

  test('shows it for an image that cannot be loaded either', async () => {
    // The other half of the report, and the one that was said to work: the bytes are the server's and
    // there is no server, so this is the placeholder.
    const node = nodeOf('gone', { images: [unloadableImage()] });
    mountPanel(node);

    expectArea(picture());
    // The bytes are a route this lane has no server for, so the picture is replaced asynchronously:
    // polled rather than asserted outright, or the test would be reading the `<img>` before it failed.
    await expect
      .poll(() => picture()!.inside?.tagName.toLowerCase())
      .toBe('span');
  });
});
