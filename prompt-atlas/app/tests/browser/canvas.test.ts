import { afterEach, describe, expect, test, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { userEvent } from 'vitest/browser';
import type { AtlasBatch, AtlasImage } from 'prompt-atlas-shared';
import App from '../../src/App.svelte';
import AtlasCanvas from '../../src/lib/canvas/AtlasCanvas.svelte';
import { displayUrl, markUnavailable, ownLocal } from '../../src/lib/canvas/assets';
import NodeDetails from '../../src/lib/inspector/NodeDetails.svelte';
import { API_PREFIX } from '../../src/lib/api/prefix';
import type { DirectorySource } from '../../src/lib/directory-source';
import {
  projectSession,
  type ProjectSession,
} from '../../src/lib/project-session.svelte';
import {
  EDGE_TYPE_DERIVED,
  NODE_TYPE_GENERATION,
  type AtlasEdge,
  type AtlasNode,
} from '../../src/lib/canvas/types';

/**
 * The lane that can see layout.
 *
 * A card cannot be rendered on its own — its `<Handle>` children read the Svelte
 * Flow store — so these tests mount the whole canvas and inject nodes as props
 * instead of synthesising drag/drop. Everything here needs a real layout engine
 * and real hit testing, which is exactly what the bugs in this app needed.
 */

/** A 1x1 PNG, as bytes: a real image the parser can recognise as a container. */
const PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/**
 * `Uint8Array<ArrayBuffer>` rather than a bare `Uint8Array` on purpose: the
 * default type argument is `ArrayBufferLike`, which `File` refuses because it
 * could be a `SharedArrayBuffer`.
 */
function pixelPngBytes(extra = 0): Uint8Array<ArrayBuffer> {
  const binary = atob(PIXEL_PNG_BASE64);
  const bytes = new Uint8Array(binary.length + extra);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function makeImage(batchId: string, index: number): AtlasImage {
  const name = `${batchId}-${index}.png`;
  const image: AtlasImage = {
    id: `${batchId}-${index}`,
    asset: { hash: `${batchId}-${index}`, name, size: 1024 },
    metadata: { status: 'no-metadata', container: 'png' },
  };

  // Own the bytes the way ingest does, so the cover is a real image of a real
  // size: a broken `<img>` changes the card's layout, and the layout is half of
  // what this lane is for.
  ownLocal(image, new File([pixelPngBytes()], name, { type: 'image/png' }));
  return image;
}

function makeBatch(id: string, imageCount: number): AtlasBatch {
  return {
    id,
    software: 'comfyui',
    images: Array.from({ length: imageCount }, (_, index) =>
      makeImage(id, index),
    ),
    issues: [],
  };
}

/** A 64-character hex hash: the identity the API serves an asset's bytes under. */
function hashOf(index: number): string {
  return index.toString(16).padStart(64, '0');
}

/**
 * One image as the server describes it: a location on disk, and no bytes in the browser.
 *
 * That absence is the whole difference between the two doors — there is no entry in
 * `assets.ts` for it, so `displayUrl()` falls through to the route.
 */
function makeScannedImage(index: number): AtlasImage {
  return {
    id: `scanned-${index}`,
    asset: {
      hash: hashOf(index),
      name: `render-${index}.png`,
      size: 4096,
      path: `/renders/render-${index}.png`,
      mtime: 1_700_000_000_000,
    },
    // The light metadata a digest carries: status, container and software, and no `raw` —
    // the member only an expanded inspector section ever asks for.
    metadata: { status: 'parsed', container: 'png', software: 'comfyui' },
  };
}

function makeNode(
  id: string,
  data: Partial<AtlasNode['data']> = {},
  imageCount = 1,
): AtlasNode {
  return {
    id,
    type: NODE_TYPE_GENERATION,
    position: { x: 0, y: 0 },
    data: { batch: makeBatch(id, imageCount), ...data },
  };
}

function makeEdge(source: string, target: string): AtlasEdge {
  return {
    id: `${source}-${target}`,
    type: EDGE_TYPE_DERIVED,
    source,
    target,
    data: { note: '' },
  };
}

let host: HTMLElement | undefined;
let mounted: ReturnType<typeof mount> | undefined;

/** Cards are 200px wide; anything above that keeps them clear of each other. */
const NODE_SPACING = 260;

function mountCanvas(nodes: AtlasNode[], edges: AtlasEdge[] = []): void {
  // A test that focuses a field — typing a path, writing a note — can scroll the page, and
  // the next test's host is then appended below the fold. `elementFromPoint` answers `null`
  // for a point outside the viewport, so a hit test would fail with "(nothing)" and read
  // like a clipping bug in the card.
  window.scrollTo(0, 0);

  host = document.createElement('div');
  host.style.width = '1200px';
  host.style.height = '800px';
  document.body.append(host);

  // Nodes have to be spaced out. Left at the same position they stack, and the
  // one on top is the one hit testing finds — so a probe aimed at the first
  // card reports an element with exactly the right classes and the wrong
  // identity, which reads like a styling bug rather than a fixture one.
  const spaced = nodes.map((node, index) => ({
    ...node,
    position: { x: index * NODE_SPACING, y: 0 },
  }));

  mounted = mount(AtlasCanvas, {
    target: host,
    props: { nodes: spaced, edges, onskipped: () => {}, onselect: () => {} },
  });
  flushSync();
}

/**
 * The whole app, which is the only way to reach the inspector: it owns the
 * selection, and the canvas deliberately does not.
 *
 * It takes a way to import a directory because the app takes one. That injection is what
 * lets this lane test Door B with no server behind it — and it is also what keeps the app
 * out of the program that imports the server's types.
 */
/**
 * A session whose source never answers, one per mount.
 *
 * Built from the real module rather than stubbed: what these tests need is the shell's project half
 * sitting still, and a hand-written `ProjectSession` would be a second description of it.
 */
function idleProjects(): ProjectSession {
  return projectSession({
    async open() {
      return { ok: false as const, code: 'UNREACHABLE' as const, message: 'no server in this lane' };
    },
    async upload() {
      return { ok: false as const, code: 'UNREACHABLE' as const, message: 'no server in this lane' };
    },
    async save() {
      return { ok: false as const, code: 'UNREACHABLE' as const, message: 'no server in this lane' };
    },
    close() {},
  });
}

function mountApp(importDirectory: DirectorySource = noImport): void {
  window.scrollTo(0, 0);

  host = document.createElement('div');
  host.style.width = '1200px';
  host.style.height = '800px';
  document.body.append(host);
  mounted = mount(App, {
    target: host,
    props: { importDirectory, projects: idleProjects() },
  });
  flushSync();
}

/** The default source: answers, and never reaches a server. */
const noImport: DirectorySource = async () => ({
  ok: false,
  code: 'UNREACHABLE',
  message: '',
});

/** Type a path into the header and submit it, the way a user would. */
async function submitPath(path: string): Promise<void> {
  const field = document.querySelector<HTMLInputElement>('.import input')!;
  await userEvent.fill(field, path);
  document.querySelector<HTMLFormElement>('.import')!.requestSubmit();
  flushSync();
}

/**
 * Drop files the way the app receives them. A real `DataTransfer` is used rather
 * than calling the handler, because how the files arrive is part of what the
 * canvas does.
 *
 * Identity is the content hash, so a second drop of the same 1x1 PNG would be
 * refused as a duplicate; `tag` pads the bytes to make each drop its own file.
 */
async function dropImages(count = 1, tag = 0): Promise<void> {
  const transfer = new DataTransfer();
  for (let index = 0; index < count; index += 1) {
    transfer.items.add(
      new File([pixelPngBytes(tag + index)], `drop-${tag}-${index}.png`, {
        type: 'image/png',
      }),
    );
  }

  const stage = document.querySelector('.stage')!;
  const box = stage.getBoundingClientRect();
  stage.dispatchEvent(
    new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
      clientX: box.x + 300,
      clientY: box.y + 300,
    }),
  );

  // Ingesting is asynchronous — reading, hashing and parsing — so wait for the
  // result rather than for a frame.
  await expect
    .poll(() => document.querySelectorAll('.svelte-flow__node').length)
    .toBe(count);
  await settle();
}

