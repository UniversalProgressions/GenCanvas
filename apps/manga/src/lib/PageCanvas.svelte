<script lang="ts">
    import { onMount } from 'svelte'
    import {
        Canvas,
        Circle,
        FabricImage,
        Group,
        Line,
        Polygon,
        Rect,
        type FabricObject,
        type TPointerEvent,
    } from 'fabric'
    import type { ApiClient } from '@gencanvas/web-common'
    import {
        panelHasCustomOutline,
        panelOutline,
        type MangaPage,
        type MangaPanel,
        type MangaPanelPoint,
    } from '@gencanvas/shared'
    import { renderPanelToCanvas } from './render-panel'
    import { clipLineToBounds, splitOutlineByLine } from './knife'
    import {
        insertVertex,
        isValidOutline,
        moveVertex,
        removeVertex,
        snapVertexPoint,
    } from './vertex-edit'

    let {
        page,
        api,
        selectedId,
        zoomMode,
        vertexMode = false,
        knifeMode = false,
        onselect,
        onopen,
        onchange,
        onpoints,
        onvertexcancel,
        onvertexerror,
        onknife,
        onknifecancel,
        onknifeerror,
        onfile,
    }: {
        page: MangaPage
        api: ApiClient
        selectedId?: string | undefined
        zoomMode: 'fit' | 'actual'
        vertexMode?: boolean
        knifeMode?: boolean
        onselect: (panelId: string) => void
        onopen: (panelId: string) => void
        onchange: (
            panelId: string,
            geometry: { x: number; y: number; width: number; height: number },
        ) => void
        onpoints: (panelId: string, points: MangaPanelPoint[] | undefined) => void
        onvertexcancel: () => void
        onvertexerror?: (message: string) => void
        onknife: (
            panelId: string,
            first: MangaPanelPoint[],
            second: MangaPanelPoint[],
        ) => void
        onknifecancel: () => void
        onknifeerror?: (message: string) => void
        onfile?: (panelId: string, file: File) => void
    } = $props()

    interface VertexDrag {
        panel: MangaPanel
        points: MangaPanelPoint[]
        startPoints: MangaPanelPoint[]
        index: number
        kind: 'vertex' | 'midpoint'
        edge: number
        inserted: boolean
        startPage: { x: number; y: number }
        moved: boolean
    }

    let canvasEl = $state<HTMLCanvasElement>()
    let container = $state<HTMLDivElement>()
    let fabric = $state<Canvas>()
    let renderToken = 0
    let renderReady = $state(false)
    let vertexDrag: VertexDrag | undefined
    let vertexSelected: number | null = null
    let vertexHandles: Circle[] = []
    let vertexMidHandles: { circle: Circle; edge: number }[] = []
    let vertexPreview: Polygon | undefined
    let vertexOverlayIndex = 0
    let knifeStart: MangaPanelPoint | undefined
    let knifeLast: MangaPanelPoint | undefined
    let knifeMoved = false
    let knifePreview: Line | undefined

    function pointInPanel(point: { x: number; y: number }, panel: MangaPanel): boolean {
        const outline = panelOutline(panel)
        let inside = false
        for (let index = 0, previous = outline.length - 1; index < outline.length; previous = index++) {
            const currentPoint = outline[index]!
            const previousPoint = outline[previous]!
            if (
                currentPoint.y > point.y !== previousPoint.y > point.y &&
                point.x <
                    ((previousPoint.x - currentPoint.x) * (point.y - currentPoint.y)) /
                        (previousPoint.y - currentPoint.y) +
                        currentPoint.x
            ) {
                inside = !inside
            }
        }
        return inside
    }

    function panelAt(point: { x: number; y: number }): MangaPanel | undefined {
        for (let index = page.panels.length - 1; index >= 0; index -= 1) {
            const panel = page.panels[index]!
            if (pointInPanel(point, panel)) return panel
        }
        return undefined
    }

    onMount(() => {
        if (!canvasEl) return
        const instance = new Canvas(canvasEl, {
            width: page.width,
            height: page.height,
            backgroundColor: page.background,
            selection: false,
            preserveObjectStacking: true,
        })
        const onDragOver = (event: DragEvent) => {
            if (!event.dataTransfer?.types.includes('Files')) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'copy'
        }
        const onDrop = (event: DragEvent) => {
            const file = event.dataTransfer?.files?.[0]
            if (!file || !onfile) return
            event.preventDefault()
            const point = instance.getScenePoint(event as unknown as PointerEvent)
            const panel = panelAt({ x: point.x, y: point.y })
            if (panel) onfile(panel.id, file)
        }
        const dropTarget = container ?? canvasEl.parentElement
        dropTarget?.addEventListener('dragover', onDragOver)
        dropTarget?.addEventListener('drop', onDrop)
        instance.on('mouse:dblclick', (event) => {
            if (vertexMode || knifeMode) return
            const target = event.target as FabricObject | undefined
            const id = target?.get('panelId') as string | undefined
            if (id) onopen(id)
        })
        instance.on('mouse:down', (event) => {
            if (knifeMode) {
                beginKnife(event.e)
                return
            }
            if (!vertexMode) return
            const target = event.target as FabricObject | undefined
            const role = target?.get('vertexRole') as string | undefined
            const panel = target
                ? page.panels.find((entry) => entry.id === target.get('vertexPanelId'))
                : undefined
            if (!target || !panel) {
                selectVertex(null)
                return
            }
            if (role === 'vertex') {
                beginVertexDrag(panel, event.e, target.get('vertexIndex') as number)
            } else if (role === 'midpoint') {
                beginMidpointDrag(panel, event.e, target.get('vertexEdge') as number)
            } else {
                selectVertex(null)
            }
        })
        instance.on('mouse:move', (event) => {
            if (knifeMode) moveKnife(event.e)
            else moveVertexDrag(event.e)
        })
        instance.on('mouse:up', (event) => {
            if (knifeMode) finishKnifeDrag(event.e)
            else finishVertexDrag()
        })
        fabric = instance
        const onResize = () => {
            void render(page, selectedId, zoomMode, vertexMode, knifeMode)
        }
        window.addEventListener('resize', onResize)
        return () => {
            window.removeEventListener('resize', onResize)
            dropTarget?.removeEventListener('dragover', onDragOver)
            dropTarget?.removeEventListener('drop', onDrop)
            instance.dispose()
        }
    })

    $effect(() => {
        const current = page
        const selected = selectedId
        const mode = zoomMode
        const vertex = vertexMode
        const knife = knifeMode
        if (!fabric) return
        void render(current, selected, mode, vertex, knife)
    })

    $effect(() => {
        if (!vertexMode && !knifeMode) return
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.metaKey || event.ctrlKey || event.altKey) return
            const target = event.target as HTMLElement | null
            if (
                target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT')
            ) {
                return
            }
            if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                if (knifeMode) {
                    clearKnifeState()
                    onknifecancel()
                } else if (vertexDrag) {
                    cancelVertexDrag()
                } else {
                    onvertexcancel()
                }
            } else if (
                vertexMode &&
                (event.key === 'Delete' || event.key === 'Backspace')
            ) {
                if (deleteSelectedVertex()) {
                    event.preventDefault()
                    event.stopPropagation()
                }
            }
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
    })

    async function render(
        current: MangaPage,
        selected: string | undefined,
        mode: 'fit' | 'actual',
        vertex: boolean,
        knife: boolean,
    ): Promise<void> {
        if (!fabric) return
        const token = ++renderToken
        renderReady = false
        fabric.clear()
        vertexDrag = undefined
        vertexSelected = null
        vertexHandles = []
        vertexMidHandles = []
        vertexPreview = undefined
        knifeStart = undefined
        knifeLast = undefined
        knifeMoved = false
        knifePreview = undefined
        fabric.backgroundColor = current.background
        const box = container?.getBoundingClientRect()
        const viewportHeight = typeof window === 'undefined' ? 600 : window.innerHeight * 0.65
        const availableWidth = Math.max(240, (box?.width ?? 800) - 48)
        const availableHeight = Math.max(
            240,
            Math.min(box?.height ?? viewportHeight, viewportHeight) - 48,
        )
        const scale =
            mode === 'actual'
                ? 1
                : Math.min(availableWidth / current.width, availableHeight / current.height, 1)
        fabric.setDimensions({
            width: Math.round(current.width * scale),
            height: Math.round(current.height * scale),
        })
        fabric.setZoom(scale)
        const groups: Group[] = []
        for (const panel of current.panels) {
            const editing = (vertex || knife) && panel.id === selected
            const group = await makePanel(panel, panel.id === selected, editing, knife)
            if (token !== renderToken) return
            if (group) {
                groups.push(group)
                fabric.add(group)
            }
        }
        if (selected) {
            const active = groups.find((group) => group.get('panelId') === selected)
            if (active) {
                fabric.setActiveObject(active)
                // Selected controls must be above an overlapping sibling, otherwise its top
                // handle hit-tests the other panel and the resize silently does nothing.
                fabric.bringObjectToFront(active)
            }
        }
        if (vertex && selected) {
            const target = current.panels.find((panel) => panel.id === selected)
            if (target) buildVertexOverlay(target, panelOutline(target))
        }
        fabric.requestRenderAll()
        renderReady = true
    }

    function panelBorder(panel: MangaPanel, selected: boolean): Rect | Polygon {
        const color = selected ? '#7c3aed' : '#1c1b22'
        const strokeWidth = selected ? 6 : 4
        if (!panelHasCustomOutline(panel)) {
            return new Rect({
                left: 0,
                top: 0,
                originX: 'left',
                originY: 'top',
                width: panel.width,
                height: panel.height,
                fill: 'transparent',
                stroke: color,
                strokeWidth,
                selectable: false,
                evented: false,
            })
        }
        const points = panelOutline(panel)
        const left = Math.min(...points.map((point) => point.x))
        const top = Math.min(...points.map((point) => point.y))
        return new Polygon(points, {
            left,
            top,
            originX: 'left',
            originY: 'top',
            fill: 'transparent',
            stroke: color,
            strokeWidth,
            objectCaching: false,
            selectable: false,
            evented: false,
        })
    }

    /** Clip the panel raster (and its border) to the hand-authored outline. */
    function applyPanelClip(image: FabricImage, panel: MangaPanel): void {
        if (!panelHasCustomOutline(panel)) return
        const points = panelOutline(panel)
        image.clipPath = new Polygon(points, {
            left: Math.min(...points.map((point) => point.x)),
            top: Math.min(...points.map((point) => point.y)),
            originX: 'left',
            originY: 'top',
            absolutePositioned: true,
            selectable: false,
            evented: false,
        })
    }

    async function makePanel(
        panel: MangaPanel,
        selected: boolean,
        editing: boolean,
        lockPanels: boolean,
    ): Promise<Group | undefined> {
        // Keep the raster at logical panel pixels so Fabric's group bounds match the panel box.
        // Rendering it at DPR and compensating with scaleX made the group wider than its content.
        const scale = 1
        const panelCanvas = await renderPanelToCanvas(panel, { assetUrl: api.assetUrl, scale })
        const image = await FabricImage.fromURL(panelCanvas.toDataURL(), {
            crossOrigin: 'anonymous',
        })
        image.set({
            left: 0,
            top: 0,
            originX: 'left',
            originY: 'top',
            scaleX: 1 / scale,
            scaleY: 1 / scale,
            selectable: false,
            evented: false,
        })
        applyPanelClip(image, panel)
        const border = panelBorder(panel, selected)
        const hitArea = panelHasCustomOutline(panel)
            ? new Polygon(panelOutline(panel), {
                  left: Math.min(...panelOutline(panel).map((point) => point.x)),
                  top: Math.min(...panelOutline(panel).map((point) => point.y)),
                  originX: 'left',
                  originY: 'top',
                  fill: 'rgba(0, 0, 0, 0.004)',
                  strokeWidth: 0,
                  selectable: false,
                  evented: false,
                  objectCaching: false,
              })
            : undefined
        const group = new Group(hitArea ? [hitArea, image, border] : [image, border], {
            originX: 'left',
            originY: 'top',
            subTargetCheck: false,
            selectable: !lockPanels,
            evented: !lockPanels,
            hasControls: !editing,
            hasBorders: !editing,
            lockMovementX: editing,
            lockMovementY: editing,
            hoverCursor: editing ? 'default' : 'move',
            perPixelTargetFind: panelHasCustomOutline(panel),
            lockRotation: true,
        })
        group.set({
            left: panel.x,
            top: panel.y,
            originX: 'left',
            originY: 'top',
        })
        group.set('panelId', panel.id)
        group.set('panelSize', { width: panel.width, height: panel.height })
        group.setCoords()
        group.on('mousedown', () => {
            if (!lockPanels) onselect(panel.id)
        })
        group.on('modified', () => {
            if (editing) return
            const size = group.get('panelSize') as
                | { width: number; height: number }
                | undefined
            const width = Math.max(
                40,
                Math.round((size?.width ?? panel.width) * (group.scaleX ?? 1)),
            )
            const height = Math.max(
                40,
                Math.round((size?.height ?? panel.height) * (group.scaleY ?? 1)),
            )
            group.set({ scaleX: 1, scaleY: 1, width, height, panelSize: { width, height } })
            onchange(panel.id, {
                x: Math.round(group.left ?? panel.x),
                y: Math.round(group.top ?? panel.y),
                width,
                height,
            })
        })
        return group
    }

    function clearVertexOverlay(): void {
        for (const handle of vertexHandles) fabric?.remove(handle)
        for (const { circle } of vertexMidHandles) fabric?.remove(circle)
        if (vertexPreview) fabric?.remove(vertexPreview)
        vertexHandles = []
        vertexMidHandles = []
        vertexPreview = undefined
    }

    function buildVertexOverlay(panel: MangaPanel, points: MangaPanelPoint[]): void {
        if (!fabric) return
        if (vertexSelected !== null && vertexSelected >= points.length) vertexSelected = null
        clearVertexOverlay()
        const zoom = fabric.getZoom() || 1
        vertexOverlayIndex = fabric.getObjects().length
        drawVertexPreview(panel, points)
        const radius = 8 / zoom
        for (const [index, point] of points.entries()) {
            const handle = new Circle({
                left: panel.x + point.x,
                top: panel.y + point.y,
                originX: 'center',
                originY: 'center',
                radius,
                fill: index === vertexSelected ? '#ef4444' : '#f59e0b',
                stroke: '#ffffff',
                strokeWidth: 2 / zoom,
                selectable: false,
                evented: true,
                hasControls: false,
                hasBorders: false,
                hoverCursor: 'grab',
                objectCaching: false,
            })
            handle.set('vertexRole', 'vertex')
            handle.set('vertexIndex', index)
            handle.set('vertexPanelId', panel.id)
            fabric.add(handle)
            vertexHandles.push(handle)
        }
        const midRadius = 5 / zoom
        for (let edge = 0; edge < points.length; edge += 1) {
            const first = points[edge]!
            const second = points[(edge + 1) % points.length]!
            const circle = new Circle({
                left: panel.x + (first.x + second.x) / 2,
                top: panel.y + (first.y + second.y) / 2,
                originX: 'center',
                originY: 'center',
                radius: midRadius,
                fill: '#38bdf8',
                opacity: 0.75,
                stroke: '#ffffff',
                strokeWidth: 1.5 / zoom,
                selectable: false,
                evented: true,
                hasControls: false,
                hasBorders: false,
                hoverCursor: 'copy',
                objectCaching: false,
            })
            circle.set('vertexRole', 'midpoint')
            circle.set('vertexEdge', edge)
            circle.set('vertexPanelId', panel.id)
            fabric.add(circle)
            vertexMidHandles.push({ circle, edge })
        }
        fabric.requestRenderAll()
    }

    function drawVertexPreview(panel: MangaPanel, points: MangaPanelPoint[]): void {
        if (!fabric) return
        if (vertexPreview) fabric.remove(vertexPreview)
        const zoom = fabric.getZoom() || 1
        const absolute = points.map((point) => ({
            x: panel.x + point.x,
            y: panel.y + point.y,
        }))
        const preview = new Polygon(absolute, {
            left: Math.min(...absolute.map((point) => point.x)),
            top: Math.min(...absolute.map((point) => point.y)),
            originX: 'left',
            originY: 'top',
            fill: 'transparent',
            stroke: '#f59e0b',
            strokeWidth: 2 / zoom,
            strokeDashArray: [6 / zoom, 4 / zoom],
            selectable: false,
            evented: false,
            objectCaching: false,
        })
        fabric.insertAt(vertexOverlayIndex, preview)
        vertexPreview = preview
    }

    function updateVertexOverlay(panel: MangaPanel, points: MangaPanelPoint[]): void {
        for (const [index, handle] of vertexHandles.entries()) {
            const point = points[index]
            if (!point) continue
            handle.set({
                left: panel.x + point.x,
                top: panel.y + point.y,
                fill: index === vertexSelected ? '#ef4444' : '#f59e0b',
            })
        }
        for (const { circle, edge } of vertexMidHandles) {
            const first = points[edge]
            const second = points[(edge + 1) % points.length]
            if (!first || !second) continue
            circle.set({
                left: panel.x + (first.x + second.x) / 2,
                top: panel.y + (first.y + second.y) / 2,
            })
        }
        drawVertexPreview(panel, points)
        fabric?.requestRenderAll()
    }

    function selectVertex(index: number | null): void {
        vertexSelected = index
        for (const [current, handle] of vertexHandles.entries()) {
            handle.set({ fill: current === vertexSelected ? '#ef4444' : '#f59e0b' })
        }
        fabric?.requestRenderAll()
    }

    function beginVertexDrag(panel: MangaPanel, event: TPointerEvent, index: number): void {
        if (!fabric) return
        const points = panelOutline(panel)
        const pointer = fabric.getScenePoint(event)
        vertexDrag = {
            panel,
            points,
            startPoints: points.map((point) => ({ x: point.x, y: point.y })),
            index,
            kind: 'vertex',
            edge: -1,
            inserted: true,
            startPage: { x: pointer.x, y: pointer.y },
            moved: false,
        }
        selectVertex(index)
    }

    function beginMidpointDrag(panel: MangaPanel, event: TPointerEvent, edge: number): void {
        if (!fabric) return
        const points = panelOutline(panel)
        const pointer = fabric.getScenePoint(event)
        vertexDrag = {
            panel,
            points,
            startPoints: points.map((point) => ({ x: point.x, y: point.y })),
            index: edge + 1,
            kind: 'midpoint',
            edge,
            inserted: false,
            startPage: { x: pointer.x, y: pointer.y },
            moved: false,
        }
        selectVertex(null)
    }

    function moveVertexDrag(event: TPointerEvent): void {
        if (!vertexDrag || !fabric) return
        const pointer = fabric.getScenePoint(event)
        const zoom = fabric.getZoom() || 1
        if (!vertexDrag.inserted) {
            if (
                Math.hypot(
                    pointer.x - vertexDrag.startPage.x,
                    pointer.y - vertexDrag.startPage.y,
                ) <
                2 / zoom
            ) {
                return
            }
            const inserted = insertVertex(vertexDrag.points, vertexDrag.edge)
            vertexDrag.points = inserted.points
            vertexDrag.index = inserted.index
            vertexDrag.inserted = true
            selectVertex(inserted.index)
            buildVertexOverlay(vertexDrag.panel, vertexDrag.points)
        }
        const raw = {
            x: pointer.x - vertexDrag.panel.x,
            y: pointer.y - vertexDrag.panel.y,
        }
        const snapped = snapVertexPoint(raw, {
            panel: vertexDrag.panel,
            page,
            zoom,
        })
        const candidate = moveVertex(vertexDrag.points, vertexDrag.index, snapped)
        if (!isValidOutline(candidate)) return
        vertexDrag.points = candidate
        vertexDrag.moved = true
        updateVertexOverlay(vertexDrag.panel, candidate)
    }

    function finishVertexDrag(): void {
        if (!vertexDrag) return
        const drag = vertexDrag
        vertexDrag = undefined
        if (drag.moved) {
            onpoints(drag.panel.id, drag.points)
        } else if (drag.kind === 'midpoint' && drag.inserted) {
            vertexSelected = null
            buildVertexOverlay(drag.panel, drag.startPoints)
        }
    }

    function cancelVertexDrag(): void {
        if (!vertexDrag) return
        const drag = vertexDrag
        vertexDrag = undefined
        vertexSelected = null
        buildVertexOverlay(drag.panel, drag.startPoints)
    }

    function deleteSelectedVertex(): boolean {
        if (vertexDrag || vertexSelected === null) return false
        const panel = page.panels.find((entry) => entry.id === selectedId)
        if (!panel) return false
        const points = panelOutline(panel)
        if (vertexSelected >= points.length) return false
        const next = removeVertex(points, vertexSelected)
        if (!next) {
            onvertexerror?.('至少保留 3 个顶点，且轮廓不能自相交。')
            return true
        }
        vertexSelected = null
        onpoints(panel.id, next)
        return true
    }

    function beginKnife(event: TPointerEvent): void {
        if (!fabric) return
        const pointer = fabric.getScenePoint(event)
        clearKnifeState()
        knifeStart = { x: pointer.x, y: pointer.y }
        knifeLast = { x: pointer.x, y: pointer.y }
        knifeMoved = false
    }

    function moveKnife(event: TPointerEvent): void {
        if (!fabric || !knifeStart) return
        const pointer = fabric.getScenePoint(event)
        const zoom = fabric.getZoom() || 1
        if (
            Math.hypot(pointer.x - knifeStart.x, pointer.y - knifeStart.y) <
            2 / zoom
        ) {
            return
        }
        const panel = page.panels.find((entry) => entry.id === selectedId)
        if (!panel) return
        knifeMoved = true
        knifeLast = { x: pointer.x, y: pointer.y }
        drawKnifePreview(panel, knifeStart, knifeLast)
    }

    function finishKnifeDrag(event: TPointerEvent): void {
        if (!fabric || !knifeStart || !knifeLast) {
            clearKnifeState()
            return
        }
        const pointer = fabric.getScenePoint(event)
        knifeLast = { x: pointer.x, y: pointer.y }
        const panel = page.panels.find((entry) => entry.id === selectedId)
        const zoom = fabric.getZoom() || 1
        const moved =
            knifeMoved &&
            Math.hypot(knifeLast.x - knifeStart.x, knifeLast.y - knifeStart.y) >= 2 / zoom
        if (!panel || !moved) {
            clearKnifeState()
            return
        }
        const localLine = {
            start: { x: knifeStart.x - panel.x, y: knifeStart.y - panel.y },
            end: { x: knifeLast.x - panel.x, y: knifeLast.y - panel.y },
        }
        const result = splitOutlineByLine(panelOutline(panel), localLine)
        clearKnifeState()
        if (!result.ok) {
            onknifeerror?.(result.message)
            return
        }
        onknife(panel.id, result.first, result.second)
    }

    function drawKnifePreview(
        panel: MangaPanel,
        start: MangaPanelPoint,
        end: MangaPanelPoint,
    ): void {
        if (!fabric) return
        clearKnifeLine()
        const clipped = clipLineToBounds(
            {
                start: { x: start.x - panel.x, y: start.y - panel.y },
                end: { x: end.x - panel.x, y: end.y - panel.y },
            },
            panel.width,
            panel.height,
        )
        if (!clipped) return
        const zoom = fabric.getZoom() || 1
        const preview = new Line(
            [
                panel.x + clipped.start.x,
                panel.y + clipped.start.y,
                panel.x + clipped.end.x,
                panel.y + clipped.end.y,
            ],
            {
                stroke: '#ef4444',
                strokeWidth: 2 / zoom,
                strokeDashArray: [8 / zoom, 5 / zoom],
                selectable: false,
                evented: false,
                objectCaching: false,
            },
        )
        fabric.add(preview)
        knifePreview = preview
        fabric.requestRenderAll()
    }

    function clearKnifeLine(): void {
        if (knifePreview) fabric?.remove(knifePreview)
        knifePreview = undefined
    }

    function clearKnifeState(): void {
        clearKnifeLine()
        knifeStart = undefined
        knifeLast = undefined
        knifeMoved = false
    }
</script>

<div
    bind:this={container}
    class="flex items-center justify-center overflow-auto bg-[#e9e9ef] p-6"
    data-render-ready={renderReady}
    data-page-id={page.id}
>
    <canvas
        bind:this={canvasEl}
        class={zoomMode === 'actual'
            ? 'rounded-sm shadow-lg'
            : 'max-h-[70vh] max-w-full rounded-sm shadow-lg'}
    ></canvas>
</div>
