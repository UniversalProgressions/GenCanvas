<script lang="ts">
    import { onMount } from 'svelte'
    import {
        Canvas,
        FabricImage,
        Group,
        Path,
        Rect,
        Textbox,
        type FabricObject,
    } from 'fabric'
    import type { ApiClient } from '@sdtoolbox/web-common'
    import {
        type MangaPage,
        type MangaPanel,
        type MangaPanelLayer,
    } from '@sdtoolbox/shared'

    let {
        page,
        api,
        selectedId,
        onselect,
        onopen,
        onchange,
    }: {
        page: MangaPage
        api: ApiClient
        selectedId?: string | undefined
        onselect: (panelId: string) => void
        onopen: (panelId: string) => void
        onchange: (
            panelId: string,
            geometry: { x: number; y: number; width: number; height: number },
        ) => void
    } = $props()

    let canvasEl = $state<HTMLCanvasElement>()
    let container = $state<HTMLDivElement>()
    let fabric = $state<Canvas>()
    let renderToken = 0

    onMount(() => {
        if (!canvasEl) return
        const instance = new Canvas(canvasEl, {
            width: page.width,
            height: page.height,
            backgroundColor: page.background,
            selection: false,
            preserveObjectStacking: true,
        })
        instance.on('mouse:dblclick', (event) => {
            const target = event.target as FabricObject | undefined
            const id = target?.get('panelId') as string | undefined
            if (id) onopen(id)
        })
        fabric = instance
        const onResize = () => {
            void render(page, selectedId)
        }
        window.addEventListener('resize', onResize)
        return () => {
            window.removeEventListener('resize', onResize)
            instance.dispose()
        }
    })

    $effect(() => {
        const current = page
        const selected = selectedId
        if (!fabric) return
        void render(current, selected)
    })

    async function render(current: MangaPage, selected: string | undefined): Promise<void> {
        if (!fabric) return
        const token = ++renderToken
        fabric.clear()
        fabric.backgroundColor = current.background
        const box = container?.getBoundingClientRect()
        const viewportHeight = typeof window === 'undefined' ? 600 : window.innerHeight * 0.65
        const availableWidth = Math.max(240, (box?.width ?? 800) - 48)
        const availableHeight = Math.max(
            240,
            Math.min(box?.height ?? viewportHeight, viewportHeight) - 48,
        )
        const scale = Math.min(availableWidth / current.width, availableHeight / current.height, 1)
        fabric.setDimensions({
            width: Math.round(current.width * scale),
            height: Math.round(current.height * scale),
        })
        fabric.setZoom(scale)
        const groups: Group[] = []
        for (const panel of current.panels) {
            const group = await makePanel(panel, panel.id === selected)
            if (token !== renderToken) return
            if (group) {
                groups.push(group)
                fabric.add(group)
            }
        }
        if (selected) {
            const active = groups.find((group) => group.get('panelId') === selected)
            if (active) fabric.setActiveObject(active)
        }
        fabric.requestRenderAll()
    }

    async function makePanel(panel: MangaPanel, selected: boolean): Promise<Group | undefined> {
        const objects: FabricObject[] = []
        const background = new Rect({
            left: 0,
            top: 0,
            width: panel.width,
            height: panel.height,
            fill: '#ffffff',
            selectable: false,
            evented: false,
        })
        objects.push(background)

        if (panel.imageHash) {
            try {
                const image = await FabricImage.fromURL(api.assetUrl(panel.imageHash), {
                    crossOrigin: 'anonymous',
                })
                const scale =
                    Math.max(panel.width / image.width, panel.height / image.height) *
                    panel.imageScale
                image.set({
                    left: panel.width / 2 + panel.imageX,
                    top: panel.height / 2 + panel.imageY,
                    originX: 'center',
                    originY: 'center',
                    scaleX: scale,
                    scaleY: scale,
                    selectable: false,
                    evented: false,
                })
                objects.push(image)
            } catch {
                // A missing blob renders as an empty panel, like the editor.
            }
        }

        objects.push(...(await makeLayerTree(panel.layers ?? [], null, panel)))

        objects.push(
            new Rect({
                left: 0,
                top: 0,
                width: panel.width,
                height: panel.height,
                fill: 'transparent',
                stroke: selected ? '#7c3aed' : '#1c1b22',
                strokeWidth: selected ? 6 : 4,
                selectable: false,
                evented: false,
            }),
        )

        const group = new Group(objects, {
            left: panel.x,
            top: panel.y,
            originX: 'left',
            originY: 'top',
            subTargetCheck: false,
            hasControls: true,
            hasBorders: true,
            lockRotation: true,
        })
        group.set('panelId', panel.id)
        group.clipPath = new Rect({
            left: 0,
            top: 0,
            width: panel.width,
            height: panel.height,
            absolutePositioned: false,
        })
        group.on('mousedown', () => onselect(panel.id))
        group.on('modified', () => {
            const width = Math.max(40, Math.round((group.width ?? panel.width) * (group.scaleX ?? 1)))
            const height = Math.max(
                40,
                Math.round((group.height ?? panel.height) * (group.scaleY ?? 1)),
            )
            group.set({ scaleX: 1, scaleY: 1, width, height })
            onchange(panel.id, {
                x: Math.round(group.left ?? panel.x),
                y: Math.round(group.top ?? panel.y),
                width,
                height,
            })
        })
        return group
    }

    async function applyTextMask(
        object: FabricObject,
        layer: MangaPanelLayer,
        panel: MangaPanel,
    ): Promise<void> {
        if (!layer.maskHash) return
        try {
            let mask: FabricImage
            if ((layer.maskFeather ?? 0) > 0) {
                const source = await FabricImage.fromURL(api.assetUrl(layer.maskHash), {
                    crossOrigin: 'anonymous',
                })
                const canvas = document.createElement('canvas')
                canvas.width = Math.max(1, Math.round(layer.width))
                canvas.height = Math.max(1, Math.round(layer.height))
                const context = canvas.getContext('2d')
                if (context) {
                    context.filter = `blur(${layer.maskFeather}px)`
                    context.drawImage(source.getElement() as CanvasImageSource, 0, 0, canvas.width, canvas.height)
                }
                mask = new FabricImage(canvas, {
                    originX: 'left',
                    originY: 'top',
                    absolutePositioned: true,
                    selectable: false,
                    evented: false,
                })
                mask.set({ left: panel.x + layer.x, top: panel.y + layer.y })
            } else {
                mask = await FabricImage.fromURL(api.assetUrl(layer.maskHash), {
                    crossOrigin: 'anonymous',
                })
                mask.set({
                    left: panel.x + layer.x,
                    top: panel.y + layer.y,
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

    async function makeLayerTree(
        layers: MangaPanelLayer[],
        parentId: string | null,
        panel: MangaPanel,
    ): Promise<FabricObject[]> {
        const objects: FabricObject[] = []
        for (const layer of layers) {
            if ((layer.groupId ?? null) !== parentId || !layer.visible) continue
            if (layer.kind === 'group') {
                const children = await makeLayerTree(layers, layer.id, panel)
                if (children.length > 0) {
                    const group = new Group(children, {
                        left: 0,
                        top: 0,
                        originX: 'left',
                        originY: 'top',
                        opacity: layer.opacity,
                        globalCompositeOperation: layer.blendMode ?? 'source-over',
                        selectable: false,
                        evented: false,
                    })
                    await applyTextMask(group, layer, panel)
                    objects.push(group)
                }
            } else {
                const object = await makeLayer(layer, layers, panel)
                if (object) objects.push(object)
            }
        }
        return objects
    }

    async function makeLayer(
        layer: MangaPanelLayer,
        layers: MangaPanelLayer[],
        panel: MangaPanel,
    ): Promise<FabricObject | undefined> {
        if (layer.kind === 'paint' || layer.kind === 'model' || layer.kind === 'reference') {
            if (!layer.assetHash) return undefined
            try {
                if (layer.maskHash) {
                    const source = await FabricImage.fromURL(api.assetUrl(layer.assetHash), {
                        crossOrigin: 'anonymous',
                    })
                    const mask = await FabricImage.fromURL(api.assetUrl(layer.maskHash), {
                        crossOrigin: 'anonymous',
                    })
                    const canvas = document.createElement('canvas')
                    canvas.width = Math.max(1, Math.round(layer.width))
                    canvas.height = Math.max(1, Math.round(layer.height))
                    const context = canvas.getContext('2d')
                    if (context) {
                        context.drawImage(source.getElement() as CanvasImageSource, 0, 0, canvas.width, canvas.height)
                        context.globalCompositeOperation = 'destination-in'
                        if ((layer.maskFeather ?? 0) > 0) {
                            context.filter = `blur(${layer.maskFeather}px)`
                        }
                        context.drawImage(mask.getElement() as CanvasImageSource, 0, 0, canvas.width, canvas.height)
                        context.filter = 'none'
                        context.globalCompositeOperation = 'source-over'
                    }
                    const image = new FabricImage(canvas, {
                        left: layer.x,
                        top: layer.y,
                        opacity: layer.opacity,
                        globalCompositeOperation: layer.blendMode ?? 'source-over',
                        selectable: false,
                        evented: false,
                    })
                    return image
                }
                const image = await FabricImage.fromURL(api.assetUrl(layer.assetHash), {
                    crossOrigin: 'anonymous',
                })
                image.set({
                    left: layer.x,
                    top: layer.y,
                    opacity: layer.opacity,
                    globalCompositeOperation: layer.blendMode ?? 'source-over',
                    selectable: false,
                    evented: false,
                })
                image.scaleToWidth(layer.width)
                return image
            } catch {
                return undefined
            }
        }

        if (layer.kind === 'text') {
            const text = new Textbox(layer.text ?? '', {
                left: layer.x,
                top: layer.y,
                width: layer.width,
                fontFamily: layer.fontFamily ?? 'sans-serif',
                fontSize: layer.fontSize ?? 32,
                fontWeight: layer.fontWeight ?? 400,
                lineHeight: layer.lineHeight ?? 1.2,
                charSpacing: layer.letterSpacing ?? 0,
                fill: layer.color ?? '#111111',
                ...((layer.strokeWidth ?? 0) > 0
                    ? { stroke: layer.strokeColor ?? '#111111', strokeWidth: layer.strokeWidth as number }
                    : {}),
                textAlign: layer.align ?? 'left',
                opacity: layer.opacity,
                globalCompositeOperation: layer.blendMode ?? 'source-over',
                selectable: false,
                evented: false,
            })
            await applyTextMask(text, layer, panel)
            return text
        }

        if (layer.kind === 'bubble') {
            const box = new Rect({
                left: 0,
                top: 0,
                width: layer.width,
                height: layer.height,
                rx: layer.cornerRadius ?? 24,
                ry: layer.cornerRadius ?? 24,
                fill: layer.background ?? '#ffffff',
                stroke: layer.borderColor ?? '#111111',
                strokeWidth: layer.borderWidth ?? 2,
            })
            const text = new Textbox(layer.text ?? '', {
                left: 14,
                top: 12,
                width: Math.max(1, layer.width - 28),
                fontFamily: layer.fontFamily ?? 'sans-serif',
                fontSize: layer.fontSize ?? 28,
                fontWeight: layer.fontWeight ?? 400,
                lineHeight: layer.lineHeight ?? 1.2,
                charSpacing: layer.letterSpacing ?? 0,
                fill: layer.color ?? '#111111',
                ...((layer.strokeWidth ?? 0) > 0
                    ? { stroke: layer.strokeColor ?? '#111111', strokeWidth: layer.strokeWidth as number }
                    : {}),
                textAlign: 'center',
            })
            const tailX = layer.width * 0.3 + (layer.tailX ?? 0)
            const tailY = layer.height + (layer.tailY ?? 28)
            const tail = new Path(
                `M ${tailX} ${layer.height} L ${tailX + layer.width * 0.08} ${tailY} L ${tailX + layer.width * 0.18} ${layer.height} Z`,
                {
                    fill: layer.background ?? '#ffffff',
                    stroke: layer.borderColor ?? '#111111',
                    strokeWidth: layer.borderWidth ?? 2,
                },
            )
            const group = new Group([box, tail, text], {
                left: layer.x,
                top: layer.y,
                opacity: layer.opacity,
                globalCompositeOperation: layer.blendMode ?? 'source-over',
                selectable: false,
                evented: false,
            })
            await applyTextMask(group, layer, panel)
            return group
        }

        return undefined
    }
</script>

<div class="flex items-center justify-center overflow-auto bg-[#e9e9ef] p-6">
    <canvas
        bind:this={canvasEl}
        class="max-h-[70vh] max-w-full rounded-sm shadow-lg"
    ></canvas>
</div>
