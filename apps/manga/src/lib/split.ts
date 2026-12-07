import type { MangaPanel, MangaPanelPoint, MangaPanelSplit } from '@gencanvas/shared'
import { splitOutlineByLine } from './knife'

export interface MangaGeometry {
    x: number
    y: number
    width: number
    height: number
}

export interface SplitResizeResult {
    panel: MangaPanel
    sibling: MangaPanel
    source: MangaPanelSplit['source']
    line: MangaPanelSplit['line']
}

function bounds(points: { x: number; y: number }[]): { minX: number; minY: number; maxX: number; maxY: number } {
    return {
        minX: Math.min(...points.map((point) => point.x)),
        minY: Math.min(...points.map((point) => point.y)),
        maxX: Math.max(...points.map((point) => point.x)),
        maxY: Math.max(...points.map((point) => point.y)),
    }
}

function scaleLayers(panel: MangaPanel, width: number, height: number): NonNullable<MangaPanel['layers']> {
    return (panel.layers ?? []).map((layer) => ({
        ...layer,
        x: (layer.x / Math.max(1, panel.width)) * width,
        y: (layer.y / Math.max(1, panel.height)) * height,
        width: (layer.width / Math.max(1, panel.width)) * width,
        height: (layer.height / Math.max(1, panel.height)) * height,
    }))
}

function panelFromOutline(
    panel: MangaPanel,
    outline: MangaPanelPoint[],
    source: MangaPanelSplit['source'],
    line: MangaPanelSplit['line'],
    side: 1 | -1,
): MangaPanel {
    const box = bounds(outline)
    const width = Math.max(1, box.maxX - box.minX)
    const height = Math.max(1, box.maxY - box.minY)
    const points = outline.map((point) => ({
        x: point.x - box.minX,
        y: point.y - box.minY,
    }))
    return {
        ...panel,
        x: source.x + box.minX,
        y: source.y + box.minY,
        width,
        height,
        points,
        split: { ...panel.split!, source, line, side },
        ...(panel.layers === undefined
            ? {}
            : { layers: scaleLayers(panel, width, height) }),
    }
}

/**
 * Resize one half of a knife split and regenerate both halves from the shared source/line.
 *
 * The cut line direction is preserved, so the shared edge never changes angle. Resizing is linked:
 * the source becomes the union of the requested box and the sibling's current box.
 */
export function resizeSplitPanels(
    panel: MangaPanel,
    sibling: MangaPanel,
    requested: MangaGeometry,
): SplitResizeResult | { error: string } {
    const split = panel.split
    const other = sibling.split
    if (!split || !other || split.id !== other.id) {
        return { error: '切分关系不完整。' }
    }

    const moving =
        Math.abs(requested.width - panel.width) < 0.5 &&
        Math.abs(requested.height - panel.height) < 0.5
    if (moving) {
        const dx = requested.x - panel.x
        const dy = requested.y - panel.y
        if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) {
            return { panel, sibling, source: split.source, line: split.line }
        }
        const source = { ...split.source, x: split.source.x + dx, y: split.source.y + dy }
        const line = {
            x1: split.line.x1 + dx,
            y1: split.line.y1 + dy,
            x2: split.line.x2 + dx,
            y2: split.line.y2 + dy,
        }
        return {
            panel: {
                ...panel,
                x: panel.x + dx,
                y: panel.y + dy,
                split: { ...split, source, line },
            },
            sibling: {
                ...sibling,
                x: sibling.x + dx,
                y: sibling.y + dy,
                split: { ...other, source, line },
            },
            source,
            line,
        }
    }

    const minX = Math.min(requested.x, sibling.x)
    const minY = Math.min(requested.y, sibling.y)
    const maxX = Math.max(requested.x + requested.width, sibling.x + sibling.width)
    const maxY = Math.max(requested.y + requested.height, sibling.y + sibling.height)
    const source = {
        x: minX,
        y: minY,
        width: Math.max(1, maxX - minX),
        height: Math.max(1, maxY - minY),
    }

    const dx = split.line.x2 - split.line.x1
    const dy = split.line.y2 - split.line.y1
    const length = Math.hypot(dx, dy)
    if (length < 1) return { error: '切分线太短。' }
    const ux = dx / length
    const uy = dy / length
    const oldMid = {
        x: (split.line.x1 + split.line.x2) / 2,
        y: (split.line.y1 + split.line.y2) / 2,
    }
    const offset = {
        x: oldMid.x - (split.source.x + split.source.width / 2),
        y: oldMid.y - (split.source.y + split.source.height / 2),
    }
    const sourceUnchanged =
        Math.abs(source.x - split.source.x) < 0.5 &&
        Math.abs(source.y - split.source.y) < 0.5 &&
        Math.abs(source.width - split.source.width) < 0.5 &&
        Math.abs(source.height - split.source.height) < 0.5
    // Dragging the shared inner edge moves the cut line itself. The source box is unchanged
    // because the sibling still spans that side, so apply the dragged edge delta to the line.
    const edgeShiftX =
        Math.abs(requested.x - panel.x) > 0.5
            ? requested.x - panel.x
            : Math.abs(
                    requested.x + requested.width - (panel.x + panel.width),
                ) > 0.5
              ? requested.x + requested.width - (panel.x + panel.width)
              : 0
    const edgeShiftY =
        Math.abs(requested.y - panel.y) > 0.5
            ? requested.y - panel.y
            : Math.abs(
                    requested.y + requested.height - (panel.y + panel.height),
                ) > 0.5
              ? requested.y + requested.height - (panel.y + panel.height)
              : 0
    const newMid = {
        x: source.x + source.width / 2 + offset.x + (sourceUnchanged ? edgeShiftX : 0),
        y: source.y + source.height / 2 + offset.y + (sourceUnchanged ? edgeShiftY : 0),
    }
    const reach = Math.max(source.width, source.height) * 4
    const line = {
        x1: newMid.x - ux * reach,
        y1: newMid.y - uy * reach,
        x2: newMid.x + ux * reach,
        y2: newMid.y + uy * reach,
    }

    const result = splitOutlineByLine(
        [
            { x: 0, y: 0 },
            { x: source.width, y: 0 },
            { x: source.width, y: source.height },
            { x: 0, y: source.height },
        ],
        {
            start: { x: line.x1 - source.x, y: line.y1 - source.y },
            end: { x: line.x2 - source.x, y: line.y2 - source.y },
        },
    )
    if (!result.ok) return { error: result.message }

    const first = result.first
    const second = result.second
    const panelOutline = split.side === 1 ? first : second
    const siblingOutline = other.side === 1 ? first : second
    return {
        panel: panelFromOutline(panel, panelOutline, source, line, split.side),
        sibling: panelFromOutline(sibling, siblingOutline, source, line, other.side),
        source,
        line,
    }
}
