# Forge Classic model paint: the interface and the Manga bridge

**Status: interface verified and server proxy implemented 2026-12-06.**
This is the contract for Manga's “paint on a panel” path. It is intentionally based on the WebUI
source under `repos/sd-webui-forge-classic/`, not on generic A1111 documentation.

## 1. What the WebUI actually exposes

Forge Classic is A1111-compatible. The paint/inpaint UI is an img2img request; the API route is:

```text
POST {FORGE_URL}/sdapi/v1/img2img
```

Source: `repos/sd-webui-forge-classic/modules/api/api.py` (`add_api_route("/sdapi/v1/img2img", …)`,
`img2imgapi`). The request model is generated from `StableDiffusionProcessingImg2Img` in
`modules/processing.py`; the API overrides are in `modules/api/models.py`.

The API must be enabled on the Forge side:

```bash
./webui.sh --api
# optional:
./webui.sh --api --api-auth user:password
./webui.sh --api --cors-allow-origins http://127.0.0.1:5174
```

- `--api` is required (`modules/cmd_args.py`).
- `--api-auth` enables HTTP Basic auth; support it in our server config, not in the browser.
- `--cors-allow-origins` is only needed if the browser calls Forge directly. We will **not** do
  that; the GenCanvas server proxies the request, so CORS stays out of the browser and the API
  password stays server-side.
- `--nowebui --api` also works if Forge is run headless.

## 2. Request shape

The API accepts JSON; images are raw base64 (no `data:image/png;base64,` prefix). For a
panel-level repaint, the bridge sends the **panel composite** as the init image and the **brush
mask** at exactly the same pixel size:

```json
{
  "init_images": ["<base64 PNG of the panel>"],
  "mask": "<base64 PNG; white = repaint, black = keep>",
  "prompt": "…",
  "negative_prompt": "…",
  "denoising_strength": 0.6,
  "mask_blur": 4,
  "mask_round": true,
  "inpainting_fill": 1,
  "inpaint_full_res": true,
  "inpaint_full_res_padding": 32,
  "inpainting_mask_invert": 0,
  "steps": 28,
  "cfg_scale": 7,
  "sampler_name": "Euler",
  "width": 512,
  "height": 512,
  "batch_size": 1,
  "n_iter": 1,
  "save_images": false,
  "send_images": true,
  "include_init_images": false
}
```

Field notes, read from the source:

- `mask`: `img2imgapi` decodes it with `decode_base64_to_image` (`modules/api/api.py`).
  `create_binary_mask` takes the alpha channel when present, otherwise luminance
  (`modules/processing.py`). **White means “inpaint masked”** with
  `inpainting_mask_invert: 0`; white is the area the model is allowed to change. If the mask is
  empty, Forge logs a warning and falls back to plain img2img.
- `mask_blur`, `inpainting_fill`, `inpaint_full_res`, `inpaint_full_res_padding`,
  `inpainting_mask_invert`: dataclass fields of `StableDiffusionProcessingImg2Img`; the API model
  exposes them. `inpainting_fill` values are `0 fill`, `1 original`, `2 latent noise`,
  `3 latent nothing` (`modules/ui.py`). Panel-level paint defaults to `1 original` (keep context).
- `inpaint_full_res: true` is “Only masked”: Forge crops around the mask, repaints the crop, and
  composites it back. This is the right mode for a panel. `inpaint_full_res_padding` gives the
  model context around the painted area; 32 is the UI default.
- `width`/`height` should match the panel raster. If a model requires a multiple of 8/64, the
  bridge resizes the panel/mask to a compatible size and resizes the result back to the panel;
  that is a bridge detail, not a document format change.
- `save_images: false` keeps the Forge output directory clean; `send_images: true` is required.
- `include_init_images: false` keeps the response small; the bridge already has the source.
- `sampler_name`, `steps`, `cfg_scale`, `denoising_strength` are user-facing paint settings. Do not
  hard-code a model-specific sampler beyond the defaults above.
- Basic auth: if `--api-auth` is set, send `Authorization: Basic …`.
- Generation can take minutes. The bridge needs a long timeout and a UI “painting…” state; a
  progress endpoint (`GET /sdapi/v1/progress`) is optional for M2.

