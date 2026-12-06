# Performance baseline

**Measured 2026-12-06** with `bun run perf:baseline` on the current WSL2 checkout
(`DESKTOP-CFKJDHP`, Bun 1.4.5). This is a **server/repository** baseline, not a browser/Fabric frame
benchmark.

## Method

The script creates a temporary SQLite database, applies the real migrations, then measures:

- Atlas: one project with **500 nodes / 499 edges**; save, open, list;
- Manga: one project with **30 pages / 270 panels / 1,080 panel layers**; save, open.

It calls the repository directly, so the numbers exclude HTTP serialization, Fabric rendering, image
decode and browser paint. They are a lower bound and a regression signal for the DB shape.

## Results

| Operation | Size | Time |
| --- | --- | ---: |
| Atlas save | 500 nodes / 499 edges | 44.7 ms |
| Atlas open | 500 nodes / 499 edges | 3.8 ms |
| Atlas project list | — | 1.0 ms |
| Manga save | 30 pages / 270 panels / 1,080 layers | 203.2 ms |
| Manga open | 30 pages / 270 panels / 1,080 layers | 9.4 ms |

## Interpretation

- The relational save/open path is comfortably fast at these sizes.
- Manga save is dominated by full replacement of pages/panels/layers; at this size 203 ms is acceptable.
- The next likely bottlenecks are:
  1. browser/Fabric rendering and hit-testing;
  2. loading/decoding many image assets;
  3. PNG/CBZ/PDF rendering;
  4. project JSON snapshots for very large documents.
- Do not add a server metadata cache yet. Measure the browser path first.

## Repeat

```bash
bun run perf:baseline
```

The script uses a temporary DB and removes it afterwards. It does not touch `data/sdtoolbox.sqlite`.

## Follow-up measurements

- HTTP API timings with `curl`/`bun` against a seeded server;
- Fabric page with 30 pages / 1,080 layers;
- 500-image Atlas open in the browser (asset decode and object URLs);
- PNG/CBZ/PDF export of 30 pages;
- memory after opening and closing several large projects.
