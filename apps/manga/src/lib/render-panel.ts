import {
    panelHasCustomOutline,
    panelOutline,
    rasterFitRect,
    textDecorPasses,
    textDecorStyle,
    type MangaPage,
    type MangaPanel,
    type MangaPanelLayer,
    type MangaRasterFit,
} from '@gencanvas/shared'
import { fitFontSize, fitVerticalFontSize, wrapTextLines } from './text-layout'
import { layoutVerticalText } from './vertical-text'
import { ensurePanelFonts, fontFamilyForLayer } from './fonts'

export { rasterFitRect } from '@gencanvas/shared'

export interface RenderPanelOptions {
    assetUrl: (hash: string) => string
    /** Studio paint canvases that are not uploaded yet. */
    layerCanvas?: (layer: MangaPanelLayer) => HTMLCanvasElement | undefined
    /** Supersampling factor for previews; exports use 1. */
    scale?: number
    /** Optional non-uniform raster scale; `scale` remains the fallback. */
    scaleX?: number
    scaleY?: number
    /** How a paint/model raster is fitted into its panel box. */
    rasterFit?: MangaRasterFit | undefined
}

export function loadImage(src: string): Promise<HTMLImageElement | undefined> {
    return new Promise((resolve) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => resolve(undefined)
        image.src = src
    })
}

/** Add the panel outline (custom polygon or bounding rectangle) to the current path. */
export function tracePanelOutline(
    context: CanvasRenderingContext2D,
    panel: MangaPanel,
): void {
    const points = panelOutline(panel)
    context.beginPath()
    for (const [index, point] of points.entries()) {
        if (index === 0) context.moveTo(point.x, point.y)
        else context.lineTo(point.x, point.y)
    }
    context.closePath()
}

/** Stroke the panel outline for page rasterization (PNG/CBZ/PDF). */
export function drawPanelBorder(
    context: CanvasRenderingContext2D,
    panel: MangaPanel,
    color = '#1c1b22',
    lineWidth = 4,
    offsetX = 0,
    offsetY = 0,
): void {
    context.save()
    context.translate(offsetX, offsetY)
    context.strokeStyle = color
    context.lineWidth = lineWidth
    context.lineJoin = 'miter'
    tracePanelOutline(context, panel)
    context.stroke()
    context.restore()
}

async function applyCanvasMask(
    canvas: HTMLCanvasElement,
    maskHash: string,
    options: RenderPanelOptions,
    feather = 0,
): Promise<void> {
    const context = canvas.getContext('2d')
    if (!context) return
    const mask = await loadImage(options.assetUrl(maskHash))
    if (!mask) return
    context.globalCompositeOperation = 'destination-in'
    if (feather > 0) context.filter = `blur(${feather}px)`
    context.drawImage(mask, 0, 0, canvas.width, canvas.height)
    context.filter = 'none'
    context.globalCompositeOperation = 'source-over'
}

async function drawMaskedTextLayer(
    context: CanvasRenderingContext2D,
    layer: MangaPanelLayer,
    x: number,
    y: number,
    options: RenderPanelOptions,
): Promise<void> {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(layer.width))
    canvas.height = Math.max(1, Math.round(layer.height))
    const local = canvas.getContext('2d')
    if (!local) return
    if (layer.kind === 'bubble') {
        drawBubble(local, layer, 0, 0)
        drawLayerText(local, layer, 0, 0)
    } else {
        drawLayerText(local, layer, 0, 0)
    }
    if (layer.maskHash) {
        const mask = await loadImage(options.assetUrl(layer.maskHash))
        if (mask) {
            local.globalCompositeOperation = 'destination-in'
            if ((layer.maskFeather ?? 0) > 0) {
                local.filter = `blur(${layer.maskFeather}px)`
            }
            local.drawImage(mask, 0, 0, canvas.width, canvas.height)
            local.filter = 'none'
            local.globalCompositeOperation = 'source-over'
        }
    }
    context.drawImage(canvas, x, y)
}

