import type { AtlasEdge } from "./types";

/**
 * Which connections a journal is willing to record.
 *
 * Kept out of the canvas because this is a rule about the graph rather than about
 * the pointer. Svelte Flow refuses a duplicate pair on its own, so a test in the
 * browser lane passes whether or not this function exists — which is precisely
 * why the rule needs a home where it can be stated and tested on its own terms.
 */
export function canConnect(
    source: string,
    target: string,
    edges: readonly AtlasEdge[],
): boolean {
    // A node cannot be a step of exploring itself.
    if (source === target) return false;

    // Reconnecting the same pair would stack two identical edges on top of each
    // other; the existing one is already visible between the nodes. The reverse
    // direction is a different claim, so it is allowed.
    return !edges.some(
        (edge) => edge.source === source && edge.target === target,
    );
}

/** A reconnect must obey the same graph rules, ignoring the edge being moved. */
export function canReconnect(
    next: Pick<AtlasEdge, "id" | "source" | "target">,
    edges: readonly AtlasEdge[],
): boolean {
    return canConnect(
        next.source,
        next.target,
        edges.filter((edge) => edge.id !== next.id),
    );
}
