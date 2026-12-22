export const MANGA_FORMAT = 'sdtoolbox-manga'
export const MANGA_VERSION = 2

export const MANGA_IMAGE_FILTERS = [
  'none',
  'mono',
  'mono-soft',
  'mono-hard',
  'ink',
  'noir',
  'sepia',
  'warm',
  'cool',
  'high-contrast',
  'soft',
  'threshold',
  'posterize',
  'invert',
  'duotone',
] as const
export type MangaImageFilter = (typeof MANGA_IMAGE_FILTERS)[number]

export interface MangaPanelPoint {
  x: number
  y: number
}

/** Page-space line used by a knife split. */
export interface MangaSplitLine {
  x1: number
  y1: number
  x2: number
  y2: number
}

/** Page-space rectangle from which a pair of knife-split panels was cut. */
export interface MangaSplitSource {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Link metadata for the two halves of one knife split.
 *
 * The line's direction is the invariant: resizing either half regenerates both polygons from the
 * shared source rectangle and this direction, so the cut edge never changes angle.
 */
export interface MangaPanelSplit {
  id: string
  source: MangaSplitSource
  line: MangaSplitLine
  side: 1 | -1
}

export const MANGA_PANEL_POINTS_MIN = 3
export const MANGA_PANEL_POINTS_MAX = 64

/** One panel on a page, in page pixels. */
export interface MangaPanel {
  id: string
  x: number
  y: number
  width: number
  height: number
  /** Asset hash; absent/null means an empty panel. */
  imageHash?: string | null
  /** Image translation from the panel centre, in panel pixels. */
  imageX: number
  imageY: number
  /** Scale relative to a cover fit. */
  imageScale: number
  /** Degrees clockwise around the panel centre. */
  imageRotation?: number | undefined
  imageFlipX?: boolean | undefined
  imageFlipY?: boolean | undefined
  /** Normalized source-image crop rectangle, 0..1. */
  imageCropX?: number | undefined
  imageCropY?: number | undefined
  imageCropWidth?: number | undefined
  imageCropHeight?: number | undefined
  /** Base-image filter preset. */
  imageFilter?: MangaImageFilter | undefined
  /**
   * Optional panel-local outline in panel pixels, ordered clockwise (normalized by the parser).
   * Absent means the panel is its `x`/`y`/`width`/`height` rectangle. Points are kept inside the
   * bounding box by the parser; vertex editing expands the box before committing. Moving leaves
   * points alone, resizing scales them with the box.
   */
  points?: MangaPanelPoint[] | undefined
  /** Shared knife-split metadata; both halves have the same `id`. */
  split?: MangaPanelSplit | undefined
}

export interface MangaPage {
  id: string
  width: number
  height: number
  background: string
  panels: MangaPanel[]
}

export interface MangaDocument {
  format: typeof MANGA_FORMAT
  version: number
  pages: MangaPage[]
}

export type MangaProblem = 'NOT_A_MANGA' | 'VERSION_TOO_NEW' | 'MALFORMED'

export type MangaRead =
  | { ok: true; document: MangaDocument }
  | { ok: false; code: MangaProblem; message: string }

class Malformed extends Error {}

function object(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Malformed(`${field} is not an object`)
  }
  return value as Record<string, unknown>
}

function text(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Malformed(`${field} is not a string`)
  return value
}

function optionalText(value: unknown, field: string, fallback: string): string {
  if (value === undefined || value === null) return fallback
  return text(value, field)
}

function finite(value: unknown, field: string, fallback?: number): number {
  if (value === undefined || value === null) {
    if (fallback !== undefined) return fallback
    throw new Malformed(`${field} is missing`)
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Malformed(`${field} is not a finite number`)
  }
  return value
}

function positive(value: unknown, field: string, fallback?: number): number {
  const number = finite(value, field, fallback)
  if (number <= 0) throw new Malformed(`${field} must be positive`)
  return number
}

function boolean(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'boolean') throw new Malformed(`${field} is not a boolean`)
  return value
}

function list(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) throw new Malformed(`${field} is not a list`)
  return value
}

