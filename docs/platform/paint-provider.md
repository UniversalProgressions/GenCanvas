# Paint providers

**Status: interface introduced 2026-12-06; Forge Classic is the only implementation. AI multi-backend and
ComfyUI support are deferred (2026-12-06) — they are not planned work unless the user asks.**

Manga model paint does not call Forge directly from the route or the browser. The server has a
small provider boundary:

```text
Manga route
  -> PaintProvider.paint(PaintRequest)
       -> ForgePaintProvider -> Forge Classic /sdapi/v1/img2img
```

## Interface

`apps/server/src/paint/provider.ts`:

```ts
interface PaintProvider {
  readonly name: string
  paint(input: PaintRequest): Promise<PaintResult>
}
```

`PaintRequest` is the existing Forge-compatible paint input (image, mask, prompt, negative prompt,
width/height, denoising, steps, CFG, sampler, mask options). `PaintResult` is raw image bytes plus a
MIME type.

## Configuration

```dotenv
PAINT_PROVIDER=forge
FORGE_API_URL=http://127.0.0.1:7860
FORGE_API_AUTH=
FORGE_TIMEOUT_MS=600000
```

An unknown `PAINT_PROVIDER` fails with a typed provider error; it does not silently fall back.

## Adding a provider (deferred)

Do not implement another provider just because the interface exists. The boundary is kept to
isolate Forge, not as an invitation to expand the AI surface. Revisit only when the user explicitly
asks for another backend.

1. Implement `PaintProvider`.
2. Map its request/response into `PaintRequest` / `PaintResult`.
3. Return a typed error with a user-safe message.
4. Add a mock-server test for request shape and result handling.
5. Keep provider-specific model IDs and auth out of the Manga document.

The Manga document stores only the returned asset hash and layer metadata; it does not store the
provider name or Forge parameters. A future provider switch therefore does not change the document
format.