/** The cards on the canvas, in DOM order. */
function cards(): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>('.svelte-flow__node'),
  ];
}

/** A handle inside a card. The cards carry generated ids, so they are found by position. */
function handleOf(
  index: number,
  kind: 'source' | 'target',
): HTMLElement {
  return cards()[index]!.querySelector<HTMLElement>(
    `.svelte-flow__handle.${kind}`,
  )!;
}

afterEach(() => {
  if (mounted) unmount(mounted);
  host?.remove();
  mounted = undefined;
  host = undefined;
});

/**
 * Svelte Flow measures nodes with a ResizeObserver and the minimap depends on
 * those measurements, so nothing is laid out on the frame the canvas mounts.
 */
async function settle(frames = 4): Promise<void> {
  for (let index = 0; index < frames; index += 1) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    flushSync();
  }
}

/** Resolve a theme variable to the string `getComputedStyle` would report. */
function resolveToken(name: string): string {
  const probe = document.createElement('div');
  probe.style.color = `var(${name})`;
  document.body.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

/** A readable name for whatever the hit test actually landed on. */
function describeElement(element: Element | null): string {
  if (!element) return '(nothing)';
  const className =
    typeof element.className === 'string' ? element.className.trim() : '';
  const suffix = className ? `.${className.split(/\s+/).join('.')}` : '';
  return `${element.tagName.toLowerCase()}${suffix}`;
}

describe('a node cover', () => {
  test('renders the bytes the drop brought', async () => {
    mountCanvas([makeNode('a')]);
    await settle();

    const cover = document.querySelector<HTMLImageElement>(
      '.card .cover img',
    );
    expect(cover).not.toBeNull();

    // The URL has to resolve to real bytes. A resolver that returned a path nobody
    // serves yet would leave a broken image inside a card that still measures
    // correctly — which no other test in this file would notice, because the card's
    // size comes from CSS rather than from the image.
    expect(cover!.src).toMatch(/^blob:/);
    await expect.poll(() => cover!.naturalWidth).toBeGreaterThan(0);
  });

  test('an image nobody can fetch is a placeholder, on the first paint', () => {
    const gone = makeNode('gone');
    markUnavailable(gone.data.batch.images[0]!);
    mountCanvas([gone]);

    // Deliberately no `await`: the point of marking an image unavailable up front is that nothing
    // has to ask a route and watch it fail first. Without the mark this element would be an `<img>`
    // pointed at the API, and the assertion below would fail here — deterministically, because a
    // failed request needs at least a task to come back, and this runs in the same tick.
    flushSync();

    expect(document.querySelector('.card .cover img')).toBeNull();
    const placeholder = document.querySelector('.card .cover .placeholder');
    expect(placeholder).not.toBeNull();
    expect(placeholder!.getAttribute('title')).toContain(
      gone.data.batch.images[0]!.asset.name,
    );
  });

  test('the placeholder is the same box as a picture', () => {
    const gone = { ...makeNode('gone'), position: { x: 400, y: 0 } };
    markUnavailable(gone.data.batch.images[0]!);
    mountCanvas([makeNode('ok'), gone]);
    flushSync();

    const box = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) throw new Error(`no ${selector}`);
      return element.getBoundingClientRect();
    };

    const picture = box('.svelte-flow__node[data-id="ok"] .cover img');
    const placeholder = box(
      '.svelte-flow__node[data-id="gone"] .cover .placeholder',
    );

    // What the placeholder stands in for is the picture, so those two are the boxes to compare —
    // not the frames around them, which are the card's CSS and would hide a placeholder that had
    // collapsed to nothing. The height is asserted outright as well: a card whose height came from
    // its image would shrink the moment the image was replaced, and a node's handles straddle the
    // card's edge.
    expect(placeholder.width).toBeCloseTo(picture.width, 0);
    expect(placeholder.height).toBeCloseTo(picture.height, 0);
    expect(placeholder.height).toBeCloseTo(200, 0);
  });
});

