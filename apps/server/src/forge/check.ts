const baseUrl = (process.env.FORGE_API_URL ?? 'http://127.0.0.1:7860').replace(/\/+$/, '')
const auth = process.env.FORGE_API_AUTH

function headers(): Record<string, string> {
  if (!auth) return {}
  return { authorization: `Basic ${Buffer.from(auth).toString('base64')}` }
}

const controller = new AbortController()
const timer = setTimeout(() => controller.abort(), 15_000)
try {
  const response = await fetch(`${baseUrl}/openapi.json`, {
    headers: headers(),
    signal: controller.signal,
  })
  if (!response.ok) {
    console.error(`Forge OpenAPI returned ${response.status} at ${baseUrl}`)
    process.exitCode = 1
  } else {
    const document = (await response.json()) as { paths?: Record<string, unknown> }
    const paths = Object.keys(document.paths ?? {})
    if (!paths.includes('/sdapi/v1/img2img')) {
      console.error(
        `Forge is reachable at ${baseUrl}, but the API is disabled: /sdapi/v1/img2img is absent.`,
      )
      console.error('Start Forge with --api (and --listen if WSL must reach it).')
      process.exitCode = 1
    } else {
      console.log(`Forge API ready at ${baseUrl}`)
      console.log('Found POST /sdapi/v1/img2img')
    }
  }
} catch (error) {
  console.error(`Forge is not reachable at ${baseUrl}: ${String(error)}`)
  if (baseUrl.includes('127.0.0.1')) {
    console.error('If Forge runs on Windows and this runs in WSL, start Forge with --listen and use the Windows host IP.')
  }
  process.exitCode = 1
} finally {
  clearTimeout(timer)
}
