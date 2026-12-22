export const MANGA_FORMAT = 'sdtoolbox-manga'
export const MANGA_VERSION = 2

export type MangaLayerKind = 'paint' | 'model' | 'text' | 'bubble' | 'reference' | 'group'

export const MANGA_BLEND_MODES = [
  'source-over',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
] as const

export type MangaBlendMode = (typeof MANGA_BLEND_MODES)[number]

export const MANGA_WRITING_MODES = ['horizontal', 'vertical'] as const
export type MangaWritingMode = (typeof MANGA_WRITING_MODES)[number]

export const MANGA_RASTER_FITS = ['contain', 'cover', 'stretch'] as const
export type MangaRasterFit = (typeof MANGA_RASTER_FITS)[number]

export const MANGA_BUBBLE_STYLES = [
  'rounded',
  'rectangle',
  'ellipse',
  'cloud',
  'thought',
  'spiky',
  'custom',
] as const
export type MangaBubbleStyle = (typeof MANGA_BUBBLE_STYLES)[number]
export interface MangaBubblePoint {
  x: number
  y: number
}
export type MangaBubbleTail = 'triangle' | 'none'

export const MANGA_TEXT_DECORS = [
  'plain',
  'standard',
  'inverse',
  'comic',
  'neon',
  'band',
  'glitch',
] as const
export type MangaTextDecor = (typeof MANGA_TEXT_DECORS)[number]

export interface MangaTextDecorPass {
  color: string
  dx: number
  dy: number
  strokeColor?: string | undefined
  strokeWidth?: number | undefined
  shadowColor?: string | undefined
  shadowBlur?: number | undefined
}

export interface MangaTextDecorStyle {
  fill?: string | undefined
  strokeColor?: string | undefined
  strokeWidth?: number | undefined
  shadowColor?: string | undefined
  shadowBlur?: number | undefined
  shadowOffsetX?: number | undefined
  shadowOffsetY?: number | undefined
  background?: string | undefined
}

/** Text decoration presets; ratios are relative to the text layer's base font size. */
export function textDecorStyle(
  decor: MangaTextDecor | undefined,
  fontSize: number,
): MangaTextDecorStyle {
  const size = Math.max(1, fontSize)
  switch (decor) {
    case 'standard':
      return {
        fill: '#ffffff',
        strokeColor: '#000000',
        strokeWidth: size * 0.22,
        shadowColor: 'rgba(0, 0, 0, 0.5)',
        shadowBlur: size * 0.04,
        shadowOffsetX: size * 0.04,
        shadowOffsetY: size * 0.04,
      }
    case 'inverse':
      return { fill: '#141414', strokeColor: '#ffffff', strokeWidth: size * 0.28 }
    case 'comic':
      return {
        fill: '#ffd23f',
        strokeColor: '#111013',
        strokeWidth: size * 0.14,
        shadowColor: '#111013',
        shadowBlur: 0,
        shadowOffsetX: size * 0.08,
        shadowOffsetY: size * 0.08,
      }
    case 'neon':
      return {
        fill: '#ffffff',
        strokeColor: '#0a3a4c',
        strokeWidth: size * 0.14,
        shadowColor: '#25e0ff',
        shadowBlur: size * 0.14,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
      }
    case 'band':
      return { fill: '#ffffff', background: 'rgba(10, 10, 12, 0.75)' }
    case 'glitch':
      return {
        fill: '#ffffff',
        strokeColor: '#0a0a0f',
        strokeWidth: size * 0.08,
        shadowColor: '#00e5ff',
        shadowBlur: 0,
        shadowOffsetX: size * 0.05,
        shadowOffsetY: size * 0.035,
      }
    default:
      return {}
  }
}

/** Additional text-effect passes drawn behind the main text (ghost/glitch layers). */
export function textDecorPasses(
  decor: MangaTextDecor | undefined,
  fontSize: number,
): MangaTextDecorPass[] {
  const size = Math.max(1, fontSize)
  if (decor === 'comic') {
    return [
      {
        color: '#111013',
        dx: size * 0.08,
        dy: size * 0.08,
        strokeColor: '#111013',
        strokeWidth: size * 0.14,
      },
    ]
  }
  if (decor === 'glitch') {
    return [
      {
        color: '#00e5ff',
        dx: -size * 0.05,
        dy: -size * 0.035,
        strokeColor: '#00e5ff',
        strokeWidth: size * 0.08,
      },
      {
        color: '#ff00a8',
        dx: size * 0.05,
        dy: size * 0.035,
        strokeColor: '#ff00a8',
        strokeWidth: size * 0.08,
      },
    ]
  }
  return []
}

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