describe('the sidebar filmstrip', () => {
  /**
   * The sidebar on its own, for the assertions that are about its own layout.
   *
   * `NodeDetails` is a plain component — no Svelte Flow context, no handles — so it mounts without a
   * canvas, which is the difference between measuring this panel and measuring the whole app.
   */
  function mountNodeDetails(node: AtlasNode): void {
    window.scrollTo(0, 0);
    host = document.createElement('div');
    // The panel's own content width: 340px less its 12px of padding, on both sides.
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
        oncover: () => {},
      },
    });
    flushSync();
  }

  /**
   * The app with one imported batch of `count` images, and its sidebar open.
   *
   * Door B rather than a drop, because a batch of several images is what this needs and a drop of
   * identical bytes is one image: the images are scanned ones, so their bytes are on the server's
   * side and this lane has no server — which matters for nothing here, since what these tests
   * measure is a box and two keys.
   */
  async function openSidebarWith(count: number): Promise<AtlasBatch> {
    const batch: AtlasBatch = {
      id: 'sidebar',
      software: 'comfyui',
      images: Array.from({ length: count }, (_, index) =>
        makeScannedImage(index + 1),
      ),
      issues: [],
    };
    mountApp(async () => ({ ok: true, batches: [batch], skipped: [] }));

    await submitPath('/renders');
    await expect
      .poll(() => document.querySelectorAll('.svelte-flow__node').length)
      .toBe(1);
    await userEvent.click(
      document.querySelector<HTMLElement>('.svelte-flow__node .card')!,
    );
    await expect
      .poll(() => Boolean(document.querySelector('.inspector')))
      .toBe(true);

    return batch;
  }

  test('shows the active image at the panel width, and does not crop it', () => {
    const node = makeNode('n_1', {}, 2);
    mountNodeDetails(node);

    const main = document.querySelector<HTMLElement>('.main')!;
    const image = main.querySelector('img')!;
    const box = main.getBoundingClientRect();

    // Square, and filled by the picture — the box the arrows move through is the same box whatever
    // comes next, so nothing below it shifts as they are pressed.
    expect(box.width).toBeCloseTo(316, 0);
    expect(box.height).toBeCloseTo(316, 0);
    // The panel's full width, less the 1px frame on each side: the picture fills the frame rather
    // than sitting in it. (Measured, after an assertion of mine claimed 316 here and was wrong.)
    expect(image.getBoundingClientRect().width).toBeCloseTo(box.width - 2, 0);

    // `cover` fills a frame by cropping, which is right for a card whose job is recognition and
    // wrong here: this image exists to be looked at.
    expect(getComputedStyle(image).objectFit).toBe('contain');
  });

  test('the arrows step through the batch, and do not move the node', async () => {
    const batch = await openSidebarWith(3);
    const transform = () =>
      document.querySelector<HTMLElement>('.svelte-flow__node')!.style
        .transform;
    const shown = () =>
      document
        .querySelector('.inspector .file .name')
        ?.textContent?.trim() ?? '';

    const before = transform();
    expect(shown()).toBe(batch.images[0]!.asset.name);

    await userEvent.click(document.querySelector<HTMLElement>('.inspector .main')!);
    await userEvent.keyboard('{ArrowRight}');

    await expect.poll(shown).toBe(batch.images[1]!.asset.name);

    // The library binds the arrows to its own selection element, not to the window, so momentum from
    // pressing them should stop at this div. Asserted because "should" is how a canvas starts moving
    // one node at a time.
    expect(transform()).toBe(before);
  });

  test('Delete with the picture focused does not delete the node', async () => {
    await openSidebarWith(2);

    await userEvent.click(document.querySelector<HTMLElement>('.inspector .main')!);
    await userEvent.keyboard('{Delete}');
    flushSync();

    // The canvas deletes the *selected* node on `Delete` from a listener on `window`, and its guard
    // spares inputs, textareas and contenteditable elements — this div is none of those. Without the
    // stopPropagation in `NodeDetails`, the node this picture belongs to is gone.
    expect(document.querySelectorAll('.svelte-flow__node')).toHaveLength(1);
  });

  test('a pinned image is the one the card shows', async () => {
    // The whole path, through the real control: walk to the second image, pin it, and the card on the
    // canvas changes. `covers.md` §8's first row — the mutation it has to catch is a card that still
    // reads `batch.images[0]`, which is what it did until this existed.
    const batch = await openSidebarWith(3);
    /*
     * What the cover names, rather than its `src`: these are scanned images and this lane has no
     * server, so the bytes are a route that 404s and `AssetView` replaces the picture with the
     * placeholder — which carries the same name in its `title`. Either answer proves the same claim,
     * and this one cannot be defeated by the fixture's own success at fetching.
     *
     * `startsWith` because the placeholder's title is the name plus why it is not a picture.
     */
    const coverName = () =>
      document
        .querySelector('.svelte-flow__node .cover [title]')
        ?.getAttribute('title') ?? '';
    const shown = () =>
      document.querySelector('.inspector .file .name')?.textContent?.trim() ?? '';

    /** Whether the cover is showing the image with this name. `startsWith` for the placeholder's tail. */
    const coverIs = (name: string) => coverName().startsWith(name);

    expect(
      coverIs(batch.images[0]!.asset.name),
      `the cover shows ${coverName()}`,
    ).toBe(true);
    expect(coverIs(batch.images[1]!.asset.name)).toBe(false);

    await userEvent.click(
      document.querySelector<HTMLElement>('.inspector .main')!,
    );
    await userEvent.keyboard('{ArrowRight}');
    await expect.poll(shown).toBe(batch.images[1]!.asset.name);

    await userEvent.click(document.querySelector<HTMLElement>('.inspector .pin')!);
    flushSync();

    await expect
      .poll(() => coverIs(batch.images[1]!.asset.name))
      .toBe(true);

    // And the control now says so instead of offering to pin what is already true. A button that
    // still said "use this image as the cover" would be claiming the pin had not happened.
    expect(
      document.querySelector<HTMLButtonElement>('.inspector .pin')!.disabled,
    ).toBe(true);

    // The batch itself is untouched: a pin chooses among the images a node has, it does not reorder
    // them, which is what the filmstrip would show.
    expect(
      document.querySelectorAll('.inspector .thumb'),
    ).toHaveLength(3);
  });

  test('remembers which image of which node you were looking at', async () => {
    const first: AtlasBatch = {
      id: 'first',
      software: 'comfyui',
      images: [makeScannedImage(1), makeScannedImage(2), makeScannedImage(3)],
      issues: [],
    };
    const second: AtlasBatch = {
      id: 'second',
      software: 'comfyui',
      images: [makeScannedImage(11), makeScannedImage(12)],
      issues: [],
    };
    mountApp(async () => ({ ok: true, batches: [first, second], skipped: [] }));

    await submitPath('/renders');
    await expect
      .poll(() => document.querySelectorAll('.svelte-flow__node').length)
      .toBe(2);

    const cards = [
      ...document.querySelectorAll<HTMLElement>('.svelte-flow__node .card'),
    ];
    const shown = () =>
      document.querySelector('.inspector .file .name')?.textContent?.trim() ??
      '';
    const focusPicture = async () =>
      userEvent.click(
        document.querySelector<HTMLElement>('.inspector .main')!,
      );

    // The first node, walked to its third image. The first assertion is also how this test knows
    // which card is which batch.
    await userEvent.click(cards[0]!);
    await expect.poll(shown).toBe(first.images[0]!.asset.name);
    await focusPicture();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    await expect.poll(shown).toBe(first.images[2]!.asset.name);

    // The second node is its own place: nothing has been looked at there, so it starts at its first.
    await userEvent.click(cards[1]!);
    await expect.poll(shown).toBe(second.images[0]!.asset.name);
    await focusPicture();
    await userEvent.keyboard('{ArrowRight}');
    await expect.poll(shown).toBe(second.images[1]!.asset.name);

    // And going back finds what was left there — the whole point, because `Inspector` remounts this
    // panel on every selection and the index used to die with it.
    await userEvent.click(cards[0]!);
    await expect.poll(shown).toBe(first.images[2]!.asset.name);
    await userEvent.click(cards[1]!);
    await expect.poll(shown).toBe(second.images[1]!.asset.name);
  });

  test('a thumbnail nobody can fetch is a placeholder, and only that one', () => {
    const node = makeNode('n_1', {}, 2);
    markUnavailable(node.data.batch.images[0]!);
    mountNodeDetails(node);

    // A component shared by two call sites is only shared where both of them use it: the card's
    // cover and this filmstrip are the two, and this is the second one asserting it.
    //
    // The fixture marks an image that has bytes, which the app never does — `open` is the only
    // source of marks, and an image it reports missing is one with no bytes at all. That is the
    // price of determinism here: a scanned image would also become a placeholder, but only once a
    // request had failed, and this test wants to be about the mark rather than about a race.
    const thumbs = document.querySelectorAll('.thumb');
    expect(thumbs).toHaveLength(2);
    expect(thumbs[0]!.querySelector('img')).toBeNull();
    expect(thumbs[0]!.querySelector('.placeholder')).not.toBeNull();
    // And the other one is still a picture: the mark is about one image, not the batch.
    expect(thumbs[1]!.querySelector('img')).not.toBeNull();
  });
});

