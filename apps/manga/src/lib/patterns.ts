export interface TonePatternOptions {
    /** Dot lattice spacing in panel pixels. */
    spacing: number
    dotSize: number
    /** Lattice rotation in degrees. */
    angle: number
    color: string
    opacity: number
}

export interface SpeedLineOptions {
    count: number
    /** Radius where the lines start, in panel pixels. */
    innerRadius: number
    /** Center direction in degrees; 0 points right. */
    angle: number
    /** Angular width in degrees; 360 is a full burst. */
    spread: number
    lineWidth: number
    color: string
    opacity: number
}

function clamp(value: number, minimum: number, maximum: number): number {
    return Math.max(minimum, Math.min(maximum, value))
}

/** Draw a rotatable screentone dot lattice across the whole canvas. */
export function drawTonePattern(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    options: TonePatternOptions,
): void {
    const spacing = Math.max(2, options.spacing)
    const dotSize = Math.max(0.25, options.dotSize)
    const opacity = clamp(options.opacity, 0, 1)
    const diagonal = Math.hypot(width, height)
    const extent = diagonal / 2 + spacing
    const start = -Math.ceil(extent / spacing) * spacing
    context.save()
    context.globalAlpha = opacity
    context.fillStyle = options.color
    context.translate(width / 2, height / 2)
    context.rotate((options.angle * Math.PI) / 180)
    for (let y = start; y <= extent; y += spacing) {
        for (let x = start; x <= extent; x += spacing) {
            context.beginPath()
            context.arc(x, y, dotSize, 0, Math.PI * 2)
            context.fill()
        }
    }
    context.restore()
}

/** Draw radial speed lines from the panel center. */
export function drawSpeedLines(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    options: SpeedLineOptions,
): void {
    const count = Math.round(clamp(options.count, 2, 240))
    const spread = clamp(options.spread, 1, 360)
    const innerRadius = Math.max(0, options.innerRadius)
    const radius = Math.hypot(width, height)
    const centerAngle = (options.angle * Math.PI) / 180
    const spreadRadians = (spread * Math.PI) / 180
    const start = centerAngle - spreadRadians / 2
    const step = spread >= 359.999 ? spreadRadians / count : spreadRadians / Math.max(1, count - 1)
    const cx = width / 2
    const cy = height / 2
    context.save()
    context.globalAlpha = clamp(options.opacity, 0, 1)
    context.strokeStyle = options.color
    context.lineWidth = Math.max(0.25, options.lineWidth)
    context.lineCap = 'round'
    for (let index = 0; index < count; index += 1) {
        const angle = start + step * index
        context.beginPath()
        context.moveTo(cx + Math.cos(angle) * innerRadius, cy + Math.sin(angle) * innerRadius)
        context.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius)
        context.stroke()
    }
    context.restore()
}
