# @enslo/sd-metadata — usage patterns

Practical reference for reading AI-generated image metadata in this project.
Source of truth: `repos/sd-metadata/packages/core/` (vendored, read-only).

- Package: `@enslo/sd-metadata` v3.3.0 — MIT, **zero dependencies**, ESM only
- Runs in browsers and Node.js alike
- `packages/lite/` is vendored but **not used** in this project

## Public API

| Export | Kind | Use |
| --- | --- | --- |
| `parse` | async | **Preferred reader.** Reads metadata, then falls back to a Stealth PNGInfo scan |
| `read` | sync | Deprecated. Cheap synchronous read, no stealth scan |
| `stringify` | sync | Formats a `ParseResult` or metadata into A1111-style text |
| `formatRaw` | sync | Formats unrecognized raw metadata as text |
| `embed` / `write` | sync | Writing metadata back (not used yet) |
| `softwareLabels` | const | `software` id → human-readable label |
| `c2paVendorLabels` | const | C2PA vendor id → label |

Input is always `Uint8Array | ArrayBuffer`.

## Pattern: cheap read first, stealth as fallback

`parse()` decodes full pixel data when chunk metadata is missing, which is
expensive. In a UI that ingests many dropped files, try the sync read first and
only pay for the stealth scan when there is nothing to show:

```ts
import { parse, read } from '@enslo/sd-metadata';

async function readMetadata(file: File) {
  const bytes = await file.arrayBuffer(); // File → ArrayBuffer, once
  const quick = read(bytes);
  if (quick.status === 'success') return quick;

  // Nothing readable in the chunks — try recovering Stealth PNGInfo.
  const recovered = await parse(bytes);
  return recovered.status === 'success' ? recovered : quick;
}
```

## The five `ParseResult` statuses

`ParseResult` is a discriminated union. Always switch on `status` and never
touch `metadata` without narrowing first.

| `status` | Meaning | What this project does |
| --- | --- | --- |
| `success` | Generation metadata parsed | build a node; `metadata` + `raw` available |
| `c2pa` | Content Credentials only (ChatGPT/Gemini) — **no generation params** | node with a "provenance only" badge |
| `empty` | Valid image, no metadata at all | node with a "no metadata" badge; keep the image |
| `unrecognized` | Metadata present but no parser matched | show `formatRaw(result.raw)`, keep `raw` |
| `invalid` | Corrupt file **or unsupported container** | see trap below |

> **Trap:** `detectFormat()` only knows `png | jpeg | webp`, and `read()` returns
> `{ status: 'invalid', message: 'Unknown image format' }` for anything else.
> So **AVIF / HEIC / GIF land in `invalid`, not `unrecognized`.** Check
> `result.message === 'Unknown image format'` (or the file's MIME type) before
> telling the user their file is corrupted — it is most likely a container this
> library simply does not support.

## `GenerationMetadata` shape

Every variant extends `BaseMetadata`; narrow on `metadata.software`, which is
required on all of them.

```ts
interface BaseMetadata {
  prompt: string; // positive prompt, '' when absent
  negativePrompt: string;
  model?: { name?: string; hash?: string; vae?: string };
  sampling?: {
    sampler?: string;
    scheduler?: string;
    steps?: number;
    cfg?: number;
    seed?: number;
    clipSkip?: number;
    denoise?: number; // ComfyUI only
  };
  hires?: { scale?: number; upscaler?: string; steps?: number; denoise?: number };
  upscale?: { upscaler?: string; scale?: number };
  width: number; // 0 when unknown — see ReadOptions.strict
  height: number;
}
```

Discrimination rules:

- `'comfyui' | 'tensorart' | 'stability-matrix'` → `nodes` is **required** (`ComfyNodeGraph`)
- `'swarmui'` → `nodes` is **optional** (PNG only); always null-check
- `'novelai'` → adds `characterPrompts`, `useCoords`, `useOrder`
- everything else (`sd-webui`, `forge`, `forge-classic`, `forge-neo`, `reforge`,
  `easy-reforge`, `sd-next`, `invokeai`, `civitai`, `hf-space`, `easydiffusion`,
  `fooocus`, `ruined-fooocus`, `draw-things`) → plain `StandardMetadata`

The whole Forge family and SD.Next are already covered, so **we must not write
our own A1111 infotext parser or ComfyUI graph walker.**

### Gotchas

- **A1111 `Denoising strength` is not `sampling.denoise`.** For the WebUI family it
  is parsed into `hires.denoise`. `sampling.denoise` is ComfyUI-only.
- Keys are **renamed, not passed through**: `CFG scale` → `sampling.cfg`,
  `Clip skip` → `sampling.clipSkip`, `Hires upscale` → `hires.scale`, and the
  A1111 scheduler comes from the `Schedule type` key (not `Scheduler`).
- The ComfyUI **UI-format `workflow` chunk is not parsed** — it stays in
  `raw`. Read it from `raw` when the user needs to re-import into ComfyUI.
- `seed` is a `number` (parsed with `parseFloat`), so seeds above 2^53 silently
  lose precision. Do not use `seed` alone as an identity key for huge seeds.
- Tool-specific settings with no unified field survive **only in `raw`**
  (`png` chunks, or `jpeg`/`webp` segments). Read `raw` when exact original keys
  matter — for example when computing a "same params except seed" fingerprint.
- `width` / `height` are `0` when metadata omits `Size` and the header fallback
  is disabled.

## `ReadOptions`

```ts
read(bytes, {
  strict: true,                      // dimensions from metadata only (no header fallback)
  decodePixels: async (data, fmt) => // inject a WebP pixel decoder (Node.js only)
    null,                            //  browsers use WebCodecs/canvas automatically
});
```

- The stealth scan runs only for **PNG and WebP**, and only when chunk metadata
  produced nothing.
- PNG stealth pixels are decoded by the library itself; WebP needs a platform
  decoder (browsers provide one). In Node.js, supply `decodePixels` or the WebP
  stealth scan is skipped.

## Display

```ts
import { softwareLabels } from '@enslo/sd-metadata';
softwareLabels[metadata.software]; // 'Stable Diffusion WebUI', 'ComfyUI', 'Forge - Neo', ...
```

## Coverage (v3.3.0)

- Containers: **PNG** (tEXt / iTXt), **JPEG** (COM / Exif), **WebP** (Exif). No AVIF.
- Tools: NovelAI, ComfyUI, SwarmUI, TensorArt, Stability Matrix, InvokeAI, Forge,
  Forge Classic, Forge Neo, reForge, EasyReforge, SD WebUI, SD.Next, Civitai,
  HuggingFace Space, Easy Diffusion, Fooocus, Ruined Fooocus, Draw Things.

## Where to look when this file is not enough

| Question | File |
| --- | --- |
| Result and type shapes | `packages/core/src/types.ts` |
| Reader entry + status flow | `packages/core/src/api/read.ts`, `packages/core/src/api/parse.ts` |
| A1111-family field mapping | `packages/core/src/parsers/a1111.ts` |
| ComfyUI graph → fields | `packages/core/src/parsers/comfyui*.ts` |
| Tool detection order | `packages/core/src/parsers/detect.ts` |
| Format sniffing | `packages/core/src/utils/binary.ts` |
| Real-world inputs in tests | `packages/core/tests/`, `samples/` (repo root) |

## Do not

- Do not reimplement A1111 infotext parsing or ComfyUI graph traversal.
- Do not import from `repos/` — import `@enslo/sd-metadata` as a normal dependency.
- Do not edit files under `repos/`.