describe('importing a directory', () => {
  test('places batches handed to it from outside, with no drop', async () => {
    mountCanvas([]);
    // The canvas exposes this because placing a node needs the viewport, and the app that
    // asked the server has no viewport to speak of.
    mounted!.addBatches([makeBatch('imported', 2)]);
    flushSync();

    expect(cards()).toHaveLength(1);
  });

  test('imports what the server reports, with the cover served rather than owned', async () => {
    const batch: AtlasBatch = {
      id: 'scanned',
      software: 'comfyui',
      images: [makeScannedImage(1), makeScannedImage(2)],
      issues: [],
    };
    mountApp(async () => ({ ok: true, batches: [batch], skipped: [] }));

    await submitPath('/renders');
    await expect
      .poll(() => document.querySelectorAll('.svelte-flow__node').length)
      .toBe(1);

    // The difference between the doors: a dropped image is rendered from a blob the browser holds,
    // and a scanned one from a URL the server answers. Nothing here has bytes, so the URL is the
    // route — and this lane has no backend at all, so what ends up on screen is the placeholder
    // rather than a broken glyph. Both halves of that are worth asserting: the route is the app's
    // doing, the placeholder is what a person sees when the route has nothing behind it.
    const image = batch.images[0]!;
    expect(displayUrl(image)).toBe(`${API_PREFIX}/asset/${image.asset.hash}`);
    await expect
      .poll(() => document.querySelector('.card .cover .placeholder'))
      .not.toBeNull();
  });

  test('says why when the directory cannot be read, and adds nothing', async () => {
    mountApp(async () => ({
      ok: false,
      code: 'DIR_UNREADABLE',
      message: 'Cannot read /elsewhere: ENOENT',
    }));

    await submitPath('/elsewhere');

    // The server's own words, shown beside the translated line — so this cannot pass on an
    // empty notice, and it cannot pass on a message the app invented.
    await expect
      .poll(() => document.querySelector('.notice')?.textContent ?? '')
      .toContain('Cannot read /elsewhere: ENOENT');
    expect(document.querySelectorAll('.svelte-flow__node')).toHaveLength(0);
  });
});

