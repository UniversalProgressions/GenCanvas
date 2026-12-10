<script lang="ts">
    import { onMount, tick } from 'svelte'
    import {
        Canvas,
        Circle,
        Ellipse,
        FabricImage,
        FabricText,
        Group,
        Path,
        PencilBrush,
        Point,
        Polygon,
        Shadow,
        Rect,
        type FabricObject,
        type TBrushEventData,
    } from 'fabric'
    import type { ApiClient } from '@gencanvas/web-common'
    import {
        effectiveLayerOpacity,
        layerVisible,
        panelOutline,
        panelRasterSize,
        rasterFitRect,
        type MangaPanel,
        type MangaPanelPoint,
        type MangaRasterFit,
        type MangaPanelLayer,
        type MangaLayerKind,
    } from '@gencanvas/shared'
    import { filterImageSource, renderPanelToCanvas } from './render-panel'
    import { drawSpeedLines, drawTonePattern } from './patterns'
    import { stabilizePoint } from './brush'
    import { drawBrushStroke, type BrushTexture } from './brush-engine'
    import { fitFontSize, fitVerticalFontSize, wrapTextLines } from './text-layout'
    import { layoutVerticalText } from './vertical-text'
    import { ensureLayerFont, fontFamilyForLayer } from './fonts'
    import {
        deleteStudioDraft,
        loadStudioDraft,
        saveStudioDraft,
        type StudioDraft,
    } from './studio-draft'

    let {
        projectId,
        panel,
        api,
        pageWidth,
        pageHeight,
        onapply,
        onclose,
    }: {
        projectId: string
        panel: MangaPanel
        api: ApiClient
        pageWidth?: number | undefined
        pageHeight?: number | undefined
        onapply: (
            layers: MangaPanelLayer[],
            raster: { width: number; height: number; fit: MangaRasterFit },
            outline: MangaPanelPoint[] | undefined,
        ) => Promise<void>
        onclose: () => void
    } = $props()

    let canvasEl = $state<HTMLCanvasElement>()
    let fabric = $state<Canvas>()
    let layers = $state<MangaPanelLayer[]>([])
    const initialRaster = panelRasterSize(panel)
    let rasterWidth = $state(initialRaster.width)
    let rasterHeight = $state(initialRaster.height)
    let rasterFit = $state<MangaRasterFit>(panel.rasterFit ?? 'contain')
    let rasterDraftWidth = $state(initialRaster.width)
    let rasterDraftHeight = $state(initialRaster.height)
    let rasterDraftFit = $state<MangaRasterFit>(panel.rasterFit ?? 'contain')
    let activeLayerId = $state<string>()
    let showPanelOutline = $state(true)
    let outlineOffsetX = $state(0)
    let outlineOffsetY = $state(0)
    let panelOutlineObject: Polygon | undefined
    let panelDimObject: FabricImage | undefined
    let dirty = $state(false)
    let busy = $state(false)
    let error = $state('')
    let confirmOpen = $state(false)
    let brushOn = $state(false)
    let brushSize = $state(48)
    let brushColor = $state('#111111')
    let brushOpacity = $state(1)
    let brushHardness = $state(0.8)
    let brushStabilizer = $state(0.35)
    let brushTexture = $state<BrushTexture>('solid')
    let brushPressure = $state(true)
    let effectPanelOpen = $state(false)
    let toneSpacing = $state(16)
    let toneDotSize = $state(2.4)
    let toneAngle = $state(0)
    let speedCount = $state(36)
    let speedInner = $state(40)
    let speedAngle = $state(0)
    let speedSpread = $state(360)
    let speedWidth = $state(2)
    let eraser = $state(false)
    let maskMode = $state(false)
    let maskPaths = $state<Path[]>([])
    let textAreaEl = $state<HTMLTextAreaElement>()
    let referenceInput = $state<HTMLInputElement>()
    let maskInput = $state<HTMLInputElement>()
    let fontInput = $state<HTMLInputElement>()
    let editorEl = $state<HTMLTextAreaElement>()
    let textEditor = $state<{
        layerId: string
        value: string
        left: number
        top: number
        width: number
        height: number
        fontSize: number
        fontFamily: string
        fontWeight: number
        lineHeight: number
        letterSpacing: number
        color: string
        align: 'left' | 'center' | 'right'
        background: string
        writingMode: 'horizontal' | 'vertical'
    }>()
    let prompt = $state('')
    let negativePrompt = $state('')
    let denoising = $state(0.55)
    let modelSteps = $state(28)
    let modelCfg = $state(7)
    let modelBusy = $state(false)
    let modelError = $state('')
    let layerObjects = new Map<string, FabricObject[]>()
    let history = $state<MangaPanelLayer[][]>([])
    let historyIndex = $state(-1)
    let baseImage: FabricImage | undefined
    const paintCanvases = new Map<string, HTMLCanvasElement>()
    const paintImages = new Map<string, FabricImage>()
    const dirtyPaint = new Set<string>()
    type StrokeEntry =
        | { kind: 'paint'; layerId: string; before: ImageData; after: ImageData }
        | { kind: 'mask'; path: Path }
    let strokeUndo: StrokeEntry[] = []
    let strokeRedo: StrokeEntry[] = []

    const aligns = ['left', 'center', 'right'] as const
    const bubblePresets = [
        {
            label: '对白',
            patch: {
                bubbleStyle: 'rounded' as const,
                background: '#ffffff',
                borderColor: '#111111',
                borderWidth: 2,
                tailStyle: 'triangle' as const,
                opacity: 1,
            },
        },
        {
            label: '喊叫',
            patch: {
                bubbleStyle: 'spiky' as const,
                background: '#ffffff',
                borderColor: '#111111',
                borderWidth: 3,
                tailStyle: 'triangle' as const,
                opacity: 1,
            },
        },
        {
            label: '低语',
            patch: {
                bubbleStyle: 'rounded' as const,
                background: '#f8f8f8',
                borderColor: '#555555',
                borderWidth: 1,
                tailStyle: 'triangle' as const,
                opacity: 0.85,
            },
        },
        {
            label: '思考',
            patch: {
                bubbleStyle: 'thought' as const,
                background: '#ffffff',
                borderColor: '#111111',
                borderWidth: 1,
                tailStyle: 'triangle' as const,
                opacity: 1,
            },
        },
        {
            label: '旁白',
            patch: {
                bubbleStyle: 'rectangle' as const,
                background: '#fffbe6',
                borderColor: '#8a7a55',
                borderWidth: 1,
                tailStyle: 'none' as const,
                opacity: 1,
            },
        },
        {
            label: '说明框',
            patch: {
                bubbleStyle: 'rectangle' as const,
                background: '#ffffff',
                borderColor: '#111111',
                borderWidth: 2,
                tailStyle: 'none' as const,
                opacity: 0.95,
            },
        },
    ]

    const activeLayer = $derived(layers.find((layer) => layer.id === activeLayerId))
    let collapsedGroups = $state<string[]>([])
    let draggingId = $state<string>()
    let dragOverId = $state<string>()
    let dragPosition = $state<'before' | 'after' | 'inside'>()
    let rootDragOver = $state(false)
    let dragHint = $state('')
    let layerListEl = $state<HTMLDivElement>()
    let groupPreview = $state(false)
    let previewUrl = $state<string>()
    let viewZoom = $state(1)
    let viewPanX = $state(0)
    let viewPanY = $state(0)
    let panMode = $state(false)
    let viewPanning = false
    let viewPanStart = { x: 0, y: 0 }
    let cropPreview = $state(false)
    let cropFrame = $state<{ left: number; top: number; width: number; height: number }>()
    let studioViewportEl = $state<HTMLDivElement>()
    let studioStageEl = $state<HTMLDivElement>()
    let cropOverlayEl = $state<HTMLCanvasElement>()
    let draftAvailable = $state<StudioDraft>()
    let freehandBubbleMode = $state(false)
    let drawingBubble = false
    let bubbleDraftPoints = $state<{ x: number; y: number }[]>([])
    let bubblePreview: FabricObject | undefined
    let studioDraftTimer: ReturnType<typeof setTimeout> | undefined
    const groups = $derived(layers.filter((layer) => layer.kind === 'group'))
    const displayLayers = $derived.by(() => {
        const visiting = new Set<string>()
        const rows: { layer: MangaPanelLayer; depth: number }[] = []
        const childrenOf = (groupId: string | null | undefined) =>
            layers.filter((layer) =>
                groupId ? layer.groupId === groupId : layer.groupId === null || layer.groupId === undefined,
            )
        const visit = (layer: MangaPanelLayer, depth: number): void => {
            if (visiting.has(layer.id)) return
            visiting.add(layer.id)
            rows.push({ layer, depth })
            if (layer.kind === 'group') {
                if (!collapsedGroups.includes(layer.id)) {
                    for (const child of childrenOf(layer.id)) visit(child, depth + 1)
                }
                visiting.delete(layer.id)
            }
        }
        for (const root of childrenOf(null)) visit(root, 0)
        return rows.reverse()
    })
    function descendants(groupId: string): Set<string> {
        const found = new Set<string>()
        const walk = (id: string): void => {
            for (const layer of layers) {
                if (layer.groupId === id && !found.has(layer.id)) {
                    found.add(layer.id)
                    walk(layer.id)
                }
            }
        }
        walk(groupId)
        return found
    }
    const availableGroups = $derived.by(() => {
        if (!activeLayer) return groups
        const blocked = descendants(activeLayer.id)
        return groups.filter((group) => group.id !== activeLayer.id && !blocked.has(group.id))
    })
    const canPaint = $derived(
        activeLayer !== undefined && (activeLayer.kind === 'paint' || activeLayer.kind === 'model'),
    )
    const aspectMismatch = $derived(
        Math.abs(rasterWidth / Math.max(1, rasterHeight) - panel.width / Math.max(1, panel.height)) >
            0.01,
    )
    const fitLabel = $derived(
        rasterFit === 'contain'
            ? '完整显示，留透明边'
            : rasterFit === 'cover'
              ? '填满分格，裁掉边缘'
              : '拉伸到分格',
    )

    function updateBubblePreview(points: { x: number; y: number }[]): void {
        if (!fabric) return
        if (bubblePreview) {
            fabric.remove(bubblePreview)
            bubblePreview = undefined
        }
        if (points.length < 2) {
            fabric.requestRenderAll()
            return
        }
        bubblePreview = new Polygon(points, {
            fill: 'rgba(167, 139, 250, 0.18)',
            stroke: '#a78bfa',
            strokeWidth: 2,
            selectable: false,
            evented: false,
        }) as FabricObject
        fabric.add(bubblePreview)
        fabric.requestRenderAll()
    }

    function clearBubblePreview(): void {
        if (bubblePreview && fabric) fabric.remove(bubblePreview)
        bubblePreview = undefined
        if (fabric) fabric.requestRenderAll()
    }

    class StabilizedBrush extends PencilBrush {
        stabilizer = 0
        texture: BrushTexture = 'solid'
        pressureEnabled = true
        pressures: number[] = []
        private activePressure = 1

        // Keep one pressure sample per point; Fabric's decimation would desynchronise the arrays.
        override decimate = 0

        override onMouseDown(pointer: Point, event: TBrushEventData): void {
            this.pressures = []
            this.activePressure = this.readPressure(event)
            super.onMouseDown(pointer, event)
        }

        override onMouseMove(pointer: Point, event: TBrushEventData): void {
            this.activePressure = this.readPressure(event)
            super.onMouseMove(pointer, event)
        }

        private readPressure(event: TBrushEventData): number {
            const pointer = event.e as PointerEvent
            if (!this.pressureEnabled || pointer.pointerType !== 'pen') return 1
            return pointer.pressure > 0 ? pointer.pressure : 0.5
        }

        override _addPoint(point: Point): boolean {
            const previous = this._points[this._points.length - 1]
            const smoothed = previous
                ? stabilizePoint(previous, point, this.stabilizer)
                : { x: point.x, y: point.y }
            const accepted = super._addPoint(new Point(smoothed.x, smoothed.y))
            if (!accepted) return false
            this.pressures.length = Math.min(this.pressures.length, this._points.length - 1)
            this.pressures.push(this.activePressure)
            return true
        }

        strokePoints(): Point[] {
            return this._points
        }
    }

    function createFreeDrawingBrush(color: string): StabilizedBrush {
        const brush = new StabilizedBrush(fabric!)
        brush.width = brushSize
        brush.color = color
        brush.stabilizer = brushStabilizer
        brush.texture = brushTexture
        brush.pressureEnabled = brushPressure
        return brush
    }

    interface LiveErase {
        layerId: string
        layer: MangaPanelLayer
        canvas: HTMLCanvasElement
        image: FabricImage
        before: ImageData
        lastPanel: { x: number; y: number }
        lastRaster: { x: number; y: number } | undefined
        lastPressure: number
        touched: boolean
    }
    let liveErase: LiveErase | undefined

    function pointerPressure(event: Event): number {
        const pointer = event as PointerEvent
        if (pointer.pointerType !== 'pen' || !(pointer.pressure > 0)) return 1
        return pointer.pressure
    }

    function panelToRaster(
        layer: MangaPanelLayer,
        canvas: HTMLCanvasElement,
        point: { x: number; y: number },
    ): { x: number; y: number; scale: number } | undefined {
        const fit = rasterFitRect(layer.width, layer.height, canvas.width, canvas.height, rasterFit)
        const x = point.x - layer.x
        const y = point.y - layer.y
        if (x < fit.x || y < fit.y || x > fit.x + fit.width || y > fit.y + fit.height) {
            return undefined
        }
        return {
            x: fit.sourceX + ((x - fit.x) / fit.width) * fit.sourceWidth,
            y: fit.sourceY + ((y - fit.y) / fit.height) * fit.sourceHeight,
            scale: Math.min(fit.sourceWidth / fit.width, fit.sourceHeight / fit.height),
        }
    }

    function stampEraser(live: LiveErase, point: { x: number; y: number; scale: number }, pressure: number): void {
        const context = live.canvas.getContext('2d')
        if (!context) return
        context.save()
        context.globalCompositeOperation = 'destination-out'
        if (live.lastRaster) {
            drawBrushStroke(
                context,
                [live.lastRaster, { x: point.x, y: point.y }],
                [live.lastPressure, pressure],
                {
                    size: brushSize * point.scale,
                    color: '#000000',
                    opacity: brushOpacity,
                    hardness: brushHardness,
                    texture: brushTexture,
                    pressure: brushPressure,
                },
            )
        } else {
            drawBrushStroke(
                context,
                [{ x: point.x, y: point.y }],
                [pressure],
                {
                    size: brushSize * point.scale,
                    color: '#000000',
                    opacity: brushOpacity,
                    hardness: brushHardness,
                    texture: brushTexture,
                    pressure: brushPressure,
                },
            )
        }
        context.restore()
        live.lastRaster = { x: point.x, y: point.y }
        live.lastPressure = pressure
        live.touched = true
        live.image.setElement(live.canvas)
        live.image.dirty = true
        fabric?.requestRenderAll()
    }

    function startLiveErase(event: Event): void {
        if (cropPreview) return
        if (!fabric || !activeLayer || (activeLayer.kind !== 'paint' && activeLayer.kind !== 'model')) return
        const layer = activeLayer
        const canvas = paintCanvases.get(layer.id)
        const image = paintImages.get(layer.id)
        if (!canvas || !image) return
        const context = canvas.getContext('2d')
        if (!context) return
        const scene = fabric.getScenePoint(event as never)
        const point = { x: scene.x, y: scene.y }
        liveErase = {
            layerId: layer.id,
            layer,
            canvas,
            image,
            before: context.getImageData(0, 0, canvas.width, canvas.height),
            lastPanel: point,
            lastRaster: undefined,
            lastPressure: pointerPressure(event),
            touched: false,
        }
        const raster = panelToRaster(layer, canvas, point)
        if (raster) stampEraser(liveErase, raster, liveErase.lastPressure)
    }

    function moveLiveErase(event: Event): void {
        if (!liveErase || !fabric) return
        const scene = fabric.getScenePoint(event as never)
        const raw = { x: scene.x, y: scene.y }
        const smoothed = stabilizePoint(liveErase.lastPanel, raw, brushStabilizer)
        if (Math.hypot(smoothed.x - liveErase.lastPanel.x, smoothed.y - liveErase.lastPanel.y) < 0.1) {
            return
        }
        liveErase.lastPanel = smoothed
        const raster = panelToRaster(liveErase.layer, liveErase.canvas, smoothed)
        if (raster) stampEraser(liveErase, raster, pointerPressure(event))
    }

    function finishLiveErase(): void {
        const live = liveErase
        liveErase = undefined
        if (!live || !live.touched) return
        const context = live.canvas.getContext('2d')
        if (!context) return
        const after = context.getImageData(0, 0, live.canvas.width, live.canvas.height)
        strokeUndo.push({
            kind: 'paint',
            layerId: live.layerId,
            before: live.before,
            after,
        })
        strokeRedo = []
        dirtyPaint.add(live.layerId)
        dirty = true
        scheduleStudioDraft()
    }

    onMount(() => {
        if (!canvasEl) return
        layers = structuredClone(panel.layers ?? [])
        const instance = new Canvas(canvasEl, {
            width: panel.width,
            height: panel.height,
            backgroundColor: '#ffffff',
            preserveObjectStacking: true,
            selection: true,
        })
        instance.on('mouse:down', (event) => {
            if (cropPreview) return
            if (eraser) {
                startLiveErase(event.e)
                return
            }
            if (!freehandBubbleMode || !fabric) return
            const pointer = fabric.getScenePoint(event.e)
            bubbleDraftPoints = [{ x: pointer.x, y: pointer.y }]
            updateBubblePreview(bubbleDraftPoints)
            drawingBubble = true
            event.e.preventDefault?.()
        })
        instance.on('mouse:move', (event) => {
            if (eraser) {
                moveLiveErase(event.e)
                return
            }
            if (!freehandBubbleMode || !drawingBubble || !fabric) return
            const pointer = fabric.getScenePoint(event.e)
            bubbleDraftPoints = [...bubbleDraftPoints, { x: pointer.x, y: pointer.y }]
            updateBubblePreview(bubbleDraftPoints)
        })
        instance.on('mouse:up', () => {
            if (eraser) {
                finishLiveErase()
                return
            }
            if (!freehandBubbleMode || !drawingBubble) return
            drawingBubble = false
            const layer = activeLayer
            const fabricInstance = fabric
            freehandBubbleMode = false
            if (fabricInstance) {
                fabricInstance.selection = true
                fabricInstance.skipTargetFind = false
            }
            clearBubblePreview()
            if (!layer || layer.kind !== 'bubble' || bubbleDraftPoints.length < 3) {
                bubbleDraftPoints = []
                return
            }
            const points = bubbleDraftPoints.map((point) => ({
                x: Math.max(0, Math.min(1, (point.x - layer.x) / layer.width)),
                y: Math.max(0, Math.min(1, (point.y - layer.y) / layer.height)),
            }))
            bubbleDraftPoints = []
            patchActive({ bubbleStyle: 'custom', bubblePoints: points })
        })
        instance.on('selection:created', syncSelection)
        instance.on('selection:updated', syncSelection)
        instance.on('mouse:dblclick', (event) => {
            const id = (event.target as FabricObject | undefined)?.get('layerId') as string | undefined
            if (!id) return
            const layer = layers.find((entry) => entry.id === id)
            if (layer?.kind === 'text' || layer?.kind === 'bubble') {
                startTextEdit(id)
            } else {
                activeLayerId = id
            }
        })
        instance.on('object:modified', syncObject)
        instance.on('path:created', (event) => {
            const path = event.path as Path
            if (maskMode) {
                path.set({ selectable: false, evented: false })
                maskPaths = [...maskPaths, path]
                strokeUndo.push({ kind: 'mask', path })
                strokeRedo = []
                return
            }
            const id = activeLayerId
            const layer = layers.find((entry) => entry.id === id)
            if (!id || !layer || (layer.kind !== 'paint' && layer.kind !== 'model')) return
            const canvas = paintCanvases.get(id)
            const image = paintImages.get(id)
            if (!canvas || !image) return
            const context = canvas.getContext('2d')
            if (!context) return
            const before = context.getImageData(0, 0, canvas.width, canvas.height)
            const brush = instance.freeDrawingBrush as StabilizedBrush | undefined
            context.save()
            if (eraser) context.globalCompositeOperation = 'destination-out'
            if (brush && brush.strokePoints().length > 0) {
                const fit = rasterFitRect(
                    layer.width,
                    layer.height,
                    canvas.width,
                    canvas.height,
                    rasterFit,
                )
                const points = brush.strokePoints().flatMap((point, index) => {
                    const x = point.x - layer.x
                    const y = point.y - layer.y
                    if (
                        x < fit.x ||
                        y < fit.y ||
                        x > fit.x + fit.width ||
                        y > fit.y + fit.height
                    ) {
                        return []
                    }
                    return [
                        {
                            x: fit.sourceX + ((x - fit.x) / fit.width) * fit.sourceWidth,
                            y: fit.sourceY + ((y - fit.y) / fit.height) * fit.sourceHeight,
                            pressure: brush.pressures[index],
                        },
                    ]
                })
                const pressures = points.map((point) => point.pressure ?? 1)
                const scale = fit.sourceWidth / fit.width
                drawBrushStroke(
                    context,
                    points.map((point) => ({ x: point.x, y: point.y })),
                    pressures,
                    {
                        size: (brush.width || brushSize) * scale,
                        color: brush.color || brushColor,
                        opacity: brushOpacity,
                        hardness: brushHardness,
                        texture: brush.texture,
                        pressure: brush.pressureEnabled,
                    },
                )
            } else {
                path.render(context)
            }
            context.restore()
            instance.remove(path)
            image.setElement(canvas)
            image.dirty = true
            instance.requestRenderAll()
            const after = context.getImageData(0, 0, canvas.width, canvas.height)
            strokeUndo.push({ kind: 'paint', layerId: id, before, after })
            strokeRedo = []
            dirtyPaint.add(id)
            dirty = true
            scheduleStudioDraft()
        })
        fabric = instance
        activeLayerId = layers.at(-1)?.id
        history = [cloneLayers(layers)]
        historyIndex = 0
        void loadBase()
        void renderLayers()
        void checkStudioDraft()
        return () => {
            if (studioDraftTimer) clearTimeout(studioDraftTimer)
            instance.dispose()
        }
    })

    function cloneLayers(value: MangaPanelLayer[]): MangaPanelLayer[] {
        return JSON.parse(JSON.stringify(value)) as MangaPanelLayer[]
    }

    function remember(): void {
        const next = history.slice(0, historyIndex + 1)
        next.push(cloneLayers(layers))
        history = next
        historyIndex = next.length - 1
    }

    function undoHistory(): void {
        if (historyIndex <= 0) return
        historyIndex -= 1
        layers = cloneLayers(history[historyIndex]!)
        activeLayerId = layers.at(-1)?.id
        dirty = true
        void renderLayers()
    }

    function redoHistory(): void {
        if (historyIndex >= history.length - 1) return
        historyIndex += 1
        layers = cloneLayers(history[historyIndex]!)
        activeLayerId = layers.at(-1)?.id
        dirty = true
        void renderLayers()
    }

    async function startTextEdit(layerId: string): Promise<void> {
        const layer = layers.find((entry) => entry.id === layerId)
        if (!layer || (layer.kind !== 'text' && layer.kind !== 'bubble')) return
        if (textEditor) commitTextEdit()
        const rect = canvasEl?.getBoundingClientRect()
        if (!rect) return
        const scale = rect.width / panel.width
        const object = layerObjects.get(layerId)?.[0]
        if (object) {
            object.visible = false
            fabric?.requestRenderAll()
        }
        activeLayerId = layerId
        const padding = 12
        textEditor = {
            layerId,
            value: layer.text ?? '',
            left: rect.left + (layer.x + padding) * scale,
            top: rect.top + (layer.y + padding) * scale,
            width: Math.max(40, (layer.width - padding * 2) * scale),
            height: Math.max(36, (layer.height - padding * 2) * scale),
            fontSize: Math.max(10, effectiveFontSize(layer) * scale),
            fontFamily: fontFamilyForLayer(layer, false),
            fontWeight: layer.fontWeight ?? 400,
            lineHeight: layer.lineHeight ?? 1.2,
            letterSpacing: layer.letterSpacing ?? 0,
            color: layer.color ?? '#111111',
            align: layer.align ?? 'left',
            background: layer.kind === 'bubble' ? (layer.background ?? '#ffffff') : 'transparent',
            writingMode: layer.writingMode === 'vertical' ? 'vertical' : 'horizontal',
        }
        await tick()
        editorEl?.focus()
        editorEl?.select()
    }

    function commitTextEdit(): void {
        const editor = textEditor
        if (!editor) return
        const layer = layers.find((entry) => entry.id === editor.layerId)
        const object = layerObjects.get(editor.layerId)?.[0]
        if (object) object.visible = true
        if (layer && layer.text !== editor.value) {
            layers = layers.map((entry) =>
                entry.id === editor.layerId ? { ...entry, text: editor.value } : entry,
            )
            dirty = true
            remember()
        }
        textEditor = undefined
        void renderLayers()
    }

    function cancelTextEdit(): void {
        const editor = textEditor
        if (!editor) return
        const object = layerObjects.get(editor.layerId)?.[0]
        if (object) object.visible = true
        textEditor = undefined
        void renderLayers()
    }

    function onEditorKeydown(event: KeyboardEvent): void {
        if (event.key === 'Escape') {
            event.preventDefault()
            cancelTextEdit()
        } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            commitTextEdit()
        }
    }

    function message(cause: unknown): string {
        return cause instanceof Error ? cause.message : String(cause)
    }

    async function loadBase(): Promise<void> {
        if (!fabric || !panel.imageHash) return
        try {
            const natural = await loadCanvasImage(api.assetUrl(panel.imageHash))
            const source = filterImageSource(natural, panel.imageFilter)
            const image = new FabricImage(source as HTMLCanvasElement, { crossOrigin: 'anonymous' })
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
            image.set({
                left: panel.width / 2 + panel.imageX,
                top: panel.height / 2 + panel.imageY,
                originX: 'center',
                originY: 'center',
                cropX: sourceX,
                cropY: sourceY,
                width: sourceWidth,
                height: sourceHeight,
                scaleX: scale,
                scaleY: scale,
                angle: panel.imageRotation ?? 0,
                flipX: panel.imageFlipX ?? false,
                flipY: panel.imageFlipY ?? false,
                selectable: false,
                evented: false,
            })
            baseImage = image
            applyPanelClip(image)
            fabric.add(image)
            fabric.sendObjectToBack(image)
            fabric.requestRenderAll()
        } catch (cause) {
            error = `底图加载失败: ${message(cause)}`
        }
    }

    const textMeasureCanvas = document.createElement('canvas')
    const textMeasureContext = textMeasureCanvas.getContext('2d')

    /** Effective font size after auto-fit, using the same horizontal/vertical rules as the page renderer. */
    function effectiveFontSize(layer: MangaPanelLayer): number {
        const base = layer.fontSize ?? 32
        if (layer.autoFit !== true || !textMeasureContext) return base
        const padding = 12
        const maxWidth = Math.max(1, layer.width - padding * 2)
        const maxHeight = Math.max(1, layer.height - padding * 2)
        const fontFor = (size: number): string =>
            `${layer.fontWeight ?? 400} ${size}px ${fontFamilyForLayer(layer, false)}`
        if (layer.writingMode === 'vertical') {
            return fitVerticalFontSize({
                glyphCount: [...(layer.text ?? '').replaceAll('\n', '')].length,
                maxWidth,
                maxHeight,
                fontSize: base,
                minFontSize: layer.minFontSize ?? 8,
                lineHeight: layer.lineHeight ?? 1.2,
            })
        }
        return fitFontSize({
            text: layer.text ?? '',
            maxWidth,
            maxHeight,
            fontSize: base,
            minFontSize: layer.minFontSize ?? 8,
            lineHeight: layer.lineHeight ?? 1.2,
            letterSpacing: layer.letterSpacing ?? 0,
            measure: (line, size) => {
                textMeasureContext.font = fontFor(size)
                ;(textMeasureContext as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px'
                return textMeasureContext.measureText(line).width
            },
        })
    }

    function fabricShadow(layer: MangaPanelLayer): Shadow | undefined {
        if (!layer.shadowColor) return undefined
        return new Shadow({
            color: layer.shadowColor,
            blur: layer.shadowBlur ?? 0,
            offsetX: layer.shadowOffsetX ?? 0,
            offsetY: layer.shadowOffsetY ?? 0,
        })
    }

    /** Fabric measures charSpacing in 1/1000 em; the document stores panel pixels. */
    function fabricCharSpacing(layer: MangaPanelLayer, fontSize: number): number {
        return fontSize > 0 ? ((layer.letterSpacing ?? 0) / fontSize) * 1000 : 0
    }

    function activeLayerStyle(layer: MangaPanelLayer): Record<string, unknown> {
        if (layer.kind === 'text') {
            const fontSize = effectiveFontSize(layer)
            return {
                left: layer.x,
                top: layer.y,
                width: layer.width,
                fontFamily: fontFamilyForLayer(layer, false),
                fontSize,
                fontWeight: layer.fontWeight ?? 400,
                lineHeight: layer.lineHeight ?? 1.2,
                charSpacing: fabricCharSpacing(layer, fontSize),
                fill: layer.color ?? '#111111',
                ...((layer.strokeWidth ?? 0) > 0
                    ? { stroke: layer.strokeColor ?? '#111111', strokeWidth: layer.strokeWidth as number }
                    : {}),
                ...(fabricShadow(layer) ? { shadow: fabricShadow(layer) } : {}),
                textAlign: layer.align ?? 'left',
                opacity: effectiveLayerOpacity(layers, layer),
                globalCompositeOperation: layer.blendMode ?? 'source-over',
                visible: layerVisible(layers, layer),
                selectable: !layer.locked,
            }
        }
        if (layer.kind === 'bubble') {
            return {
                left: layer.x,
                top: layer.y,
                opacity: effectiveLayerOpacity(layers, layer),
                globalCompositeOperation: layer.blendMode ?? 'source-over',
                visible: layerVisible(layers, layer),
                selectable: !layer.locked,
            }
        }
        return {
            left: layer.x,
            top: layer.y,
            opacity: effectiveLayerOpacity(layers, layer),
            globalCompositeOperation: layer.blendMode ?? 'source-over',
            visible: layerVisible(layers, layer),
            selectable: !layer.locked,
        }
    }

    async function paintCanvasFor(layer: MangaPanelLayer): Promise<HTMLCanvasElement> {
        const existing = paintCanvases.get(layer.id)
        if (existing) return existing
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(rasterWidth)
        canvas.height = Math.round(rasterHeight)
        if (layer.assetHash) {
            try {
                const source = await loadCanvasImage(api.assetUrl(layer.assetHash))
                canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height)
            } catch {
                // A missing asset starts as an empty transparent layer.
            }
        }
        paintCanvases.set(layer.id, canvas)
        return canvas
    }

    async function maskedCanvas(
        source: HTMLCanvasElement,
        maskHash: string | null | undefined,
        feather = 0,
    ): Promise<HTMLCanvasElement> {
        if (!maskHash) return source
        const canvas = document.createElement('canvas')
        canvas.width = source.width
        canvas.height = source.height
        const context = canvas.getContext('2d')
        if (!context) return source
        context.drawImage(source, 0, 0)
        try {
            const mask = await loadCanvasImage(api.assetUrl(maskHash))
            context.globalCompositeOperation = 'destination-in'
            if (feather > 0) context.filter = `blur(${feather}px)`
            context.drawImage(mask, 0, 0, canvas.width, canvas.height)
            context.filter = 'none'
            context.globalCompositeOperation = 'source-over'
        } catch {
            // A missing mask leaves the image unmasked.
        }
        return canvas
    }

    async function applyTextMask(
        object: FabricObject,
        layer: MangaPanelLayer,
        offsetX = 0,
        offsetY = 0,
    ): Promise<void> {
        if (!layer.maskHash) return
        try {
            let mask: FabricImage
            if ((layer.maskFeather ?? 0) > 0) {
                const source = await loadCanvasImage(api.assetUrl(layer.maskHash))
                const canvas = document.createElement('canvas')
                canvas.width = Math.max(1, Math.round(layer.width))
                canvas.height = Math.max(1, Math.round(layer.height))
                const context = canvas.getContext('2d')
                if (context) {
                    context.filter = `blur(${layer.maskFeather}px)`
                    context.drawImage(source, 0, 0, canvas.width, canvas.height)
                }
                mask = new FabricImage(canvas, {
                    originX: 'left',
                    originY: 'top',
                    absolutePositioned: true,
                    selectable: false,
                    evented: false,
                })
                mask.set({ left: layer.x + offsetX, top: layer.y + offsetY })
            } else {
                mask = await FabricImage.fromURL(api.assetUrl(layer.maskHash), {
                    crossOrigin: 'anonymous',
                })
                mask.set({
                    left: layer.x + offsetX,
                    top: layer.y + offsetY,
                    originX: 'left',
                    originY: 'top',
                    scaleX: layer.width / Math.max(1, mask.width),
                    scaleY: layer.height / Math.max(1, mask.height),
                    absolutePositioned: true,
                    selectable: false,
                    evented: false,
                })
            }
            object.clipPath = mask
        } catch {
            // A missing mask leaves the layer unmasked.
        }
    }

    function bubbleShapes(layer: MangaPanelLayer): {
        body: FabricObject[]
        tail: FabricObject[]
    } {
        const style = layer.bubbleStyle ?? 'rounded'
        const fill = layer.background ?? '#ffffff'
        const stroke = layer.borderColor ?? '#111111'
        const strokeWidth = layer.borderWidth ?? 2
        const common = { fill, stroke, strokeWidth, originX: 'left' as const, originY: 'top' as const }
        if (style === 'custom' && (layer.bubblePoints?.length ?? 0) >= 3) {
            const points = layer.bubblePoints!.map((point) => ({
                x: point.x * layer.width,
                y: point.y * layer.height,
            }))
            return {
                body: [new Polygon(points, { ...common, left: 0, top: 0 })],
                tail: [],
            }
        }
        if (style === 'ellipse') {
            const body = [
                new Ellipse({
                    ...common,
                    left: 0,
                    top: 0,
                    width: layer.width,
                    height: layer.height,
                    rx: layer.width / 2,
                    ry: layer.height / 2,
                }),
            ]
            return {
            body,
            tail: layer.tailStyle === 'none' ? [] : [new Path(bubbleTailPath(layer), common)],
        }
        }
        if (style === 'spiky') {
            const cx = layer.width / 2
            const cy = layer.height / 2
            const points = Array.from({ length: 20 }, (_, index) => {
                const angle = (index / 20) * Math.PI * 2
                const radius = index % 2 === 0 ? 0.52 : 0.42
                return {
                    x: cx + Math.cos(angle) * layer.width * radius,
                    y: cy + Math.sin(angle) * layer.height * radius,
                }
            })
            return {
                body: [new Polygon(points, { ...common, left: 0, top: 0 })],
                tail: [new Path(bubbleTailPath(layer), common)],
            }
        }
        if (style === 'cloud' || style === 'thought') {
            const lobes = style === 'cloud' ? 9 : 7
            const body: FabricObject[] = []
            for (let index = 0; index < lobes; index += 1) {
                const angle = (index / lobes) * Math.PI * 2
                const px = layer.width / 2 + Math.cos(angle) * layer.width * 0.33
                const py = layer.height / 2 + Math.sin(angle) * layer.height * 0.3
                const rx = layer.width * (style === 'cloud' ? 0.19 : 0.16)
                const ry = layer.height * (style === 'cloud' ? 0.2 : 0.17)
                body.push(
                    new Ellipse({
                        ...common,
                        left: px - rx,
                        top: py - ry,
                        width: rx * 2,
                        height: ry * 2,
                        rx,
                        ry,
                    }),
                )
            }
            const tail =
                style === 'thought'
                    ? layer.tailStyle === 'none'
                        ? []
                        : [0, 1, 2].map(
                          (index) =>
                              new Circle({
                                  ...common,
                                  left: layer.width * 0.34 - index * 18 - (12 - index * 2),
                                  top: layer.height + 20 + index * 20 - (12 - index * 2),
                                  radius: 12 - index * 2,
                              }),
                      )
                    : [new Path(bubbleTailPath(layer), common)]
            return { body, tail }
        }
        const body = [
            new Rect({
                ...common,
                left: 0,
                top: 0,
                width: layer.width,
                height: layer.height,
                rx: style === 'rectangle' ? 0 : (layer.cornerRadius ?? 24),
                ry: style === 'rectangle' ? 0 : (layer.cornerRadius ?? 24),
            }),
        ]
        return {
            body,
            tail: layer.tailStyle === 'none' ? [] : [new Path(bubbleTailPath(layer), common)],
        }
    }

    function bubbleTailPath(layer: MangaPanelLayer): string {
        const tailX = layer.width * 0.3 + (layer.tailX ?? 0)
        const tailY = layer.height + (layer.tailY ?? 28)
        return `M ${tailX} ${layer.height} L ${tailX + layer.width * 0.08} ${tailY} L ${tailX + layer.width * 0.18} ${layer.height} Z`
    }

    async function makeHorizontalTextGlyphs(layer: MangaPanelLayer): Promise<FabricText[]> {
        await ensureLayerFont(layer, api.assetUrl, false)
        const size = effectiveFontSize(layer)
        const padding = 12
        const family = fontFamilyForLayer(layer, false)
        const shadow = fabricShadow(layer) ?? null
        const letterSpacing = layer.letterSpacing ?? 0
        const lines = wrapTextLines(layer.text ?? '', {
            maxWidth: Math.max(1, layer.width - padding * 2),
            letterSpacing,
            measure: (line) => {
                if (!textMeasureContext) return 0
                textMeasureContext.font = `${layer.fontWeight ?? 400} ${size}px ${family}`
                ;(textMeasureContext as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px'
                return textMeasureContext.measureText(line).width
            },
        })
        const lineHeight = size * (layer.lineHeight ?? 1.2)
        const align = layer.align ?? 'left'
        const left = align === 'center' ? layer.width / 2 : align === 'right' ? layer.width - padding : padding
        return lines.map((line, index) => new FabricText(line, {
            left,
            top: padding + index * lineHeight,
            originX: align,
            originY: 'top',
            fontFamily: family,
            fontSize: size,
            fontWeight: layer.fontWeight ?? 400,
            lineHeight: layer.lineHeight ?? 1.2,
            charSpacing: fabricCharSpacing(layer, size),
            fill: layer.color ?? '#111111',
            shadow,
            selectable: false,
            evented: false,
            ...((layer.strokeWidth ?? 0) > 0
                ? { stroke: layer.strokeColor ?? '#111111', strokeWidth: layer.strokeWidth }
                : {}),
        } as never))
    }

    async function makeHorizontalTextObject(layer: MangaPanelLayer): Promise<Group> {
        const lines = await makeHorizontalTextGlyphs(layer)
        const group = new Group([
            new Rect({
                left: 0,
                top: 0,
                width: layer.width,
                height: layer.height,
                fill: 'transparent',
                selectable: false,
                evented: false,
            }),
            ...lines,
        ], {
            left: layer.x,
            top: layer.y,
            originX: 'left',
            originY: 'top',
            opacity: effectiveLayerOpacity(layers, layer),
            globalCompositeOperation: layer.blendMode ?? 'source-over',
            visible: layerVisible(layers, layer),
            selectable: !layer.locked,
            subTargetCheck: false,
        } as never)
        group.set('layerId', layer.id)
        await applyTextMask(group, layer)
        return group
    }

    async function makeVerticalTextGlyphs(
        layer: MangaPanelLayer,
        padding = 12,
    ): Promise<FabricText[]> {
        await ensureLayerFont(layer, api.assetUrl, false)
        const size = effectiveFontSize(layer)
        const lineHeight = size * (layer.lineHeight ?? 1.2)
        const perColumn = Math.max(1, Math.floor((layer.height - padding * 2) / lineHeight))
        const glyphs = layoutVerticalText(layer.text ?? '', perColumn)
        const columns = Math.max(1, ...glyphs.map((glyph) => glyph.column + 1))
        const columnWidth = size * 1.15
        const family = fontFamilyForLayer(layer, false)
        const shadow = fabricShadow(layer) ?? null
        return glyphs.map((glyph) => {
            const cx =
                layer.width / 2 +
                ((columns - 1) / 2) * columnWidth -
                glyph.column * columnWidth
            const cy = padding + glyph.row * lineHeight
            return new FabricText(glyph.char, {
                left: cx + glyph.dx * size,
                top: cy + glyph.dy * size,
                originX: 'center',
                originY: 'top',
                fontFamily: family,
                fontSize: size,
                fontWeight: layer.fontWeight ?? 400,
                fill: layer.color ?? '#111111',
                shadow,
                selectable: false,
                evented: false,
                ...((layer.strokeWidth ?? 0) > 0
                    ? { stroke: layer.strokeColor ?? '#111111', strokeWidth: layer.strokeWidth }
                    : {}),
            } as never)
        })
    }

    async function makeVerticalTextObject(layer: MangaPanelLayer): Promise<Group> {
        const glyphs = await makeVerticalTextGlyphs(layer)
        const children: FabricObject[] = [
            new Rect({
                left: 0,
                top: 0,
                width: layer.width,
                height: layer.height,
                fill: 'transparent',
                selectable: false,
                evented: false,
            }),
            ...glyphs,
        ]
        const group = new Group(children, {
            left: layer.x,
            top: layer.y,
            originX: 'left',
            originY: 'top',
            opacity: effectiveLayerOpacity(layers, layer),
            globalCompositeOperation: layer.blendMode ?? 'source-over',
            visible: layerVisible(layers, layer),
            selectable: !layer.locked,
            subTargetCheck: false,
        } as never)
        group.set('layerId', layer.id)
        await applyTextMask(group, layer)
        return group
    }

    async function makeLayerObject(layer: MangaPanelLayer): Promise<FabricObject | undefined> {
        if (layer.kind === 'group') return undefined
        if (layer.kind === 'paint' || layer.kind === 'model') {
            const canvas = await maskedCanvas(await paintCanvasFor(layer), layer.maskHash, layer.maskFeather ?? 0)
            const fit = rasterFitRect(
                layer.width,
                layer.height,
                canvas.width,
                canvas.height,
                rasterFit,
            )
            const image = new FabricImage(canvas, {
                ...activeLayerStyle(layer),
                originX: 'left',
                originY: 'top',
                left: layer.x + fit.x,
                top: layer.y + fit.y,
                width: fit.sourceWidth,
                height: fit.sourceHeight,
                cropX: fit.sourceX,
                cropY: fit.sourceY,
                scaleX: fit.width / fit.sourceWidth,
                scaleY: fit.height / fit.sourceHeight,
                selectable: false,
                evented: false,
                hasControls: false,
                hasBorders: false,
            } as never)
            image.set('layerId', layer.id)
            paintImages.set(layer.id, image)
            return image
        }

        if (layer.kind === 'reference') {
            if (!layer.assetHash) return undefined
            try {
                const source = await loadCanvasImage(api.assetUrl(layer.assetHash))
                const canvas = document.createElement('canvas')
                canvas.width = Math.max(1, Math.round(layer.width))
                canvas.height = Math.max(1, Math.round(layer.height))
                canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height)
                const image = new FabricImage(await maskedCanvas(canvas, layer.maskHash, layer.maskFeather ?? 0), {
                    ...activeLayerStyle(layer),
                    originX: 'left',
                    originY: 'top',
                } as never)
                image.set('layerId', layer.id)
                return image
            } catch {
                return undefined
            }
        }

        if (layer.kind === 'text') {
            return layer.writingMode === 'vertical'
                ? makeVerticalTextObject(layer)
                : makeHorizontalTextObject(layer)
        }

        if (layer.kind === 'bubble') {
            const { body, tail } = bubbleShapes(layer)
            if (layer.writingMode === 'vertical') {
                const glyphs = await makeVerticalTextGlyphs(layer)
                const group = new Group([...body, ...tail, ...glyphs], activeLayerStyle(layer) as never)
                group.set('layerId', layer.id)
                await applyTextMask(group, layer)
                return group
            }
            const lines = await makeHorizontalTextGlyphs(layer)
            const group = new Group([...body, ...tail, ...lines], activeLayerStyle(layer) as never)
            group.set('layerId', layer.id)
            await applyTextMask(group, layer)
            return group
        }

        return undefined
    }

    async function refreshPreview(): Promise<void> {
        if (!groupPreview) {
            previewUrl = undefined
            return
        }
        commitTextEdit()
        const points = hasOutlineOffset() ? effectiveOutline() : panel.points
        const canvas = await renderPanelToCanvas(
            { ...panel, ...(points ? { points } : {}), layers },
            {
                assetUrl: api.assetUrl,
                layerCanvas: (layer) => paintCanvases.get(layer.id),
                scale: Math.min(2, window.devicePixelRatio || 1),
            },
        )
        if (showPanelOutline) {
            const context = canvas.getContext('2d')
            if (context) {
                paintOutsideDim(
                    context,
                    effectiveOutline(),
                    canvas.width / Math.max(1, panel.width),
                    canvas.height / Math.max(1, panel.height),
                )
            }
        }
        previewUrl = canvas.toDataURL('image/png')
    }

    function effectiveOutline(): MangaPanelPoint[] {
        return panelOutline(panel).map((point) => ({
            x: point.x + outlineOffsetX,
            y: point.y + outlineOffsetY,
        }))
    }

    function hasOutlineOffset(): boolean {
        return Math.abs(outlineOffsetX) > 0.01 || Math.abs(outlineOffsetY) > 0.01
    }

    function setOutlineOffset(x: number, y: number): void {
        outlineOffsetX = x
        outlineOffsetY = y
        syncPanelOutline()
        refreshPanelClips()
        markDirty()
        if (groupPreview) void refreshPreview()
    }

    function resetOutlineOffset(): void {
        setOutlineOffset(0, 0)
    }

    function paintOutsideDim(
        context: CanvasRenderingContext2D,
        points: MangaPanelPoint[],
        scaleX = 1,
        scaleY = 1,
    ): void {
        context.save()
        context.fillStyle = 'rgba(0, 0, 0, 0.42)'
        context.beginPath()
        context.rect(0, 0, context.canvas.width, context.canvas.height)
        for (const [index, point] of points.entries()) {
            if (index === 0) context.moveTo(point.x * scaleX, point.y * scaleY)
            else context.lineTo(point.x * scaleX, point.y * scaleY)
        }
        context.closePath()
        // evenodd: outer canvas minus the panel polygon. The inside stays fully transparent.
        context.fill('evenodd')
        context.restore()
    }

    function panelClip(): Polygon {
        return new Polygon(effectiveOutline(), {
            absolutePositioned: true,
            fill: '#000000',
            strokeWidth: 0,
            selectable: false,
            evented: false,
            objectCaching: false,
        })
    }

    function applyPanelClip(object: FabricObject): void {
        if (object.get('panelOutline')) return
        const clip = panelClip()
        // A text/bubble mask is also stored in clipPath; nest the panel clip so the mask
        // remains the inner intersection rather than being overwritten.
        if (object.clipPath) object.clipPath.clipPath = clip
        else object.clipPath = clip
        object.dirty = true
    }

    function refreshPanelClips(): void {
        for (const objects of layerObjects.values()) {
            for (const object of objects) applyPanelClip(object)
        }
        if (baseImage) applyPanelClip(baseImage)
    }

    function syncPanelOutline(): void {
        if (!fabric) return
        if (cropPreview) {
            if (panelOutlineObject) fabric.remove(panelOutlineObject)
            if (panelDimObject) fabric.remove(panelDimObject)
            panelOutlineObject = undefined
            panelDimObject = undefined
            fabric.requestRenderAll()
            return
        }
        if (panelOutlineObject) {
            fabric.remove(panelOutlineObject)
            panelOutlineObject = undefined
        }
        if (panelDimObject) {
            fabric.remove(panelDimObject)
            panelDimObject = undefined
        }
        if (!showPanelOutline) {
            fabric.requestRenderAll()
            return
        }
        const points = effectiveOutline()
        const dimCanvas = document.createElement('canvas')
        dimCanvas.width = Math.max(1, Math.round(panel.width))
        dimCanvas.height = Math.max(1, Math.round(panel.height))
        const dimContext = dimCanvas.getContext('2d')
        if (dimContext) {
            paintOutsideDim(dimContext, points)
            panelDimObject = new FabricImage(dimCanvas, {
                left: 0,
                top: 0,
                originX: 'left',
                originY: 'top',
                selectable: false,
                evented: false,
                objectCaching: false,
            })
            fabric.add(panelDimObject)
        }
        const cx = panel.width / 2
        const cy = panel.height / 2
        const insetPoints = points.map((point) => {
            const dx = cx - point.x
            const dy = cy - point.y
            const distance = Math.hypot(dx, dy)
            if (distance < 0.01) return point
            const amount = Math.min(8, distance * 0.08 + 2)
            return { x: point.x + (dx / distance) * amount, y: point.y + (dy / distance) * amount }
        })
        panelOutlineObject = new Polygon(insetPoints, {
            left: Math.min(...insetPoints.map((point) => point.x)),
            top: Math.min(...insetPoints.map((point) => point.y)),
            originX: 'left',
            originY: 'top',
            fill: 'transparent',
            stroke: '#fbbf24',
            strokeWidth: 4,
            strokeDashArray: [10, 5],
            selectable: false,
            evented: false,
            objectCaching: false,
        })
        panelOutlineObject.set('panelOutline', true)
        fabric.add(panelOutlineObject)
        fabric.requestRenderAll()
    }

    function togglePanelOutline(): void {
        showPanelOutline = !showPanelOutline
        syncPanelOutline()
        drawCropOverlay()
        if (groupPreview) void refreshPreview()
    }

    async function renderLayers(): Promise<void> {
        if (!fabric) return
        for (const object of [...fabric.getObjects()]) {
            if (object.get('layerId')) fabric.remove(object)
        }
        layerObjects.clear()
        paintImages.clear()
        for (const layer of [...layers].sort((a, b) => layers.indexOf(a) - layers.indexOf(b))) {
            const object = await makeLayerObject(layer)
            if (!object) continue
            layerObjects.set(layer.id, [object])
            applyPanelClip(object)
            fabric.add(object)
        }
        syncPanelOutline()
        fabric.requestRenderAll()
        if (groupPreview) void refreshPreview()
    }

    function syncSelection(): void {
        const selected = fabric?.getActiveObject() as FabricObject | undefined
        const id = selected?.get('layerId') as string | undefined
        if (id) activeLayerId = id
    }

    function syncObject(event: { target?: FabricObject }): void {
        const target = event.target
        if (!target) return
        const id = target.get('layerId') as string | undefined
        if (!id) return
        const layer = layers.find((entry) => entry.id === id)
        if (!layer) return
        layer.x = Math.round(target.left ?? 0)
        layer.y = Math.round(target.top ?? 0)
        layer.width = Math.max(20, Math.round((target.width ?? 1) * (target.scaleX ?? 1)))
        layer.height = Math.max(20, Math.round((target.height ?? 1) * (target.scaleY ?? 1)))
        remember()
        markDirty()
        if (layer.kind === 'text' || layer.kind === 'bubble') void renderLayers()
    }

    function drawCropOverlay(): void {
        const canvas = cropOverlayEl
        const viewport = studioViewportEl
        if (!canvas || !viewport) return
        const bounds = viewport.getBoundingClientRect()
        const dpr = window.devicePixelRatio || 1
        canvas.width = Math.max(1, Math.round(bounds.width * dpr))
        canvas.height = Math.max(1, Math.round(bounds.height * dpr))
        const context = canvas.getContext('2d')
        if (!context) return
        context.setTransform(dpr, 0, 0, dpr, 0, 0)
        context.clearRect(0, 0, bounds.width, bounds.height)
        if (!cropPreview || !showPanelOutline || !cropFrame) return
        const frame = cropFrame
        const points = effectiveOutline().map((point) => ({
            x: frame.left + (point.x / Math.max(1, panel.width)) * frame.width,
            y: frame.top + (point.y / Math.max(1, panel.height)) * frame.height,
        }))
        context.fillStyle = 'rgba(0, 0, 0, 0.42)'
        context.beginPath()
        context.rect(0, 0, bounds.width, bounds.height)
        for (const [index, point] of points.entries()) {
            if (index === 0) context.moveTo(point.x, point.y)
            else context.lineTo(point.x, point.y)
        }
        context.closePath()
        context.fill('evenodd')
        context.strokeStyle = '#fbbf24'
        context.lineWidth = 2
        context.setLineDash([8, 5])
        context.beginPath()
        for (const [index, point] of points.entries()) {
            if (index === 0) context.moveTo(point.x, point.y)
            else context.lineTo(point.x, point.y)
        }
        context.closePath()
        context.stroke()
        context.setLineDash([])
    }

    async function toggleCropPreview(): Promise<void> {
        cropPreview = !cropPreview
        if (cropPreview) {
            groupPreview = false
            previewUrl = undefined
            panMode = true
            brushOn = false
            eraser = false
            maskMode = false
            liveErase = undefined
            if (fabric) {
                fabric.isDrawingMode = false
                fabric.selection = false
                fabric.skipTargetFind = true
                fabric.discardActiveObject()
            }
            // Remove the document-space outline/dim; the fixed crop overlay replaces them.
            syncPanelOutline()
            resetView()
            await tick()
            const viewport = studioViewportEl
            const stage = studioStageEl
            if (viewport && stage) {
                const viewportBox = viewport.getBoundingClientRect()
                const stageBox = stage.getBoundingClientRect()
                cropFrame = {
                    left: stageBox.left - viewportBox.left,
                    top: stageBox.top - viewportBox.top,
                    width: stageBox.width,
                    height: stageBox.height,
                }
            }
        } else {
            panMode = false
            cropFrame = undefined
            if (fabric) {
                fabric.selection = true
                fabric.skipTargetFind = false
            }
            syncPanelOutline()
        }
        await tick()
        drawCropOverlay()
    }

    function clampViewZoom(value: number): number {
        return Math.max(0.25, Math.min(4, value))
    }

    function zoomView(factor: number): void {
        viewZoom = clampViewZoom(viewZoom * factor)
        void tick().then(drawCropOverlay)
    }

    function resetView(): void {
        viewZoom = 1
        viewPanX = 0
        viewPanY = 0
        void tick().then(drawCropOverlay)
    }

    function onViewWheel(event: WheelEvent): void {
        event.preventDefault()
        zoomView(event.deltaY < 0 ? 1.1 : 0.9)
    }

    function startViewPan(event: PointerEvent): void {
        if (!panMode && event.button !== 1) return
        event.preventDefault()
        event.stopPropagation()
        viewPanning = true
        viewPanStart = { x: event.clientX, y: event.clientY }
        ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    }

    function moveViewPan(event: PointerEvent): void {
        if (!viewPanning) return
        event.preventDefault()
        event.stopPropagation()
        viewPanX += event.clientX - viewPanStart.x
        viewPanY += event.clientY - viewPanStart.y
        viewPanStart = { x: event.clientX, y: event.clientY }
        drawCropOverlay()
    }

    function endViewPan(event: PointerEvent): void {
        if (!viewPanning) return
        viewPanning = false
        ;(event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId)
    }

    function togglePanMode(): void {
        if (!fabric) return
        panMode = !panMode
        if (panMode) {
            brushOn = false
            eraser = false
            maskMode = false
            liveErase = undefined
        }
        fabric.isDrawingMode = false
        fabric.selection = !panMode && !groupPreview
        fabric.skipTargetFind = panMode || groupPreview
        if (panMode) fabric.discardActiveObject()
    }

    async function toggleGroupPreview(): Promise<void> {
        if (!fabric) return
        groupPreview = !groupPreview
        brushOn = false
        eraser = false
        maskMode = false
        fabric.isDrawingMode = false
        fabric.selection = !groupPreview
        fabric.skipTargetFind = groupPreview
        fabric.discardActiveObject()
        if (groupPreview) {
            await refreshPreview()
        } else {
            previewUrl = undefined
        }
        fabric.requestRenderAll()
    }

    async function checkStudioDraft(): Promise<void> {
        const draft = await loadStudioDraft(projectId, panel.id)
        if (draft) draftAvailable = draft
    }

    function scheduleStudioDraft(): void {
        if (!dirty) return
        if (studioDraftTimer) clearTimeout(studioDraftTimer)
        studioDraftTimer = setTimeout(() => {
            studioDraftTimer = undefined
            void persistStudioDraft()
        }, 700)
    }

    function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | undefined> {
        return new Promise((resolve) => {
            canvas.toBlob((blob) => resolve(blob ?? undefined), 'image/png')
        })
    }

    async function persistStudioDraft(): Promise<void> {
        if (!dirty) return
        try {
            const paints: Record<string, Blob> = {}
            for (const [id, canvas] of paintCanvases) {
                const blob = await canvasToBlob(canvas)
                if (blob) paints[id] = blob
            }
            const cloned = JSON.parse(JSON.stringify(layers)) as MangaPanelLayer[]
            await saveStudioDraft({
                id: `${projectId}:${panel.id}`,
                projectId,
                panelId: panel.id,
                savedAt: new Date().toISOString(),
                layers: cloned,
                paints,
            })
        } catch {
            // Autosave is best-effort; the page draft and server save still apply.
        }
    }

    async function restoreStudioDraft(): Promise<void> {
        const draft = draftAvailable
        if (!draft) return
        draftAvailable = undefined
        for (const [id, blob] of Object.entries(draft.paints)) {
            const url = URL.createObjectURL(blob)
            try {
                const image = await loadCanvasImage(url)
                const canvas = document.createElement('canvas')
                canvas.width = Math.round(panel.width)
                canvas.height = Math.round(panel.height)
                canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
                paintCanvases.set(id, canvas)
                dirtyPaint.add(id)
            } finally {
                URL.revokeObjectURL(url)
            }
        }
        layers = draft.layers
        activeLayerId = layers.at(-1)?.id
        dirty = true
        remember()
        scheduleStudioDraft()
        await renderLayers()
    }

    async function discardStudioDraft(): Promise<void> {
        draftAvailable = undefined
        await deleteStudioDraft(projectId, panel.id)
    }

    function startBubbleOutline(): void {
        if (!fabric || !activeLayer || activeLayer.kind !== 'bubble') return
        freehandBubbleMode = true
        drawingBubble = false
        bubbleDraftPoints = []
        clearBubblePreview()
        brushOn = false
        eraser = false
        maskMode = false
        fabric.isDrawingMode = false
        fabric.selection = false
        fabric.skipTargetFind = true
        fabric.discardActiveObject()
        fabric.requestRenderAll()
    }

    function markDirty(): void {
        dirty = true
        scheduleStudioDraft()
    }

    function selectLayer(id: string): void {
        activeLayerId = id
        if (fabric && (brushOn || eraser)) {
            const layer = layers.find((entry) => entry.id === id)
            if (!layer || (layer.kind !== 'paint' && layer.kind !== 'model')) {
                brushOn = false
                eraser = false
                fabric.isDrawingMode = false
            }
        }
        const objects = layerObjects.get(id)
        if (!fabric || !objects || objects.length === 0) return
        fabric.setActiveObject(objects[0]!)
        fabric.requestRenderAll()
    }

    function addGroup(): void {
        const group: MangaPanelLayer = {
            id: crypto.randomUUID(),
            kind: 'group',
            name: `Group ${groups.length + 1}`,
            visible: true,
            locked: false,
            includeInModel: false,
            opacity: 1,
            blendMode: 'source-over',
            x: 0,
            y: 0,
            width: panel.width,
            height: panel.height,
        }
        layers = [...layers, group]
        remember()
        activeLayerId = group.id
        markDirty()
        void renderLayers()
    }

    async function addReference(file: File): Promise<void> {
        try {
            const uploaded = await api.uploadAsset(projectId, file)
            const layer: MangaPanelLayer = {
                id: crypto.randomUUID(),
                kind: 'reference',
                name: file.name || 'Reference',
                visible: true,
                locked: false,
                includeInModel: false,
                opacity: 0.45,
                blendMode: 'source-over',
                assetHash: uploaded.asset.hash,
                x: 0,
                y: 0,
                width: panel.width,
                height: panel.height,
            }
            layers = [...layers, layer]
            remember()
            activeLayerId = layer.id
            markDirty()
            await renderLayers()
        } catch (cause) {
            error = message(cause)
        }
    }

    async function uploadFont(file: File): Promise<void> {
        if (!activeLayer || (activeLayer.kind !== 'text' && activeLayer.kind !== 'bubble')) return
        try {
            const uploaded = await api.uploadAsset(projectId, file)
            patchActive({
                fontHash: uploaded.asset.hash,
                fontName: file.name,
                fontSubsetHash: undefined,
            })
        } catch (cause) {
            error = message(cause)
        }
    }

    async function addMask(file: File): Promise<void> {
        if (
            !activeLayer ||
            !['paint', 'model', 'reference', 'text', 'bubble', 'group'].includes(activeLayer.kind)
        )
            return
        try {
            const uploaded = await api.uploadAsset(projectId, file)
            patchActive({ maskHash: uploaded.asset.hash })
        } catch (cause) {
            error = message(cause)
        }
    }

    async function applyRasterSize(): Promise<void> {
        const width = Math.round(rasterDraftWidth)
        const height = Math.round(rasterDraftHeight)
        if (!Number.isFinite(width) || !Number.isFinite(height) || width < 16 || height < 16 || width > 16384 || height > 16384) {
            error = '绘图/模型分辨率必须在 16 到 16384 px 之间。'
            return
        }
        if (width === rasterWidth && height === rasterHeight && rasterDraftFit === rasterFit) return
        const sizeChanged = width !== rasterWidth || height !== rasterHeight
        rasterFit = rasterDraftFit
        for (const [layerId, source] of sizeChanged ? paintCanvases : []) {
            const canvas = document.createElement('canvas')
            canvas.width = width
            canvas.height = height
            canvas.getContext('2d')?.drawImage(source, 0, 0, width, height)
            paintCanvases.set(layerId, canvas)
            const image = paintImages.get(layerId)
            const layer = layers.find((entry) => entry.id === layerId)
            if (image && layer) {
                const fit = rasterFitRect(layer.width, layer.height, width, height, rasterFit)
                image.setElement(canvas)
                image.set({
                    left: layer.x + fit.x,
                    top: layer.y + fit.y,
                    width: fit.sourceWidth,
                    height: fit.sourceHeight,
                    cropX: fit.sourceX,
                    cropY: fit.sourceY,
                    scaleX: fit.width / fit.sourceWidth,
                    scaleY: fit.height / fit.sourceHeight,
                })
                image.dirty = true
            }
        }
        rasterWidth = width
        rasterHeight = height
        strokeUndo = []
        strokeRedo = []
        markDirty()
        await renderLayers()
    }

    function addLayer(kind: MangaLayerKind): void {
        const base = {
            id: crypto.randomUUID(),
            kind,
            name:
                kind === 'paint'
                    ? `Paint ${layers.filter((layer) => layer.kind === 'paint').length + 1}`
                    : kind === 'model'
                      ? `Model ${layers.filter((layer) => layer.kind === 'model').length + 1}`
                      : kind === 'text'
                        ? `Text ${layers.filter((layer) => layer.kind === 'text').length + 1}`
                        : `Bubble ${layers.filter((layer) => layer.kind === 'bubble').length + 1}`,
            visible: true,
            locked: false,
            includeInModel: kind === 'paint' || kind === 'model',
            opacity: 1,
            x: kind === 'text' || kind === 'bubble' ? 40 : 0,
            y: kind === 'text' || kind === 'bubble' ? 40 : 0,
            width: kind === 'text' ? 420 : kind === 'bubble' ? 360 : panel.width,
            height: kind === 'text' ? 120 : kind === 'bubble' ? 220 : panel.height,
            ...(kind === 'text' || kind === 'bubble'
                ? {
                      text: kind === 'text' ? '新的文字' : '对话内容',
                      fontFamily: 'sans-serif',
                      fontSize: kind === 'text' ? 36 : 28,
                      color: '#111111',
                      align: 'left' as const,
                  }
                : {}),
            ...(kind === 'bubble'
                ? {
                      background: '#ffffff',
                      borderColor: '#111111',
                      borderWidth: 2,
                      cornerRadius: 24,
                      tailX: 0,
                      tailY: 28,
                  }
                : {}),
        } satisfies MangaPanelLayer
        layers = [...layers, base]
        remember()
        activeLayerId = base.id
        markDirty()
        void renderLayers()
    }

    async function addPattern(kind: 'tone' | 'speed'): Promise<void> {
        if (!fabric) return
        const layer: MangaPanelLayer = {
            id: crypto.randomUUID(),
            kind: 'paint',
            name: kind === 'tone' ? 'Tone' : 'Speed lines',
            visible: true,
            locked: false,
            includeInModel: true,
            opacity: 1,
            blendMode: 'source-over',
            x: 0,
            y: 0,
            width: panel.width,
            height: panel.height,
        }
        layers = [...layers, layer]
        remember()
        activeLayerId = layer.id
        const canvas = await paintCanvasFor(layer)
        const context = canvas.getContext('2d')
        if (context) {
            context.clearRect(0, 0, canvas.width, canvas.height)
            if (kind === 'tone') {
                drawTonePattern(context, canvas.width, canvas.height, {
                    spacing: toneSpacing,
                    dotSize: toneDotSize,
                    angle: toneAngle,
                    color: brushColor,
                    opacity: 1,
                })
            } else {
                drawSpeedLines(context, canvas.width, canvas.height, {
                    count: speedCount,
                    innerRadius: speedInner,
                    angle: speedAngle,
                    spread: speedSpread,
                    lineWidth: speedWidth,
                    color: brushColor,
                    opacity: 1,
                })
            }
        }
        dirtyPaint.add(layer.id)
        dirty = true
        await renderLayers()
    }

    function toggleGroupCollapsed(id: string): void {
        collapsedGroups = collapsedGroups.includes(id)
            ? collapsedGroups.filter((entry) => entry !== id)
            : [...collapsedGroups, id]
    }

    function removeLayer(id: string): void {
        const removed = new Set([id])
        let changed = true
        while (changed) {
            changed = false
            for (const layer of layers) {
                if (layer.groupId && removed.has(layer.groupId) && !removed.has(layer.id)) {
                    removed.add(layer.id)
                    changed = true
                }
            }
        }
        layers = layers.filter((layer) => !removed.has(layer.id))
        collapsedGroups = collapsedGroups.filter((entry) => !removed.has(entry))
        remember()
        if (activeLayerId === id) activeLayerId = layers.at(-1)?.id
        markDirty()
        void renderLayers()
    }

    function treeOrderedLayers(): MangaPanelLayer[] {
        const ordered: MangaPanelLayer[] = []
        const seen = new Set<string>()
        const visit = (parentId: string | null | undefined): void => {
            for (const layer of layers) {
                if ((layer.groupId ?? null) !== (parentId ?? null) || seen.has(layer.id)) continue
                seen.add(layer.id)
                ordered.push(layer)
                if (layer.kind === 'group') visit(layer.id)
            }
        }
        visit(null)
        for (const layer of layers) if (!seen.has(layer.id)) ordered.push(layer)
        return ordered
    }

    function blockIds(ordered: MangaPanelLayer[], layer: MangaPanelLayer): string[] {
        if (layer.kind !== 'group') return [layer.id]
        const ids = [layer.id]
        const visit = (groupId: string): void => {
            for (const child of ordered) {
                if (child.groupId === groupId && !ids.includes(child.id)) {
                    ids.push(child.id)
                    if (child.kind === 'group') visit(child.id)
                }
            }
        }
        visit(layer.id)
        return ids
    }

    function isDescendantOf(candidateId: string, ancestorId: string): boolean {
        let current = layers.find((layer) => layer.id === candidateId)
        const seen = new Set<string>()
        while (current?.groupId) {
            if (current.groupId === ancestorId) return true
            if (seen.has(current.groupId)) return false
            seen.add(current.groupId)
            current = layers.find((layer) => layer.id === current!.groupId)
        }
        return false
    }

    function resetDrag(): void {
        draggingId = undefined
        dragOverId = undefined
        dragPosition = undefined
        rootDragOver = false
        dragHint = ''
    }

    function updateDragPosition(event: DragEvent, target: MangaPanelLayer): void {
        if (!draggingId || draggingId === target.id) return
        if (isDescendantOf(target.id, draggingId)) return
        const element = event.currentTarget as HTMLElement
        const rect = element.getBoundingClientRect()
        const ratio = (event.clientY - rect.top) / Math.max(1, rect.height)
        dragOverId = target.id
        dragPosition =
            target.kind === 'group' && ratio > 0.25 && ratio < 0.75
                ? 'inside'
                : ratio < 0.5
                  ? 'before'
                  : 'after'
        dragHint =
            dragPosition === 'inside'
                ? `放入组「${target.name}」`
                : `${dragPosition === 'before' ? '上方' : '下方'}：${target.name}`
        if (dragPosition === 'inside' && target.kind === 'group' && collapsedGroups.includes(target.id)) {
            collapsedGroups = collapsedGroups.filter((entry) => entry !== target.id)
        }
        event.preventDefault()
    }

    function finishDrop(target: MangaPanelLayer, position: 'before' | 'after' | 'inside'): void {
        if (!draggingId || draggingId === target.id) {
            resetDrag()
            return
        }
        if (isDescendantOf(target.id, draggingId)) {
            resetDrag()
            return
        }
        const source = layers.find((layer) => layer.id === draggingId)
        if (!source) {
            resetDrag()
            return
        }
        if (position === 'inside') {
            if (target.kind !== 'group') {
                resetDrag()
                return
            }
            layers = layers.map((layer) =>
                layer.id === source.id ? { ...layer, groupId: target.id } : layer,
            )
            layers = treeOrderedLayers()
        } else {
            const ordered = treeOrderedLayers()
            const moving = new Set(blockIds(ordered, source))
            const targetIds = new Set(blockIds(ordered, target))
            const remaining = ordered.map((layer) =>
                layer.id === source.id ? { ...layer, groupId: target.groupId ?? null } : layer,
            )
            const filtered = remaining.filter((layer) => !moving.has(layer.id))
            const targetIndex = filtered.findIndex((layer) => targetIds.has(layer.id))
            if (targetIndex < 0) {
                resetDrag()
                return
            }
            const insertAt = position === 'before' ? targetIndex : targetIndex + targetIds.size
            const block = remaining.filter((layer) => moving.has(layer.id))
            filtered.splice(insertAt, 0, ...block)
            layers = filtered
        }
        remember()
        markDirty()
        resetDrag()
        void renderLayers()
    }

    function dropOnRoot(): void {
        if (!draggingId) return
        const source = layers.find((layer) => layer.id === draggingId)
        if (!source) {
            resetDrag()
            return
        }
        const ordered = treeOrderedLayers()
        const moving = new Set(blockIds(ordered, source))
        const remaining = ordered
            .map((layer) => (layer.id === source.id ? { ...layer, groupId: null } : layer))
            .filter((layer) => !moving.has(layer.id))
        const block = ordered.filter((layer) => moving.has(layer.id))
        remaining.push(...block)
        layers = remaining
        remember()
        markDirty()
        resetDrag()
        void renderLayers()
    }

    function moveLayer(id: string, delta: number): void {
        const ordered = treeOrderedLayers()
        const layer = ordered.find((entry) => entry.id === id)
        if (!layer) return
        const parent = layer.groupId ?? null
        const siblings = ordered.filter((entry) => (entry.groupId ?? null) === parent)
        const index = siblings.findIndex((entry) => entry.id === id)
        const target = siblings[index + delta]
        if (!target) return

        const moving = new Set(blockIds(ordered, layer))
        const targetIds = new Set(blockIds(ordered, target))
        const remaining = ordered.filter((entry) => !moving.has(entry.id))
        const targetIndex = remaining.findIndex((entry) => targetIds.has(entry.id))
        if (targetIndex < 0) return
        const insertAt = delta > 0 ? targetIndex + targetIds.size : targetIndex
        const block = ordered.filter((entry) => moving.has(entry.id))
        remaining.splice(insertAt, 0, ...block)
        layers = remaining
        remember()
        markDirty()
        void renderLayers()
    }

    function toggleLayer(id: string, field: 'visible' | 'locked' | 'includeInModel'): void {
        layers = layers.map((layer) =>
            layer.id === id ? { ...layer, [field]: !layer[field] } : layer,
        )
        remember()
        markDirty()
        void renderLayers()
    }

    function patchActive(patch: Partial<MangaPanelLayer>): void {
        if (!activeLayerId) return
        layers = layers.map((layer) =>
            layer.id === activeLayerId ? { ...layer, ...patch } : layer,
        )
        remember()
        markDirty()
        void renderLayers()
        if (activeLayerId) selectLayer(activeLayerId)
    }

    function toggleMask(): void {
        if (!fabric) return
        maskMode = !maskMode
        brushOn = false
        eraser = false
        panMode = false
        fabric.selection = true
        fabric.skipTargetFind = false
        fabric.isDrawingMode = maskMode || (brushOn && canPaint)
        if (maskMode) {
            fabric.freeDrawingBrush = createFreeDrawingBrush('#ff3b30')
        }
    }

    function clearMask(): void {
        if (!fabric) return
        for (const path of maskPaths) fabric.remove(path)
        maskPaths = []
        strokeUndo = strokeUndo.filter((entry) => entry.kind !== 'mask')
        strokeRedo = strokeRedo.filter((entry) => entry.kind !== 'mask')
        fabric.requestRenderAll()
    }

    function restorePaint(layerId: string, data: ImageData): void {
        const canvas = paintCanvases.get(layerId)
        const image = paintImages.get(layerId)
        if (!canvas || !image) return
        canvas.getContext('2d')?.putImageData(data, 0, 0)
        image.setElement(canvas)
        image.dirty = true
        dirtyPaint.add(layerId)
        dirty = true
    }

    function undoStroke(): void {
        const entry = strokeUndo.pop()
        if (!entry || !fabric) return
        if (entry.kind === 'mask') {
            fabric.remove(entry.path)
            maskPaths = maskPaths.filter((path) => path !== entry.path)
        } else {
            restorePaint(entry.layerId, entry.before)
        }
        strokeRedo.push(entry)
        fabric.requestRenderAll()
    }

    function redoStroke(): void {
        const entry = strokeRedo.pop()
        if (!entry || !fabric) return
        if (entry.kind === 'mask') {
            fabric.add(entry.path)
            maskPaths = [...maskPaths, entry.path]
        } else {
            restorePaint(entry.layerId, entry.after)
        }
        strokeUndo.push(entry)
        fabric.requestRenderAll()
    }

    function dataUrlBase64(value: string): string {
        return value.replace(/^data:[^;]+;base64,/, '')
    }

    async function exportPanelSource(): Promise<string> {
        commitTextEdit()
        const modelLayers = layers.map((layer) => ({
            ...layer,
            visible: layer.visible && layer.includeInModel,
        }))
        const points = hasOutlineOffset() ? effectiveOutline() : panel.points
        const canvas = await renderPanelToCanvas(
            { ...panel, ...(points ? { points } : {}), layers: modelLayers },
            {
                assetUrl: api.assetUrl,
                layerCanvas: (layer) => paintCanvases.get(layer.id),
                scaleX: rasterWidth / Math.max(1, panel.width),
                scaleY: rasterHeight / Math.max(1, panel.height),
                rasterFit,
            },
        )
        return dataUrlBase64(canvas.toDataURL('image/png'))
    }

    function exportMask(): string {
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(rasterWidth)
        canvas.height = Math.round(rasterHeight)
        const context = canvas.getContext('2d')
        if (!context) throw new Error('could not create mask canvas')
        const scaleX = rasterWidth / Math.max(1, panel.width)
        const scaleY = rasterHeight / Math.max(1, panel.height)
        context.scale(scaleX, scaleY)
        context.fillStyle = '#000000'
        context.fillRect(0, 0, panel.width, panel.height)
        for (const path of maskPaths) {
            const previousStroke = path.stroke
            const previousFill = path.fill
            path.set({ stroke: '#ffffff', fill: '' })
            path.render(context)
            path.set({ stroke: previousStroke, fill: previousFill })
        }
        return canvas.toDataURL('image/png').replace(/^data:[^;]+;base64,/, '')
    }

    async function runModelPaint(): Promise<void> {
        if (!fabric || modelBusy) return
        if (maskPaths.length === 0) {
            modelError = '请先在分格上画出要重绘的区域。'
            return
        }
        if (prompt.trim().length === 0) {
            modelError = '请输入 prompt。'
            return
        }
        modelBusy = true
        modelError = ''
        try {
            const image = await exportPanelSource()
            const mask = exportMask()
            const result = await api.paintPanel(projectId, panel.id, {
                image,
                mask,
                prompt: prompt.trim(),
                ...(negativePrompt.trim() ? { negativePrompt: negativePrompt.trim() } : {}),
                width: Math.round(rasterWidth),
                height: Math.round(rasterHeight),
                denoisingStrength: denoising,
                steps: modelSteps,
                cfgScale: modelCfg,
                samplerName: 'Euler',
                maskBlur: 4,
                inpaintingFill: 1,
                inpaintFullRes: true,
                inpaintFullResPadding: 32,
            })
            const layer: MangaPanelLayer = {
                id: crypto.randomUUID(),
                kind: 'model',
                name: `Model ${layers.filter((entry) => entry.kind === 'model').length + 1}`,
                visible: true,
                locked: false,
                includeInModel: true,
                opacity: 1,
                assetHash: result.asset.hash,
                x: 0,
                y: 0,
                width: panel.width,
                height: panel.height,
            }
            layers = [...layers, layer]
            remember()
            activeLayerId = layer.id
            maskMode = false
            clearMask()
            if (fabric) fabric.isDrawingMode = false
            dirty = true
            await renderLayers()
        } catch (cause) {
            modelError = message(cause)
        } finally {
            modelBusy = false
        }
    }

    function toggleBrush(): void {
        if (!fabric) return
        brushOn = !brushOn
        panMode = false
        if (brushOn) {
            maskMode = false
            eraser = false
        }
        fabric.isDrawingMode = brushOn && canPaint
        fabric.selection = !eraser
        fabric.skipTargetFind = eraser
        if (brushOn && canPaint) {
            fabric.freeDrawingBrush = createFreeDrawingBrush(brushColor)
        }
    }

    function toggleEraser(): void {
        if (!fabric || !canPaint) return
        eraser = !eraser
        brushOn = false
        maskMode = false
        panMode = false
        fabric.isDrawingMode = false
        fabric.selection = !eraser
        fabric.skipTargetFind = eraser
        if (eraser) {
            fabric.discardActiveObject()
            liveErase = undefined
        }
    }

    function updateBrush(): void {
        if (!fabric?.freeDrawingBrush) return
        fabric.freeDrawingBrush.width = brushSize
        fabric.freeDrawingBrush.color = brushColor
        if (fabric.freeDrawingBrush instanceof StabilizedBrush) {
            fabric.freeDrawingBrush.stabilizer = brushStabilizer
            fabric.freeDrawingBrush.texture = brushTexture
            fabric.freeDrawingBrush.pressureEnabled = brushPressure
        }
    }

    async function exportPaintLayer(layer: MangaPanelLayer): Promise<MangaPanelLayer> {
        const canvas = paintCanvases.get(layer.id)
        if (!canvas) return layer
        const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/png'),
        )
        if (!blob) throw new Error('could not export paint layer')
        const uploaded = await api.uploadAsset(
            projectId,
            new File([blob], `${layer.id}.png`, { type: 'image/png' }),
        )
        return { ...layer, assetHash: uploaded.asset.hash }
    }

    function loadCanvasImage(src: string): Promise<HTMLImageElement> {
        return new Promise((resolve, reject) => {
            const image = new Image()
            image.onload = () => resolve(image)
            image.onerror = reject
            image.src = src
        })
    }

    async function apply(closeAfter: boolean): Promise<void> {
        if (busy) return
        busy = true
        error = ''
        try {
            commitTextEdit()
                const updated: MangaPanelLayer[] = []
            for (const layer of layers) {
                if (layer.kind !== 'paint' && layer.kind !== 'model') {
                    updated.push(layer)
                    continue
                }
                if (layer.assetHash && !dirtyPaint.has(layer.id)) {
                    updated.push(layer)
                } else {
                    updated.push(await exportPaintLayer(layer))
                }
            }
            const outlineChanged = hasOutlineOffset()
            await onapply(
                updated,
                {
                    width: rasterWidth,
                    height: rasterHeight,
                    fit: rasterFit,
                },
                outlineChanged ? effectiveOutline() : undefined,
            )
            outlineOffsetX = 0
            outlineOffsetY = 0
            layers = updated
            if (outlineChanged) {
                dirty = false
                onclose()
                return
            }
            dirtyPaint.clear()
            strokeUndo = []
            strokeRedo = []
            remember()
            dirty = false
            if (studioDraftTimer) clearTimeout(studioDraftTimer)
            await deleteStudioDraft(projectId, panel.id)
            if (closeAfter) onclose()
            else {
                await renderLayers()
                confirmOpen = false
            }
        } catch (cause) {
            error = message(cause)
        } finally {
            busy = false
        }
    }

    function requestClose(): void {
        if (dirty) void persistStudioDraft()
        if (!dirty) {
            onclose()
            return
        }
        confirmOpen = true
    }

    function stop(event: Event): void {
        event.stopPropagation()
    }

    function dismissConfirm(): void {
        confirmOpen = false
    }
