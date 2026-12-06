# WSL ↔ Windows Forge bridge

Forge Classic stays bound to Windows `127.0.0.1:7860`. This directory contains the two pieces that
make it usable from WSL without `--listen` (which would bind `0.0.0.0` and expose the WebUI to the
LAN).

## What is already installed

### 1. Windows port proxy (persistent)

`windows-forge-portproxy.ps1` listens on the **WSL vEthernet address only** and forwards to
Forge's Windows loopback:

```text
172.30.112.1:7860  ->  127.0.0.1:7860
```

It is installed as a Windows `netsh interface portproxy` rule. The rule persists across Windows
reboots. It also creates a firewall rule scoped to the WSL subnet, not the whole LAN.

Run it once from an elevated Windows PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass `
  -File .\windows-forge-portproxy.ps1
```

If the WSL NAT address changes after a WSL restart, rerun the script. It reads the current WSL
vEthernet address and replaces the mapping.

### 2. WSL environment helper

`wsl-forge-env.sh` discovers the Windows host address from the default route and exports:

```text
FORGE_API_URL=http://<windows-host-ip>:7860
```

It is sourced from the user's `~/.bashrc` in this environment:

```bash
# >>> sdtoolbox forge env >>>
if [ -f /home/apboi/repos/sdtoolbox/scripts/wsl-forge-env.sh ]; then
    . /home/apboi/repos/sdtoolbox/scripts/wsl-forge-env.sh
fi
# <<< sdtoolbox forge env <<<
```

Open a new shell, or `source ~/.bashrc`, then verify:

```bash
bun run forge:check
```

Expected:

```text
Forge API ready at http://<host-ip>:7860
Found POST /sdapi/v1/img2img
```

## Important

- `--listen` is not used. Do not add it just for WSL; it binds `0.0.0.0`.
- The port proxy is a **Windows** persistent rule, not something `~/.bashrc` can create. Changing
  it requires administrator rights.
- If the server is launched from an IDE rather than an interactive shell, export
  `FORGE_API_URL` manually or put it in `apps/server/.env`.
- Real smoke test (2026-12-06): 976×1296 panel + mask through the server proxy to Forge returned
  `image/webp` in about 15.5 s; the result was stored as a content-addressed asset.

## External backup

```bash
bun run backup:external --to /mnt/d/sdtoolbox-backups
```

Copies a consistent SQLite database, `data/assets/`, `backups/projects/` and a manifest, then
verifies the copy. The detailed runbook is in `docs/platform/backups.md`.

## Performance baseline

```bash
bun run perf:baseline
```

Seeds a temporary DB with 500 Atlas nodes and a 30-page Manga project, then measures repository
save/open. It does not touch the real database.

## Browser / Fabric baseline

```bash
bun run perf:fabric
```

Seeds 20 Manga pages / 180 panels / 816 layers in a temporary DB, then measures Fabric page,
Panel Studio, save and CBZ/PDF export in headless Chromium.