function sourceSize(source: CanvasImageSource): { width: number; height: number } {
    if (source instanceof HTMLImageElement) {
        return { width: source.naturalWidth || source.width, height: source.naturalHeight || source.height }
    }
    if (source instanceof HTMLCanvasElement) {
        return { width: source.width, height: source.height }
    }
    if (source instanceof HTMLVideoElement) {
        return { width: source.videoWidth, height: source.videoHeight }
    }
    return { width: 1, height: 1 }
}

async function loadLayerImage(
    layer: MangaPanelLayer,
    options: RenderPanelOptions,
): Promise<CanvasImageSource | undefined> {
    const edited = options.layerCanvas?.(layer)
    if (edited) {
        if (!layer.maskHash) return edited
        const canvas = document.createElement('canvas')
        canvas.width = edited.width
        canvas.height = edited.height
        const context = canvas.getContext('2d')
        if (!context) return edited
        context.drawImage(edited, 0, 0)
        const mask = await loadImage(options.assetUrl(layer.maskHash))
        if (mask) {
            context.globalCompositeOperation = 'destination-in'
            if ((layer.maskFeather ?? 0) > 0) {
                context.filter = `blur(${layer.maskFeather}px)`
            }
            context.drawImage(mask, 0, 0, canvas.width, canvas.height)
        }
        return canvas
    }
    if (!layer.assetHash) return undefined
    const image = await loadImage(options.assetUrl(layer.assetHash))
    if (!image) return undefined
    if (!layer.maskHash) return image
    const mask = await loadImage(options.assetUrl(layer.maskHash))
    if (!mask) return image
    const size = sourceSize(image)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(size.width))
    canvas.height = Math.max(1, Math.round(size.height))
    const context = canvas.getContext('2d')
    if (!context) return image
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    context.globalCompositeOperation = 'destination-in'
    if ((layer.maskFeather ?? 0) > 0) {
        context.filter = `blur(${layer.maskFeather}px)`
    }
    context.drawImage(mask, 0, 0, canvas.width, canvas.height)
    context.filter = 'none'
    context.globalCompositeOperation = 'source-over'
    return canvas
}

export function imageFilterCss(filter: MangaPanel['imageFilter']): string {
    switch (filter) {
        case 'mono':
            return 'grayscale(1)'
        case 'mono-soft':
            return 'grayscale(1) contrast(0.9) brightness(1.08)'
        case 'mono-hard':
            return 'grayscale(1) contrast(1.45)'
        case 'ink':
            return 'grayscale(1) contrast(1.7) brightness(0.92)'
        case 'noir':
            return 'grayscale(1) contrast(1.35) brightness(0.82)'
        case 'sepia':
            return 'sepia(0.55) saturate(1.15)'
        case 'warm':
            return 'sepia(0.18) saturate(1.22) hue-rotate(-8deg)'
        case 'cool':
            return 'saturate(1.08) hue-rotate(12deg) brightness(1.02)'
        case 'high-contrast':
            return 'contrast(1.36) saturate(1.08)'
        case 'soft':
            return 'brightness(1.05) contrast(0.9) saturate(0.95)'
        case 'threshold':
        case 'posterize':
        case 'invert':
        case 'duotone':
            return 'none'
        default:
            return 'none'
    }
}

export function filterImageSource(
    image: HTMLImageElement,
    filter: MangaPanel['imageFilter'],
): CanvasImageSource {
    const css = imageFilterCss(filter)
    const pixel =
        filter === 'threshold' || filter === 'posterize' || filter === 'invert' || filter === 'duotone'
    if (css === 'none' && !pixel) return image
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d', { willReadFrequently: pixel })
    if (!context) return image
    if (css !== 'none') context.filter = css
    context.drawImage(image, 0, 0)
    context.filter = 'none'
    if (pixel) {
        const data = context.getImageData(0, 0, canvas.width, canvas.height)
        const pixels = data.data
        for (let index = 0; index < pixels.length; index += 4) {
            const red = pixels[index]!
            const green = pixels[index + 1]!
            const blue = pixels[index + 2]!
            const luminance = 0.299 * red + 0.587 * green + 0.114 * blue
            if (filter === 'threshold') {
                const value = luminance > 128 ? 255 : 0
                pixels[index] = value
                pixels[index + 1] = value
                pixels[index + 2] = value
            } else if (filter === 'posterize') {
                pixels[index] = Math.round(red / 85) * 85
                pixels[index + 1] = Math.round(green / 85) * 85
                pixels[index + 2] = Math.round(blue / 85) * 85
            } else if (filter === 'invert') {
                pixels[index] = 255 - red
                pixels[index + 1] = 255 - green
                pixels[index + 2] = 255 - blue
            } else if (filter === 'duotone') {
                const value = luminance > 128 ? 245 : 24
                pixels[index] = value
                pixels[index + 1] = Math.round(value * 0.35)
                pixels[index + 2] = Math.round(value * 0.65)
            }
        }
        context.putImageData(data, 0, 0)
    }
    return canvas
}


