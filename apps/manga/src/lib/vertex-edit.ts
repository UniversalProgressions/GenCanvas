import {
    polygonArea,
    polygonSelfIntersects,
    type MangaPage,
    type MangaPanel,
    type MangaPanelPoint,
} from '@gencanvas/shared'

/** Screen-space snap radius for vertex dragging. */
export const VERTEX_SNAP_SCREEN_PX = 6

/** Minimum on-screen grid spacing; the page grid coarsens as the view zooms out. */
const VERTEX_GRID_SCREEN_PX = 20

export interface VertexSnapOptions {
    panel: Pick<MangaPanel, 'x' | 'y' | 'width' | 'height'>
    page: Pick<MangaPage, 'width' | 'height'>
    zoom: number
}

export function clampVertex(
    point: MangaPanelPoint,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
): MangaPanelPoint {
    return {
        x: Math.max(minX, Math.min(maxX, point.x)),
        y: Math.max(minY, Math.min(maxY, point.y)),
    }
}

/**
 * Snap a panel-local point to panel edges, page edges or the page-anchored grid.
 *
 * The grid is coarsened when zoomed out so that the grid lines stay at least
 * `VERTEX_GRID_SCREEN_PX` apart on screen; otherwise every point would snap at fit zoom.
 */
export function snapVertexPoint(
    point: MangaPanelPoint,
    options: VertexSnapOptions,
): MangaPanelPoint {
    const zoom = Math.max(0.01, options.zoom)
    const threshold = VERTEX_SNAP_SCREEN_PX / zoom
    const grid = Math.max(10, Math.round(VERTEX_GRID_SCREEN_PX / zoom / 10) * 10)
    const pageX = options.panel.x + point.x
    const pageY = options.panel.y + point.y
    const candidatesX = [
        Math.round(pageX / grid) * grid - options.panel.x,
        0,
        options.panel.width,
        -options.panel.x,
        options.page.width - options.panel.x,
    ]
    const candidatesY = [
        Math.round(pageY / grid) * grid - options.panel.y,
        0,
        options.panel.height,
        -options.panel.y,
        options.page.height - options.panel.y,
    ]
    return clampVertex(
        {
            x: snapValue(point.x, candidatesX, threshold),
            y: snapValue(point.y, candidatesY, threshold),
        },
        -options.panel.x,
        options.page.width - options.panel.x,
        -options.panel.y,
        options.page.height - options.panel.y,
    )
}

function snapValue(value: number, candidates: number[], threshold: number): number {
    let best = value
    let distance = threshold
    for (const candidate of candidates) {
        const current = Math.abs(candidate - value)
        // Later candidates win ties, which gives panel/page edges priority over the grid.
        if (current <= distance) {
            best = candidate
            distance = current
        }
    }
    return best
}

/** A ring is usable when it is simple, has at least three points and encloses area. */
export function isValidOutline(points: MangaPanelPoint[]): boolean {
    if (points.length < 3) return false
    for (const [index, point] of points.entries()) {
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return false
        const next = points[(index + 1) % points.length]!
        if (Math.hypot(point.x - next.x, point.y - next.y) < 1e-6) return false
    }
    if (polygonSelfIntersects(points)) return false
    return Math.abs(polygonArea(points)) > 1e-6
}

export function sameOutline(
    left: MangaPanelPoint[] | undefined,
    right: MangaPanelPoint[] | undefined,
): boolean {
    if (!left || !right) return left === right
    return (
        left.length === right.length &&
        left.every((point, index) => {
            const other = right[index]!
            return Math.abs(point.x - other.x) < 1e-6 && Math.abs(point.y - other.y) < 1e-6
        })
    )
}

export function moveVertex(
    points: MangaPanelPoint[],
    index: number,
    point: MangaPanelPoint,
): MangaPanelPoint[] {
    return points.map((entry, current) =>
        current === index ? { x: point.x, y: point.y } : { x: entry.x, y: entry.y },
    )
}

/** Insert a vertex at the midpoint of `edgeIndex` and return the new ring plus its index. */
export function insertVertex(
    points: MangaPanelPoint[],
    edgeIndex: number,
): { points: MangaPanelPoint[]; index: number } {
    const first = points[edgeIndex]!
    const second = points[(edgeIndex + 1) % points.length]!
    const inserted = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }
    const index = edgeIndex + 1
    return {
        points: [...points.slice(0, index), inserted, ...points.slice(index)],
        index,
    }
}

/** Remove one vertex unless the ring would fall below three points or become invalid. */
export function removeVertex(
    points: MangaPanelPoint[],
    index: number,
): MangaPanelPoint[] | undefined {
    if (points.length <= 3) return undefined
    const next = points
        .filter((_, current) => current !== index)
        .map((point) => ({ x: point.x, y: point.y }))
    return isValidOutline(next) ? next : undefined
}