/** One layer inside a panel, above its implicit base image. */
export interface MangaPanelLayer {
  id: string
  kind: MangaLayerKind
  name: string
  visible: boolean
  locked: boolean
  /** Whether this layer is part of the source image sent to the model. */
  includeInModel: boolean
  opacity: number
  blendMode?: MangaBlendMode | undefined
  /** Group this layer belongs to; null/absent means the panel root. */
  groupId?: string | null | undefined
  /** paint/model/reference only. */
  assetHash?: string | null | undefined
  /** Optional alpha mask asset for image layers. */
  maskHash?: string | null | undefined
  /** Blur radius for the mask edge, in panel pixels. */
  maskFeather?: number | undefined
  x: number
  y: number
  width: number
  height: number
  /** text/bubble only. */
  text?: string | undefined
  /** Full custom font asset; fontFamily remains the fallback/display family. */
  fontHash?: string | null | undefined
  /** Derived woff2 subset of fontHash containing the document's current text. */
  fontSubsetHash?: string | null | undefined
  /** Uploaded file name, for the Studio label. */
  fontName?: string | undefined
  fontFamily?: string | undefined
  fontSize?: number | undefined
  fontWeight?: number | undefined
  lineHeight?: number | undefined
  letterSpacing?: number | undefined
  /** Shrink the effective font size until the wrapped text fits the layer box. */
  autoFit?: boolean | undefined
  /** Lower bound for auto-fit, in panel pixels. */
  minFontSize?: number | undefined
  color?: string | undefined
  align?: 'left' | 'center' | 'right' | undefined
  writingMode?: MangaWritingMode | undefined
  bubbleStyle?: MangaBubbleStyle | undefined
  tailStyle?: MangaBubbleTail | undefined
  /** Normalized outline points for a custom bubble, 0..1. */
  bubblePoints?: MangaBubblePoint[] | undefined
  background?: string | undefined
  borderColor?: string | undefined
  borderWidth?: number | undefined
  cornerRadius?: number | undefined
  strokeColor?: string | undefined
  strokeWidth?: number | undefined
  /** Text drop shadow; absent colour means no shadow. */
  shadowColor?: string | undefined
  shadowBlur?: number | undefined
  shadowOffsetX?: number | undefined
  shadowOffsetY?: number | undefined
  /** Named text decoration preset; absent/plain leaves the manual text styles untouched. */
  textDecor?: MangaTextDecor | undefined
  tailX?: number | undefined
  tailY?: number | undefined
}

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
  /** Paint/model raster size in pixels; defaults to the panel layout box size. */
  rasterWidth?: number | undefined
  rasterHeight?: number | undefined
  /** How a mismatched raster aspect is fitted into the panel box; defaults to contain. */
  rasterFit?: MangaRasterFit | undefined
  /** Shared knife-split metadata; both halves have the same `id`. */
  split?: MangaPanelSplit | undefined
  /** Panel-internal layers above the base image; absent in v1 documents. */
  layers?: MangaPanelLayer[]
}

