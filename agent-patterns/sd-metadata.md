# @enslo/sd-metadata — usage patterns

Practical reference for reading AI-generated image metadata in this project.
Source of truth: `repos/sd-metadata/packages/core/` (vendored, read-only).

- Package: `@enslo/sd-metadata` v3.3.0 — MIT, **zero dependencies**, ESM only
- Runs in browsers and Node.js alike
- `packages/lite/` is vendored but **not used** in this project

> [!IMPORTANT]
> **The vendored source is `main`, which is AHEAD of the published npm release.**
> We depend on published **3.3.0**, which has no `parse()` and no `stealth` flag —
> those exist only on `main`. Before using anything below, confirm it exists in
> `node_modules/@enslo/sd-metadata/dist/index.d.ts`. Verify, don't assume.

## Public API

| Export | Kind | Use |
| --- | --- | --- |
| `read` | sync | **The only reader in 3.3.0.** Reads metadata from chunks |
| `parse` | async | ⚠️ **Unreleased** (`main` only). `read()` + Stealth PNGInfo pixel recovery |
| `stringify` | sync | Formats a `ParseResult` or metadata into A1111-style text |
| `formatRaw` | sync | Formats unrecognized raw metadata as text |
| `embed` / `write` | sync | Writing metadata back (not used yet) |
| `softwareLabels` | const | `software` id → human-readable label |
| `c2paVendorLabels` | const | C2PA vendor id → label |

Deprecated aliases still exported: `writeAsWebUI`, `formatAsWebUI`.

Input is always `Uint8Array | ArrayBuffer`.

## Where the metadata actually lives

| Tool family | Container | Location |
| --- | --- | --- |
| A1111 / Forge / reForge / SD.Next | PNG | **`iTXt`** chunk, keyword `parameters` |
| ComfyUI | PNG | **`tEXt`** chunks, keywords `prompt` (API graph) + `workflow` (UI graph) |
| A1111 family | JPEG / WebP | Exif `UserComment` (WebP: `EXIF` RIFF chunk) |

The PNG chunk type differs per tool — A1111 uses `iTXt`, ComfyUI uses `tEXt`.
When hand-parsing PNG chunks (e.g. in a test fixture), handle **both**.

## Pattern: read once, sniff the container yourself

`read()` reports every failure as either `invalid` or `unrecognized`, and
`invalid` is ambiguous — it means *both* "this PNG is corrupt" and "this is an
AVIF, which I cannot read". Sniff the magic bytes first so the UI can tell the
user which of the two it is:

```ts
import { read } from '@enslo/sd-metadata';

// See prompt-atlas/app/src/domain/metadata/parse.ts for the real implementation.
const result = read(await file.arrayBuffer());
switch (result.status) {
  case 'success':      /* metadata + raw */ break;
  case 'c2pa':         /* provenance only, NO generation params */ break;
  case 'empty':        /* valid image, nothing embedded */ break;
  case 'unrecognized': /* raw present, no parser matched */ break;
  case 'invalid':      /* corrupt, OR an unsupported container */ break;
}
```

When `main` is eventually released, the upgrade is: keep `read()` for the cheap
path and only `await parse()` when it returns something other than `success`,
so the expensive full-pixel stealth scan is paid for only when there is nothing
to show.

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

- **`sampling` itself is optional, and a parser can leave it out entirely.** The type declares
  `sampling?: SamplingSettings`, and the ComfyUI parser returns `undefined` for a workflow it cannot
  name a sampler in. Anything downstream that treats `params.sampling` as a section that exists will
  throw on real files — and the throw lands wherever it is read, which in this app was inside a
  component's render, taking the panel with it.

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
  strict: true, // dimensions from metadata only (no header fallback)
});
```

- `strict` is the **only** option in 3.3.0. `decodePixels` (for WebP stealth
  recovery outside browsers) arrives with the unreleased `parse()`.
- When `width`/`height` are `0` in the metadata and `strict` is false, the
  library falls back to reading the image header.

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

## Known gap: AVIF — deliberately deferred

**Do not add AVIF support without re-reading this.** The gap is real and known,
not an oversight.

AVIF is a primary format for this project's author (it is the smallest per image,
so a fixed budget buys more generations), and Forge Neo exports it natively. The
library cannot read it, so such files are reported as `unsupported` — which is
honest about what we read, but **it is not "no metadata"**.

The parameters are there, in the AVIF's `Exif` item as an Exif **UserComment**,
**UTF-16 encoded**, in exactly the same infotext format as the PNG/WebP samples.
`test-fixtures/unreadable/02216-378126113.avif` is a real Forge Neo 2.29 export
proving it: `strings -el <file>` prints the whole parameter line, including
`Version: neo-2.29`.

Two separate costs, and they are not equal:

1. **Container parsing** — walk the ISO BMFF boxes (`iinf`, `iloc`) to find the
   Exif item, parse the TIFF header, read tag `0x9286`, decode UTF-16. This part
   is bounded and well understood. Forge Neo writes one known shape.
2. **Reusing a text parser** — the extracted text still needs an A1111 infotext
   parser, and the library does not export one. Options are to write our own
   (which this project deliberately avoids) or to wrap the Exif bytes in a
   minimal JPEG and hand that to `read()`. Neither is free.
3. **ComfyUI's plugin sprawl** — the real blocker, and it is measurable. ComfyUI
   does not export AVIF natively; several community plugins do, and each may place
   metadata differently. This is not a fear, it is the current situation in a
   format the library *already fully supports*. Of the ComfyUI WebP samples in
   `repos/sd-metadata/samples/webp/`, five writers use **four** different
   conventions for the same node graph:

   | Writer | Where the graph lives |
   | --- | --- |
   | `SaveAnimatedWEBP` (built-in) | `Exif Make` + `Exif Model` |
   | `save-image-extended` | `Exif ImageDescription` + `Exif Make` |
   | `saveimage-plus` | `Exif UserComment` |
   | `comfy-image-saver` | **nowhere** — the WebP holds only the A1111 line |
   | `saveimagewithmetadata` | **nowhere** — the WebP holds only the A1111 line |

   AVIF sits downstream of a plugin ecosystem that has not converged on one
   convention for formats it already writes.

When this becomes a priority, the sensible order is: Forge Neo's shape first
(one known case, covers the author's main WebUI workflow, and there is already a
fixture), then ComfyUI plugins one at a time as samples arrive. WebP is the
interim format in the meantime, and it is already well covered.

### WebP as the interim format — one caveat

WebP is not the thing that loses data; the writer is. Two consequences for this
project:

- **Forge Neo → WebP is safe.** Native export, full parameter set, real seeds.
  Verified on the author's own data: `test-fixtures/batches/forge-hires-batch4/`
  is four WebPs written by Forge Neo 2.29 and they group into exactly one node.
- **ComfyUI → WebP depends on the save node.** `saveimage-plus`,
  `save-image-extended` and the built-in `SaveAnimatedWEBP` embed the node graph
  in WebP and survive intact. `comfy-image-saver` and `saveimagewithmetadata`
  embed **only** an A1111 `parameters` line, so the graph is absent, `software`
  is detected as `sd-webui`, and the seed falls back to whatever that line says —
  which in the sampled files is a placeholder `Seed: 0`, not the real seed.

For a journal whose whole point is going back to a workflow, that is the
difference between a usable archive and a dead end. If WebP archiving of ComfyUI
output is ever formalized here, check which save node is in use first.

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
