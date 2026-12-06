export interface BrushPoint {
    x: number
    y: number
}

export const MAX_BRUSH_STABILIZER = 0.9

export function clampStabilizer(value: number): number {
    return Math.max(0, Math.min(MAX_BRUSH_STABILIZER, value))
}

/**
 * Damp a pointer toward the previous point.
 *
 * `stabilizer = 0` follows the pointer exactly; `0.5` moves halfway; `0.9` moves one tenth of the
 * way. The maximum is kept below 1 so a stroke always makes progress.
 */
export function stabilizePoint(
    previous: BrushPoint,
    next: BrushPoint,
    stabilizer: number,
): BrushPoint {
    const factor = 1 - clampStabilizer(stabilizer)
    return {
        x: previous.x + (next.x - previous.x) * factor,
        y: previous.y + (next.y - previous.y) * factor,
    }
}
