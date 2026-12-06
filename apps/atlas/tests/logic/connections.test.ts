import { describe, expect, test } from 'vitest';
import { canConnect, canReconnect } from '../../src/lib/canvas/connections';
import { EDGE_TYPE_DERIVED, type AtlasEdge } from '../../src/lib/canvas/types';

/**
 * The rule for what a connection between two cards means.
 *
 * It lives outside the canvas and outside the browser lane, because Svelte Flow
 * refuses a duplicate pair by itself: a drag-based test would pass whether or not
 * this rule existed, and the parts that are not duplicates would never be reached.
 */
function edge(source: string, target: string): AtlasEdge {
  return {
    id: `${source}-${target}`,
    type: EDGE_TYPE_DERIVED,
    source,
    target,
    data: { note: '' },
  };
}

describe('canConnect', () => {
  test('accepts a step from one node to another', () => {
    expect(canConnect('a', 'b', [])).toBe(true);
  });

  test('refuses a node pointing at itself', () => {
    expect(canConnect('a', 'a', [])).toBe(false);
    // Even when a self-connection would not be a duplicate.
    expect(canConnect('a', 'a', [edge('a', 'b')])).toBe(false);
  });

  test('refuses a pair that is already recorded', () => {
    expect(canConnect('a', 'b', [edge('a', 'b')])).toBe(false);
  });

  test('allows the reverse direction, which claims something else', () => {
    // "b was tuned from a" and "a was tuned from b" are two different steps.
    expect(canConnect('b', 'a', [edge('a', 'b')])).toBe(true);
  });

  test('allows branching, and allows two steps into the same node', () => {
    // A second variant explored from the same image is a second edge, not a
    // replacement — this is the whole point of the tool.
    expect(canConnect('a', 'c', [edge('a', 'b')])).toBe(true);
    expect(canConnect('b', 'c', [edge('a', 'c')])).toBe(true);
  });

  test('finds the pair wherever it sits in the list', () => {
    const edges = [
      edge('x', 'y'),
      edge('y', 'z'),
      edge('a', 'b'),
      edge('b', 'c'),
    ];

    expect(canConnect('a', 'b', edges)).toBe(false);
    // The unrelated neighbours must not be mistaken for it.
    expect(canConnect('a', 'c', edges)).toBe(true);
    expect(canConnect('b', 'a', edges)).toBe(true);
  });

  test('both answers are reachable, so the assertions above mean something', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const edges = [edge('a', 'b'), edge('b', 'c')];

    const answers = ids.flatMap((source) =>
      ids.map((target) => canConnect(source, target, edges)),
    );

    // 16 ordered pairs: 2 already recorded, 4 self-connections, 10 new steps.
    expect(answers.filter(Boolean)).toHaveLength(10);
    expect(answers.filter((answer) => !answer)).toHaveLength(6);
  });
});

describe('canReconnect', () => {
  test('moves an edge to a new target while ignoring itself', () => {
    const edges = [edge('a', 'b'), edge('b', 'c')];
    expect(canReconnect({ ...edge('a', 'b'), target: 'c' }, edges)).toBe(true);
  });

  test('refuses a reconnect that would duplicate another pair', () => {
    const edges = [edge('a', 'b'), edge('a', 'c')];
    expect(canReconnect({ ...edge('a', 'b'), target: 'c' }, edges)).toBe(false);
  });

  test('refuses a reconnect that makes a node point at itself', () => {
    const edges = [edge('a', 'b')];
    expect(canReconnect({ ...edge('a', 'b'), target: 'a' }, edges)).toBe(false);
  });

  test('allows reversing an edge when that direction is free', () => {
    const edges = [edge('a', 'b')];
    expect(canReconnect({ ...edge('a', 'b'), source: 'b', target: 'a' }, edges)).toBe(true);
  });
});
