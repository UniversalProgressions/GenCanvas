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
  fontFamily?: string | undefined
  fontSize?: number | undefined
  fontWeight?: number | undefined
  lineHeight?: number | undefined
  letterSpacing?: number | undefined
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
  tailX?: number | undefined
  tailY?: number | undefined
}

/** One rectangular panel on a page, in page pixels. */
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
  /** Panel-internal layers above the base image; absent in v1 documents. */
  layers?: MangaPanelLayer[]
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

          return {
            id: panelId,
            x: finite(panel.x, `pages[${pageIndex}].panels[${panelIndex}].x`),
            y: finite(panel.y, `pages[${pageIndex}].panels[${panelIndex}].y`),
            width: positive(panel.width, `pages[${pageIndex}].panels[${panelIndex}].width`),
            height: positive(panel.height, `pages[${pageIndex}].panels[${panelIndex}].height`),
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
            layers,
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
