import { panelHasCustomOutline, panelOutline, type MangaPage, type MangaPanel } from '@gencanvas/shared'

export interface RenderPanelOptions {
    assetUrl: (hash: string) => string
    /** Supersampling factor for previews; exports use 1. */
    scale?: number
    scaleX?: number
    scaleY?: number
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
export function tracePanelOutline(context: CanvasRenderingContext2D, panel: MangaPanel): void {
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
