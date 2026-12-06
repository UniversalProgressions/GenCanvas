<script lang="ts">
    import { onMount } from 'svelte'
    import { Canvas, FabricImage, Group, Rect, type FabricObject } from 'fabric'
    import type { ApiClient } from '@sdtoolbox/web-common'
    import type { MangaPage, MangaPanel } from '@sdtoolbox/shared'
    import { renderPanelToCanvas } from './render-panel'

    let {
        page,
        api,
        selectedId,
        zoomMode,
        onselect,
        onopen,
        onchange,
    }: {
        page: MangaPage
        api: ApiClient
        selectedId?: string | undefined
        zoomMode: 'fit' | 'actual'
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
            void render(page, selectedId, zoomMode)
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
        const mode = zoomMode
        if (!fabric) return
        void render(current, selected, mode)
    })

    async function render(
        current: MangaPage,
        selected: string | undefined,
        mode: 'fit' | 'actual',
    ): Promise<void> {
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
        const scale = Math.min(2, window.devicePixelRatio || 1)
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
        const border = new Rect({
            left: 0,
            top: 0,
            width: panel.width,
            height: panel.height,
            fill: 'transparent',
            stroke: selected ? '#7c3aed' : '#1c1b22',
            strokeWidth: selected ? 6 : 4,
            selectable: false,
            evented: false,
        })
        const group = new Group([image, border], {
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
</script>

<div class="flex items-center justify-center overflow-auto bg-[#e9e9ef] p-6">
    <canvas
        bind:this={canvasEl}
        class={zoomMode === 'actual'
            ? 'rounded-sm bg-white shadow-lg'
            : 'max-h-[70vh] max-w-full rounded-sm bg-white shadow-lg'}
    ></canvas>
</div>
