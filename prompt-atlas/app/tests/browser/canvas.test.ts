import { afterEach, describe, expect, test } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { AtlasBatch, AtlasImage } from 'prompt-atlas-shared';
import AtlasCanvas from '../../src/lib/canvas/AtlasCanvas.svelte';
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

/** A 1x1 transparent GIF, so the cover `<img>` is not a broken image. */
const PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function makeImage(batchId: string, index: number): AtlasImage {
  return {
    id: `${batchId}-${index}`,
    fileName: `${batchId}-${index}.png`,
    fileSize: 1024,
    lastModified: 0,
    fileHash: `${batchId}-${index}`,
    objectUrl: PIXEL,
    metadata: { status: 'no-metadata', container: 'png' },
  };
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