export interface MangaPage {
  id: string
  width: number
  height: number
  background: string
  /** Base DPI represented by width/height; used to derive physical size and export scale. */
  dpi?: number | undefined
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

/** Raster size used by paint/model layers and the model request. */
export function panelRasterSize(panel: Pick<MangaPanel, 'width' | 'height' | 'rasterWidth' | 'rasterHeight'>): {
  width: number
  height: number
} {
  return {
    width: Math.max(1, Math.round(panel.rasterWidth ?? panel.width)),
    height: Math.max(1, Math.round(panel.rasterHeight ?? panel.height)),
  }
}

export interface RasterFitRect {
  x: number
  y: number
  width: number
  height: number
  sourceX: number
  sourceY: number
  sourceWidth: number
  sourceHeight: number
}

/** Map a raster source into a container using the panel's fit policy. */
export function rasterFitRect(
  containerWidth: number,
  containerHeight: number,
  sourceWidth: number,
  sourceHeight: number,
  fit: MangaRasterFit,
): RasterFitRect {
  const cw = Math.max(1, containerWidth)
  const ch = Math.max(1, containerHeight)
  const sw = Math.max(1, sourceWidth)
  const sh = Math.max(1, sourceHeight)
  if (fit === 'stretch') {
    return { x: 0, y: 0, width: cw, height: ch, sourceX: 0, sourceY: 0, sourceWidth: sw, sourceHeight: sh }
  }
  if (fit === 'cover') {
    const scale = Math.max(cw / sw, ch / sh)
    const visibleWidth = cw / scale
    const visibleHeight = ch / scale
    return {
      x: 0,
      y: 0,
      width: cw,
      height: ch,
      sourceX: (sw - visibleWidth) / 2,
      sourceY: (sh - visibleHeight) / 2,
      sourceWidth: visibleWidth,
      sourceHeight: visibleHeight,
    }
  }
  const scale = Math.min(cw / sw, ch / sh)
  const width = sw * scale
  const height = sh * scale
  return {
    x: (cw - width) / 2,
    y: (ch - height) / 2,
    width,
    height,
    sourceX: 0,
    sourceY: 0,
    sourceWidth: sw,
    sourceHeight: sh,
  }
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

function alignment(value: unknown, field: string): 'left' | 'center' | 'right' {
  if (value === undefined || value === null) return 'left'
  if (value === 'left' || value === 'center' || value === 'right') return value
  throw new Malformed(`${field} is not a valid alignment`)
}

function maybeImageHash(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null
  return text(value, field)
}

function writingMode(value: unknown, field: string): MangaWritingMode {
  if (value === undefined || value === null) return 'horizontal'
  if (value === 'horizontal' || value === 'vertical') return value
  throw new Malformed(`${field} is not a writing mode`)
}

function imageFilter(value: unknown, field: string): MangaImageFilter {
  if (value === undefined || value === null) return 'none'
  if (typeof value === 'string' && (MANGA_IMAGE_FILTERS as readonly string[]).includes(value)) {
    return value as MangaImageFilter
  }
  throw new Malformed(`${field} is not an image filter`)
}

function bubbleTail(value: unknown, field: string): MangaBubbleTail {
  if (value === undefined || value === null) return 'triangle'
  if (value === 'triangle' || value === 'none') return value
  throw new Malformed(`${field} is not a bubble tail style`)
}

function bubbleStyle(value: unknown, field: string): MangaBubbleStyle {
  if (value === undefined || value === null) return 'rounded'
  if (typeof value === 'string' && (MANGA_BUBBLE_STYLES as readonly string[]).includes(value)) {
    return value as MangaBubbleStyle
  }
  throw new Malformed(`${field} is not a bubble style`)
}

function blendMode(value: unknown, field: string): MangaBlendMode {
  if (value === undefined || value === null) return 'source-over'
  if (typeof value === 'string' && (MANGA_BLEND_MODES as readonly string[]).includes(value)) {
    return value as MangaBlendMode
  }
  throw new Malformed(`${field} is not a blend mode`)
}

function layerKind(value: unknown, field: string): MangaLayerKind {
  if (
    value === 'paint' ||
    value === 'model' ||
    value === 'text' ||
    value === 'bubble' ||
    value === 'reference' ||
    value === 'group'
  ) {
    return value
  }
  throw new Malformed(`${field} is not a layer kind`)
}

function parseRasterFit(value: unknown, field: string): MangaRasterFit {
  if (value === undefined || value === null) return 'contain'
  if (typeof value === 'string' && (MANGA_RASTER_FITS as readonly string[]).includes(value)) {
    return value as MangaRasterFit
  }
  throw new Malformed(`${field} is not a raster fit`)
}

function parseRasterSize(value: unknown, fallback: number, field: string): number {
  if (value === undefined || value === null) return Math.max(1, Math.round(fallback))
  const size = Math.round(finite(value, field))
  if (!Number.isInteger(size) || size < 1 || size > 16384) {
    throw new Malformed(`${field} must be an integer between 1 and 16384`)
  }
  return size
}

function parseTextDecor(value: unknown, field: string): MangaTextDecor | undefined {
  if (value === undefined || value === null) return undefined
  if (
    typeof value === 'string' &&
    (MANGA_TEXT_DECORS as readonly string[]).includes(value)
  ) {
    return value as MangaTextDecor
  }
  throw new Malformed(`${field} is not a text decoration`)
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

function parseLayer(value: unknown, field: string): MangaPanelLayer {
  const layer = object(value, field)
  const kind = layerKind(layer.kind, `${field}.kind`)
  const layerId = text(layer.id, `${field}.id`)
  const isText = kind === 'text' || kind === 'bubble'
  return {
    id: layerId,
    kind,
    name: optionalText(
      layer.name,
      `${field}.name`,
      kind === 'text'
        ? 'Text'
        : kind === 'bubble'
          ? 'Bubble'
          : kind === 'model'
            ? 'Model'
            : kind === 'reference'
              ? 'Reference'
              : kind === 'group'
                ? 'Group'
                : 'Paint',
    ),
    visible: boolean(layer.visible, `${field}.visible`, true),
    locked: boolean(layer.locked, `${field}.locked`, false),
    includeInModel: boolean(
      layer.includeInModel,
      `${field}.includeInModel`,
      kind === 'paint' || kind === 'model',
    ),
    groupId:
      layer.groupId === undefined || layer.groupId === null
        ? null
        : text(layer.groupId, `${field}.groupId`),
    opacity: Math.max(0, Math.min(1, finite(layer.opacity, `${field}.opacity`, 1))),
    blendMode: blendMode(layer.blendMode, `${field}.blendMode`),
    assetHash: maybeImageHash(layer.assetHash, `${field}.assetHash`),
    maskHash: maybeImageHash(layer.maskHash, `${field}.maskHash`),
    maskFeather: Math.max(0, Math.min(100, finite(layer.maskFeather, `${field}.maskFeather`, 0))),
    x: finite(layer.x, `${field}.x`, 0),
    y: finite(layer.y, `${field}.y`, 0),
    width: positive(layer.width, `${field}.width`, 1),
    height: positive(layer.height, `${field}.height`, 1),
    text: isText ? optionalText(layer.text, `${field}.text`, '') : undefined,
    fontHash: isText ? maybeImageHash(layer.fontHash, `${field}.fontHash`) : undefined,
    fontSubsetHash: isText
        ? maybeImageHash(layer.fontSubsetHash, `${field}.fontSubsetHash`)
        : undefined,
    fontName: isText
        ? layer.fontName === undefined
            ? undefined
            : optionalText(layer.fontName, `${field}.fontName`, '')
        : undefined,
    fontFamily: isText ? optionalText(layer.fontFamily, `${field}.fontFamily`, 'sans-serif') : undefined,
    fontSize: isText ? positive(layer.fontSize, `${field}.fontSize`, 32) : undefined,
    fontWeight: isText
        ? Math.max(100, Math.min(900, Math.round(finite(layer.fontWeight, `${field}.fontWeight`, 400))))
        : undefined,
    lineHeight: isText
        ? Math.max(0.5, Math.min(3, finite(layer.lineHeight, `${field}.lineHeight`, 1.2)))
        : undefined,
    letterSpacing: isText
        ? Math.max(-20, Math.min(100, finite(layer.letterSpacing, `${field}.letterSpacing`, 0)))
        : undefined,
    autoFit: isText ? boolean(layer.autoFit, `${field}.autoFit`, false) : undefined,
    minFontSize: isText
        ? Math.max(8, Math.min(200, finite(layer.minFontSize, `${field}.minFontSize`, 8)))
        : undefined,
    color: isText ? optionalText(layer.color, `${field}.color`, '#111111') : undefined,
    align: isText ? alignment(layer.align, `${field}.align`) : undefined,
    writingMode: isText ? writingMode(layer.writingMode, `${field}.writingMode`) : undefined,
    bubbleStyle: kind === 'bubble' ? bubbleStyle(layer.bubbleStyle, `${field}.bubbleStyle`) : undefined,
    tailStyle: kind === 'bubble' ? bubbleTail(layer.tailStyle, `${field}.tailStyle`) : undefined,
    bubblePoints:
      kind === 'bubble' && layer.bubblePoints !== undefined
        ? list(layer.bubblePoints, `${field}.bubblePoints`).map((entry, index) => {
            const point = object(entry, `${field}.bubblePoints[${index}]`)
            return {
              x: Math.max(0, Math.min(1, finite(point.x, `${field}.bubblePoints[${index}].x`))),
              y: Math.max(0, Math.min(1, finite(point.y, `${field}.bubblePoints[${index}].y`))),
            }
          })
        : undefined,
    background: kind === 'bubble' ? optionalText(layer.background, `${field}.background`, '#ffffff') : undefined,
    borderColor: kind === 'bubble' ? optionalText(layer.borderColor, `${field}.borderColor`, '#111111') : undefined,
    borderWidth: kind === 'bubble' ? Math.max(0, finite(layer.borderWidth, `${field}.borderWidth`, 2)) : undefined,
    strokeColor: isText
        ? optionalText(layer.strokeColor, `${field}.strokeColor`, '#111111')
        : undefined,
    strokeWidth: isText ? Math.max(0, finite(layer.strokeWidth, `${field}.strokeWidth`, 0)) : undefined,
    shadowColor:
        isText && typeof layer.shadowColor === 'string'
            ? optionalText(layer.shadowColor, `${field}.shadowColor`, '#000000')
            : undefined,
    shadowBlur: isText ? Math.max(0, Math.min(100, finite(layer.shadowBlur, `${field}.shadowBlur`, 0))) : undefined,
    shadowOffsetX: isText
        ? Math.max(-100, Math.min(100, finite(layer.shadowOffsetX, `${field}.shadowOffsetX`, 0)))
        : undefined,
    shadowOffsetY: isText
        ? Math.max(-100, Math.min(100, finite(layer.shadowOffsetY, `${field}.shadowOffsetY`, 0)))
        : undefined,
    textDecor: isText ? parseTextDecor(layer.textDecor, `${field}.textDecor`) : undefined,
    cornerRadius: kind === 'bubble' ? Math.max(0, finite(layer.cornerRadius, `${field}.cornerRadius`, 24)) : undefined,
    tailX: kind === 'bubble' ? finite(layer.tailX, `${field}.tailX`, 0) : undefined,
    tailY: kind === 'bubble' ? finite(layer.tailY, `${field}.tailY`, 28) : undefined,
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

          const layerIds = new Set<string>()
          const rawLayers = panel.layers === undefined ? [] : list(panel.layers, `pages[${pageIndex}].panels[${panelIndex}].layers`)
          const layers = rawLayers.map((layerEntry, layerIndex) => {
            const layer = parseLayer(
              layerEntry,
              `pages[${pageIndex}].panels[${panelIndex}].layers[${layerIndex}]`,
            )
            if (layerIds.has(layer.id)) throw new Malformed(`duplicate layer id ${layer.id}`)
            layerIds.add(layer.id)
            return layer
          })
          const groups = new Set(layers.filter((layer) => layer.kind === 'group').map((layer) => layer.id))
          for (const layer of layers) {
            if (layer.groupId === null || layer.groupId === undefined) continue
            const groupId = layer.groupId
            if (groupId === layer.id || !groups.has(groupId)) {
              throw new Malformed(`layer ${layer.id} has an unknown group ${groupId}`)
            }
            const seen = new Set<string>([layer.id])
            let parent: string | null = groupId
            while (parent !== null) {
              if (seen.has(parent)) throw new Malformed(`group cycle at ${parent}`)
              seen.add(parent)
              parent = layers.find((entry) => entry.id === parent)?.groupId ?? null
            }
          }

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
            rasterWidth: parseRasterSize(
              panel.rasterWidth,
              panelWidth,
              `pages[${pageIndex}].panels[${panelIndex}].rasterWidth`,
            ),
            rasterHeight: parseRasterSize(
              panel.rasterHeight,
              panelHeight,
              `pages[${pageIndex}].panels[${panelIndex}].rasterHeight`,
            ),
            rasterFit: parseRasterFit(
              panel.rasterFit,
              `pages[${pageIndex}].panels[${panelIndex}].rasterFit`,
            ),
            split: parseSplit(
              panel.split,
              `pages[${pageIndex}].panels[${panelIndex}].split`,
            ),
            layers,
          } satisfies MangaPanel
        },
      )

      return {
        id,
        width: positive(page.width, `pages[${pageIndex}].width`),
        height: positive(page.height, `pages[${pageIndex}].height`),
        background: text(page.background ?? '#ffffff', `pages[${pageIndex}].background`),
        dpi: positive(page.dpi ?? 300, `pages[${pageIndex}].dpi`),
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

/** Visibility after walking one-level-or-deeper groups. */
export function layerVisible(layers: MangaPanelLayer[], layer: MangaPanelLayer): boolean {
  if (!layer.visible) return false
  const byId = new Map(layers.map((entry) => [entry.id, entry]))
  const seen = new Set<string>()
  let groupId = layer.groupId ?? null
  while (groupId !== null) {
    if (seen.has(groupId)) return false
    seen.add(groupId)
    const group = byId.get(groupId)
    if (!group || group.kind !== 'group' || !group.visible) return false
    groupId = group.groupId ?? null
  }
  return true
}

/** Opacity after multiplying the layer and all its groups. */
export function effectiveLayerOpacity(layers: MangaPanelLayer[], layer: MangaPanelLayer): number {
  let opacity = layer.opacity
  const byId = new Map(layers.map((entry) => [entry.id, entry]))
  const seen = new Set<string>()
  let groupId = layer.groupId ?? null
  while (groupId !== null) {
    if (seen.has(groupId)) break
    seen.add(groupId)
    const group = byId.get(groupId)
    if (!group) break
    opacity *= group.opacity
    groupId = group.groupId ?? null
  }
  return Math.max(0, Math.min(1, opacity))
}
