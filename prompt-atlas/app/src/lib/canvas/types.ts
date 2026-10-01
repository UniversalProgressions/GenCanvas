import type { Node } from '@xyflow/svelte';
import type { AtlasBatch } from 'prompt-atlas-shared';

export const NODE_TYPE_GENERATION = 'generation';

/**
 * A type alias rather than an interface on purpose: only type aliases get an
 * implicit index signature, which `Node<NodeData>` requires.
 */
export type AtlasNodeData = {
  batch: AtlasBatch;
};

export type AtlasNode = Node<AtlasNodeData, typeof NODE_TYPE_GENERATION>;