/** Signed area of an ordered polygon; positive is clockwise in screen coordinates (y down). */
export function polygonArea(points: MangaPanelPoint[]): number {
  let sum = 0
  for (const [index, point] of points.entries()) {
    const next = points[(index + 1) % points.length]!
    sum += point.x * next.y - next.x * point.y
  }
  return sum / 2
}

function cross(
  origin: MangaPanelPoint,
  a: MangaPanelPoint,
  b: MangaPanelPoint,
): number {
  return (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x)
}

function onSegment(a: MangaPanelPoint, b: MangaPanelPoint, point: MangaPanelPoint): boolean {
  const epsilon = 1e-9
  return (
    point.x >= Math.min(a.x, b.x) - epsilon &&
    point.x <= Math.max(a.x, b.x) + epsilon &&
    point.y >= Math.min(a.y, b.y) - epsilon &&
    point.y <= Math.max(a.y, b.y) + epsilon
  )
}

function segmentsIntersect(
  a: MangaPanelPoint,
  b: MangaPanelPoint,
  c: MangaPanelPoint,
  d: MangaPanelPoint,
): boolean {
  const epsilon = 1e-9
  const d1 = cross(a, b, c)
  const d2 = cross(a, b, d)
  const d3 = cross(c, d, a)
  const d4 = cross(c, d, b)
  const straddles = (first: number, second: number): boolean =>
    (first > epsilon && second < -epsilon) || (first < -epsilon && second > epsilon)
  if (straddles(d1, d2) && straddles(d3, d4)) return true
  if (Math.abs(d1) <= epsilon && onSegment(a, b, c)) return true
  if (Math.abs(d2) <= epsilon && onSegment(a, b, d)) return true
  if (Math.abs(d3) <= epsilon && onSegment(c, d, a)) return true
  if (Math.abs(d4) <= epsilon && onSegment(c, d, b)) return true
  return false
}

/** True when two non-adjacent polygon edges cross or touch. */
export function polygonSelfIntersects(points: MangaPanelPoint[]): boolean {
  if (points.length < 4) return false
  for (let first = 0; first < points.length; first += 1) {
    const firstNext = (first + 1) % points.length
    for (let second = first + 1; second < points.length; second += 1) {
      const secondNext = (second + 1) % points.length
      // Adjacent edges share a vertex by construction; skip them (both directions).
      if (
        first === second ||
        firstNext === second ||
        secondNext === first ||
        (first === 0 && secondNext === 0)
      ) {
        continue
      }
      if (
        segmentsIntersect(
          points[first]!,
          points[firstNext]!,
          points[second]!,
          points[secondNext]!,
        )
      ) {
        return true
      }
    }
  }
  return false
}

/**
 * Validate, bound and normalize a hand-authored panel outline.
 *
 * Coordinates are clamped to the panel bounding box, consecutive duplicates are removed, the ring
 * is oriented clockwise and rotated to start at its top-left-most point. A ring that collapses or
 * crosses itself is rejected: the format only supports simple polygons.
 */
function parsePanelPoints(
  value: unknown,
  field: string,
  width: number,
  height: number,
): MangaPanelPoint[] | undefined {
  if (value === undefined || value === null) return undefined
  const raw = list(value, field)
  if (raw.length < MANGA_PANEL_POINTS_MIN || raw.length > MANGA_PANEL_POINTS_MAX) {
    throw new Malformed(
      `${field} must have between ${MANGA_PANEL_POINTS_MIN} and ${MANGA_PANEL_POINTS_MAX} points`,
    )
  }
  const points: MangaPanelPoint[] = []
  for (const [index, entry] of raw.entries()) {
    const point = object(entry, `${field}[${index}]`)
    const x = Math.max(0, Math.min(width, finite(point.x, `${field}[${index}].x`)))
    const y = Math.max(0, Math.min(height, finite(point.y, `${field}[${index}].y`)))
    const previous = points[points.length - 1]
    if (previous && Math.hypot(previous.x - x, previous.y - y) < 1e-6) continue
    points.push({ x, y })
  }
  if (points.length >= 2) {
    const first = points[0]!
    const last = points[points.length - 1]!
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) points.pop()
  }
  if (points.length < MANGA_PANEL_POINTS_MIN) {
    throw new Malformed(`${field} collapses to fewer than ${MANGA_PANEL_POINTS_MIN} points`)
  }
  if (polygonSelfIntersects(points)) {
    throw new Malformed(`${field} is self-intersecting`)
  }
  const area = polygonArea(points)
  if (Math.abs(area) < 1e-6) throw new Malformed(`${field} has no area`)
  if (area < 0) points.reverse()
  let start = 0
  for (const [index, point] of points.entries()) {
    const best = points[start]!
    if (point.x < best.x || (point.x === best.x && point.y < best.y)) start = index
  }
  return [...points.slice(start), ...points.slice(0, start)]
}

