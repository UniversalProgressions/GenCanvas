/// <reference lib="webworker" />
import { PDFDocument } from 'pdf-lib'

interface PageInput {
    bytes: ArrayBuffer
    width: number
    height: number
}

interface RenderRequest {
    type: 'render'
    pages: PageInput[]
    scale: number
    bleed: number
    title: string
}

type Response =
    | { type: 'progress'; done: number; total: number }
    | { type: 'done'; bytes: ArrayBuffer }
    | { type: 'error'; message: string }

self.onmessage = async (event: MessageEvent<RenderRequest>) => {
    if (event.data.type !== 'render') return
    const { pages, scale, bleed, title } = event.data
    try {
        const pdf = await PDFDocument.create()
        pdf.setTitle(title)
        pdf.setCreator('SD Toolbox')
        const total = pages.length
        for (const [index, input] of pages.entries()) {
            const image = await pdf.embedPng(new Uint8Array(input.bytes))
            const width = input.width * scale
            const height = input.height * scale
            const page = pdf.addPage([width + bleed * 2, height + bleed * 2])
            page.drawImage(image, { x: bleed, y: bleed, width, height })
            self.postMessage({ type: 'progress', done: index + 1, total } satisfies Response)
        }
        const bytes = await pdf.save()
        const buffer = bytes.buffer as ArrayBuffer
        self.postMessage({ type: 'done', bytes: buffer } satisfies Response, [buffer])
    } catch (error) {
        self.postMessage({
            type: 'error',
            message: error instanceof Error ? error.message : String(error),
        } satisfies Response)
    }
}
