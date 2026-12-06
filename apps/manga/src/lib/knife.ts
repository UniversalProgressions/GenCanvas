import { polygonArea, type MangaPanelPoint } from '@sdtoolbox/shared'
import { isValidOutline } from './vertex-edit'

export interface KnifeLine {
    start: MangaPanelPoint
    end: MangaPanelPoint
}

export type KnifeSplitResult =
    | { ok: true; first: MangaPanelPoint[]; second: MangaPanelPoint[] }
    | { ok: false; message: string }

/** Minimum area (panel px²) for either half; anything smaller is a degenerate sliver. */
const MIN_HALF_AREA = 0.5
/** Vertices closer than this to the line are treated as on it. */
const ON_LINE_EPSILON = 1e-4

/**
 * Split a simple polygon by an infinite line through `line.start`/`line.end`.
 *
 * Stage C only accepts a line that properly crosses the boundary exactly twice and does not pass
 * through a vertex. That keeps both sides one connected simple polygon, which is what two panels
 * can represent; a line that cuts a concave panel into four pieces is rejected instead of being
 * stored as a self-touching outline.
 */
export function splitOutlineByLine(
    points: MangaPanelPoint[],
    line: KnifeLine,
): KnifeSplitResult {
    if (points.length < 3) return { ok: false, message: '分格轮廓顶点不足。' }
    const dx = line.end.x - line.start.x
    const dy = line.end.y - line.start.y
    const length = Math.hypot(dx, dy)
    if (length < 1) return { ok: false, message: '切分线太短。' }

    const signedDistance = (point: MangaPanelPoint): number =>
        (dx * (point.y - line.start.y) - dy * (point.x - line.start.x)) / length
    const distances = points.map(signedDistance)
    if (distances.some((distance) => Math.abs(distance) <= ON_LINE_EPSILON)) {
        return { ok: false, message: '切分线不能穿过顶点或与边重合。' }
    }
    let crossings = 0
    for (let index = 0; index < points.length; index += 1) {
        const current = distances[index]!
        const next = distances[(index + 1) % points.length]!
        if ((current > 0 && next < 0) || (current < 0 && next > 0)) crossings += 1
    }
    if (crossings === 0) return { ok: false, message: '切分线没有穿过分格。' }
    if (crossings !== 2) {
        return { ok: false, message: '切分线穿过分格超过两次，结果不连续。' }
    }

    const first = clipHalfPlane(points, distances, 1)
    const second = clipHalfPlane(points, distances, -1)
    if (!isValidOutline(first) || !isValidOutline(second)) {
        return { ok: false, message: '切分产生了无效轮廓。' }
    }
    const originalArea = polygonArea(points)
    const firstArea = polygonArea(first)
    const secondArea = polygonArea(second)
    if (Math.abs(firstArea) < MIN_HALF_AREA || Math.abs(secondArea) < MIN_HALF_AREA) {
        return { ok: false, message: '切分产生了退化的分格。' }
    }
    if (Math.abs(firstArea + secondArea - originalArea) > Math.max(0.5, Math.abs(originalArea) * 1e-6)) {
        return { ok: false, message: '切分面积校验失败。' }
    }
    return { ok: true, first, second }
}

function clipHalfPlane(
    points: MangaPanelPoint[],
    distances: number[],
    side: 1 | -1,
): MangaPanelPoint[] {
    const output: MangaPanelPoint[] = []
    for (let index = 0; index < points.length; index += 1) {
        const current = points[index]!
        const next = points[(index + 1) % points.length]!
        const currentDistance = distances[index]!
        const nextDistance = distances[(index + 1) % points.length]!
        const currentInside = side > 0 ? currentDistance > 0 : currentDistance < 0
        const nextInside = side > 0 ? nextDistance > 0 : nextDistance < 0
        if (currentInside) output.push({ x: current.x, y: current.y })
        if (currentInside !== nextInside) {
            const ratio = currentDistance / (currentDistance - nextDistance)
            output.push({
                x: current.x + (next.x - current.x) * ratio,
                y: current.y + (next.y - current.y) * ratio,
            })
        }
    }
    return dedupe(output)
}

function dedupe(points: MangaPanelPoint[]): MangaPanelPoint[] {
    const result: MangaPanelPoint[] = []
    for (const point of points) {
        const previous = result[result.length - 1]
        if (previous && Math.hypot(previous.x - point.x, previous.y - point.y) < 1e-6) continue
        result.push(point)
    }
    if (result.length >= 2) {
        const first = result[0]!
        const last = result[result.length - 1]!
        if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) result.pop()
    }
    return result
}

/** Extend an infinite line to the panel bounds for the drag preview. */
export function clipLineToBounds(
    line: KnifeLine,
    width: number,
    height: number,
): KnifeLine | undefined {
    const dx = line.end.x - line.start.x
    const dy = line.end.y - line.start.y
    if (Math.hypot(dx, dy) < 1e-9) return undefined
    const points: MangaPanelPoint[] = []
    const add = (x: number, y: number): void => {
        if (x < -1e-6 || x > width + 1e-6 || y < -1e-6 || y > height + 1e-6) return
        if (points.some((point) => Math.hypot(point.x - x, point.y - y) < 1e-6)) return
        points.push({ x: Math.max(0, Math.min(width, x)), y: Math.max(0, Math.min(height, y)) })
    }
    if (Math.abs(dx) > 1e-9) {
        for (const x of [0, width]) {
            const t = (x - line.start.x) / dx
            add(x, line.start.y + dy * t)
        }
    }
    if (Math.abs(dy) > 1e-9) {
        for (const y of [0, height]) {
            const t = (y - line.start.y) / dy
            add(line.start.x + dx * t, y)
        }
    }
    if (points.length < 2) return undefined
    let first = points[0]!
    let second = points[1]!
    let best = Math.hypot(first.x - second.x, first.y - second.y)
    for (let a = 0; a < points.length; a += 1) {
        for (let b = a + 1; b < points.length; b += 1) {
            const distance = Math.hypot(points[a]!.x - points[b]!.x, points[a]!.y - points[b]!.y)
            if (distance > best) {
                best = distance
                first = points[a]!
                second = points[b]!
            }
        }
    }
    return { start: first, end: second }
}