</script>

<div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    role="dialog"
    aria-modal="true"
    aria-label="Panel Studio"
    onclick={requestClose}
    onkeydown={(event) => {
        if (event.key === 'Escape') requestClose()
    }}
    tabindex="-1"
>
    <div
        class="flex max-h-[92vh] w-[min(1180px,96vw)] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#17171c]/95 text-[#ececf2] shadow-2xl"
        onclick={stop}
        role="presentation"
    >
        <header class="flex items-center gap-2 border-b border-white/10 px-3 py-2">
            <div class="mr-auto text-sm font-semibold">
                Panel Studio
                <span
                    class="ml-2 text-[11px] font-normal text-white/50"
                    title="页面尺寸 / 分格布局尺寸 / 绘图与模型栅格尺寸"
                >
                    页面 {pageWidth ?? '?'} × {pageHeight ?? '?'} · 分格 {Math.round(panel.width)} × {Math.round(panel.height)} · 绘图 {rasterWidth} × {rasterHeight} px · {rasterFit}
                </span>
            </div>
            <button
                class={`toolbar ${showPanelOutline ? 'primary' : ''}`}
                aria-label="显示或隐藏分格轮廓"
                aria-pressed={showPanelOutline}
                onclick={togglePanelOutline}
            >分格轮廓</button>
            <button class="toolbar" aria-label="缩小视图" onclick={() => zoomView(0.9)}>−</button>
            <span class="w-10 text-center text-[10px] text-white/50">{Math.round(viewZoom * 100)}%</span>
            <button class="toolbar" aria-label="放大视图" onclick={() => zoomView(1.1)}>+</button>
            <button class="toolbar" aria-label="适应视图" onclick={resetView}>适应</button>
            <button
                class={`toolbar ${panMode ? 'primary' : ''}`}
                aria-label="平移视图"
                aria-pressed={panMode}
                onclick={togglePanMode}
            >✋</button>
            <button class="toolbar" onclick={undoHistory} disabled={historyIndex <= 0}>↶</button>
            <button class="toolbar" onclick={redoHistory} disabled={historyIndex >= history.length - 1}>↷</button>
            <button
                class={`toolbar ${groupPreview ? 'primary' : ''}`}
                onclick={() => void toggleGroupPreview()}
                disabled={busy || modelBusy}
            >组预览</button>
            <button
                class={`toolbar ${maskMode ? 'primary' : ''}`}
                onclick={toggleMask}
                disabled={busy || modelBusy}
            >模型重绘</button>
            <button class="toolbar" onclick={() => apply(false)} disabled={busy || modelBusy}>应用</button>
            <button class="toolbar" onclick={requestClose} disabled={busy}>关闭</button>
        </header>

        {#if draftAvailable}
            <div class="flex flex-wrap items-center gap-2 border-b border-amber-400/30 bg-amber-950/30 px-3 py-2 text-xs text-amber-100">
                <span class="mr-auto">
                    发现未应用的 Panel Studio 编辑 · {new Date(draftAvailable.savedAt).toLocaleString()}
                </span>
                <button class="toolbar" onclick={() => void restoreStudioDraft()}>恢复编辑</button>
                <button class="toolbar" onclick={() => void discardStudioDraft()}>丢弃草稿</button>
            </div>
        {/if}

        {#if error}
            <div class="border-b border-red-400/30 bg-red-950/40 px-3 py-2 text-xs text-red-200">
                {error}
            </div>
        {/if}

        <div class="flex min-h-0 flex-1">
            <aside class="flex w-16 shrink-0 flex-col items-center gap-2 border-r border-white/10 p-2">
                <button
                    class={`tool ${brushOn ? 'active' : ''}`}
                    onclick={toggleBrush}
                    disabled={!canPaint}
                    title="笔刷"
                >✎</button>
                <button
                    class={`tool ${eraser ? 'active' : ''}`}
                    onclick={toggleEraser}
                    disabled={!canPaint}
                    title="橡皮"
                >⌫</button>
                <div class="h-px w-8 bg-white/10"></div>
                <span class="tool-label">大小</span>
                <input
                    class="range"
                    type="range"
                    min="1"
                    max="120"
                    value={brushSize}
                    oninput={(event) => {
                        brushSize = Number((event.target as HTMLInputElement).value)
                        updateBrush()
                    }}
                />
                <span class="tool-label">流量</span>
                <input
                    class="range"
                    type="range"
                    min="0.05"
                    max="1"
                    step="0.05"
                    value={brushOpacity}
                    oninput={(event) => {
                        brushOpacity = Number((event.target as HTMLInputElement).value)
                    }}
                />
                <span class="tool-label">硬度</span>
                <input
                    class="range"
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={brushHardness}
                    oninput={(event) => {
                        brushHardness = Number((event.target as HTMLInputElement).value)
                    }}
                />
                <span class="tool-label">稳定</span>
                <input
                    class="range"
                    type="range"
                    min="0"
                    max="0.9"
                    step="0.05"
                    value={brushStabilizer}
                    oninput={(event) => {
                        brushStabilizer = Number((event.target as HTMLInputElement).value)
                        updateBrush()
                    }}
                />
                <span class="tool-label">纹理</span>
                <select
                    class="w-full rounded border border-white/15 bg-white/5 px-1 py-0.5 text-[10px] text-white"
                    value={brushTexture}
                    aria-label="笔刷纹理"
                    onchange={(event) => {
                        brushTexture = (event.target as HTMLSelectElement).value as BrushTexture
                        updateBrush()
                    }}
                >
                    <option value="solid">实心</option>
                    <option value="grain">颗粒</option>
                    <option value="spray">喷枪</option>
                </select>
                <label class="flex items-center gap-1 text-[9px] text-white/50">
                    <input
                        type="checkbox"
                        checked={brushPressure}
                        aria-label="笔刷压感"
                        onchange={(event) => {
                            brushPressure = (event.target as HTMLInputElement).checked
                            updateBrush()
                        }}
                    />
                    压感
                </label>
                <input
                    class="color"
                    type="color"
                    bind:value={brushColor}
                    oninput={updateBrush}
                    aria-label="笔刷颜色"
                />
                <button class="tool text-xs" onclick={undoStroke} title="撤销笔画">↶</button>
                <button class="tool text-xs" onclick={redoStroke} title="重做笔画">↷</button>
                <div class="mt-auto text-center text-[10px] leading-tight text-white/35">
                    笔刷<br />模式
                </div>
            </aside>

            <input
                bind:this={referenceInput}
                class="hidden"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onchange={(event) => {
                    const file = (event.currentTarget as HTMLInputElement).files?.[0]
                    if (file) void addReference(file)
                    ;(event.currentTarget as HTMLInputElement).value = ''
                }}
            />
            <input
                bind:this={maskInput}
                class="hidden"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onchange={(event) => {
                    const file = (event.currentTarget as HTMLInputElement).files?.[0]
                    if (file) void addMask(file)
                    ;(event.currentTarget as HTMLInputElement).value = ''
                }}
            />
            <input
                bind:this={fontInput}
                class="hidden"
                type="file"
                accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
                onchange={(event) => {
                    const file = (event.currentTarget as HTMLInputElement).files?.[0]
                    if (file) void uploadFont(file)
                    ;(event.currentTarget as HTMLInputElement).value = ''
                }}
            />
            <div
                bind:this={studioViewportEl}
                class="studio-viewport relative flex min-w-0 flex-1 items-center justify-center overflow-hidden bg-[#0f0f13] p-5"
                onwheel={onViewWheel}
                onpointerdown={startViewPan}
                onpointermove={moveViewPan}
                onpointerup={endViewPan}
                onpointercancel={endViewPan}
            >
                <div
                    class="studio-view-transform"
                    style={`transform: translate(${viewPanX}px, ${viewPanY}px) scale(${viewZoom});`}
                >
                    <div bind:this={studioStageEl} class={`studio-canvas-stage ${groupPreview ? 'hidden' : ''}`}>
                        <canvas bind:this={canvasEl} class="studio-canvas-element rounded-sm shadow-2xl"></canvas>
                    </div>
                    {#if groupPreview && previewUrl}
                        <img
                            class="max-h-[70vh] max-w-full rounded-sm bg-white shadow-2xl"
                            src={previewUrl}
                            alt="组混合预览"
                        />
                    {/if}
                </div>
                {#if cropPreview}
                    <canvas
                        bind:this={cropOverlayEl}
                        class="crop-overlay"
                        aria-label="固定裁切框"
                    ></canvas>
                {/if}
            </div>

            <aside class="flex w-64 shrink-0 flex-col border-l border-white/10">
                <div class="flex flex-wrap items-center gap-1 border-b border-white/10 px-2 py-1.5 text-[9px] text-white/35">
                    <span class="mr-auto">绘图/模型</span>
                    <input
                        class="w-10 rounded border border-white/10 bg-white/5 px-1 py-0.5 text-[9px] text-white/80"
                        type="number"
                        min="16"
                        max="16384"
                        aria-label="绘图分辨率宽"
                        bind:value={rasterDraftWidth}
                    />
                    <span>×</span>
                    <input
                        class="w-10 rounded border border-white/10 bg-white/5 px-1 py-0.5 text-[9px] text-white/80"
                        type="number"
                        min="16"
                        max="16384"
                        aria-label="绘图分辨率高"
                        bind:value={rasterDraftHeight}
                    />
                    <span>px</span>
                </div>
                <div class="flex flex-wrap items-center gap-1 border-b border-white/10 px-2 py-1.5 text-[9px] text-white/35">
                    <select
                        class="min-w-0 flex-1 rounded border border-white/10 bg-white/5 px-1 py-0.5 text-[9px] text-white/80"
                        aria-label="绘图比例适配"
                        bind:value={rasterDraftFit}
                    >
                        <option value="contain">contain · 完整显示</option>
                        <option value="cover">cover · 填满裁切</option>
                        <option value="stretch">stretch · 拉伸</option>
                    </select>
                    <button
                        class="mini"
                        aria-label="设置绘图分辨率"
                        onclick={() => void applyRasterSize()}
                    >设置</button>
                </div>
                <div class="border-b border-white/10 px-2 py-1 text-[9px] text-white/35">
                    源/布局 {rasterWidth} / {Math.round(panel.width)} px
                    {#if rasterWidth < panel.width * 0.75}
                        · <span class="text-amber-200/80">低于布局，导出会放大变软</span>
                    {/if}
                </div>
                {#if aspectMismatch && rasterDraftFit === 'contain'}
                    <div class="border-b border-white/10 px-2 py-1 text-[9px] text-amber-200/70">
                        绘图与分格比例不同，默认完整显示并留透明边；导出时会被放入分格框。
                    </div>
                {/if}
                <div class="border-b border-white/10 px-2 py-1.5 text-[9px] text-white/35">
                    <div class="mb-1 flex items-center gap-1">
                        <span class="mr-auto">分格轮廓 · 相对画布</span>
                        <button class="mini" onclick={resetOutlineOffset}>重置</button>
                    </div>
                    <p class="mb-1 leading-relaxed text-white/30">
                        相对画布移动轮廓；应用后会扩展分格框并关闭 Studio。
                    </p>
                    <div class="flex items-center gap-1">
                        <label class="flex items-center gap-1">X
                            <input
                                class="w-10 rounded border border-white/10 bg-white/5 px-1 py-0.5 text-[9px] text-white/80"
                                type="number"
                                aria-label="分格轮廓X偏移"
                                value={Math.round(outlineOffsetX)}
                                onchange={(event) =>
                                    setOutlineOffset(
                                        Number((event.target as HTMLInputElement).value),
                                        outlineOffsetY,
                                    )}
                            />
                        </label>
                        <label class="flex items-center gap-1">Y
                            <input
                                class="w-10 rounded border border-white/10 bg-white/5 px-1 py-0.5 text-[9px] text-white/80"
                                type="number"
                                aria-label="分格轮廓Y偏移"
                                value={Math.round(outlineOffsetY)}
                                onchange={(event) =>
                                    setOutlineOffset(
                                        outlineOffsetX,
                                        Number((event.target as HTMLInputElement).value),
                                    )}
                            />
                        </label>
                    </div>
                </div>
                <div class="flex items-center gap-1 border-b border-white/10 p-2">
                    <span class="mr-auto text-[11px] uppercase tracking-wider text-white/50">图层</span>
                    <button class="mini" onclick={() => addLayer('paint')}>+ 绘</button>
                    <button class="mini" onclick={() => addLayer('text')}>+ 字</button>
                    <button class="mini" onclick={() => addLayer('bubble')}>+ 泡</button>
                    <button class="mini" onclick={addGroup}>组</button>
                    <button class="mini" onclick={() => referenceInput?.click()}>参考</button>
                    <button class="mini" onclick={() => void addPattern('tone')}>网点</button>
                    <button class="mini" onclick={() => void addPattern('speed')}>速度线</button>
                    <button class="mini" onclick={() => (effectPanelOpen = !effectPanelOpen)}>效果</button>
                </div>
                {#if effectPanelOpen}
                    <div class="grid grid-cols-2 gap-x-2 gap-y-1 border-b border-white/10 p-2 text-[10px] text-white/60">
                        <div class="col-span-2 flex items-center justify-between">
                            <span class="text-[11px] font-semibold text-white/80">网点</span>
                            <button class="mini" onclick={() => void addPattern('tone')}>生成</button>
                        </div>
                        <label>间距<input class="w-full rounded border border-white/15 bg-white/5 px-1 py-0.5 text-[11px] text-white" type="number" min="2" max="64" bind:value={toneSpacing} /></label>
                        <label>点径<input class="w-full rounded border border-white/15 bg-white/5 px-1 py-0.5 text-[11px] text-white" type="number" min="0.25" max="12" step="0.25" bind:value={toneDotSize} /></label>
                        <label>角度<input class="w-full rounded border border-white/15 bg-white/5 px-1 py-0.5 text-[11px] text-white" type="number" min="-180" max="180" bind:value={toneAngle} /></label>
                        <div class="flex items-end justify-end">
                            <span class="text-white/35">颜色取笔刷色</span>
                        </div>
                        <div class="col-span-2 mt-1 flex items-center justify-between border-t border-white/10 pt-1">
                            <span class="text-[11px] font-semibold text-white/80">速度线</span>
                            <button class="mini" onclick={() => void addPattern('speed')}>生成</button>
                        </div>
                        <label>数量<input class="w-full rounded border border-white/15 bg-white/5 px-1 py-0.5 text-[11px] text-white" type="number" min="2" max="240" bind:value={speedCount} /></label>
                        <label>内径<input class="w-full rounded border border-white/15 bg-white/5 px-1 py-0.5 text-[11px] text-white" type="number" min="0" max="1200" bind:value={speedInner} /></label>
                        <label>角度<input class="w-full rounded border border-white/15 bg-white/5 px-1 py-0.5 text-[11px] text-white" type="number" min="-180" max="180" bind:value={speedAngle} /></label>
                        <label>扩散<input class="w-full rounded border border-white/15 bg-white/5 px-1 py-0.5 text-[11px] text-white" type="number" min="1" max="360" bind:value={speedSpread} /></label>
                        <label>线宽<input class="w-full rounded border border-white/15 bg-white/5 px-1 py-0.5 text-[11px] text-white" type="number" min="0.25" max="24" step="0.25" bind:value={speedWidth} /></label>
                    </div>
                {/if}
                {#if draggingId}
                    <div class="drag-hint">{dragHint || '拖动中…'}</div>
                {/if}
                <div
                    class="min-h-0 flex-1 overflow-auto p-1"
                    role="list"
                    aria-label="图层列表"
                    bind:this={layerListEl}
                    ondragover={(event) => {
                        if (!draggingId || !layerListEl) return
                        const rect = layerListEl.getBoundingClientRect()
                        if (event.clientY < rect.top + 36) layerListEl.scrollTop -= 14
                        else if (event.clientY > rect.bottom - 36) layerListEl.scrollTop += 14
                    }}
                >
                    <div class="layer-row locked">
                        <span class="flex-1">底图</span>
                        <span class="text-[10px] text-white/35">锁定</span>
                    </div>
                    {#each displayLayers as { layer, depth } (layer.id)}
                        <div
                            class={`layer-row ${activeLayerId === layer.id ? 'active' : ''} ${
                                dragOverId === layer.id && dragPosition === 'before' ? 'drop-before' : ''
                            } ${
                                dragOverId === layer.id && dragPosition === 'after' ? 'drop-after' : ''
                            } ${
                                dragOverId === layer.id && dragPosition === 'inside' ? 'drop-inside' : ''
                            }`}
                            style={`--indent:${8 + depth * 14}px; padding-left:${8 + depth * 14}px`}
                            draggable="true"
                            ondragstart={(event) => {
                                draggingId = layer.id
                                if (event.dataTransfer) {
                                    event.dataTransfer.effectAllowed = 'move'
                                    event.dataTransfer.setData('text/plain', layer.id)
                                }
                            }}
                            ondragover={(event) => updateDragPosition(event, layer)}
                            ondrop={(event) => {
                                event.preventDefault()
                                finishDrop(layer, dragPosition ?? 'before')
                            }}
                            ondragend={resetDrag}
                            onclick={() => selectLayer(layer.id)}
                            ondblclick={(event) => {
                                if (layer.kind === 'text' || layer.kind === 'bubble') {
                                    event.stopPropagation()
                                    void startTextEdit(layer.id)
                                }
                            }}
                            role="button"
                            tabindex="0"
                            onkeydown={(event) => {
                                if (event.key === 'Enter') selectLayer(layer.id)
                            }}
                        >
                            <span class="drag-handle" title="拖动图层">⠿</span>
                            {#if layer.kind === 'group'}
                                <button
                                    class="eye"
                                    onclick={(event) => {
                                        event.stopPropagation()
                                        toggleGroupCollapsed(layer.id)
                                    }}
                                    title="折叠/展开组"
                                >{collapsedGroups.includes(layer.id) ? '▸' : '▾'}</button>
                            {/if}
                            <button
                                class="eye"
                                onclick={(event) => {
                                    event.stopPropagation()
                                    toggleLayer(layer.id, 'visible')
                                }}
                                title="显示/隐藏"
                            >{layer.visible ? '◉' : '○'}</button>
                            <div class="min-w-0 flex-1">
                                <div class="truncate text-[11px]">{layer.name}</div>
                                <div class="text-[9px] text-white/35">{layer.kind}</div>
                            </div>
                            <button
                                class="eye"
                                onclick={(event) => {
                                    event.stopPropagation()
                                    toggleLayer(layer.id, 'locked')
                                }}
                                title="锁定/解锁"
                            >{layer.locked ? '▣' : '▢'}</button>
                            <button
                                class="eye"
                                onclick={(event) => {
                                    event.stopPropagation()
                                    toggleLayer(layer.id, 'includeInModel')
                                }}
                                title="是否进入模型输入"
                            >{layer.includeInModel ? 'AI' : '—'}</button>
                            <button
                                class="eye"
                                onclick={(event) => {
                                    event.stopPropagation()
                                    removeLayer(layer.id)
                                }}
                                title="删除图层"
                            >×</button>
                        </div>
                    {/each}
                    <div
                        class={`root-drop ${rootDragOver ? 'active' : ''}`}
                        role="button"
                        tabindex="0"
                        aria-label="拖到根层"
                        ondragover={(event) => {
                            if (!draggingId) return
                            rootDragOver = true
                            dragHint = '移到根层'
                            event.preventDefault()
                        }}
                        ondragleave={() => (rootDragOver = false)}
                        ondrop={(event) => {
                            event.preventDefault()
                            dropOnRoot()
                        }}
                    >拖到这里成为根层</div>
                </div>

                {#if maskMode}
                    <div class="border-t border-white/10 p-3">
                        <div class="mb-2 flex items-center justify-between">
                            <span class="text-[10px] uppercase tracking-wider text-white/40">模型重绘</span>
                            <button class="mini" onclick={clearMask}>清空 mask</button>
                        </div>
                        <label class="field">
                            Prompt
                            <textarea rows="3" bind:value={prompt} placeholder="描述要生成的内容"></textarea>
                        </label>
                        <label class="field">
                            Negative
                            <textarea rows="2" bind:value={negativePrompt}></textarea>
                        </label>
                        <label class="field">
                            Denoising {denoising.toFixed(2)}
                            <input type="range" min="0.1" max="0.95" step="0.05" bind:value={denoising} />
                        </label>
                        <div class="grid grid-cols-2 gap-2">
                            <label class="field">
                                Steps
                                <input type="number" min="1" max="100" bind:value={modelSteps} />
                            </label>
                            <label class="field">
                                CFG
                                <input type="number" min="1" max="30" step="0.5" bind:value={modelCfg} />
                            </label>
                        </div>
                        {#if modelError}
                            <p class="mb-2 text-[10px] text-red-300">{modelError}</p>
                        {/if}
                        <button
                            class="w-full rounded-md bg-[#7c3aed] px-2 py-2 text-[11px] disabled:opacity-40"
                            onclick={runModelPaint}
                            disabled={modelBusy}
                        >{modelBusy ? '生成中…' : '生成新涂层'}</button>
                        <p class="mt-2 text-[9px] leading-relaxed text-white/35">
                            模型输入：{rasterWidth} × {rasterHeight} px（可在右侧「绘图/模型」里改）。
                            分格布局尺寸仍为 {Math.round(panel.width)} × {Math.round(panel.height)} px。
                            红色是 mask。文字/气泡默认不进入模型输入。
                        </p>
                    </div>
                {/if}

                {#if activeLayer}
                    <div class="border-t border-white/10 p-3">
                        <div class="mb-2 text-[10px] uppercase tracking-wider text-white/40">
                            {activeLayer.name}
                        </div>
                        {#if activeLayer.kind === 'group'}
                            <label class="field">
                                组混合
                                <select
                                    value={activeLayer.blendMode ?? 'source-over'}
                                    onchange={(event) =>
                                        patchActive({
                                            blendMode: (event.target as HTMLSelectElement)
                                                .value as MangaPanelLayer['blendMode'],
                                        })}
                                >
                                    {#each ['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten'] as mode (mode)}
                                        <option value={mode}>{mode}</option>
                                    {/each}
                                </select>
                            </label>
                        {/if}
                        {#if activeLayer.kind !== 'group'}
                            <label class="field">
                                组
                                <select
                                    value={activeLayer.groupId ?? ''}
                                    onchange={(event) =>
                                        patchActive({
                                            groupId:
                                                (event.target as HTMLSelectElement).value || null,
                                        })}
                                >
                                    <option value="">根层</option>
                                    {#each availableGroups as group (group.id)}
                                        <option value={group.id}>{group.name}</option>
                                    {/each}
                                </select>
                            </label>
                        {/if}
                        {#if ['paint', 'model', 'reference', 'text', 'bubble', 'group'].includes(activeLayer.kind)}
                            <div class="mb-2 flex gap-1">
                                <button class="mini" onclick={() => maskInput?.click()}>
                                    {activeLayer.maskHash ? '替换遮罩' : '添加遮罩'}
                                </button>
                                {#if activeLayer.maskHash}
                                    <button class="mini" onclick={() => patchActive({ maskHash: null })}>移除遮罩</button>
                                {/if}
                            </div>
                            {#if activeLayer.maskHash}
                                <label class="field">
                                    遮罩羽化 {Math.round(activeLayer.maskFeather ?? 0)} px
                                    <input
                                        type="range"
                                        min="0"
                                        max="40"
                                        step="1"
                                        value={activeLayer.maskFeather ?? 0}
                                        oninput={(event) =>
                                            patchActive({
                                                maskFeather: Number(
                                                    (event.target as HTMLInputElement).value,
                                                ),
                                            })}
                                    />
                                </label>
                            {/if}
                        {/if}
                        {#if activeLayer.kind === 'model'}
                            <div class="mb-2 rounded border border-white/10 p-2">
                                <div class="mb-1 text-[10px] uppercase tracking-wider text-white/40">
                                    生成图位置 / 缩放
                                </div>
                                <div class="grid grid-cols-2 gap-2">
                                    <label class="field">
                                        X
                                        <input
                                            type="number"
                                            value={Math.round(activeLayer.x)}
                                            onchange={(event) =>
                                                patchActive({
                                                    x: Number((event.target as HTMLInputElement).value),
                                                })}
                                        />
                                    </label>
                                    <label class="field">
                                        Y
                                        <input
                                            type="number"
                                            value={Math.round(activeLayer.y)}
                                            onchange={(event) =>
                                                patchActive({
                                                    y: Number((event.target as HTMLInputElement).value),
                                                })}
                                        />
                                    </label>
                                    <label class="field">
                                        宽
                                        <input
                                            type="number"
                                            min="1"
                                            value={Math.round(activeLayer.width)}
                                            onchange={(event) =>
                                                patchActive({
                                                    width: Math.max(
                                                        1,
                                                        Number((event.target as HTMLInputElement).value),
                                                    ),
                                                })}
                                        />
                                    </label>
                                    <label class="field">
                                        高
                                        <input
                                            type="number"
                                            min="1"
                                            value={Math.round(activeLayer.height)}
                                            onchange={(event) =>
                                                patchActive({
                                                    height: Math.max(
                                                        1,
                                                        Number((event.target as HTMLInputElement).value),
                                                    ),
                                                })}
                                        />
                                    </label>
                                </div>
                                <p class="mt-1 text-[9px] leading-relaxed text-white/35">
                                    打开顶部「分格轮廓」可以看到裁切边界；调整这里的框即可移动/缩放生成图。
                                </p>
                            </div>
                        {/if}
                        {#if activeLayer.kind === 'text' || activeLayer.kind === 'bubble'}
                            <label class="field">
                                文字
                                <textarea
                                    bind:this={textAreaEl}
                                    rows="3"
                                    value={activeLayer.text ?? ''}
                                    oninput={(event) =>
                                        patchActive({ text: (event.target as HTMLTextAreaElement).value })}
                                ></textarea>
                            </label>
                            <label class="field">
                                混合
                                <select
                                    value={activeLayer.blendMode ?? 'source-over'}
                                    onchange={(event) =>
                                        patchActive({
                                            blendMode: (event.target as HTMLSelectElement)
                                                .value as MangaPanelLayer['blendMode'],
                                        })}
                                >
                                    {#each ['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten'] as mode (mode)}
                                        <option value={mode}>{mode}</option>
                                    {/each}
                                </select>
                            </label>
                            <div class="grid grid-cols-2 gap-2">
                                <label class="field">
                                    字号
                                    <input
                                        type="number"
                                        min="8"
                                        max="200"
                                        value={activeLayer.fontSize ?? 32}
                                        onchange={(event) =>
                                            patchActive({
                                                fontSize: Math.max(
                                                    8,
                                                    Number((event.target as HTMLInputElement).value),
                                                ),
                                            })}
                                    />
                                </label>
                                <label class="field">
                                    颜色
                                    <input
                                        type="color"
                                        value={activeLayer.color ?? '#111111'}
                                        oninput={(event) =>
                                            patchActive({
                                                color: (event.target as HTMLInputElement).value,
                                            })}
                                    />
                                </label>
                            </div>
                            <label class="field">
                                字体
                                <input
                                    type="text"
                                    value={activeLayer.fontFamily ?? 'sans-serif'}
                                    onchange={(event) =>
                                        patchActive({
                                            fontFamily: (event.target as HTMLInputElement).value,
                                        })}
                                />
                            </label>
                            <div class="mb-2 flex items-center gap-2 text-[10px] text-white/50">
                                <button class="mini" onclick={() => fontInput?.click()}>上传字体</button>
                                {#if activeLayer.fontName}
                                    <span class="min-w-0 flex-1 truncate" title={activeLayer.fontName}>
                                        {activeLayer.fontName}
                                    </span>
                                    <button
                                        class="mini"
                                        onclick={() =>
                                            patchActive({
                                                fontHash: undefined,
                                                fontSubsetHash: undefined,
                                                fontName: undefined,
                                            })}
                                    >清除</button>
                                {/if}
                            </div>
                            <div class="grid grid-cols-2 gap-2">
                                <label class="field flex-row items-center gap-2">
                                    <input
                                        type="checkbox"
                                        checked={activeLayer.autoFit === true}
                                        onchange={(event) =>
                                            patchActive({
                                                autoFit: (event.target as HTMLInputElement).checked,
                                            })}
                                    />
                                    自动缩放
                                </label>
                                {#if activeLayer.autoFit}
                                    <label class="field">
                                        最小字号
                                        <input
                                            type="number"
                                            min="8"
                                            max="200"
                                            value={activeLayer.minFontSize ?? 8}
                                            onchange={(event) =>
                                                patchActive({
                                                    minFontSize: Math.max(
                                                        8,
                                                        Number(
                                                            (event.target as HTMLInputElement).value,
                                                        ),
                                                    ),
                                                })}
                                        />
                                    </label>
                                {/if}
                            </div>
                            <button
                                class="mini mb-2"
                                onclick={() => void startTextEdit(activeLayer.id)}
                            >在画布上编辑文字</button>
                            <div class="grid grid-cols-2 gap-2">
                                <label class="field">
                                    字重
                                    <select
                                        value={String(activeLayer.fontWeight ?? 400)}
                                        onchange={(event) =>
                                            patchActive({
                                                fontWeight: Number(
                                                    (event.target as HTMLSelectElement).value,
                                                ),
                                            })}
                                    >
                                        {#each [400, 500, 600, 700, 800, 900] as weight (weight)}
                                            <option value={String(weight)}>{weight}</option>
                                        {/each}
                                    </select>
                                </label>
                                <label class="field">
                                    行高
                                    <input
                                        type="number"
                                        min="0.8"
                                        max="2.5"
                                        step="0.05"
                                        value={activeLayer.lineHeight ?? 1.2}
                                        onchange={(event) =>
                                            patchActive({
                                                lineHeight: Math.max(
                                                    0.8,
                                                    Number((event.target as HTMLInputElement).value),
                                                ),
                                            })}
                                    />
                                </label>
                                <label class="field">
                                    字距
                                    <input
                                        type="number"
                                        min="-10"
                                        max="50"
                                        value={activeLayer.letterSpacing ?? 0}
                                        onchange={(event) =>
                                            patchActive({
                                                letterSpacing: Number(
                                                    (event.target as HTMLInputElement).value,
                                                ),
                                            })}
                                    />
                                </label>
                                <label class="field">
                                    描边
                                    <input
                                        type="number"
                                        min="0"
                                        max="20"
                                        value={activeLayer.strokeWidth ?? 0}
                                        onchange={(event) =>
                                            patchActive({
                                                strokeWidth: Math.max(
                                                    0,
                                                    Number((event.target as HTMLInputElement).value),
                                                ),
                                            })}
                                    />
                                </label>
                            </div>
                            <label class="field">
                                描边颜色
                                <input
                                    type="color"
                                    value={activeLayer.strokeColor ?? '#111111'}
                                    oninput={(event) =>
                                        patchActive({
                                            strokeColor: (event.target as HTMLInputElement).value,
                                        })}
                                />
                            </label>
                            <label class="field flex-row items-center gap-2">
                                <input
                                    type="checkbox"
                                    checked={Boolean(activeLayer.shadowColor)}
                                    onchange={(event) =>
                                        patchActive({
                                            shadowColor: (event.target as HTMLInputElement).checked
                                                ? (activeLayer.shadowColor ?? '#000000')
                                                : undefined,
                                        })}
                                />
                                文字阴影
                            </label>
                            {#if activeLayer.shadowColor}
                                <div class="grid grid-cols-2 gap-2">
                                    <label class="field">
                                        阴影色
                                        <input
                                            type="color"
                                            value={activeLayer.shadowColor}
                                            oninput={(event) =>
                                                patchActive({
                                                    shadowColor: (event.target as HTMLInputElement)
                                                        .value,
                                                })}
                                        />
                                    </label>
                                    <label class="field">
                                        模糊
                                        <input
                                            type="number"
                                            min="0"
                                            max="100"
                                            value={activeLayer.shadowBlur ?? 0}
                                            onchange={(event) =>
                                                patchActive({
                                                    shadowBlur: Math.max(
                                                        0,
                                                        Number(
                                                            (event.target as HTMLInputElement).value,
                                                        ),
                                                    ),
                                                })}
                                        />
                                    </label>
                                    <label class="field">
                                        X
                                        <input
                                            type="number"
                                            min="-100"
                                            max="100"
                                            value={activeLayer.shadowOffsetX ?? 0}
                                            onchange={(event) =>
                                                patchActive({
                                                    shadowOffsetX: Number(
                                                        (event.target as HTMLInputElement).value,
                                                    ),
                                                })}
                                        />
                                    </label>
                                    <label class="field">
                                        Y
                                        <input
                                            type="number"
                                            min="-100"
                                            max="100"
                                            value={activeLayer.shadowOffsetY ?? 0}
                                            onchange={(event) =>
                                                patchActive({
                                                    shadowOffsetY: Number(
                                                        (event.target as HTMLInputElement).value,
                                                    ),
                                                })}
                                        />
                                    </label>
                                </div>
                            {/if}
                            {#if activeLayer.kind === 'bubble'}
                                <div class="grid grid-cols-2 gap-2">
                                    <label class="field">
                                        尾巴 X
                                        <input
                                            type="number"
                                            value={activeLayer.tailX ?? 0}
                                            onchange={(event) =>
                                                patchActive({
                                                    tailX: Number(
                                                        (event.target as HTMLInputElement).value,
                                                    ),
                                                })}
                                        />
                                    </label>
                                    <label class="field">
                                        尾巴 Y
                                        <input
                                            type="number"
                                            value={activeLayer.tailY ?? 28}
                                            onchange={(event) =>
                                                patchActive({
                                                    tailY: Number(
                                                        (event.target as HTMLInputElement).value,
                                                    ),
                                                })}
                                        />
                                    </label>
                                </div>
                            {/if}
                            <div class="grid grid-cols-2 gap-2">
                                <label class="field">
                                    方向
                                    <select
                                        value={activeLayer.writingMode ?? 'horizontal'}
                                        onchange={(event) =>
                                            patchActive({
                                                writingMode: (event.target as HTMLSelectElement)
                                                    .value as MangaPanelLayer['writingMode'],
                                            })}
                                    >
                                        <option value="horizontal">横排</option>
                                        <option value="vertical">竖排</option>
                                    </select>
                                </label>
                                {#if activeLayer.kind === 'bubble'}
                                    <label class="field">
                                        气泡
                                        <select
                                            value={activeLayer.bubbleStyle ?? 'rounded'}
                                            onchange={(event) =>
                                                patchActive({
                                                    bubbleStyle: (event.target as HTMLSelectElement)
                                                        .value as MangaPanelLayer['bubbleStyle'],
                                                })}
                                        >
                                            <option value="rounded">圆角</option>
                                            <option value="rectangle">矩形</option>
                                            <option value="ellipse">椭圆</option>
                                            <option value="cloud">云朵</option>
                                            <option value="thought">思考</option>
                                            <option value="spiky">尖刺</option>
                                            <option value="custom">自由</option>
                                        </select>
                                    </label>
                                {/if}
                            </div>
                            {#if activeLayer.kind === 'bubble'}
                                <label class="field">
                                    尾巴
                                    <select
                                        value={activeLayer.tailStyle ?? 'triangle'}
                                        onchange={(event) =>
                                            patchActive({
                                                tailStyle: (event.target as HTMLSelectElement)
                                                    .value as MangaPanelLayer['tailStyle'],
                                            })}
                                    >
                                        <option value="triangle">显示</option>
                                        <option value="none">隐藏</option>
                                    </select>
                                </label>
                                <button class="mini mb-2" onclick={startBubbleOutline}>
                                    {freehandBubbleMode ? '在画布上拖出轮廓…' : '自由绘制轮廓'}
                                </button>
                                <div class="mb-2 flex flex-wrap gap-1">
                                    {#each bubblePresets as preset (preset.label)}
                                        <button
                                            class="mini"
                                            onclick={() => patchActive(preset.patch)}
                                        >{preset.label}</button>
                                    {/each}
                                </div>
                            {/if}
                            <div class="mb-2 flex gap-1">
                                {#each aligns as align (align)}
                                    <button
                                        class={`mini ${(activeLayer.align ?? 'left') === align ? 'active' : ''}`}
                                        onclick={() => patchActive({ align })}
                                    >{align === 'left' ? '左' : align === 'center' ? '中' : '右'}</button>
                                {/each}
                            </div>
                        {/if}
                        <label class="field">
                            透明度
                            <input
                                type="range"
                                min="0"
                                max="1"
                                step="0.05"
                                value={activeLayer.opacity}
                                oninput={(event) =>
                                    patchActive({
                                        opacity: Number((event.target as HTMLInputElement).value),
                                    })}
                            />
                        </label>
                        <div class="grid grid-cols-2 gap-1">
                            <button class="mini" onclick={() => moveLayer(activeLayer.id, 1)}>上移</button>
                            <button class="mini" onclick={() => moveLayer(activeLayer.id, -1)}>下移</button>
                        </div>
                    </div>
                {/if}
            </aside>
        </div>
    </div>
</div>

{#if textEditor}
    <textarea
        bind:this={editorEl}
        class="fixed z-[70] resize-none rounded border-2 border-[#a78bfa] shadow-2xl outline-none"
        style={`left:${textEditor.left}px;top:${textEditor.top}px;width:${textEditor.width}px;height:${textEditor.height}px;box-sizing:border-box;padding:0;font-size:${textEditor.fontSize}px;font-family:${textEditor.fontFamily};font-weight:${textEditor.fontWeight};line-height:${textEditor.lineHeight};letter-spacing:${textEditor.letterSpacing}px;color:${textEditor.color};text-align:${textEditor.writingMode === 'vertical' ? 'center' : textEditor.align};background:${textEditor.background};white-space:pre-wrap;overflow-wrap:break-word;word-break:normal;line-break:strict;writing-mode:${textEditor.writingMode === 'vertical' ? 'vertical-rl' : 'horizontal-tb'};text-orientation:${textEditor.writingMode === 'vertical' ? 'upright' : 'mixed'};`}
        value={textEditor.value}
        oninput={(event) => {
            if (textEditor) textEditor.value = (event.target as HTMLTextAreaElement).value
        }}
        onkeydown={onEditorKeydown}
        onblur={commitTextEdit}
        aria-label="编辑文字"
    ></textarea>
{/if}

{#if confirmOpen}
    <div
        class="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="未保存提示"
        tabindex="-1"
        onclick={dismissConfirm}
        onkeydown={(event) => {
            if (event.key === 'Escape') dismissConfirm()
        }}
    >
        <div
            class="w-[min(420px,92vw)] rounded-lg border border-white/10 bg-[#24242b] p-5 text-[#ececf2] shadow-2xl"
            onclick={stop}
            role="presentation"
        >
            <h2 class="text-sm font-semibold">工作还没有保存</h2>
            <p class="mt-2 text-xs text-white/55">保存当前分格并退出，还是放弃这次修改？</p>
            <div class="mt-5 flex justify-end gap-2">
                <button class="toolbar" onclick={dismissConfirm} disabled={busy}>取消</button>
                <button
                    class="toolbar danger"
                    onclick={() => {
                        dirty = false
                        void deleteStudioDraft(projectId, panel.id)
                        onclose()
                    }}
                    disabled={busy}
                >不保存退出</button>
                <button class="toolbar primary" onclick={() => apply(true)} disabled={busy}>
                    {busy ? '保存中…' : '保存并退出'}
                </button>
            </div>
        </div>
    </div>
{/if}

<style>
.studio-viewport {
    touch-action: none;
}
.crop-overlay {
    position: absolute;
    inset: 0;
    z-index: 2;
    width: 100%;
    height: 100%;
    pointer-events: none;
}
.studio-view-transform {
    display: flex;
    align-items: center;
    justify-content: center;
    transform-origin: center center;
}
:global(.studio-canvas-stage .canvas-container) {
    width: auto !important;
    height: auto !important;
    max-width: 100%;
    max-height: 70vh;
}
:global(.studio-canvas-stage canvas) {
    display: block;
    width: auto !important;
    height: auto !important;
    max-width: 100%;
    max-height: 70vh;
    object-fit: contain;
}

    .toolbar {

        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.06);
        color: #ececf2;
        padding: 5px 9px;
        font-size: 11px;
        cursor: pointer;
    }

    .toolbar.primary {
        background: #7c3aed;
        border-color: #7c3aed;
    }

    .toolbar.danger {
        color: #fca5a5;
    }

    .toolbar:disabled {
        opacity: 0.45;
        cursor: default;
    }

    .tool {
        display: flex;
        width: 36px;
        height: 36px;
        align-items: center;
        justify-content: center;
        border-radius: 6px;
        border: 1px solid transparent;
        color: #d8d8e2;
        font-size: 16px;
    }

    .tool:hover {
        background: rgba(255, 255, 255, 0.08);
    }

    .tool.active {
        background: #7c3aed;
        color: white;
    }

    .tool:disabled {
        opacity: 0.3;
    }

    .tool-label {
        font-size: 9px;
        color: rgba(255, 255, 255, 0.4);
    }

    .range {
        width: 44px;
        accent-color: #a78bfa;
    }

    .color {
        width: 32px;
        height: 26px;
        border: none;
        background: transparent;
    }

    .mini {
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 4px;
        padding: 3px 5px;
        font-size: 10px;
        color: #d8d8e2;
    }

    .mini:hover {
        background: rgba(255, 255, 255, 0.08);
    }

    .mini.active {
        background: #7c3aed;
        border-color: #7c3aed;
        color: white;
    }

    .drag-hint {
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(124, 58, 237, 0.18);
        padding: 4px 8px;
        color: #ddd6fe;
        font-size: 10px;
    }

    .drag-handle {
        color: rgba(255, 255, 255, 0.25);
        cursor: grab;
        font-size: 12px;
        margin-right: 2px;
    }

    .layer-row.drop-before::before,
    .layer-row.drop-after::after {
        content: '';
        position: absolute;
        left: var(--indent);
        right: 6px;
        height: 2px;
        border-radius: 2px;
        background: #a78bfa;
        box-shadow: 0 0 6px rgba(167, 139, 250, 0.65);
        pointer-events: none;
    }

    .layer-row.drop-before::before {
        top: -2px;
    }

    .layer-row.drop-after::after {
        bottom: -2px;
    }

    .layer-row.drop-inside {
        background: rgba(124, 58, 237, 0.28);
        outline: 1px solid #a78bfa;
    }

    .root-drop {
        margin: 6px 4px;
        border: 1px dashed rgba(255, 255, 255, 0.12);
        border-radius: 5px;
        padding: 7px 5px;
        color: rgba(255, 255, 255, 0.35);
        font-size: 10px;
        text-align: center;
    }

    .root-drop.active {
        border-color: #a78bfa;
        color: #ddd6fe;
        background: rgba(124, 58, 237, 0.16);
    }

    .layer-row {
        position: relative;
        display: flex;
        align-items: center;
        gap: 4px;
        border-radius: 4px;
        padding: 4px;
        cursor: pointer;
    }

    .layer-row:hover {
        background: rgba(255, 255, 255, 0.06);
    }

    .layer-row.active {
        background: rgba(124, 58, 237, 0.35);
    }

    .layer-row.locked {
        cursor: default;
        opacity: 0.6;
    }

    .eye {
        width: 18px;
        flex: 0 0 18px;
        color: rgba(255, 255, 255, 0.55);
        font-size: 10px;
    }

    .eye:hover {
        color: white;
    }

    .field {
        display: flex;
        flex-direction: column;
        gap: 3px;
        margin-bottom: 7px;
        font-size: 10px;
        color: rgba(255, 255, 255, 0.5);
    }

    .field textarea {
        width: 100%;
        resize: vertical;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 4px;
        background: rgba(255, 255, 255, 0.05);
        color: #ececf2;
        padding: 4px;
        font-size: 11px;
    }

    .field input[type='range'] {
        accent-color: #a78bfa;
    }

    .field select {
        width: 100%;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 5px;
        padding: 3px 5px;
        background: rgba(255, 255, 255, 0.05);
        color: #ececf2;
    }
</style>
