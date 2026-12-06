# Third-party notices

GenCanvas itself is licensed under the GNU Affero General Public License v3.0; see `LICENSE`.
Vendored reference checkouts and dependencies retain their own licenses. This file is a summary, not
a replacement for the license texts shipped by each project.

## Vendored reference checkouts (git submodules)

| Path | Upstream | License |
| --- | --- | --- |
| `repos/manga-editor-desu` | https://github.com/new-sankaku/manga-editor-desu | GPL-3.0 |
| `repos/sd-webui-forge-classic` | https://github.com/Haoming02/sd-webui-forge-classic (`neo`) | AGPL-3.0 |
| `repos/sd-metadata` | https://github.com/enslo/sd-metadata | MIT |

These checkouts are read-only reference material and are not imported by the application. Their
`LICENSE` files and font `OFL.txt` files remain in the submodule working trees. The main repository
tracks only the pinned submodule commits, not their file contents.

## Runtime dependencies

The main runtime dependencies include Svelte, Vite, Fabric.js, Elysia, Drizzle ORM, pdf-lib, fflate,
`@enslo/sd-metadata` and `subset-font`. Their licenses are declared in their packages; the lockfile
records the exact versions. `subset-font` is BSD-3-Clause and is server-only.

## Test assets

`apps/server/tests/fixtures/test-font.ttf` is a tiny Roboto test font distributed with fontverter
under the Apache License 2.0. The full license text is in
`apps/server/tests/fixtures/LICENSE`.

## Fonts

Fonts in `repos/manga-editor-desu/font/` are third-party fonts; most directories include an
`OFL.txt`. They are not part of the main GenCanvas runtime and are not distributed by the main
repository once the reference checkout is a submodule.