export function drawLayerText(
    context: CanvasRenderingContext2D,
    layer: MangaPanelLayer,
    x: number,
    y: number,
): void {
    for (const pass of textDecorPasses(layer.textDecor, layer.fontSize ?? 32)) {
        drawLayerTextBase(
            context,
            {
                ...layer,
                textDecor: undefined,
                color: pass.color,
                strokeColor: pass.strokeColor,
                strokeWidth: pass.strokeWidth ?? 0,
                shadowColor: pass.shadowColor,
                shadowBlur: pass.shadowBlur ?? 0,
                shadowOffsetX: 0,
                shadowOffsetY: 0,
            },
            x + pass.dx,
            y + pass.dy,
        )
    }
    drawLayerTextBase(context, layer, x, y)
}

function drawLayerTextBase(
    context: CanvasRenderingContext2D,
    sourceLayer: MangaPanelLayer,
    x: number,
    y: number,
): void {
    const text = sourceLayer.text ?? ''
    if (text.length === 0) return
    const decor = textDecorStyle(sourceLayer.textDecor, sourceLayer.fontSize ?? 32)
    const layer: MangaPanelLayer = {
        ...sourceLayer,
        ...(decor.fill ? { color: decor.fill } : {}),
        ...(decor.strokeColor ? { strokeColor: decor.strokeColor } : {}),
        ...(decor.strokeWidth !== undefined ? { strokeWidth: decor.strokeWidth } : {}),
        ...(decor.shadowColor ? { shadowColor: decor.shadowColor } : {}),
        ...(decor.shadowBlur !== undefined ? { shadowBlur: decor.shadowBlur } : {}),
        ...(decor.shadowOffsetX !== undefined ? { shadowOffsetX: decor.shadowOffsetX } : {}),
        ...(decor.shadowOffsetY !== undefined ? { shadowOffsetY: decor.shadowOffsetY } : {}),
    }
    const padding = 12
    const baseSize = layer.fontSize ?? 32
    const minFontSize = layer.minFontSize ?? 8
    const lineHeightFactor = layer.lineHeight ?? 1.2
    const letterSpacing = layer.letterSpacing ?? 0
    const maxWidth = Math.max(1, layer.width - padding * 2)
    const maxHeight = Math.max(1, layer.height - padding * 2)
    const fontFor = (size: number): string =>
        `${layer.fontWeight ?? 400} ${size}px ${fontFamilyForLayer(layer)}`
    context.save()
    try {
        if (decor.background) {
            context.fillStyle = decor.background
            context.fillRect(x, y, sourceLayer.width, sourceLayer.height)
        }
        context.fillStyle = layer.color ?? '#111111'
        context.textBaseline = 'top'
        const spacingContext = context as CanvasRenderingContext2D & {
            letterSpacing?: string
        }
        // Measure without the browser's letter-spacing so the helpers account for it themselves.
        spacingContext.letterSpacing = '0px'
        const vertical = layer.writingMode === 'vertical'
        const size =
            layer.autoFit === true
                ? vertical
                    ? fitVerticalFontSize({
                          glyphCount: [...text.replaceAll('\n', '')].length,
                          maxWidth,
                          maxHeight,
                          fontSize: baseSize,
                          minFontSize,
                          lineHeight: lineHeightFactor,
                      })
                    : fitFontSize({
                          text,
                          maxWidth,
                          maxHeight,
                          fontSize: baseSize,
                          minFontSize,
                          lineHeight: lineHeightFactor,
                          letterSpacing,
                          measure: (line, candidate) => {
                              context.font = fontFor(candidate)
                              spacingContext.letterSpacing = '0px'
                              return context.measureText(line).width
                          },
                      })
                : baseSize
        context.font = fontFor(size)
        if (layer.shadowColor) {
            context.shadowColor = layer.shadowColor
            context.shadowBlur = layer.shadowBlur ?? 0
            context.shadowOffsetX = layer.shadowOffsetX ?? 0
            context.shadowOffsetY = layer.shadowOffsetY ?? 0
        }
        if (vertical) {
            const lineHeight = size * lineHeightFactor
            const perColumn = Math.max(1, Math.floor(maxHeight / lineHeight))
            const glyphs = layoutVerticalText(text, perColumn)
            const columns = Math.max(1, ...glyphs.map((glyph) => glyph.column + 1))
            const columnWidth = size * 1.15
            context.textAlign = 'center'
            for (const glyph of glyphs) {
                const cx =
                    x +
                    layer.width / 2 +
                    ((columns - 1) / 2) * columnWidth -
                    glyph.column * columnWidth
                const cy = y + padding + glyph.row * lineHeight
                const drawX = cx + glyph.dx * size
                const drawY = cy + glyph.dy * size
                context.save()
                context.translate(drawX, drawY)
                if ((layer.strokeWidth ?? 0) > 0) {
                    context.strokeStyle = layer.strokeColor ?? '#111111'
                    context.lineWidth = layer.strokeWidth ?? 0
                    context.strokeText(glyph.char, 0, 0)
                }
                context.fillText(glyph.char, 0, 0)
                context.restore()
            }
            return
        }
        context.textAlign = layer.align ?? 'left'
        const lines = wrapTextLines(text, {
            maxWidth,
            letterSpacing,
            measure: (value) => context.measureText(value).width,
        })
        spacingContext.letterSpacing = `${letterSpacing}px`
        const alignX =
            layer.align === 'center'
                ? x + layer.width / 2
                : layer.align === 'right'
                  ? x + layer.width - padding
                  : x + padding
        const lineHeight = size * lineHeightFactor
        lines.forEach((line, index) => {
            const lineY = y + padding + index * lineHeight
            if ((layer.strokeWidth ?? 0) > 0) {
                context.strokeStyle = layer.strokeColor ?? '#111111'
                context.lineWidth = layer.strokeWidth ?? 0
                context.strokeText(line, alignX, lineY)
            }
            context.fillText(line, alignX, lineY)
        })
    } finally {
        ;(context as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px'
        context.restore()
    }
}

export function drawBubble(
    context: CanvasRenderingContext2D,
    layer: MangaPanelLayer,
    x = 0,
    y = 0,
): void {
    const style = layer.bubbleStyle ?? 'rounded'
    const width = layer.width
    const height = layer.height
    const fill = layer.background ?? '#ffffff'
    const stroke = layer.borderColor ?? '#111111'
    const lineWidth = layer.borderWidth ?? 2
    context.save()
    context.fillStyle = fill
    context.strokeStyle = stroke
    context.lineWidth = lineWidth
    if (style === 'custom' && (layer.bubblePoints?.length ?? 0) >= 3) {
        const points = layer.bubblePoints!
        context.beginPath()
        for (const [index, point] of points.entries()) {
            const px = x + point.x * width
            const py = y + point.y * height
            if (index === 0) context.moveTo(px, py)
            else context.lineTo(px, py)
        }
        context.closePath()
        context.fill()
        context.stroke()
        context.restore()
        return
    }
    if (style === 'ellipse') {
        context.beginPath()
        context.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2)
        context.fill()
        context.stroke()
    } else if (style === 'rectangle') {
        context.beginPath()
        context.rect(x, y, width, height)
        context.fill()
        context.stroke()
    } else if (style === 'spiky') {
        const cx = x + width / 2
        const cy = y + height / 2
        const points = 20
        context.beginPath()
        for (let index = 0; index < points; index += 1) {
            const angle = (index / points) * Math.PI * 2
            const radius = index % 2 === 0 ? 0.52 : 0.42
            const px = cx + Math.cos(angle) * width * radius
            const py = cy + Math.sin(angle) * height * radius
            if (index === 0) context.moveTo(px, py)
            else context.lineTo(px, py)
        }
        context.closePath()
        context.fill()
        context.stroke()
    } else if (style === 'cloud' || style === 'thought') {
        const cx = x + width / 2
        const cy = y + height / 2
        const lobes = style === 'cloud' ? 9 : 7
        for (let index = 0; index < lobes; index += 1) {
            const angle = (index / lobes) * Math.PI * 2
            const px = cx + Math.cos(angle) * width * 0.33
            const py = cy + Math.sin(angle) * height * 0.3
            const radiusX = width * (style === 'cloud' ? 0.19 : 0.16)
            const radiusY = height * (style === 'cloud' ? 0.2 : 0.17)
            context.beginPath()
            context.ellipse(px, py, radiusX, radiusY, 0, 0, Math.PI * 2)
            context.fill()
            context.stroke()
        }
    } else {
        context.beginPath()
        context.roundRect(x, y, width, height, layer.cornerRadius ?? 24)
        context.fill()
        context.stroke()
    }

    if (style === 'thought') {
        if (layer.tailStyle !== 'none') {
            for (let index = 0; index < 3; index += 1) {
                const radius = 12 - index * 2
                const cx = x + width * 0.34 - index * 18
                const cy = y + height + 20 + index * 20
                context.beginPath()
                context.arc(cx, cy, radius, 0, Math.PI * 2)
                context.fill()
                context.stroke()
            }
        }
    } else if (layer.tailStyle !== 'none') {
        const tailX = x + width * 0.3 + (layer.tailX ?? 0)
        const tailY = y + height + (layer.tailY ?? 28)
        context.beginPath()
        context.moveTo(tailX, y + height)
        context.lineTo(tailX + width * 0.08, tailY)
        context.lineTo(tailX + width * 0.18, y + height)
        context.closePath()
        context.fill()
        context.stroke()
    }
    context.restore()
}

