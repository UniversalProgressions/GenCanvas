import type { Edge, Node } from '@xyflow/svelte';
import type { AtlasBatch } from 'prompt-atlas-shared';

export const NODE_TYPE_GENERATION = 'generation';
export const EDGE_TYPE_DERIVED = 'derived';

/**
 * A type alias rather than an interface on purpose: only type aliases get an
 * implicit index signature, which `Node<NodeData>` requires.
 */
export type AtlasNodeData = {
  batch: AtlasBatch;
  /**
   * Why this node exists: where you started, or where you stopped.
   *
   * Edges describe transitions, so this is the only place a node can explain
   * itself — and a node with no incoming edge has no edge to explain it.
   */
  note?: string | undefined;
  /**
   * A new direction begins here, rather than a tweak of what came before.
   *
   * Deliberately a plain property and not something derived from the graph:
   * gating it on "has no incoming edge" would make the field appear and vanish
   * as edges are drawn.
   */
  pivot?: boolean | undefined;
  /**
   * Which image of `batch` represents this node: an asset hash from `batch.images`.
   *
   * Absent means the first image. It lives here, beside `note` and `pivot`, rather than on the batch: a
   * batch is what was parsed, and this is what somebody decided. See `covers.md`.
   */
  cover?: string | undefined;
};

export type AtlasNode = Node<AtlasNodeData, typeof NODE_TYPE_GENERATION>;

/**
 * Edges store only what the user wrote. The parameter diff is derived from the
 * two connected nodes, so it can never drift out of sync with them.
 */
export type AtlasEdgeData = {
  /** Why this change was made. The whole point of the atlas. */
  note?: string | undefined;
};

export type AtlasEdge = Edge<AtlasEdgeData, typeof EDGE_TYPE_DERIVED>;

/** What the inspector sidebar is currently showing. */
export type AtlasSelection =
  | { kind: 'node'; id: string }
  | { kind: 'edge'; id: string };