describe('the heavy members, when the bytes are elsewhere', () => {
  test('offers both sections, and says so when it cannot read them', async () => {
    // Where every scanned image starts: a digest, and no bytes in the browser. There is no
    // server behind this lane either, so the path that runs is the honest failure — the one
    // that has to be distinguishable from "there is nothing to show".
    const batch: AtlasBatch = {
      id: 'scanned',
      software: 'comfyui',
      images: [makeScannedImage(1)],
      issues: [],
    };
    mountApp(async () => ({ ok: true, batches: [batch], skipped: [] }));

    await submitPath('/renders');
    await expect
      .poll(() => document.querySelectorAll('.svelte-flow__node').length)
      .toBe(1);

    await userEvent.click(
      document.querySelector<HTMLElement>('.svelte-flow__node .card')!,
    );
    await expect
      .poll(() => document.querySelectorAll('.inspector .dump').length)
      .toBe(2);

    document.querySelector<HTMLElement>('.inspector .dump summary')!.click();

    // Reading waits for the section to open, and then has to fetch bytes this browser never
    // held. It gets nothing, and that is what it has to say.
    await expect
      .poll(
        () => document.querySelector('.inspector .dump .note')?.textContent ?? '',
      )
      .not.toBe('');
    expect(document.querySelector('.inspector .dump pre')).toBeNull();
  });

  test('shows none for a dropped image that has nothing to show', async () => {
    mountApp();
    await dropImages();

    await userEvent.click(
      document.querySelector<HTMLElement>('.svelte-flow__node .card')!,
    );
    await expect
      .poll(() => Boolean(document.querySelector('.inspector')))
      .toBe(true);

    // A 1x1 PNG carries no metadata, and its bytes *are* here — so absent means there is
    // nothing there, and no section belongs on screen. This is the contrast the digest's
    // missing `raw` would otherwise be unable to make.
    expect(document.querySelectorAll('.inspector .dump')).toHaveLength(0);
  });
  test('start fresh when the inspector moves to another image', async () => {
    const batch: AtlasBatch = {
      id: 'scanned',
      software: 'comfyui',
      images: [makeScannedImage(1), makeScannedImage(2)],
      issues: [],
    };
    mountApp(async () => ({ ok: true, batches: [batch], skipped: [] }));

    await submitPath('/renders');
    await expect
      .poll(() => document.querySelectorAll('.svelte-flow__node').length)
      .toBe(1);
    await userEvent.click(
      document.querySelector<HTMLElement>('.svelte-flow__node .card')!,
    );
    await expect
      .poll(() => document.querySelectorAll('.inspector .dump').length)
      .toBe(2);

    // Read one, so the section holds both a result and an open state that belong to *this*
    // image.
    document.querySelector<HTMLElement>('.inspector .dump summary')!.click();
    await expect
      .poll(() => document.querySelectorAll('.inspector .dump[open]').length)
      .toBe(1);

    // Move the inspector to the other image. That dump described the first one, and a
    // `<details>` that stayed mounted would go on showing it. Waiting for the count to fall
    // back to zero is what makes this a test of the key: without it, the open state survives
    // and this times out rather than passing.
    await userEvent.click(
      document.querySelectorAll<HTMLElement>('.inspector .thumb')[1]!,
    );

    await expect
      .poll(() => document.querySelectorAll('.inspector .dump[open]').length)
      .toBe(0);
  });
});