async function drawLayerLocal(
    context: CanvasRenderingContext2D,
    layer: MangaPanelLayer,
    options: RenderPanelOptions,
): Promise<void> {
    if (layer.kind === 'group' || layer.kind === 'reference') return
    context.save()
    context.globalAlpha = layer.opacity
    context.globalCompositeOperation = layer.blendMode ?? 'source-over'
    if (
        (layer.kind === 'paint' || layer.kind === 'model') &&
        (layer.assetHash || options.layerCanvas?.(layer))
    ) {
        const image = await loadLayerImage(layer, options)
        if (image) {
            const size = sourceSize(image)
            const fit = rasterFitRect(
                layer.width,
                layer.height,
                size.width,
                size.height,
                options.rasterFit ?? 'contain',
            )
            context.drawImage(
                image,
                fit.sourceX,
                fit.sourceY,
                fit.sourceWidth,
                fit.sourceHeight,
                layer.x + fit.x,
                layer.y + fit.y,
                fit.width,
                fit.height,
            )
        }
    } else if (layer.kind === 'text' || layer.kind === 'bubble') {
        if (layer.maskHash) {
            await drawMaskedTextLayer(context, layer, layer.x, layer.y, options)
        } else {
            if (layer.kind === 'bubble') drawBubble(context, layer, layer.x, layer.y)
            drawLayerText(context, layer, layer.x, layer.y)
        }
    }
    context.restore()
}