/** The ordered panel-local outline: custom points, or the bounding rectangle. */
export function panelOutline(
  panel: Pick<MangaPanel, 'width' | 'height' | 'points'>,
): MangaPanelPoint[] {
  if ((panel.points?.length ?? 0) >= MANGA_PANEL_POINTS_MIN) {
    return panel.points!.map((point) => ({ x: point.x, y: point.y }))
  }
  return [
    { x: 0, y: 0 },
    { x: panel.width, y: 0 },
    { x: panel.width, y: panel.height },
    { x: 0, y: panel.height },
  ]
}

/** Whether a panel uses a custom outline rather than its bounding rectangle. */
export function panelHasCustomOutline(panel: Pick<MangaPanel, 'points'>): boolean {
  return (panel.points?.length ?? 0) >= MANGA_PANEL_POINTS_MIN
}

/** Scale panel-local points from one bounding box to another. */
export function scalePanelPoints(
  points: MangaPanelPoint[],
  fromWidth: number,
  fromHeight: number,
  toWidth: number,
  toHeight: number,
): MangaPanelPoint[] {
  const scaleX = fromWidth > 0 ? toWidth / fromWidth : 1
  const scaleY = fromHeight > 0 ? toHeight / fromHeight : 1
  return points.map((point) => ({ x: point.x * scaleX, y: point.y * scaleY }))
}

function maybeImageHash(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null
  return text(value, field)
}

function imageFilter(value: unknown, field: string): MangaImageFilter {
  if (value === undefined || value === null) return 'none'
  if (typeof value === 'string' && (MANGA_IMAGE_FILTERS as readonly string[]).includes(value)) {
    return value as MangaImageFilter
  }
  throw new Malformed(`${field} is not an image filter`)
}

function parseSplit(value: unknown, field: string): MangaPanelSplit | undefined {
  if (value === undefined || value === null) return undefined
  const raw = object(value, field)
  const source = object(raw.source, `${field}.source`)
  const line = object(raw.line, `${field}.line`)
  const width = positive(source.width, `${field}.source.width`)
  const height = positive(source.height, `${field}.source.height`)
  const side = raw.side
  if (side !== 1 && side !== -1) {
    throw new Malformed(`${field}.side must be 1 or -1`)
  }
  return {
    id: text(raw.id, `${field}.id`),
    source: {
      x: finite(source.x, `${field}.source.x`),
      y: finite(source.y, `${field}.source.y`),
      width,
      height,
    },
    line: {
      x1: finite(line.x1, `${field}.line.x1`),
      y1: finite(line.y1, `${field}.line.y1`),
      x2: finite(line.x2, `${field}.line.x2`),
      y2: finite(line.y2, `${field}.line.y2`),
    },
    side,
  }
}