describe('connection handles', () => {
  test('are hit-testable across their whole width', async () => {
    mountCanvas([makeNode('a'), makeNode('b')]);
    await settle();

    const handle = document.querySelector<HTMLElement>(
      '.svelte-flow__node[data-id="a"] .svelte-flow__handle.source',
    );
    expect(handle).not.toBeNull();

    const box = handle!.getBoundingClientRect();
    expect(box.width).toBeGreaterThan(0);

    // The invariant: nothing clips the handle. A card with `overflow: hidden`
    // leaves only the inner sliver hittable, and a near-miss does not then fail
    // cleanly — it falls through to the node's drag handler and *moves the node*,
    // which reads as a completely different bug.
    //
    // Each probe records what it landed on instead, so a failure names the
    // culprit rather than just reporting a count.
    const probes = [];
    for (let dx = 0.5; dx < box.width; dx += 1) {
      const x = box.x + dx;
      const y = box.y + box.height / 2;
      const found = document.elementFromPoint(x, y);
      probes.push({ hit: found === handle, found: describeElement(found) });
    }

    expect(probes.filter((probe) => !probe.hit)).toEqual([]);
  });
});

describe('zoom compensation', () => {
  test('keeps handles and edges the same size on screen when zoomed out', async () => {
    mountCanvas([makeNode('a'), makeNode('b')], [makeEdge('a', 'b')]);
    await settle();

    const zoom = () =>
      new DOMMatrixReadOnly(
        getComputedStyle(
          document.querySelector('.svelte-flow__viewport')!,
        ).transform,
      ).a;

    const handleWidth = () =>
      document
        .querySelector('.svelte-flow__node[data-id="a"] .svelte-flow__handle.source')!
        .getBoundingClientRect().width;

    // The stroke is authored in user units, so what matters is the width after
    // the viewport has scaled it.
    const strokeOnScreen = () => {
      const path = document.querySelector('.svelte-flow__edge path')!;
      return parseFloat(getComputedStyle(path).strokeWidth) * zoom();
    };

    const before = { zoom: zoom(), handle: handleWidth(), stroke: strokeOnScreen() };

    // Through the canvas's own control, so the viewport changes the way it does
    // in the app rather than by reaching into library internals.
    const zoomOut = document.querySelector<HTMLButtonElement>(
      '.svelte-flow__controls-zoomout',
    )!;
    for (let step = 0; step < 4; step += 1) {
      zoomOut.click();
      await settle(1);
    }

    const after = { zoom: zoom(), handle: handleWidth(), stroke: strokeOnScreen() };

    // Without this the rest could pass on an unchanged viewport.
    expect(after.zoom).toBeLessThan(before.zoom * 0.6);

    // The handle's whole box is counter-scaled, dot and grab area together.
    expect(after.handle).toBeCloseTo(before.handle, 0);
    // And the edge's stroke stays a hairline rather than fading to nothing.
    expect(after.stroke).toBeCloseTo(before.stroke, 0);
  });
});

describe('edges into a turning point', () => {
  test('are drawn in the pivot colour, unlike an ordinary edge', async () => {
    mountCanvas(
      [makeNode('a'), makeNode('pivot', { pivot: true }), makeNode('c')],
      [makeEdge('a', 'pivot'), makeEdge('pivot', 'c')],
    );
    await settle();

    const strokes = [
      ...document.querySelectorAll<SVGPathElement>('.svelte-flow__edge path'),
    ].map((path) => getComputedStyle(path).stroke);

    // Three nodes, two edges: one arrives at the turning point and one leaves it.
    // Only the arrival is the jump worth marking, and the flag is read off the
    // target node rather than stored on the edge.
    expect(
      strokes.filter((stroke) => stroke === resolveToken('--pivot')),
    ).toHaveLength(1);
  });
});