async function drawLayerTree(
    context: CanvasRenderingContext2D,
    layers: MangaPanelLayer[],
    parentId: string | null,
    options: RenderPanelOptions,
): Promise<void> {
    for (const layer of layers) {
        if ((layer.groupId ?? null) !== parentId) continue
        if (layer.kind === 'group') {
            if (!layer.visible) continue
            const canvas = document.createElement('canvas')
            canvas.width = context.canvas.width
            canvas.height = context.canvas.height
            const groupContext = canvas.getContext('2d')
            if (!groupContext) continue
            groupContext.scale(
                options.scaleX ?? options.scale ?? 1,
                options.scaleY ?? options.scale ?? 1,
            )
            await drawLayerTree(groupContext, layers, layer.id, options)
            if (layer.maskHash) {
                await applyCanvasMask(
                    canvas,
                    layer.maskHash,
                    options,
                    layer.maskFeather ?? 0,
                )
            }
            context.save()
            context.globalAlpha = layer.opacity
            context.globalCompositeOperation = layer.blendMode ?? 'source-over'
            context.drawImage(
                canvas,
                0,
                0,
                canvas.width / (options.scaleX ?? options.scale ?? 1),
                canvas.height / (options.scaleY ?? options.scale ?? 1),
            )
            context.restore()
        } else if (layer.visible) {
            await drawLayerLocal(context, layer, options)
        }
    }
}