/** Parse a Manga document and rebuild it field by field, dropping unknown keys. */
export function parseMangaDocument(value: unknown): MangaRead {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, code: 'NOT_A_MANGA', message: 'not a JSON object' }
  }
  const file = value as Record<string, unknown>
  if (file.format !== MANGA_FORMAT) {
    return { ok: false, code: 'NOT_A_MANGA', message: `format is ${String(file.format)}` }
  }
  if (typeof file.version !== 'number' || !Number.isInteger(file.version) || file.version < 1) {
    return { ok: false, code: 'NOT_A_MANGA', message: 'version is missing' }
  }
  if (file.version > MANGA_VERSION) {
    return {
      ok: false,
      code: 'VERSION_TOO_NEW',
      message: `format ${file.version}, this build reads ${MANGA_VERSION}`,
    }
  }

  try {
    const pageIds = new Set<string>()
    const pages = list(file.pages, 'pages').map((entry, pageIndex) => {
      const page = object(entry, `pages[${pageIndex}]`)
      const id = text(page.id, `pages[${pageIndex}].id`)
      if (pageIds.has(id)) throw new Malformed(`duplicate page id ${id}`)
      pageIds.add(id)

      const panelIds = new Set<string>()
      const panels = list(page.panels, `pages[${pageIndex}].panels`).map(
        (panelEntry, panelIndex) => {
          const panel = object(panelEntry, `pages[${pageIndex}].panels[${panelIndex}]`)
          const panelId = text(panel.id, `pages[${pageIndex}].panels[${panelIndex}].id`)
          if (panelIds.has(panelId)) throw new Malformed(`duplicate panel id ${panelId}`)
          panelIds.add(panelId)

          const panelWidth = positive(
            panel.width,
            `pages[${pageIndex}].panels[${panelIndex}].width`,
          )
          const panelHeight = positive(
            panel.height,
            `pages[${pageIndex}].panels[${panelIndex}].height`,
          )

          return {
            id: panelId,
            x: finite(panel.x, `pages[${pageIndex}].panels[${panelIndex}].x`),
            y: finite(panel.y, `pages[${pageIndex}].panels[${panelIndex}].y`),
            width: panelWidth,
            height: panelHeight,
            imageHash: maybeImageHash(
              panel.imageHash,
              `pages[${pageIndex}].panels[${panelIndex}].imageHash`,
            ),
            imageX: finite(panel.imageX ?? 0, `pages[${pageIndex}].panels[${panelIndex}].imageX`),
            imageY: finite(panel.imageY ?? 0, `pages[${pageIndex}].panels[${panelIndex}].imageY`),
            imageScale: positive(
              panel.imageScale ?? 1,
              `pages[${pageIndex}].panels[${panelIndex}].imageScale`,
            ),
            imageRotation: finite(
              panel.imageRotation ?? 0,
              `pages[${pageIndex}].panels[${panelIndex}].imageRotation`,
            ),
            imageFlipX: boolean(
              panel.imageFlipX,
              `pages[${pageIndex}].panels[${panelIndex}].imageFlipX`,
              false,
            ),
            imageFlipY: boolean(
              panel.imageFlipY,
              `pages[${pageIndex}].panels[${panelIndex}].imageFlipY`,
              false,
            ),
            imageCropX: Math.max(
              0,
              Math.min(1, finite(panel.imageCropX ?? 0, `pages[${pageIndex}].panels[${panelIndex}].imageCropX`)),
            ),
            imageCropY: Math.max(
              0,
              Math.min(1, finite(panel.imageCropY ?? 0, `pages[${pageIndex}].panels[${panelIndex}].imageCropY`)),
            ),
            imageCropWidth: Math.max(
              0.01,
              Math.min(1, finite(panel.imageCropWidth ?? 1, `pages[${pageIndex}].panels[${panelIndex}].imageCropWidth`)),
            ),
            imageCropHeight: Math.max(
              0.01,
              Math.min(1, finite(panel.imageCropHeight ?? 1, `pages[${pageIndex}].panels[${panelIndex}].imageCropHeight`)),
            ),
            imageFilter: imageFilter(
              panel.imageFilter,
              `pages[${pageIndex}].panels[${panelIndex}].imageFilter`,
            ),
            points: parsePanelPoints(
              panel.points,
              `pages[${pageIndex}].panels[${panelIndex}].points`,
              panelWidth,
              panelHeight,
            ),
            split: parseSplit(
              panel.split,
              `pages[${pageIndex}].panels[${panelIndex}].split`,
            ),
          } satisfies MangaPanel
        },
      )

      return {
        id,
        width: positive(page.width, `pages[${pageIndex}].width`),
        height: positive(page.height, `pages[${pageIndex}].height`),
        background: text(page.background ?? '#ffffff', `pages[${pageIndex}].background`),
        panels,
      } satisfies MangaPage
    })

    return {
      ok: true,
      document: { format: MANGA_FORMAT, version: MANGA_VERSION, pages },
    }
  } catch (error) {
    if (error instanceof Malformed) {
      return { ok: false, code: 'MALFORMED', message: error.message }
    }
    throw error
  }
}