describe('node card', () => {
  test('carries the count and the tool, and no seed list', async () => {
    mountCanvas([makeNode('a', {}, 4)]);
    await settle();

    const card = document.querySelector<HTMLElement>('.svelte-flow__node .card');
    expect(card).not.toBeNull();

    expect(card!.querySelector('.count')?.textContent?.trim()).not.toBe('');
    expect(card!.textContent).toContain('ComfyUI');

    // Seeds were deliberately taken off the card: they are the inspector's job,
    // and on the canvas they were the longest line for information nobody reads
    // there. Asserting on the word rather than on a translated label keeps this
    // independent of the locale.
    expect(card!.textContent?.toLowerCase()).not.toContain('seed');
  });
});

describe('turning points', () => {
  test('are drawn in the pivot colour, on the card and on the minimap', async () => {
    mountCanvas([makeNode('plain'), makeNode('pivot', { pivot: true })]);
    await settle();
    await expect
      .poll(
        () => document.querySelectorAll('.svelte-flow__minimap-node').length,
      )
      .toBe(2);

    const cards = [
      ...document.querySelectorAll<HTMLElement>('.svelte-flow__node .card'),
    ];
    const pivotCard = cards.find((card) => card.classList.contains('pivot'));
    const plainCard = cards.find((card) => !card.classList.contains('pivot'));
    expect(pivotCard).toBeDefined();
    expect(plainCard).toBeDefined();

    // Compared against the resolved token rather than a literal, so this holds
    // in both themes.
    expect(getComputedStyle(pivotCard!).borderTopColor).toBe(
      resolveToken('--pivot'),
    );
    expect(getComputedStyle(plainCard!).borderTopColor).not.toBe(
      resolveToken('--pivot'),
    );
    expect(getComputedStyle(pivotCard!.querySelector('.meta')!).backgroundColor)
      .toBe(resolveToken('--pivot-soft'));

    // The minimap squares carry no id, so the assertion is about the set: the
    // pivot colour appears exactly once among them.
    const fills = [
      ...document.querySelectorAll<SVGElement>('.svelte-flow__minimap-node'),
    ].map((rect) => getComputedStyle(rect).fill);
    expect(fills.filter((fill) => fill === resolveToken('--pivot')))
      .toHaveLength(1);
  });
});

describe('writing a note', () => {
  test('keeps focus and every character while the node array is rebuilt', async () => {
    mountApp();
    await dropImages();

    // Selecting opens the inspector, and the click has to be a real pointer
    // sequence: the library selects on pointerdown, not on a bare click event.
    const card = document.querySelector<HTMLElement>(
      '.svelte-flow__node .card',
    )!;
    await userEvent.click(card);
    await expect
      .poll(() => Boolean(document.querySelector('.inspector textarea')))
      .toBe(true);

    const field =
      document.querySelector<HTMLTextAreaElement>('.inspector textarea')!;
    field.focus();
    expect(document.activeElement).toBe(field);

    // ASCII on purpose: typing itself is not what is under test, and this keeps
    // the keystrokes unambiguous for `userEvent`.
    const note = 'try a different lora';
    await userEvent.type(field, note);
    await settle();

    expect(field.value).toBe(note);

    // The real invariant. Every keystroke reassigns the whole `nodes` array, so a
    // component that got recreated rather than updated would take focus with it
    // and the next character would go nowhere.
    expect(document.activeElement).toBe(field);
  });
});

describe('connecting two nodes', () => {
  test('records a step, and lets a step branch', async () => {
    mountCanvas([makeNode('a'), makeNode('b'), makeNode('c')]);
    await settle();

    const source = document.querySelector(
      '.svelte-flow__node[data-id="a"] .svelte-flow__handle.source',
    )!;
    const toB = document.querySelector(
      '.svelte-flow__node[data-id="b"] .svelte-flow__handle.target',
    )!;
    const toC = document.querySelector(
      '.svelte-flow__node[data-id="c"] .svelte-flow__handle.target',
    )!;

    const edgeCount = () =>
      document.querySelectorAll('.svelte-flow__edge').length;

    await userEvent.dragAndDrop(source, toB);
    await settle();
    // The precondition for everything below: dragging between handles connects.
    // Without it the rest of this test would pass on a canvas that never connects.
    expect(edgeCount()).toBe(1);

    // A second variant explored from the same image is a second edge, not a
    // replacement, so a used source handle has to stay draggable.
    await userEvent.dragAndDrop(source, toC);
    await settle();
    expect(edgeCount()).toBe(2);

    // The same pair again would stack an invisible duplicate on the first edge.
    // Svelte Flow refuses this itself; the assertion is here to notice if that
    // ever stops being true, because the app leans on the outcome either way.
    await userEvent.dragAndDrop(source, toB);
    await settle();
    expect(edgeCount()).toBe(2);
  });

  test('a hand-drawn edge is the app edge, not the built-in one', async () => {
    mountCanvas([makeNode('a'), makeNode('b')]);
    await settle();

    const source = document.querySelector(
      '.svelte-flow__node[data-id="a"] .svelte-flow__handle.source',
    )!;
    const target = document.querySelector(
      '.svelte-flow__node[data-id="b"] .svelte-flow__handle.target',
    )!;

    await userEvent.dragAndDrop(source, target);
    await settle();

    // The trap this catches: an edge created in `onconnect` arrives with no
    // `type` and silently falls back to the built-in bezier edge, which draws no
    // arrow and no comparison label. Only the app edge sets a marker, so the
    // marker is the thing that proves the right component rendered.
    const drawn = document.querySelector('.svelte-flow__edge path');
    expect(drawn).not.toBeNull();
    expect(drawn!.getAttribute('marker-end')).toBeTruthy();
  });
});