export async function renderPanelToCanvas(
    panel: MangaPanel,
    options: RenderPanelOptions,
): Promise<HTMLCanvasElement> {
    const scaleX = Math.max(0.01, options.scaleX ?? options.scale ?? 1)
    const scaleY = Math.max(0.01, options.scaleY ?? options.scale ?? 1)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(panel.width * scaleX))
    canvas.height = Math.max(1, Math.round(panel.height * scaleY))
    const context = canvas.getContext('2d')
    if (!context) return canvas
    await ensurePanelFonts(panel, options.assetUrl)
    context.scale(scaleX, scaleY)
    const clipped = panelHasCustomOutline(panel)
    if (clipped) {
        context.save()
        tracePanelOutline(context, panel)
        context.clip()
    }
    if (panel.imageHash) {
        const image = await loadImage(options.assetUrl(panel.imageHash))
        if (image) {
            const cropX = Math.max(0, Math.min(1, panel.imageCropX ?? 0))
            const cropY = Math.max(0, Math.min(1, panel.imageCropY ?? 0))
            const cropWidth = Math.max(0.01, Math.min(1 - cropX, panel.imageCropWidth ?? 1))
            const cropHeight = Math.max(0.01, Math.min(1 - cropY, panel.imageCropHeight ?? 1))
            const sourceX = image.width * cropX
            const sourceY = image.height * cropY
            const sourceWidth = image.width * cropWidth
            const sourceHeight = image.height * cropHeight
            const scale =
                Math.max(panel.width / sourceWidth, panel.height / sourceHeight) * panel.imageScale
            const width = sourceWidth * scale
            const height = sourceHeight * scale
            context.save()
            context.translate(panel.width / 2 + panel.imageX, panel.height / 2 + panel.imageY)
            context.rotate(((panel.imageRotation ?? 0) * Math.PI) / 180)
            context.scale(panel.imageFlipX ? -1 : 1, panel.imageFlipY ? -1 : 1)
            const filtered = filterImageSource(image, panel.imageFilter)
            context.drawImage(
                filtered,
                sourceX,
                sourceY,
                sourceWidth,
                sourceHeight,
                -width / 2,
                -height / 2,
                width,
                height,
            )
            context.restore()
        }
    }
    await drawLayerTree(context, panel.layers ?? [], null, {
        ...options,
        rasterFit: panel.rasterFit ?? options.rasterFit,
    })
    if (clipped) context.restore()
    return canvas
}

export async function renderPageToCanvas(
    page: MangaPage,
    options: RenderPanelOptions,
): Promise<HTMLCanvasElement> {
    const scale = Math.max(0.1, options.scale ?? 1)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(page.width * scale)
    canvas.height = Math.round(page.height * scale)
    const context = canvas.getContext('2d')
    if (!context) return canvas
    context.scale(scale, scale)
    context.fillStyle = page.background
    context.fillRect(0, 0, page.width, page.height)
    for (const panel of page.panels) {
        const panelCanvas = await renderPanelToCanvas(panel, options)
        context.drawImage(panelCanvas, panel.x, panel.y, panel.width, panel.height)
        if (panelHasCustomOutline(panel)) {
            drawPanelBorder(context, panel, '#1c1b22', 4, panel.x, panel.y)
        } else {
            context.strokeStyle = '#1c1b22'
            context.lineWidth = 4
            context.strokeRect(panel.x, panel.y, panel.width, panel.height)
        }
    }
    return canvas
}
