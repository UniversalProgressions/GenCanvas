import type { MangaPage, MangaPanel, MangaPanelLayer } from '@sdtoolbox/shared'

export interface RenderPanelOptions {
    assetUrl: (hash: string) => string
    /** Studio paint canvases that are not uploaded yet. */
    layerCanvas?: (layer: MangaPanelLayer) => HTMLCanvasElement | undefined
    /** Supersampling factor for previews; exports use 1. */
    scale?: number
}

export function loadImage(src: string): Promise<HTMLImageElement | undefined> {
    return new Promise((resolve) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => resolve(undefined)
        image.src = src
    })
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
        local.fillStyle = layer.background ?? '#ffffff'
        local.strokeStyle = layer.borderColor ?? '#111111'
        local.lineWidth = layer.borderWidth ?? 2
        local.beginPath()
        local.roundRect(0, 0, layer.width, layer.height, layer.cornerRadius ?? 24)
        local.fill()
        local.stroke()
        const tailX = layer.width * 0.3 + (layer.tailX ?? 0)
        const tailY = layer.height + (layer.tailY ?? 28)
        local.beginPath()
        local.moveTo(tailX, layer.height)
        local.lineTo(tailX + layer.width * 0.08, tailY)
        local.lineTo(tailX + layer.width * 0.18, layer.height)
        local.closePath()
        local.fill()
        local.stroke()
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
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(layer.width))
    canvas.height = Math.max(1, Math.round(layer.height))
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

export function drawLayerText(
    context: CanvasRenderingContext2D,
    layer: MangaPanelLayer,
    x: number,
    y: number,
): void {
    const text = layer.text ?? ''
    if (text.length === 0) return
    const size = layer.fontSize ?? 32
    const padding = 12
    context.fillStyle = layer.color ?? '#111111'
    context.font = `${layer.fontWeight ?? 400} ${size}px ${layer.fontFamily ?? 'sans-serif'}`
    context.textBaseline = 'top'
    context.textAlign = layer.align ?? 'left'
    const maxWidth = Math.max(1, layer.width - padding * 2)
    const lines: string[] = []
    for (const paragraph of text.split('\n')) {
        let line = ''
        for (const character of paragraph) {
            const candidate = line + character
            if (line.length > 0 && context.measureText(candidate).width > maxWidth) {
                lines.push(line)
                line = character
            } else {
                line = candidate
            }
        }
        lines.push(line)
    }
    const alignX =
        layer.align === 'center'
            ? x + layer.width / 2
            : layer.align === 'right'
              ? x + layer.width - padding
              : x + padding
    const lineHeight = size * (layer.lineHeight ?? 1.2)
    lines.forEach((line, index) => {
        const lineY = y + padding + index * lineHeight
        if ((layer.strokeWidth ?? 0) > 0) {
            context.strokeStyle = layer.strokeColor ?? '#111111'
            context.lineWidth = layer.strokeWidth ?? 0
            context.strokeText(line, alignX, lineY)
        }
        context.fillText(line, alignX, lineY)
    })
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
    if ((layer.kind === 'paint' || layer.kind === 'model') && layer.assetHash) {
        const image = await loadLayerImage(layer, options)
        if (image) {
            context.drawImage(image, layer.x, layer.y, layer.width, layer.height)
        }
    } else if (layer.kind === 'text' || layer.kind === 'bubble') {
        if (layer.maskHash) {
            await drawMaskedTextLayer(context, layer, layer.x, layer.y, options)
        } else {
            if (layer.kind === 'bubble') {
                context.fillStyle = layer.background ?? '#ffffff'
                context.strokeStyle = layer.borderColor ?? '#111111'
                context.lineWidth = layer.borderWidth ?? 2
                const radius = layer.cornerRadius ?? 24
                context.beginPath()
                context.roundRect(layer.x, layer.y, layer.width, layer.height, radius)
                context.fill()
                context.stroke()
                context.beginPath()
                const tailX = layer.x + layer.width * 0.3 + (layer.tailX ?? 0)
                const tailY = layer.y + layer.height + (layer.tailY ?? 28)
                context.moveTo(tailX, layer.y + layer.height)
                context.lineTo(tailX + layer.width * 0.08, tailY)
                context.lineTo(tailX + layer.width * 0.18, layer.y + layer.height)
                context.closePath()
                context.fill()
                context.stroke()
            }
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
            groupContext.scale(options.scale ?? 1, options.scale ?? 1)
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
            context.drawImage(canvas, 0, 0)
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
    const scale = Math.max(0.1, options.scale ?? 1)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(panel.width * scale))
    canvas.height = Math.max(1, Math.round(panel.height * scale))
    const context = canvas.getContext('2d')
    if (!context) return canvas
    context.scale(scale, scale)
    if (panel.imageHash) {
        const image = await loadImage(options.assetUrl(panel.imageHash))
        if (image) {
            const scale =
                Math.max(panel.width / image.width, panel.height / image.height) * panel.imageScale
            const width = image.width * scale
            const height = image.height * scale
            context.drawImage(
                image,
                panel.width / 2 + panel.imageX - width / 2,
                panel.height / 2 + panel.imageY - height / 2,
                width,
                height,
            )
        }
    }
    await drawLayerTree(context, panel.layers ?? [], null, options)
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
    context.fillRect(0, 0, canvas.width, canvas.height)
    for (const panel of page.panels) {
        const panelCanvas = await renderPanelToCanvas(panel, options)
        context.drawImage(panelCanvas, panel.x, panel.y, panel.width, panel.height)
        context.strokeStyle = '#1c1b22'
        context.lineWidth = 4
        context.strokeRect(panel.x, panel.y, panel.width, panel.height)
    }
    return canvas
}
