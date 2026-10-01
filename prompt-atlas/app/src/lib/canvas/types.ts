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
};

export type AtlasNode = Node<AtlasNodeData, typeof NODE_TYPE_GENERATION>;

/**
 * Edges store only what the user wrote. The parameter diff is derived from the
 * two connected nodes, so it can never drift out of sync with them.
 */
export type AtlasEdgeData = {
  /** Why this change was made. The whole point of the atlas. */
  note?: string;
};

export type AtlasEdge = Edge<AtlasEdgeData, typeof EDGE_TYPE_DERIVED>;

/** What the inspector sidebar is currently showing. */
export type AtlasSelection =
  | { kind: 'node'; id: string }
  | { kind: 'edge'; id: string };
