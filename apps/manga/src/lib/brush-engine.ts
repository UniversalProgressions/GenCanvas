export type BrushTexture = 'solid' | 'grain' | 'spray'

export interface BrushStrokeOptions {
    size: number
    color: string
    opacity: number
    hardness: number
    texture: BrushTexture
    pressure: boolean
}

function pressureAt(pressures: number[], index: number): number {
    const value = pressures[index]
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1
}

function stampRadius(size: number, pressure: number, pressureEnabled: boolean): number {
    if (!pressureEnabled) return Math.max(0.25, size / 2)
    return Math.max(0.25, (size / 2) * (0.25 + 0.75 * pressure))
}

function stampAlpha(opacity: number, pressure: number, pressureEnabled: boolean): number {
    return Math.max(0, Math.min(1, opacity * (pressureEnabled ? 0.35 + 0.65 * pressure : 1)))
}

/** Deterministic pseudo-random in [0,1) so a stroke looks the same on every replay. */
function noise(seed: number): number {
    const value = Math.sin(seed * 12.9898) * 43758.5453
    return value - Math.floor(value)
}

function drawSolidStamp(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    options: BrushStrokeOptions,
): void {
    if (options.hardness >= 0.99) {
        context.beginPath()
        context.arc(x, y, radius, 0, Math.PI * 2)
        context.fill()
        return
    }
    const edge = Math.max(0, Math.min(1, options.hardness))
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius)
    gradient.addColorStop(0, options.color)
    gradient.addColorStop(edge, options.color)
    gradient.addColorStop(1, 'transparent')
    context.fillStyle = gradient
    context.beginPath()
    context.arc(x, y, radius, 0, Math.PI * 2)
    context.fill()
}

/**
 * Rasterize a pressure/texture-aware stroke onto a paint layer canvas.
 *
 * Geometry is sampled at a fixed spacing and every sample is an independent circular stamp. This is
 * deliberately separate from Fabric's one-width PencilBrush path: a single Path cannot vary width or
 * opacity per point. The live pointer preview is still Fabric's uniform path; the committed stroke is
 * the stamped result.
 */
export function drawBrushStroke(
    context: CanvasRenderingContext2D,
    points: { x: number; y: number }[],
    pressures: number[],
    options: BrushStrokeOptions,
): void {
    if (points.length === 0) return
    const size = Math.max(1, options.size)
    const spacing = Math.max(0.75, size * 0.12)
    const seed = points[0]!.x * 0.017 + points[0]!.y * 0.031
    let stampIndex = 0

    context.save()
    try {
        context.fillStyle = options.color
        const stamp = (x: number, y: number, pressure: number): void => {
            const radius = stampRadius(size, pressure, options.pressure)
            const alpha = stampAlpha(options.opacity, pressure, options.pressure)
            if (alpha <= 0) return
            context.globalAlpha = alpha

            if (options.texture === 'solid') {
                drawSolidStamp(context, x, y, radius, options)
                return
            }

            if (options.texture === 'grain') {
                context.globalAlpha = alpha * 0.55
                drawSolidStamp(context, x, y, radius, options)
                const count = Math.max(2, Math.round(size / 12))
                for (let index = 0; index < count; index += 1) {
                    const angle = noise(seed + stampIndex * 17 + index) * Math.PI * 2
                    const distance = Math.sqrt(noise(seed + stampIndex * 31 + index * 7)) * radius
                    const speck = Math.max(0.35, radius * 0.12)
                    context.globalAlpha = alpha * (0.35 + noise(seed + index) * 0.45)
                    context.beginPath()
                    context.arc(
                        x + Math.cos(angle) * distance,
                        y + Math.sin(angle) * distance,
                        speck,
                        0,
                        Math.PI * 2,
                    )
                    context.fill()
                }
                stampIndex += 1
                return
            }

            // Spray: no opaque center, just fine droplets in the stamp radius.
            const droplets = Math.max(5, Math.round(size * 0.7))
            for (let index = 0; index < droplets; index += 1) {
                const angle = noise(seed + stampIndex * 19 + index) * Math.PI * 2
                const distance = Math.sqrt(noise(seed + stampIndex * 29 + index * 3)) * radius
                const dot = Math.max(0.25, size * 0.018)
                context.globalAlpha = alpha * (0.25 + noise(seed + index * 11) * 0.6)
                context.beginPath()
                context.arc(
                    x + Math.cos(angle) * distance,
                    y + Math.sin(angle) * distance,
                    dot,
                    0,
                    Math.PI * 2,
                )
                context.fill()
            }
            stampIndex += 1
        }

        if (points.length === 1) {
            stamp(points[0]!.x, points[0]!.y, pressureAt(pressures, 0))
            return
        }

        for (let index = 0; index < points.length - 1; index += 1) {
            const from = points[index]!
            const to = points[index + 1]!
            const distance = Math.hypot(to.x - from.x, to.y - from.y)
            const steps = Math.max(1, Math.ceil(distance / spacing))
            const fromPressure = pressureAt(pressures, index)
            const toPressure = pressureAt(pressures, index + 1)
            for (let step = 0; step <= steps; step += 1) {
                const t = step / steps
                stamp(
                    from.x + (to.x - from.x) * t,
                    from.y + (to.y - from.y) * t,
                    fromPressure + (toPressure - fromPressure) * t,
                )
            }
        }
    } finally {
        context.restore()
    }
}
