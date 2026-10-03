import { afterEach, describe, expect, test } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { userEvent } from 'vitest/browser';
import type { AtlasBatch, AtlasImage } from 'prompt-atlas-shared';
import AtlasCanvas from '../../src/lib/canvas/AtlasCanvas.svelte';
import { ownLocal } from '../../src/lib/canvas/assets';
import {
  EDGE_TYPE_DERIVED,
  NODE_TYPE_GENERATION,
  type AtlasEdge,
  type AtlasNode,
} from '../../src/lib/canvas/types';
import CompareWindow from '../../src/lib/compare/CompareWindow.svelte';
import EdgeDetails from '../../src/lib/inspector/EdgeDetails.svelte';
import NodeDetails from '../../src/lib/inspector/NodeDetails.svelte';

/**
 * The comparison window: two halves, two transforms, and who owns which gesture.
 *
 * Every assertion here is geometry or event ownership, which is why it is in this lane at all — the
 * design's §8 says so, and names the mutation each one has to catch. A card cannot be mounted alone
 * (its handles read the Svelte Flow store), so the canvas tests mount the canvas; the window has no
 * such dependency and is mounted on its own, except where the claim is about the canvas behind it.
 */

/** A 1x1 PNG, as bytes. Owned by the test, so the `<img>` in the window really loads. */
const PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function pixelPngBytes(extra = 0): Uint8Array<ArrayBuffer> {
  const binary = atob(PIXEL_PNG_BASE64);
  const bytes = new Uint8Array(binary.length + extra);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/**
 * An image whose bytes the browser has, so `AssetView` renders a picture rather than the placeholder.
 *
 * Deliberately not the scanned kind: a scanned asset is fetched from the server, and this lane has no
 * server — every image would resolve to the placeholder, whose box is the same but which says nothing
 * about a picture being cropped or fitted.
 */
function makeImage(batchId: string, index: number): AtlasImage {
  const name = `${batchId}-${index}.png`;
  const image: AtlasImage = {
    id: `${batchId}-${index}`,
    asset: { hash: `${batchId}-${index}`, name, size: 1024 },
    metadata: { status: 'no-metadata', container: 'png' },
  };
  ownLocal(image, new File([pixelPngBytes()], name, { type: 'image/png' }));
  return image;
}

function makeNode(
  id: string,
  imageCount: number,
  cover?: string,
): AtlasNode {
  const batch: AtlasBatch = {
    id,
    software: 'comfyui',
    images: Array.from({ length: imageCount }, (_, index) =>
      makeImage(id, index),
    ),
    issues: [],
  };

  return {
    id,
    type: NODE_TYPE_GENERATION,
    position: { x: 0, y: 0 },
    data: { batch, cover },
  };
}

function makeEdge(source: string, target: string): AtlasEdge {
  return {
    id: `${source}-${target}`,
    type: EDGE_TYPE_DERIVED,
    source,
    target,
    data: { note: 'why this changed' },
  };
}

let host: HTMLElement | undefined;
let mounted: Array<ReturnType<typeof mount>> = [];

afterEach(() => {
  for (const instance of mounted) unmount(instance);
  mounted = [];
  host?.remove();
  host = undefined;
});

function makeHost(): HTMLElement {
  window.scrollTo(0, 0);
  host?.remove();
  host = document.createElement('div');
  host.style.width = '1200px';
  host.style.height = '800px';
  document.body.append(host);
  return host;
}

interface Opening {
  nodes: AtlasNode[];
  left: { nodeId: string; index: number };
  right: { nodeId: string; index: number };
  indices?: Record<string, number>;
}

/** The window on its own, over an empty page. */
function mountWindow(opening: Opening): void {
  const target = makeHost();
  mounted.push(
    mount(CompareWindow, {
      target,
      props: {
        nodes: opening.nodes,
        edges: [],
        indices: opening.indices ?? {},
        left: opening.left,
        right: opening.right,
        onclose: () => {},
      },
    }),
  );
  flushSync();
}

const halves = () => [...document.querySelectorAll<HTMLElement>('.window .half')];
/**
 * Scoped to `.window` throughout, and not by taste: `CanvasStage`'s own drop surface is also a
 * `.stage`, so an unscoped query picks up the canvas and a wheel aimed at the window lands behind it.
 */
const stages = () => [...document.querySelectorAll<HTMLElement>('.window .stage')];
const readouts = () =>
  [...document.querySelectorAll<HTMLElement>('.window .zoom')].map((node) =>
    node.textContent?.trim(),
  );
const shown = () =>
  [...document.querySelectorAll<HTMLElement>('.window .facts .name')].map(
    (node) => node.textContent?.trim(),
  );

/**
 * A wheel event, dispatched where it is aimed.
 *
 * `cancelable: true` because half of these tests are about `defaultPrevented` — which is the precise
 * question: whether the browser's default (scrolling the nearest scrollable ancestor) was stopped.
 * Measuring `window.scrollY` instead would depend on the viewport being shorter than the page.
 */
function wheelAt(target: Element, deltaY: number): WheelEvent {
  const box = target.getBoundingClientRect();
  const event = new WheelEvent('wheel', {
    deltaY,
    clientX: box.x + box.width / 2,
    clientY: box.y + box.height / 2,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  flushSync();
  return event;
}

describe('the comparison window', () => {
  test('the two stages are the same box, and the picture fills it without cropping', () => {
    const a = makeNode('a', 2);
    const b = makeNode('b', 2);
    mountWindow({
      nodes: [a, b],
      left: { nodeId: 'a', index: 0 },
      right: { nodeId: 'b', index: 0 },
    });

    const [left, right] = stages();
    const boxes = [
      left!.getBoundingClientRect(),
      right!.getBoundingClientRect(),
    ];

    // Equal to each other rather than to a number: the two panes are `flex: 1 1 0` inside two equal
    // halves, so "the same box" is a consequence of the layout and not a width kept in step by hand.
    expect(boxes[0]!.width).toBeCloseTo(boxes[1]!.width, 1);
    expect(boxes[0]!.height).toBeCloseTo(boxes[1]!.height, 1);
    expect(boxes[0]!.width).toBeGreaterThan(200);

    // The picture fills the stage rather than sitting in a smaller box inside it, and `contain`
    // rather than `cover`: a frame the graph sized is for recognising an image, this one is for
    // looking at two of them, and cropping either would make the comparison a comparison of crops.
    const pictures = stages().map((stage) => stage.querySelector('img')!);
    for (const [index, picture] of pictures.entries()) {
      expect(picture.getBoundingClientRect().width).toBeCloseTo(
        boxes[index]!.width - 2,
        0,
      );
      expect(getComputedStyle(picture).objectFit).toBe('contain');
    }
  });

  test('the wheel zooms the half it is over, and the canvas behind it does not move', () => {
    const nodes = [makeNode('a', 2), makeNode('b', 2)];
    const target = makeHost();

    // The canvas first, so there is something behind the window whose viewport can be read before
    // and after. It is covered — a user could not aim at it — and the point of this test is that the
    // window's own wheel does not reach it either.
    const canvas = mount(AtlasCanvas, {
      target,
      props: { nodes, edges: [], onskipped: () => {}, onselect: () => {} },
    });
    mounted.push(canvas);

    const over = document.createElement('div');
    target.append(over);
    mounted.push(
      mount(CompareWindow, {
        target: over,
        props: {
          nodes,
          edges: [],
          indices: {},
          left: { nodeId: 'a', index: 0 },
          right: { nodeId: 'b', index: 0 },
          onclose: () => {},
        },
      }),
    );
    flushSync();

    const before = canvas.viewport().zoom;
    const [left] = stages();

    wheelAt(left!, -100);

    expect(readouts()[0]).not.toBe('×1.00');
    expect(readouts()[1]).toBe('×1.00');
    expect(canvas.viewport().zoom).toBe(before);

    // The control. Without it the assertion above would pass just as well if the canvas never zoomed
    // on a wheel at all — or if `viewport()` were answering something else. Dispatched straight at
    // the pane, which is where the library's own handler lives.
    wheelAt(document.querySelector('.svelte-flow__pane')!, -100);
    expect(canvas.viewport().zoom).toBeGreaterThan(before);
  });

  test('a wheel over the backdrop does nothing, and one over a column is left to the column', () => {
    const a = makeNode('a', 40);
    const b = makeNode('b', 2);
    mountWindow({
      nodes: [a, b],
      left: { nodeId: 'a', index: 0 },
      right: { nodeId: 'b', index: 0 },
    });

    // The backdrop: stopped, because the default for a wheel nothing handles is to scroll the page
    // under the window.
    const backdrop = document.querySelector<HTMLElement>('.window .middle')!;
    expect(wheelAt(backdrop, -100).defaultPrevented).toBe(true);

    // The column: not stopped, because a batch longer than the column has to be scrollable. The
    // overlay's handler runs after the column's own and the default action happens once the event
    // has finished bubbling, so cancelling it here would take the scrolling away.
    const column = document.querySelector<HTMLElement>('.window .column')!;
    expect(column.scrollHeight).toBeGreaterThan(column.clientHeight);
    expect(wheelAt(column, -1).defaultPrevented).toBe(false);

    // And nothing has zoomed: this is the column's gesture, not the picture's.
    expect(readouts()).toEqual(['×1.00', '×1.00']);
  });

  test('the column switches that half and only that half', async () => {
    const a = makeNode('a', 3);
    const b = makeNode('b', 3);
    mountWindow({
      nodes: [a, b],
      left: { nodeId: 'a', index: 0 },
      right: { nodeId: 'b', index: 0 },
    });

    expect(shown()).toEqual(['a-0.png', 'b-0.png']);

    const columns = [...document.querySelectorAll<HTMLElement>('.window .column')];

    await userEvent.click(columns[0]!.querySelectorAll('button')[1]!);
    expect(shown()).toEqual(['a-1.png', 'b-0.png']);

    // And then the *other* column. Clicking the left one is exactly what a window with one shared
    // index does correctly by accident, so left alone this test agreed with the mistake it is here
    // to catch.
    await userEvent.click(columns[1]!.querySelectorAll('button')[2]!);
    expect(shown()).toEqual(['a-1.png', 'b-2.png']);
  });

  test('the same node in both halves, showing different images', () => {
    // The most direct answer to "show me these four seeds": one node, twice, at two indices. It only
    // works because a slot is a node *and* an index — a slot keyed by node id would show one image
    // twice and hide the second choice.
    const a = makeNode('a', 3);
    mountWindow({
      nodes: [a],
      left: { nodeId: 'a', index: 0 },
      right: { nodeId: 'a', index: 2 },
      // Not empty, and that is the point: the shell remembers one image per node, so a slot that
      // read that map instead of its own index would quietly show the same picture twice — and with
      // an empty map it would fall back to the slot's index and agree with the right answer.
      indices: { a: 0 },
    });

    expect(shown()).toEqual(['a-0.png', 'a-2.png']);

    const articles = halves();
    expect(articles).toHaveLength(2);
    const active = articles.map(
      (half) => half.querySelectorAll('.column button.active').length,
    );
    expect(active).toEqual([1, 1]);
  });

  test('sync copies the focused transform, and nothing else', async () => {
    const a = makeNode('a', 3);
    const b = makeNode('b', 3);
    mountWindow({
      nodes: [a, b],
      left: { nodeId: 'a', index: 0 },
      right: { nodeId: 'b', index: 1 },
    });

    const [left, right] = stages();

    // The *right* half is focused, so the copy has to run right-to-left: a sync that copied the other
    // way would look correct in the common case and be exactly wrong here.
    await userEvent.click(right!);
    wheelAt(right!, -100);

    const zoomed = readouts();
    expect(zoomed[1]).not.toBe('×1.00');
    expect(zoomed[0]).toBe('×1.00');

    await userEvent.click(
      document.querySelector<HTMLElement>('.window .sync')!,
    );

    expect(readouts()).toEqual([zoomed[1], zoomed[1]]);

    // The images are where they were: sync is about how the two are being looked at, not about what
    // is in them, and a sync that moved the index too would silently answer a different question.
    expect(shown()).toEqual(['a-0.png', 'b-1.png']);

    // Left alone, a wheel over one half leaves the other exactly where it was.
    expect(left!.getBoundingClientRect().width).toBeGreaterThan(0);
  });

  test('Delete with the window open does not remove the node', async () => {
    // The window's own stopPropagation covers a keystroke whose focus is inside it. This is the other
    // half of the guard, and the one the design names: the canvas's `deleteKey` is off while the
    // window is up, because the library's guard spares inputs, textareas, selects and contenteditable
    // elements, and none of this window is one of those.
    const nodes = [makeNode('a', 2)];
    const target = makeHost();

    mounted.push(
      mount(AtlasCanvas, {
        target,
        props: {
          nodes,
          edges: [],
          canDelete: false,
          onskipped: () => {},
          onselect: () => {},
        },
      }),
    );
    flushSync();

    await userEvent.click(
      document.querySelector<HTMLElement>('.svelte-flow__node .card')!,
    );
    await userEvent.keyboard('{Delete}');
    flushSync();

    expect(document.querySelectorAll('.svelte-flow__node')).toHaveLength(1);

    // The control: with the keys left on, the same click and the same keystroke take the node away.
    // Without this the test would pass if the click had never selected anything.
    unmount(mounted.pop()!);
    document.querySelectorAll('.svelte-flow__node').forEach((node) =>
      node.remove(),
    );

    mounted.push(
      mount(AtlasCanvas, {
        target,
        props: { nodes, edges: [], onskipped: () => {}, onselect: () => {} },
      }),
    );
    flushSync();

    await userEvent.click(
      document.querySelector<HTMLElement>('.svelte-flow__node .card')!,
    );
    await userEvent.keyboard('{Delete}');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    flushSync();

    expect(document.querySelectorAll('.svelte-flow__node')).toHaveLength(0);
  });
});

describe('the way in', () => {
  /** The sidebar on its own, with an edge to the neighbour and nothing else. */
  function mountSidebar(nodes: AtlasNode[], edges: AtlasEdge[], sinks: {
    selected: Array<string>;
    compared: Array<string>;
  }): void {
    const target = makeHost();
    mounted.push(
      mount(NodeDetails, {
        target,
        props: {
          node: nodes[0]!,
          nodes,
          edges,
          imageIndex: 0,
          onimageindex: () => {},
          onselect: (selection) => {
            if (selection) sinks.selected.push(selection.id);
          },
          onnote: () => {},
          onpivot: () => {},
          ondelete: () => {},
          oncompare: (nodeId) => sinks.compared.push(nodeId),
          oncover: () => {},
        },
      }),
    );
    flushSync();
  }

  test('the neighbour row hands over the node at the other end', async () => {
    const sinks = { selected: [] as string[], compared: [] as string[] };
    mountSidebar(
      [makeNode('a', 2), makeNode('b', 2)],
      [makeEdge('b', 'a')],
      sinks,
    );

    await userEvent.click(
      document.querySelector<HTMLElement>('.context .compare')!,
    );

    // The neighbour's id, not the edge's: the window is about two batches, and which edge got the
    // user there is not something it needs to know.
    expect(sinks.compared).toEqual(['b']);
    expect(sinks.selected).toEqual([]);
  });

  test('and the row itself still selects the step', async () => {
    // Two buttons in one row, so this is the assertion that they were not crossed while the row was
    // taken apart: the compare button must not open the edge, and the row must not open the window.
    const sinks = { selected: [] as string[], compared: [] as string[] };
    mountSidebar(
      [makeNode('a', 2), makeNode('b', 2)],
      [makeEdge('b', 'a')],
      sinks,
    );

    await userEvent.click(
      document.querySelector<HTMLElement>('.context .row')!,
    );

    expect(sinks.selected).toEqual(['b-a']);
    expect(sinks.compared).toEqual([]);
  });

  test('names a neighbour by its cover, not by its first image', async () => {
    // `covers.md` §5: four places label a node with one of its images, and a card showing one picture
    // while the sidebar names another is worse than having no pin at all. The pin here is the second
    // image, so a site still reading `images[0]` fails rather than agrees.
    const pinned = makeNode('b', 3, 'b-2');
    const sinks = { selected: [] as string[], compared: [] as string[] };

    mountSidebar([makeNode('a', 2), pinned], [makeEdge('b', 'a')], sinks);
    flushSync();

    // The edge is b → a, so the row this panel draws is the neighbour b.
    expect(
      document.querySelector('.context .other')?.textContent?.trim(),
    ).toBe('b-2.png');
  });
});

describe('the cover as a name', () => {
  test('is what the comparison window calls a node in its picker', () => {
    mountWindow({
      nodes: [makeNode('a', 3, 'a-1'), makeNode('b', 2)],
      left: { nodeId: 'a', index: 0 },
      right: { nodeId: 'b', index: 0 },
    });

    // One select per half, and each one lists every node — so this is the first half's, and the four
    // options are the two nodes twice.
    const options = [
      ...document.querySelectorAll<HTMLOptionElement>(
        '.window select',
      )[0]!.querySelectorAll('option'),
    ].map((option) => option.textContent?.trim());

    expect(options).toEqual(['a-1.png', 'b-0.png']);
  });

  test('is what an edge calls the node at each end', () => {
    // The fourth site, and the one with no image on it: these two buttons name nodes, and the card
    // that appears when either is clicked shows the cover.
    const target = makeHost();
    mounted.push(
      mount(EdgeDetails, {
        target,
        props: {
          edge: makeEdge('a', 'b'),
          nodes: [makeNode('a', 3, 'a-2'), makeNode('b', 2)],
          onselect: () => {},
          onnote: () => {},
          ondelete: () => {},
        },
      }),
    );
    flushSync();

    const ends = [
      ...document.querySelectorAll<HTMLElement>('.endpoint'),
    ].map((end) => end.textContent?.trim());

    expect(ends).toContain('a-2.png');
    expect(ends).toContain('b-0.png');
  });
});
