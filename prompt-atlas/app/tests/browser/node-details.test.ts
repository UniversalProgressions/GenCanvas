import { afterEach, describe, expect, test } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { AtlasBatch, AtlasImage, GenerationParams } from 'prompt-atlas-shared';
import { ownLocal } from '../../src/lib/canvas/assets';
import { NODE_TYPE_GENERATION, type AtlasNode } from '../../src/lib/canvas/types';
import Inspector from '../../src/lib/inspector/Inspector.svelte';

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
function loadedImage(hash = 'loaded'): AtlasImage {
  const name = `${hash}.png`;
  const image: AtlasImage = {
    id: `loaded-${hash}`,
    asset: { hash, name, size: 1024 },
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
  // A flex *row*, which is what `App`'s `.body` is: the panel is a flex item of it, stretched to the
  // body's height and scrolling inside that. A plain block host is not the same shape at all — it lets
  // the panel grow to its content, so there is nothing for the flex column inside it to shrink.
  host.style.display = 'flex';
  host.style.width = '1200px';
  host.style.height = '800px';
  document.body.append(host);

  /*
   * The whole inspector, not `NodeDetails` on its own — and that is the point of this file.
   *
   * The panel the picture is squashed out of is `Inspector`'s `aside`: a flex *column*, which shrinks
   * its items to fit. `NodeDetails` renders no such column, so mounting it alone cannot reproduce the
   * fault at all — which is why the three assertions below passed while the picture was invisible on a
   * real node. The host is the shape of a real one: the panel is 340px of the window's width, and 800px
   * of its height is already generous for a laptop.
   */
  mounted = mount(Inspector, {
    target: host,
    props: {
      selection: { kind: 'node', id: node.id },
      nodes: [node],
      edges: [],
      imageIndex: 0,
      onimageindex: () => {},
      onselect: () => {},
      oncompare: () => {},
      onnote: () => {},
      onnodenote: () => {},
      onpivot: () => {},
      ondelete: () => {},
      onnodedelete: () => {},
      oncover: () => {},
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
 * The frame is the panel's content width — 315, because the panel is 340px with 12px of padding on both
 * sides and a 1px border on the left — and the picture inside it is one pixel smaller again. Measured,
 * not read: the first version of this helper said 316 and 314, which was the number the *image* happened
 * to be when the panel was mounted on its own.
 */
function expectArea(area: ReturnType<typeof picture>): void {
  expect(area).toBeDefined();
  expect(area!.box.width).toBeCloseTo(315, 0);
  expect(area!.box.height).toBeCloseTo(315, 0);
  expect(area!.inside).not.toBeNull();
  // And the thing in it fills it: a picture with no height of its own would leave the frame empty,
  // which is what "there is no area for the image" looks like from the outside.
  expect(area!.insideBox?.width).toBeCloseTo(313, 0);
  expect(area!.insideBox?.height).toBeCloseTo(313, 0);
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

  test('keeps the picture when the panel is taller than the space for it', () => {
    /*
     * The report, reproduced — and the reason this file now mounts the whole inspector.
     *
     * A node with this much to say about itself overflows the panel, and the panel is a flex column,
     * which shrinks its items to fit. Every other item stops shrinking at its own text; the picture's
     * height comes from `aspect-ratio: 1` and its width from the panel, so its minimum is nothing, and
     * it was the one item with nothing to stop at. Measured on a real project: four WebP images with a
     * Forge parameter set had no picture at all, while four AVIF images — which the parser cannot read
     * at all, so their node has no parameters and its panel does not overflow — kept theirs. That is
     * the whole of the two panels somebody compared, and it was never about the metadata.
     */
    const node = nodeOf('long', {
      images: [loadedImage()],
      params: {
        prompt: 'a girl, single braid, sundress, straw hat, masterpiece',
        negativePrompt: 'flat color',
        model: { name: 'anima_aestheticV11', hash: '3c1868387a' },
        sampling: {
          sampler: 'ER SDE',
          scheduler: 'Beta',
          steps: 32,
          cfg: 4,
          seed: 3312834266,
        },
        hires: {
          scale: 1.5,
          upscaler: 'RealESRGAN_x4plus_anime_6B.pth',
          steps: 32,
          denoise: 0.6,
        },
        width: 896,
        height: 1152,
      },
    });
    mountPanel(node);

    // The panel really is taller than its space: without that there is nothing to squash, and this
    // test would pass against the broken code the way the three above did.
    const panel = document.querySelector<HTMLElement>('.inspector')!;
    expect(panel.scrollHeight).toBeGreaterThan(panel.clientHeight);

    expectArea(picture());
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

describe('the pin', () => {
  /** The panel with a spy on the pin, which is the only thing these three assert about. */
  function mountWithPin(node: AtlasNode): { pinned: string[]; setIndex: (index: number) => void } {
    const pinned: string[] = [];
    let index = 0;

    window.scrollTo(0, 0);
    host = document.createElement('div');
    host.style.display = 'flex';
    host.style.width = '1200px';
    host.style.height = '800px';
    document.body.append(host);

    // Remounted on every step through the batch, because the index is the shell's in the real app and
    // this stand-in has to behave the same way for the button's state to mean anything.
    const show = (next: number) => {
      if (mounted) unmount(mounted);
      index = next;
      mounted = mount(Inspector, {
        target: host!,
        props: {
          selection: { kind: 'node', id: node.id },
          nodes: [node],
          edges: [],
          imageIndex: index,
          onimageindex: show,
          onselect: () => {},
          oncompare: () => {},
          onnote: () => {},
          onnodenote: () => {},
          onpivot: () => {},
          ondelete: () => {},
          onnodedelete: () => {},
          oncover: (hash) => {
            pinned.push(hash);
            // The real thing writes the pin into the node's data and the canvas re-renders; without
            // this the fixture would assert against a state it had never entered, and the whole mark
            // assertion below would be checking a default.
            node.data.cover = hash;
            show(index);
          },
        },
      });
      flushSync();
    };

    show(0);
    return { pinned, setIndex: show };
  }

  const pinButton = () =>
    document.querySelector<HTMLButtonElement>('.inspector .pin');

  test('is absent when the batch has one image, because nothing can change', () => {
    mountWithPin(nodeOf('single', { images: [loadedImage()] }));

    expect(pinButton()).toBeNull();
  });

  test('is disabled on the image that is already the cover', () => {
    // Index 0 with no pin is the implicit cover, and the button says so rather than offering to pin
    // what is already true — a control whose click changes nothing is a lie about the state.
    const three = nodeOf('three', {
      images: [loadedImage('one'), loadedImage('two'), loadedImage('three')],
    });
    const { setIndex } = mountWithPin(three);

    expect(pinButton()?.disabled).toBe(true);

    setIndex(1);
    expect(pinButton()?.disabled).toBe(false);
  });

  test('hands over the hash of the image on screen, and marks it after that', () => {
    const three = nodeOf('three', {
      images: [loadedImage('one'), loadedImage('two'), loadedImage('three')],
    });
    const { pinned, setIndex } = mountWithPin(three);

    setIndex(2);
    pinButton()!.click();
    flushSync();

    const hashes = three.data.batch.images.map((image) => image.asset.hash);
    expect(pinned).toEqual([hashes[2]]);
    // The panel was told to show the same image again, which is what the shell does when the node
    // object it holds changes.
    expect(pinButton()?.disabled).toBe(true);

    // The mark follows the pin, which is the half of the control you can see without clicking:
    // exactly one thumbnail wears it, and it is the one that was pinned.
    const marked = [
      ...document.querySelectorAll<HTMLElement>('.inspector .thumb.cover'),
    ];
    expect(marked).toHaveLength(1);
    expect(marked[0]?.title).toBe(three.data.batch.images[2]!.asset.name);
  });
});
