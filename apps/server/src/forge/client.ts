export type ForgeErrorCode =
  | 'FORGE_UNAVAILABLE'
  | 'FORGE_AUTH'
  | 'FORGE_FAILED'
  | 'FORGE_TIMEOUT'

export class ForgeError extends Error {
  constructor(
    readonly code: ForgeErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'ForgeError'
  }
}

export interface ForgePaintInput {
  image: string
  mask: string
  prompt: string
  negativePrompt?: string
  width: number
  height: number
  denoisingStrength: number
  steps?: number
  cfgScale?: number
  samplerName?: string
  maskBlur?: number
  inpaintingFill?: 0 | 1 | 2 | 3
  inpaintFullRes?: boolean
  inpaintFullResPadding?: number
  seed?: number
}

export interface ForgePaintResult {
  bytes: Uint8Array
  mime: string
}

export interface ForgeClientOptions {
  baseUrl?: string
  auth?: string
  timeoutMs?: number
  fetch?: typeof fetch
}

const DATA_URL = /^data:[^;]+;base64,/
const MAX_IMAGE_BYTES = 40 * 1024 * 1024

/** Forge expects raw base64, but accept a data URL defensively. */
function rawBase64(value: string): string {
  return value.replace(DATA_URL, '')
}

function decodeImage(value: string): { bytes: Uint8Array; mime: string } {
  const bytes = new Uint8Array(Buffer.from(rawBase64(value), 'base64'))
  if (bytes.byteLength === 0) throw new ForgeError('FORGE_FAILED', 'image response is empty')
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new ForgeError('FORGE_FAILED', 'image response is too large')
  }
  return { bytes, mime: mimeOf(bytes) }
}

function mimeOf(bytes: Uint8Array): string {
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png'
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  return 'image/png'
}

function authHeader(auth: string | undefined): Record<string, string> {
  if (!auth) return {}
  const encoded = Buffer.from(auth).toString('base64')
  return { authorization: `Basic ${encoded}` }
}

export async function forgePaint(
  input: ForgePaintInput,
  options: ForgeClientOptions = {},
): Promise<ForgePaintResult> {
  const baseUrl = (options.baseUrl ?? process.env.FORGE_API_URL ?? 'http://127.0.0.1:7860').replace(
    /\/+$/,
    '',
  )
  const timeoutMs = options.timeoutMs ?? Number(process.env.FORGE_TIMEOUT_MS ?? 600_000)
  const fetchImpl = options.fetch ?? fetch
  const body = {
    init_images: [rawBase64(input.image)],
    mask: rawBase64(input.mask),
    prompt: input.prompt,
    negative_prompt: input.negativePrompt ?? '',
    denoising_strength: input.denoisingStrength,
    steps: input.steps ?? 28,
    cfg_scale: input.cfgScale ?? 7,
    sampler_name: input.samplerName ?? 'Euler',
    mask_blur: input.maskBlur ?? 4,
    inpainting_fill: input.inpaintingFill ?? 1,
    inpaint_full_res: input.inpaintFullRes ?? true,
    inpaint_full_res_padding: input.inpaintFullResPadding ?? 32,
    inpainting_mask_invert: 0,
    width: input.width,
    height: input.height,
    batch_size: 1,
    n_iter: 1,
    save_images: false,
    send_images: true,
    include_init_images: false,
    ...(input.seed === undefined ? {} : { seed: input.seed }),
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let response: Response
  try {
    response = await fetchImpl(`${baseUrl}/sdapi/v1/img2img`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...authHeader(options.auth ?? process.env.FORGE_API_AUTH),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
  } catch (error) {
    if (controller.signal.aborted) {
      throw new ForgeError('FORGE_TIMEOUT', `Forge did not answer within ${timeoutMs} ms`)
    }
    throw new ForgeError('FORGE_UNAVAILABLE', `Forge is unreachable: ${String(error)}`)
  } finally {
    clearTimeout(timer)
  }

  if (response.status === 401 || response.status === 403) {
    throw new ForgeError('FORGE_AUTH', 'Forge rejected the API credentials', response.status)
  }
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500)
    throw new ForgeError(
      'FORGE_FAILED',
      `Forge returned ${response.status}${detail ? `: ${detail}` : ''}`,
      response.status,
    )
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new ForgeError('FORGE_FAILED', 'Forge returned invalid JSON')
  }
  if (
    typeof payload !== 'object' ||
    payload === null ||
    !Array.isArray((payload as { images?: unknown }).images) ||
    typeof (payload as { images: unknown[] }).images[0] !== 'string'
  ) {
    throw new ForgeError('FORGE_FAILED', 'Forge returned no image')
  }

  return decodeImage((payload as { images: string[] }).images[0]!)
}