describe('deleting a node', () => {
  test('is offered in the sidebar, and takes the edges with it', async () => {
    mountApp();
    await dropImages();
    await dropImages(1, 1);
    await settle();

    await userEvent.dragAndDrop(handleOf(0, 'source'), handleOf(1, 'target'));
    await settle();
    expect(document.querySelectorAll('.svelte-flow__edge')).toHaveLength(1);

    await userEvent.click(cards()[0]!.querySelector('.card')!);
    await expect
      .poll(() => Boolean(document.querySelector('.inspector .delete')))
      .toBe(true);

    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    await userEvent.click(document.querySelector('.inspector .delete')!);
    await settle();

    expect(cards()).toHaveLength(1);
    // An edge whose endpoint is gone is not a smaller graph, it is a broken one.
    expect(document.querySelectorAll('.svelte-flow__edge')).toHaveLength(0);

    // The batch's object URL is released as well: nothing else holds a reference
    // to it, so deleting a node without this would leak the whole batch.
    const released = revoke.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.startsWith('blob:'));
    expect(released).toHaveLength(1);
    revoke.mockRestore();
  });

  test('works from the keyboard, with Delete as well as Backspace', async () => {
    mountApp();
    await dropImages();

    await userEvent.click(cards()[0]!.querySelector('.card')!);
    await expect
      .poll(() => Boolean(document.querySelector('.inspector')))
      .toBe(true);

    await userEvent.keyboard('{Delete}');
    await settle();
    expect(cards()).toHaveLength(0);
  });

  test('does not fire while a note is being typed', async () => {
    // Binding Delete is only safe because the library ignores keys that land in
    // an input. If that guard ever stopped covering a textarea in the sidebar,
    // Backspace would silently delete the node instead of the character.
    mountApp();
    await dropImages();

    await userEvent.click(cards()[0]!.querySelector('.card')!);
    await expect
      .poll(() => Boolean(document.querySelector('.inspector textarea')))
      .toBe(true);

    const field = document.querySelector<HTMLTextAreaElement>(
      '.inspector textarea',
    )!;
    field.focus();
    await userEvent.type(field, 'abc');
    await userEvent.keyboard('{Backspace}');
    await settle();

    expect(field.value).toBe('ab');
    expect(cards()).toHaveLength(1);
  });
});

describe('writing a note on an edge', () => {
  test('keeps focus and every character while the edge array is rebuilt', async () => {
    mountApp();
    await dropImages();
    await dropImages(1, 1);
    await settle();

    await userEvent.dragAndDrop(handleOf(0, 'source'), handleOf(1, 'target'));
    await settle();

    // The label sits on the edge's midpoint, so it is the one part of an edge
    // that can be clicked without depending on where the curve happens to run.
    // The text is the topmost thing there — clicking the rect behind it is
    // refused as an intercepted pointer event.
    await userEvent.click(
      document.querySelector('.svelte-flow__edge .label text')!,
    );
    await expect
      .poll(() => Boolean(document.querySelector('.inspector textarea')))
      .toBe(true);

    const field = document.querySelector<HTMLTextAreaElement>(
      '.inspector textarea',
    )!;
    field.focus();

    const note = 'raised the lora weight';
    await userEvent.type(field, note);
    await settle();

    expect(field.value).toBe(note);
    expect(document.activeElement).toBe(field);
  });
});

describe('dropping twice in the same place', () => {
  test('does not land the second batch under the first', async () => {
    mountApp();
    // Both drops aim at the same point, which is what a user does when they drop
    // one batch after another without moving the cursor.
    await dropImages();
    await dropImages(1, 1);
    await settle();

    const boxes = cards().map((card) => card.getBoundingClientRect());
    expect(boxes).toHaveLength(2);

    const [first, second] = boxes as [DOMRect, DOMRect];
    const overlapping =
      first.left < second.right &&
      second.left < first.right &&
      first.top < second.bottom &&
      second.top < first.bottom;

    // A node under another one is invisible and unclickable, so the drop looks
    // like it did nothing at all.
    expect(overlapping).toBe(false);
  });
});
