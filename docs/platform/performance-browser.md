# Browser / Fabric performance baseline

**Measured 2026-12-06** with `bun run perf:fabric` on the current WSL2 checkout, headless
Chromium, a temporary SQLite DB, and the Manga Vite dev server.

## Fixture

- 1 Manga project, **20 pages**, **180 panels**, **816 text layers**;
- page 1/panel 1 deliberately has **100 layers**, the rest have 4;
- no image assets: this measures Fabric object creation, page rendering, Panel Studio and export
  rasterization, not image decode/download;
- everything is in-memory/local; no Forge call.

## Results

| Operation | Result |
| --- | ---: |
| Open project and render page 1 | 674 ms |
| Switch to page 20 | 336 ms |
| Open Panel Studio for the 100-layer panel | 587 ms |
| Save whole project | 571 ms |
| Export all pages to CBZ | 813 ms |
| Export all pages to PDF (150 DPI), after CBZ | 2,875 ms |

## Interpretation

- Fabric page rendering is acceptable at this size; opening the project is under 1 s. The page preview
now rasterizes panels through the shared canvas renderer and supersamples at `min(2, devicePixelRatio)`;
the numbers above are after that change (headless DPR is 1).
- Page switching is ~350 ms, which is noticeable but not blocking.
- Panel Studio with 100 layers opens under 600 ms.
- PDF remains the outlier: **2.6 s for 20 pages after a CBZ export** (page raster cache hit), roughly
3× CBZ. Cold PDF export is **3.34 s**; PDF assembly now runs in a Web Worker, so the main thread keeps
painting the progress UI instead of blocking during `pdf-lib` work. It renders each page to PNG and
  then embeds it in `pdf-lib`; this is CPU/encode work, not server work.
- The current fixture has **no image decoding**. A 500-image Atlas or panels with large raster layers
  will be dominated by asset download/decode, so the next benchmark must include real images.

## Cold PDF status

**Frozen 2026-12-06.** Current cost is about 3.3 s for 20 pages / 150 DPI, and the UI stays
responsive because assembly runs in a worker. Past that point the remaining time is dominated by
`pdf-lib` PNG embedding/serialization; further gains require a lossy format, lower DPI, or replacing
the PDF writer. Those trade quality or add disproportionate complexity.

Reopen only if:

- a real export is 50+ pages and takes >10 s;
- the user reports the wait as a workflow problem;
- or a print-quality/DPI requirement changes the quality target.

## What to optimize later

1. PDF: reuse page canvases, render at target DPI once, consider a worker or incremental export.
2. Page switching: cache rendered pages or avoid rebuilding every Fabric object.
3. Panel Studio: keep large layer stacks virtualized if layer counts grow.
4. Asset-heavy projects: **deferred until real usage shows a problem.** When that happens, benchmark
   the actual project's object URLs, decode and memory; add thumbnails/lazy loading only after
   measuring.

## Status

This is a baseline, not an active optimization workstream. The asset-decode benchmark is
intentionally deferred: revisit it when a real project (or a reported lag) gives us actual data.

## Repeat

```bash
bun run perf:fabric
```

The fixture uses a temporary DB and removes it after the run. It does not touch
`data/sdtoolbox.sqlite`.

## Server baseline

The repository-only baseline is in [performance-baseline.md](performance-baseline.md):
500 Atlas nodes save 44.7 ms/open 3.8 ms; 30 Manga pages (1,080 layers) save 203 ms/open 9.4 ms.
