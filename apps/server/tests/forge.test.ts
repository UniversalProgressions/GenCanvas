import { expect, test } from 'bun:test'
import { forgeListLoras, forgeListModels, forgePaint } from '../src/forge/client'

const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

test('forgePaint sends checkpoint and LoRA selections', async () => {
    let body: Record<string, unknown> | undefined
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
        body = JSON.parse(String(init?.body)) as Record<string, unknown>
        return new Response(JSON.stringify({ images: [png] }), {
            headers: { 'content-type': 'application/json' },
        })
    }) as typeof fetch
    const result = await forgePaint(
        {
            image: png,
            mask: png,
            prompt: 'a panel',
            width: 512,
            height: 512,
            denoisingStrength: 0.5,
            modelCheckpoint: 'model.safetensors',
            loras: [{ name: 'style', weight: 0.75 }],
        },
        { baseUrl: 'http://forge.test', fetch: fetchImpl },
    )
    expect(result.mime).toBe('image/png')
    expect(body?.prompt).toBe('a panel <lora:style:0.75>')
    expect(body?.override_settings).toEqual({ sd_model_checkpoint: 'model.safetensors' })
})

test('forge model and LoRA lists are mapped', async () => {
    const fetchImpl = (async (url: string) => {
        if (String(url).endsWith('/sdapi/v1/sd-models')) {
            return new Response(
                JSON.stringify([{ title: 'Anime', model_name: 'anime.safetensors' }]),
            )
        }
        return new Response(
            JSON.stringify([{ name: 'style', alias: 'Style', path: 'style.safetensors' }]),
        )
    }) as typeof fetch
    const models = await forgeListModels({ baseUrl: 'http://forge.test', fetch: fetchImpl })
    const loras = await forgeListLoras({ baseUrl: 'http://forge.test', fetch: fetchImpl })
    expect(models).toEqual([{ title: 'Anime', modelName: 'anime.safetensors' }])
    expect(loras).toEqual([
        { name: 'style', alias: 'Style', path: 'style.safetensors' },
    ])
})