## 2.1 Base model and LoRA selection

The bridge exposes two read-only Forge catalogue routes, proxied through GenCanvas so the browser
never needs CORS or the Forge password:

```text
GET /api/manga/forge/models  -> {FORGE_URL}/sdapi/v1/sd-models
GET /api/manga/forge/loras   -> {FORGE_URL}/sdapi/v1/loras
```

The model list is mapped from `{ title, model_name }`. A selected base model is sent as the img2img
override:

```json
{ "override_settings": { "sd_model_checkpoint": "anime.safetensors" } }
```

A selected LoRA is appended to the prompt as a standard Forge tag, with a clamped strength:

```text
<lora:style:0.75>
```

The Studio sends the selections with the paint request; it stores the last used checkpoint/LoRA
selection per project in `localStorage` (the document schema does not own model preferences).
If Forge is unavailable or the LoRA extension is not exposing `/sdapi/v1/loras`, the selectors show
the bridge error and generation still uses Forge's current checkpoint with no LoRA.

## 2.2 WSL2 + Windows Forge

The GenCanvas server can run in WSL2 while Forge runs on Windows. This workspace is WSL2 NAT,
so `127.0.0.1:7860` inside WSL is **not** Windows loopback.

Forge must be reachable from WSL. **Do not use `--listen`** just for this: it binds
`0.0.0.0`, which exposes the WebUI to the LAN.

Live verification on 2026-12-06: Forge Classic accepted `--api --server-name <wsl-ip>` but still
listened on `127.0.0.1:7860`; do not rely on `--server-name` for WSL reachability. The working
loopback-only setup is a **Windows portproxy** to the WSL vEthernet address.

### Portproxy (verified, recommended)

Forge stays bound to Windows `127.0.0.1:7860`. A Windows portproxy listens only on the WSL
Hyper-V vEthernet address and forwards to that loopback:

```powershell
# Admin PowerShell on Windows
netsh interface portproxy add v4tov4 `
  listenaddress=172.30.112.1 listenport=7860 `
  connectaddress=127.0.0.1 connectport=7860
```

The repository script [`scripts/windows-forge-portproxy.ps1`](../../scripts/windows-forge-portproxy.ps1)
does this, starts the IP Helper service, and creates a firewall rule scoped to the WSL subnet:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass `
  -File .\windows-forge-portproxy.ps1
```

The portproxy and firewall rules persist across Windows reboots. If the WSL NAT address changes
after a WSL restart, rerun the script; it replaces the mapping using the current address.

From WSL:

```bash
HOST_IP=$(ip route | awk '/default/{print $3}')
curl -sS "http://$HOST_IP:7860/openapi.json" | head -c 200
```

`scripts/wsl-forge-env.sh` discovers the same address and exports `FORGE_API_URL`; in this
environment `~/.bashrc` sources it:

```dotenv
FORGE_API_URL=http://<windows-host-ip>:7860
```

The real smoke test used `976×1296` panel + mask and returned `image/webp` in about 15.5 s through
the GenCanvas server proxy.

### Mirrored networking (alternative)

`%UserProfile%\.wslconfig`:

```ini
[wsl2]
networkingMode=mirrored
```

then `wsl --shutdown`. This makes Windows `127.0.0.1` visible from WSL without a listener or
portproxy, but restarts WSL and can change other networking.

### Verify

`bun run forge:check` probes `/openapi.json` and reports whether `/sdapi/v1/img2img` exists.

On Windows, confirm the listeners:

```powershell
Get-NetTCPConnection -LocalPort 7860 -State Listen |
  Select-Object LocalAddress,LocalPort,OwningProcess
```

- Forge itself: `127.0.0.1`
- portproxy: `<WSL vEthernet address>` (e.g. `172.30.112.1`)

It must **not** show `0.0.0.0`.

`~/.bashrc` can set an environment variable, but it cannot create the Windows portproxy; that is
an administrator-level Windows rule. The repository provides the script instead.

## 3. Response shape

```json
{
  "images": ["<raw base64 PNG>"],
  "parameters": { "…": "…" },
  "info": "…"
}
```

