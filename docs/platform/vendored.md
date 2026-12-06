# Vendored reference repositories

**Status: converted from subtree files to git submodules (2026-12-06).** The three reference
checkouts are not part of the application build; they are read-only material for source research.

| Submodule | Upstream | Pinned commit |
| --- | --- | --- |
| `repos/manga-editor-desu` | https://github.com/new-sankaku/manga-editor-desu | `04e0cf3de1f3677682f6d1831f2713db70e441ba` |
| `repos/sd-webui-forge-classic` | https://github.com/Haoming02/sd-webui-forge-classic (`neo`) | `3e6168c3ccf13c5dd66efd31570ee3f4313f2eb4` |
| `repos/sd-metadata` | https://github.com/enslo/sd-metadata | `d0f624179bebc7c9a4cdb5fc56ed40826abc53e9` |

## Initialize

```bash
git submodule update --init --recursive
```

If this clone still has the old subtree directories checked out, move them aside before initializing
the submodules (Git will not clone into a non-empty directory):

```bash
mv repos repos.subtree-backup
git submodule update --init --recursive
```

## Update a pinned checkout

```bash
cd repos/sd-metadata
git fetch origin
git checkout <commit>
cd ../..
git add repos/sd-metadata
git commit -m "build: update vendored sd-metadata"
```

The main repository records only the commit pointer, not the submodule contents. The upstream
licenses (GPL-3.0, AGPL-3.0, MIT) and font `OFL.txt` files remain in each submodule working tree.
See `THIRD_PARTY_NOTICES.md` for the summary.