Source: `ImageToImageResponse` in `modules/api/models.py`; `img2imgapi` encodes each output with
`encode_pil_to_base64` and returns `images`. Take `images[0]`. The bridge must accept either raw
base64 or a `data:image/...;base64,` string defensively.

## 4. Bridge design

Browser → GenCanvas server → Forge. Do not call Forge from the browser.

```text
Manga app (Fabric canvas)
  panel composite + brush mask + prompt/settings
        │  HTTPS/JSON (base64)
        ▼
GenCanvas server  POST /api/manga/projects/:id/panels/:panelId/paint
        │  Basic auth + long timeout
        ▼
Forge Classic  POST /sdapi/v1/img2img
        │  images[0]
        ▼
GenCanvas asset store (content hash) → return { hash, mime, width, height }
        ▼
Manga app adds a new panel paint layer
```

Why the server:

- keeps `FORGE_API_AUTH` out of the browser;
- avoids CORS configuration and mixed-content issues;
- lets the server enforce size/time limits and store the result atomically;
- keeps Forge on localhost (or a trusted LAN) while the app remains the only public surface.

Configuration (server env, not committed):

```text
FORGE_API_URL=http://127.0.0.1:7860
FORGE_API_AUTH=                # optional user:password
FORGE_TIMEOUT_MS=600000
```

The proxy endpoint should:

1. validate the project is Manga and the panel exists;
2. validate image/mask dimensions match and are within a size limit;
3. call `POST /sdapi/v1/img2img` with the payload above;
4. on success, decode `images[0]`, write it through the asset store, link it to the project,
   and return the hash;
5. on Forge error, return a typed error (`FORGE_UNAVAILABLE`, `FORGE_AUTH`, `FORGE_FAILED`) and do
   not mutate the document.

The result is **not** written into the panel image. The client adds a new paint layer referencing
the returned asset. That keeps the base image and previous paint layers intact.

## 5. Layer scope (decided: panel-internal)

“Panel-level paint, new layer” has two possible models; the user chose the first:

1. **Panel-internal paint stack (recommended).** Each panel has a base image and an ordered list of
   paint layers. A paint layer is the same pixel size as the panel; it moves/resizes with the panel.
   This is the least surprising for “paint on this panel”, and the mask/source are exactly the panel.
2. **Page-level layer clipped to a panel.** The paint layer lives in the page layer list and is
   clipped by a panel. It allows one layer to span panels, but panel moves/resizes and layer
   ordering get more complicated.

M2 implements (1); page-level clipped layers can be added later if a real need appears. The
document and tables below assume (1).

## 6. Manga document/table delta for M2

M1 has pages → panels. M2 adds a panel-internal layer stack (paint/model/text/bubble):

```text
manga_pages
  id, width, height, background, position

manga_panels
  id, page_id, position, x, y, width, height,
  image_hash, image_x, image_y, image_scale

manga_panel_layers                 # new, M2; full model in panel-studio.md
  id, panel_id, position, kind ('paint'|'model'|'text'|'bubble'),
  name, visible, locked, include_in_model, opacity,
  asset_hash, x, y, width, height,
  text, font_family, font_size, color, align,
  background, border_color, border_width, corner_radius, tail_x, tail_y
```

The document version becomes 2. `parseMangaDocument` converts a version-1 document (panels only)
into a version-2 document with `layers: []`, so M1 projects still open; a save writes v2. The full
layer/document model and the exit flow are in [`panel-studio.md`](panel-studio.md).

Layers are rendered inside the panel’s clip, above the base image. Text/bubble layers are visible
on the page but excluded from the model source by default; the layer’s `includeInModel` flag opts
them in. Hiding a paint layer reveals the base image and lower layers; the model result is never
destructive.

## 7. M2 acceptance criteria for this integration

- A panel can be painted with a brush, producing a white-on-black mask.
- The bridge sends the panel composite + mask to Forge and stores the returned image as a new
  asset.
- The result appears as a new, selectable, hideable paint layer in the panel; the base image is
  unchanged.
- Save/reopen preserves paint layer order and assets.
- Forge unavailable/auth failure produces a clear error; no document mutation.
- A mocked Forge server test covers request shape, base64 handling, mask semantics and result
  linking; a real Forge smoke test is manual because it needs a model.
